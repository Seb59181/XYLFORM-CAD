/**
 * Projet partagé dans l'application : ouverture du projet, ouverture d'un plan dans un onglet
 * (verrouillé pour moi, ou en lecture seule s'il est pris), enregistrement d'un plan, relecture
 * régulière (cadenas des autres, nouvelles versions), signe de vie, fermeture.
 */
import { BEAT_MS, POLL_MS, lockText, silentMinutes, type LockInfo } from '../../core/project/locks';
import { APP_VERSION } from '../changelog';
import { addPlan, locate, type ProjectNode, type TemplateFolder } from '../../core/project/model';
import { desktopFs, MemoryFs, type ProjectFs } from '../../io/projectFs';
import { loadProject, saveProject } from '../../io/project';
import type { AppHost, DocTab } from '../AppHost';
import { cmd } from '../commands/helpers';
import { LockLostError, ProjectSession } from './session';

interface Timers {
  poll: ReturnType<typeof setInterval>;
  beat: ReturnType<typeof setInterval>;
  busy: boolean;
}
const timers = new WeakMap<AppHost, Timers>();

/** Dossier réel (version bureau), sinon dossier en mémoire (navigateur : une personne, à sauvegarder). */
let memory: MemoryFs | null = null;
export function projectFs(): ProjectFs {
  return desktopFs() ?? (memory ??= new MemoryFs());
}

const options = (app: AppHost) => ({ userName: app.settings.projectUser || undefined, app: `Xylform CAD ${APP_VERSION}` });

function addRecentProject(app: AppHost, s: ProjectSession): void {
  if (s.local) return;
  const list = (app.settings.recentProjects ?? []).filter((r) => r.dir.toLowerCase() !== s.dir.toLowerCase());
  app.set('recentProjects', [{ name: s.name, dir: s.dir }, ...list].slice(0, 8));
}

/** Installe un projet ouvert : barre affichée, relecture et signe de vie. */
async function install(app: AppHost, s: ProjectSession): Promise<void> {
  app.project = s;
  addRecentProject(app, s);
  if (!app.settings.projectBar) app.set('projectBar', true);
  startTimers(app);
  app.emit('project');
  const keep = app.settings.projectBackups ?? 10;
  if (keep > 0 && !s.local) {
    void s
      .autoBackup(keep)
      .then((p) => p && app.log(`Sauvegarde automatique du projet : ${p}`))
      .catch((e: Error) => app.log(`Sauvegarde automatique du projet impossible : ${e.message}`));
  }
}

export async function createProject(app: AppHost, parent: string, name: string, template?: TemplateFolder[], fs = projectFs()): Promise<ProjectSession> {
  if (!(await closeProject(app))) throw new Error('Fermeture du projet ouvert annulée.');
  const s = await ProjectSession.create(fs, parent, name, { ...options(app), template });
  await install(app, s);
  return s;
}

export async function openProject(app: AppHost, dir: string, fs = projectFs()): Promise<ProjectSession> {
  if (app.project && app.project.dir === dir) return app.project;
  if (!(await closeProject(app))) throw new Error('Fermeture du projet ouvert annulée.');
  const s = await ProjectSession.open(fs, dir, options(app));
  await install(app, s);
  return s;
}

/**
 * Ferme le projet : ses plans ouverts sont fermés (Enregistrer / Ne pas enregistrer / Annuler
 * pour les modifiés), les verrous rendus. false si l'utilisateur annule.
 */
export async function closeProject(app: AppHost, opts: { keepTabs?: boolean } = {}): Promise<boolean> {
  const s = app.project;
  if (!s) return true;
  if (!opts.keepTabs) {
    const { closeTab } = await import('../commands/files');
    for (const t of app.docs.filter((d) => d.plan)) if (!(await closeTab(app, t))) return false;
  }
  stopTimers(app);
  app.project = null;
  for (const t of app.docs) if (t.plan) (t.plan = undefined), (t.doc.readOnly = null);
  await s.close().catch(() => undefined);
  app.emit('project');
  app.emit('tabs');
  return true;
}

function startTimers(app: AppHost): void {
  stopTimers(app);
  const t: Timers = {
    busy: false,
    poll: setInterval(() => void poll(app), POLL_MS),
    beat: setInterval(() => void app.project?.heartbeat().catch(() => undefined), BEAT_MS),
  };
  timers.set(app, t);
}

function stopTimers(app: AppHost): void {
  const t = timers.get(app);
  if (!t) return;
  clearInterval(t.poll);
  clearInterval(t.beat);
  timers.delete(app);
}

/** Relecture du projet (toutes les 5 s) : cadenas, arborescence, versions des plans en lecture seule. */
export async function poll(app: AppHost): Promise<void> {
  const s = app.project;
  const t = timers.get(app);
  if (!s || t?.busy) return;
  if (t) t.busy = true;
  try {
    let changed = await s.refresh();
    for (const tab of app.docs) {
      const p = tab.plan;
      if (!p) continue;
      if (!s.planNode(p.id)) continue; // plan supprimé par un autre : l'onglet reste ouvert
      if (p.readOnly) {
        const m = s.planMtimes.get(p.id) ?? 0;
        const newer = m > p.mtime;
        const free = !s.lockedByOther(p.id);
        if (newer !== !!p.newer || free !== !!p.free) {
          p.newer = newer;
          p.free = free;
          changed = true;
          if (newer && !app.settings.projectAutoReload) app.ui.toast(`« ${s.planNode(p.id)!.name} » : nouvelle version enregistrée par ${p.holder?.user ?? 'un autre poste'}.`, 'info');
          if (free) app.ui.toast(`« ${s.planNode(p.id)!.name} » est libre : vous pouvez passer en modification.`, 'info');
        }
        if (newer && app.settings.projectAutoReload && app.processor.isIdle) await reloadPlanTab(app, tab);
      }
    }
    if (changed) {
      app.emit('project');
      app.emit('tabs');
    }
  } catch {
    /* réseau coupé : on réessaie au prochain tour */
  } finally {
    if (t) t.busy = false;
  }
}

const reasonOf = (tab: DocTab) => (tab.plan?.holder ? `ouvert par ${tab.plan.holder.user}${tab.plan.holder.checkout ? ', projet sorti du bureau' : ''}` : 'verrouillé');

function applyReadOnly(tab: DocTab): void {
  tab.doc.readOnly = tab.plan?.readOnly ? reasonOf(tab) : null;
}

/**
 * Ouvre un plan du projet dans un onglet : verrouillé pour moi, ou en lecture seule s'il est
 * ouvert ailleurs. Un verrou orphelin (plus de signe de vie) peut être forcé après confirmation.
 */
export async function openPlan(app: AppHost, id: string, opts: { readOnly?: boolean; quiet?: boolean } = {}): Promise<DocTab | null> {
  const s = app.project;
  if (!s) throw new Error('Aucun projet ouvert.');
  const node = s.planNode(id);
  if (!node) throw new Error('Plan introuvable dans le projet.');
  const open = app.docs.find((t) => t.plan?.id === id);
  if (open) {
    app.activate(open);
    return open;
  }
  if (!(await app.leaveCommand())) return null;
  await s.refresh().catch(() => undefined);
  let readOnly = !!opts.readOnly;
  let holder: LockInfo | undefined;
  if (!readOnly) {
    let r = await s.lockPlan(id);
    if (!r.ok && r.stale && !opts.quiet) {
      const c = await app.ui.choose(
        `« ${node.name} » est verrouillé par ${lockText(r.holder)}, mais ce poste ne donne plus de nouvelles depuis ${silentMinutes(r.holder)} min (ordinateur arrêté ou réseau coupé ?).\n\nForcer le déverrouillage seulement si personne ne travaille dessus : le travail non enregistré de l’autre poste ne serait pas écrit par-dessus le vôtre, il pourra seulement l’enregistrer en copie.`,
        'Plan verrouillé',
        ['Forcer le déverrouillage', 'Ouvrir en lecture seule', 'Annuler'],
      );
      if (c === 2) return null;
      if (c === 0) r = await s.forceLock(id);
    }
    if (!r.ok) {
      readOnly = true;
      holder = r.holder;
    }
  }
  let bytes: Uint8Array | null;
  let mtime = 0;
  try {
    bytes = await s.readPlan(id);
    if (bytes) mtime = await s.planMtime(id);
  } catch (e) {
    if (!readOnly) await s.unlockPlan(id);
    throw e;
  }
  const fileName = `${node.name}.xcad`;
  let tab: DocTab | null = null;
  try {
    await app.processor.run(
      cmd('OPEN', 'OUVRIR', [], '', async (ctx, a) => {
        const reuse = a.isBlank();
        tab = reuse ? a.tab : a.newTab(fileName);
        a.showStart(false);
        if (bytes) {
          const busy = a.ui.busy(`Ouverture de « ${node.name} »…`);
          try {
            await loadProject(a, bytes, fileName, (m) => ctx.print(m), (done, total) => busy.progress(total ? (0.95 * done) / total : null));
            busy('ok', `Ouvert : ${node.name}`);
          } catch (e) {
            busy('error');
            throw e;
          }
          setTimeout(() => a.viewport?.zoomExtents(), 50);
        } else a.doc.fileName = fileName;
        a.fileHandle = null;
        tab.plan = { id, readOnly, ...(holder ? { holder } : {}), mtime };
        a.doc.dirty = false;
        applyReadOnly(tab);
        ctx.print(readOnly ? `« ${s.label(id)} » ouvert en lecture seule (${reasonOf(tab)}).` : `« ${s.label(id)} » ouvert${bytes ? '' : ' (plan neuf)'} : vous seul pouvez le modifier, les autres le voient verrouillé.`);
      }),
    );
  } catch (e) {
    if (!readOnly) await s.unlockPlan(id);
    throw e;
  }
  const opened = tab as DocTab | null;
  if (!opened?.plan) {
    if (!readOnly) await s.unlockPlan(id);
    return null;
  }
  if (readOnly && holder && !opts.quiet) app.ui.toast(`Lecture seule : « ${node.name} » est ouvert par ${lockText(holder)}.`, 'info');
  if (!readOnly) void checkLinkedUnderlays(app, opened);
  app.emit('project');
  app.emit('tabs');
  return opened;
}

/** Recharge un plan ouvert en lecture seule (nouvelle version enregistrée par son propriétaire). */
export async function reloadPlanTab(app: AppHost, tab: DocTab): Promise<void> {
  const s = app.project;
  const p = tab.plan;
  if (!s || !p) return;
  const node = s.planNode(p.id);
  if (!node) return;
  if (tab !== app.tab) app.activate(tab);
  const view = app.viewport?.getViewState();
  const bytes = await s.readPlan(p.id);
  const mtime = bytes ? await s.planMtime(p.id) : 0;
  await app.processor.run(
    cmd('RELOAD', 'RECHARGER', [], '', async (ctx, a) => {
      a.doc.readOnly = null;
      try {
        if (bytes) await loadProject(a, bytes, `${node.name}.xcad`, (m) => ctx.print(m));
        else a.doc.clear(`${node.name}.xcad`);
      } finally {
        p.mtime = mtime;
        p.newer = false;
        a.doc.dirty = false;
        applyReadOnly(tab);
      }
      ctx.print(`« ${node.name} » rechargé (dernière version enregistrée).`);
    }),
  );
  if (view) app.viewport?.setViewState(view);
  app.emit('tabs');
  app.emit('project');
}

/** Lecture seule → modification, quand le plan est libéré (rechargé d'abord s'il a changé). */
export async function takeOverPlan(app: AppHost, tab: DocTab): Promise<boolean> {
  const s = app.project;
  const p = tab.plan;
  if (!s || !p || !p.readOnly) return false;
  const r = await s.lockPlan(p.id);
  if (!r.ok) {
    p.holder = r.holder;
    p.free = false;
    app.ui.toast(`« ${s.planNode(p.id)?.name} » est encore ouvert par ${lockText(r.holder)}.`, 'info');
    app.emit('tabs');
    return false;
  }
  const m = await s.planMtime(p.id).catch(() => 0);
  if (m > p.mtime) await reloadPlanTab(app, tab);
  p.readOnly = false;
  p.holder = undefined;
  p.newer = false;
  p.free = false;
  applyReadOnly(tab);
  app.ui.toast(`Vous pouvez modifier « ${s.planNode(p.id)?.name} » ; il est maintenant verrouillé pour les autres.`, 'success');
  app.emit('tabs');
  app.emit('project');
  void checkLinkedUnderlays(app, tab);
  return true;
}

/**
 * Enregistre le plan de l'onglet actif dans le projet. Verrou perdu (forcé par un autre poste) :
 * le travail est proposé en copie dans le projet, jamais écrit par-dessus l'autre.
 */
export async function savePlanTab(app: AppHost, print: (m: string) => void): Promise<boolean> {
  const s = app.project;
  const tab = app.tab;
  const p = tab.plan;
  if (!s || !p) return false;
  const node = s.planNode(p.id);
  if (p.readOnly) {
    const c = await app.ui.choose(`« ${node?.name ?? tab.doc.fileName} » est en lecture seule (${reasonOf(tab)}). Vous pouvez enregistrer une copie.`, 'Plan en lecture seule', ['Enregistrer une copie dans le projet', 'Annuler']);
    if (c !== 0) return false;
    return saveAsProjectCopy(app, print);
  }
  if (!node) {
    print('Ce plan a été supprimé du projet par quelqu’un d’autre : enregistrez-le en copie (ENREGSOUS).');
    return false;
  }
  const end = app.ui.busy(`Enregistrement de « ${node.name} »…`);
  try {
    const data = await saveProject(app);
    p.mtime = await s.savePlan(p.id, data);
    tab.doc.dirty = false;
    app.emit('doc');
    app.emit('tabs');
    print(`Plan enregistré dans le projet : ${s.label(p.id)} (${(data.length / 1024).toFixed(1).replace('.', ',')} Ko)`);
    end('ok', `Enregistré : ${node.name}`);
    return true;
  } catch (e) {
    end('error');
    if (e instanceof LockLostError) {
      p.readOnly = true;
      p.holder = e.holder ?? undefined;
      const c = await app.ui.choose(`${e.message}\n\nVotre version n’a pas été écrite par-dessus la sienne. Enregistrez-la en copie pour ne rien perdre.`, 'Plan repris par un autre poste', ['Enregistrer une copie dans le projet', 'Plus tard']);
      if (c === 0) return saveAsProjectCopy(app, print, true);
      // on garde les modifications en mémoire : lecture seule levée seulement pour le document
      app.emit('tabs');
      return false;
    }
    throw e;
  }
}

/** Enregistre le dessin de l'onglet comme nouveau plan du projet, à côté de l'original. */
export async function saveAsProjectCopy(app: AppHost, print: (m: string) => void, lost = false): Promise<boolean> {
  const s = app.project;
  const tab = app.tab;
  const p = tab.plan;
  if (!s || !p) return false;
  const loc = locate(s.data, p.id);
  const base = `${loc?.node.name ?? tab.doc.fileName.replace(/\.xcad$/i, '')} (copie ${s.me.user})`;
  const was = tab.doc.readOnly;
  tab.doc.readOnly = null;
  let data: Uint8Array;
  try {
    data = await saveProject(app);
  } finally {
    tab.doc.readOnly = was;
  }
  const node = await s.mutate((pr) => {
    const r = addPlan(pr, loc?.parent?.id ?? null, base);
    return { project: r.project, result: r.node };
  });
  if (!node) return false;
  await s.writeNewPlan(node.id, data);
  const r = await s.lockPlan(node.id);
  tab.plan = { id: node.id, readOnly: !r.ok, mtime: await s.planMtime(node.id) };
  tab.doc.fileName = `${node.name}.xcad`;
  tab.doc.dirty = false;
  applyReadOnly(tab);
  print(`${lost ? 'Votre version est' : 'Copie'} enregistrée dans le projet : ${s.label(node.id)}.`);
  app.ui.toast(`Enregistré : ${node.name}`, 'success');
  app.emit('tabs');
  app.emit('project');
  return true;
}

/** Détache l'onglet du projet (Enregistrer sous… un fichier ailleurs) : le verrou est rendu. */
export async function detachPlanTab(app: AppHost, tab: DocTab): Promise<void> {
  const p = tab.plan;
  if (!p) return;
  tab.plan = undefined;
  tab.doc.readOnly = null;
  if (!p.readOnly) await app.project?.unlockPlan(p.id).catch(() => undefined);
  app.emit('project');
  app.emit('tabs');
}

/** Plans du projet ouverts dans des onglets (verrouillés par moi). */
export const myPlanTabs = (app: AppHost) => app.docs.filter((t) => t.plan && !t.plan.readOnly);

export function planOfTab(app: AppHost, tab: DocTab): ProjectNode | null {
  return tab.plan && app.project ? app.project.planNode(tab.plan.id) : null;
}

/** Fonds de plan liés à d'autres plans du projet, plus anciens que ces plans (voir commands/project). */
export async function checkLinkedUnderlays(app: AppHost, tab: DocTab): Promise<void> {
  const { outdatedLinks } = await import('../commands/project');
  const list = await outdatedLinks(app, tab).catch(() => []);
  if (!list.length) return;
  app.ui.toast(`Fond de plan lié modifié depuis : ${list.map((d) => `« ${d.name} »`).join(', ')}. Tapez PROJETMAJFDP pour le mettre à jour.`, 'info');
}
