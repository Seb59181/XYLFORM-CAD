/**
 * Commandes des projets partagés : barre Projet, créer / ouvrir / fermer un projet, sauvegarder le
 * projet en un seul fichier (.xprojet) et le restaurer, sortir / rentrer le projet, fonds de plan
 * liés entre plans du projet, options (nom affiché, rechargement, sauvegardes automatiques).
 */
import type { CommandContext, CommandDefinition } from '../../core/commands';
import type { UnderlayDef } from '../../core/document/Document';
import { boundsOf, uniqueUnderlayName } from '../../core/entities/underlay';
import { ARCHIVE_EXT, DEFAULT_TEMPLATE, allPlans, findByPath, nameProblem, templateOf, treeText, type TemplateFolder } from '../../core/project/model';
import { lockText } from '../../core/project/locks';
import { desktop } from '../../io/desktop';
import { saveFile } from '../../io/fileAccess';
import { readPlanContent } from '../../io/project';
import type { AppHost, DocTab } from '../AppHost';
import { closeProject, createProject, openPlan, openProject, projectFs } from '../project/controller';
import { readArchive, restoreArchive } from '../project/session';
import { cmd, getString } from './helpers';
import { newUnderlayId, placeUnderlayDef } from './underlays';

const needProject = (app: AppHost) => {
  if (!app.project) throw new Error('Aucun projet ouvert : PROJETOUVRIR ou PROJETNOUVEAU.');
  return app.project;
};

/** Dossier choisi (version bureau), ou dossier « Projets » en mémoire (navigateur). */
async function chooseFolder(app: AppHost, title: string): Promise<string | null> {
  if (desktop?.pickFolder) return desktop.pickFolder({ title });
  if (desktop) throw new Error('Cette version de Xylform CAD ne sait pas encore choisir un dossier : mettez-la à jour.');
  app.log('Version navigateur : le projet reste dans ce navigateur, pour une seule personne. Pensez à PROJETSAUVER (sauvegarde en un fichier).');
  return 'Projets';
}

async function askName(app: AppHost, title: string, initial = ''): Promise<string | null> {
  for (;;) {
    const name = await app.ui.prompt(title, initial, 'Nom du projet');
    if (name === null) return null;
    const bad = nameProblem(name);
    if (!bad) return name.trim();
    app.ui.toast(bad, 'error');
    initial = name;
  }
}

// ---------------------------------------------------------------------------

const projectBar = cmd('PROJECTBAR', 'PROJET', ['PROJECT', 'BARREPROJET'], 'Affiche ou masque la barre Projet à gauche (arborescence du projet partagé)', async (ctx, app) => {
  app.set('projectBar', !app.settings.projectBar);
  ctx.print(app.settings.projectBar ? 'Barre Projet affichée.' : 'Barre Projet masquée (PROJET pour la réafficher).');
}, { transparent: true });

const newProject = cmd('PROJECTNEW', 'PROJETNOUVEAU', ['PRNOUVEAU'], 'Crée un projet partagé dans un dossier (réseau ou NAS) : Plans Archi, Plan Elec, Plan CVC…', async (ctx, app) => {
  let name = await askName(app, 'Nouveau projet');
  if (!name) return;
  const options = [
    { value: 'default', label: 'Plans Archi (fdp 1, fdp 2), Plan Elec (Elec1, Elec2), Plan CVC (CVC1, CVC2)' },
    ...(app.project ? [{ value: 'current', label: `Mêmes dossiers et plans que « ${app.project.name} »` }] : []),
    { value: 'empty', label: 'Projet vide' },
  ];
  const f = await app.ui.form({ title: `Nouveau projet « ${name} »`, intro: 'Arborescence de départ (modifiable ensuite dans la barre Projet).', fields: [{ key: 'tpl', label: 'Modèle', type: 'select', value: 'default', options }], ok: 'Choisir le dossier…' });
  if (!f) return;
  const template: TemplateFolder[] = f.tpl === 'empty' ? [] : f.tpl === 'current' && app.project ? templateOf(app.project.data) : DEFAULT_TEMPLATE;
  const parent = await chooseFolder(app, `Dossier où créer le projet « ${name} » (partage réseau pour travailler à plusieurs)`);
  if (!parent) return;
  name = name.trim();
  const s = await createProject(app, parent, name, template);
  ctx.print(`Projet « ${s.name} » créé dans ${s.dir}.`);
  ctx.print(treeText(s.data));
  app.ui.toast(`Projet « ${s.name} » créé`, 'success');
});

const openProj = cmd('PROJECTOPEN', 'PROJETOUVRIR', ['PROUVRIR'], 'Ouvre un projet partagé (dossier qui contient projet.json) ; plusieurs personnes peuvent l’ouvrir en même temps', async (ctx, app) => {
  const dir = await chooseFolder(app, 'Dossier du projet à ouvrir');
  if (!dir) return;
  const s = await openProject(app, dir);
  ctx.print(`Projet « ${s.name} » ouvert (${allPlans(s.data).length} plan(s))${s.presence.length ? `, aussi ouvert par ${s.presence.map((p) => p.user).join(', ')}` : ''}.`);
});

const closeProj = cmd('PROJECTCLOSE', 'PROJETFERMER', ['PRFERMER'], 'Ferme le projet partagé et ses plans ouverts (les verrous sont rendus)', async (ctx, app) => {
  if (!app.project) return ctx.print('Aucun projet ouvert.');
  const name = app.project.name;
  if (await closeProject(app)) ctx.print(`Projet « ${name} » fermé.`);
});

/** Plans du projet ouverts et modifiés mais pas encore enregistrés (pas dans la sauvegarde). */
const unsavedPlanTabs = (app: AppHost) => app.docs.filter((t) => t.plan && !t.plan.readOnly && t.doc.dirty && t.doc.size > 0);

const saveProj = cmd('PROJECTSAVE', 'PROJETSAUVER', ['PRSAUVER', 'PROJETSAUVEGARDER'], 'Sauvegarde tout le projet (arborescence et plans) dans un seul fichier .xprojet', async (ctx, app) => {
  const s = needProject(app);
  const unsaved = unsavedPlanTabs(app);
  if (unsaved.length) {
    const c = await app.ui.choose(`${unsaved.length} plan(s) ouvert(s) ont des modifications non enregistrées : ${unsaved.map((t) => `« ${t.doc.fileName.replace(/\.xcad$/i, '')} »`).join(', ')}.`, 'Sauvegarder le projet', ['Enregistrer ces plans d’abord', 'Sauvegarder sans eux', 'Annuler']);
    if (c === 2) return;
    if (c === 0) {
      const start = app.tab;
      const { savePlanTab } = await import('../project/controller');
      for (const t of unsaved) {
        app.activate(t);
        if (!(await savePlanTab(app, (m) => ctx.print(m)))) return;
      }
      if (app.docs.includes(start)) app.activate(start);
    }
  }
  const busy = app.ui.busy(`Sauvegarde du projet « ${s.name} »…`);
  let r;
  try {
    r = await s.archive();
  } catch (e) {
    busy('error');
    throw e;
  }
  busy('ok');
  const t = await saveFile(r.bytes, { name: s.archiveName(), mime: 'application/zip', description: 'Sauvegarde de projet Xylform CAD', extensions: [ARCHIVE_EXT] });
  if (!t) return ctx.print('Sauvegarde annulée.');
  const locked = allPlans(s.data).map((x) => s.lockedByOther(x.node.id)).filter(Boolean).length;
  ctx.print(`Projet sauvegardé dans ${t.name} : ${r.plans} plan(s)${r.missing.length ? `, ${r.missing.length} plan(s) jamais enregistré(s) (vides)` : ''}.`);
  if (locked) ctx.print(`${locked} plan(s) ouverts par d’autres : leur dernière version enregistrée est dans la sauvegarde.`);
  app.ui.toast(`Projet sauvegardé : ${t.name}`, 'success');
});

const restoreProj = cmd('PROJECTRESTORE', 'PROJETRESTAURER', ['PRRESTAURER'], 'Restaure une sauvegarde de projet (.xprojet) dans un nouveau dossier et l’ouvre', async (ctx, app) => {
  const file = await app.ui.openFile(ARCHIVE_EXT);
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { data, date } = readArchive(bytes);
  ctx.print(`Sauvegarde de « ${data.name} »${date ? ` du ${new Date(date).toLocaleString('fr-FR')}` : ''} : ${allPlans(data).length} plan(s).`);
  const name = await askName(app, 'Nom du projet restauré', data.name);
  if (!name) return;
  const parent = await chooseFolder(app, `Dossier où restaurer « ${name} »`);
  if (!parent) return;
  const dir = await restoreArchive(projectFs(), parent, bytes, name);
  const s = await openProject(app, dir);
  ctx.print(`Projet restauré dans ${s.dir}.`);
  app.ui.toast(`Projet « ${s.name} » restauré`, 'success');
});

const checkOut = cmd('PROJECTCHECKOUT', 'PROJETSORTIR', ['PRSORTIR'], 'Sort le projet pour travailler hors du bureau : sauvegarde à emporter, plans en lecture seule pour les autres jusqu’au retour', async (ctx, app) => {
  const s = needProject(app);
  if (s.local) return ctx.print('Ce projet n’est pas partagé : rien à sortir.');
  const ok = await app.ui.confirm(`Sortir le projet « ${s.name} » ?\n\nTant qu’il n’est pas rentré (PROJETRENTRER), les autres postes ne peuvent plus modifier aucun plan. Vous emportez une sauvegarde .xprojet, à rapporter au retour.`, 'Sortir le projet', { ok: 'Sortir le projet', cancel: 'Annuler' });
  if (!ok) return;
  const r = await s.checkOut();
  if ('holder' in r) return ctx.print(`Impossible : ${r.holder.checkout ? 'le projet est déjà sorti par ' : 'un plan est ouvert par '}${lockText(r.holder)}.`);
  const t = await saveFile(r.bytes, { name: s.archiveName().replace(ARCHIVE_EXT, ` (sorti)${ARCHIVE_EXT}`), mime: 'application/zip', description: 'Sauvegarde de projet Xylform CAD', extensions: [ARCHIVE_EXT] });
  ctx.print(t ? `Projet sorti : emportez ${t.name}. Au retour : PROJETRENTRER avec la sauvegarde modifiée.` : 'Projet sorti, mais la sauvegarde n’a pas été enregistrée : relancez PROJETSAUVER.');
  app.emit('project');
});

const checkIn = cmd('PROJECTCHECKIN', 'PROJETRENTRER', ['PRRENTRER'], 'Rentre le projet sorti : les plans de la sauvegarde rapportée remplacent ceux du bureau (anciens dans la corbeille)', async (ctx, app) => {
  const s = needProject(app);
  const file = await app.ui.openFile(ARCHIVE_EXT);
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { data } = readArchive(bytes);
  const ok = await app.ui.confirm(`Rentrer « ${data.name} » : ${allPlans(data).length} plan(s) de la sauvegarde remplacent ceux du dossier du projet (les anciens vont dans la corbeille du projet).`, 'Rentrer le projet', { ok: 'Rentrer le projet', cancel: 'Annuler' });
  if (!ok) return;
  // plans ouverts ici : fermés d'abord (ils vont changer)
  const { closeTab } = await import('./files');
  for (const t of app.docs.filter((d) => d.plan)) if (!(await closeTab(app, t))) return;
  const n = await s.checkIn(bytes);
  ctx.print(`Projet rentré : ${n} plan(s) mis à jour. Les autres postes peuvent de nouveau modifier les plans.`);
  app.ui.toast('Projet rentré', 'success');
  app.emit('project');
});

const options = cmd('PROJECTOPTIONS', 'PROJETOPTIONS', ['PROPTIONS'], 'Options des projets partagés : nom affiché sur les verrous, rechargement des plans en lecture seule, sauvegardes automatiques', async (ctx, app) => {
  const f = await app.ui.form({
    title: 'Options des projets partagés',
    fields: [
      { key: 'user', label: 'Nom affiché aux autres', type: 'text', value: app.settings.projectUser ?? '', hint: 'Vide : nom de session Windows. Pris en compte à la prochaine ouverture du projet.' },
      { key: 'reload', label: 'Recharger tout seul un plan en lecture seule quand son propriétaire l’enregistre', type: 'checkbox', value: !!app.settings.projectAutoReload },
      { key: 'backups', label: 'Sauvegardes automatiques gardées (une par jour, 0 = aucune)', type: 'number', value: app.settings.projectBackups ?? 10, min: 0, max: 60, step: 1 },
    ],
  });
  if (!f) return;
  app.set('projectUser', String(f.user ?? '').trim());
  app.set('projectAutoReload', !!f.reload);
  app.set('projectBackups', Math.max(0, Math.min(60, Math.round(Number(f.backups) || 0))));
  ctx.print('Options des projets enregistrées.');
});

// --- Fonds de plan liés -------------------------------------------------------------

/** Définition de fond de plan liée au plan `id` du projet (contenu 2D relu dans le projet). */
async function linkedDef(app: AppHost, planId: string, base?: UnderlayDef): Promise<{ def: UnderlayDef; skipped: number }> {
  const s = needProject(app);
  const node = s.planNode(planId);
  if (!node) throw new Error('Plan introuvable dans le projet.');
  const bytes = await s.readPlan(planId);
  if (!bytes) throw new Error(`« ${node.name} » n’a encore jamais été enregistré : rien à attacher.`);
  const content = readPlanContent(bytes);
  if (!content.entities.length) throw new Error(`« ${node.name} » ne contient aucun dessin 2D à afficher.`);
  const mtime = await s.planMtime(planId);
  const def: UnderlayDef = {
    ...(base ?? {
      id: newUnderlayId(app),
      name: uniqueUnderlayName(node.name, Object.values(app.doc.underlays).map((u) => u.name)),
      fade: 50,
      monochrome: false,
    }),
    kind: 'plan',
    fileName: `${node.name}.xcad`,
    path: s.planPath(planId),
    loaded: true,
    loadedAt: Date.now(),
    entities: content.entities,
    layers: base?.layers ? content.layers.map((l) => ({ ...l, visible: base.layers!.find((o) => o.name === l.name)?.visible ?? l.visible })) : content.layers,
    bounds: boundsOf(content.entities),
    ...(content.units ? { units: content.units } : {}),
    projectPlan: { id: planId, mtime },
  };
  return { def, skipped: content.skipped };
}

/** Attache un plan du projet comme fond de plan lié du dessin actif. */
export async function attachPlanUnderlay(ctx: CommandContext, app: AppHost, planId: string): Promise<void> {
  const s = needProject(app);
  if (app.tab.plan?.id === planId) throw new Error('Un plan ne peut pas être son propre fond de plan.');
  const { def, skipped } = await linkedDef(app, planId);
  if (skipped) ctx.print(`${skipped} objet(s) non repris (solides 3D, images).`);
  await placeUnderlayDef(ctx, app, def);
  ctx.print(`Lié au plan « ${s.label(planId)} » : quand il change, PROJETMAJFDP met ce fond de plan à jour.`);
}

const attachPlan = cmd('PROJECTXREF', 'PROJETFDP', ['PRFDP', 'PROJETLIER'], 'Attache un autre plan du projet comme fond de plan lié (mis à jour quand ce plan change)', async (ctx, app) => {
  const s = needProject(app);
  const plans = allPlans(s.data).filter((x) => x.node.id !== app.tab.plan?.id);
  if (!plans.length) return ctx.print('Aucun autre plan dans le projet.');
  ctx.print(`Plans : ${plans.map((x) => [...x.path, x.node.name].join(' / ')).join(' ; ')}`);
  const text = await getString(ctx, 'Plan à attacher (chemin, ex. Plans Archi/fdp 1)', plans[0] ? [...plans[0].path, plans[0].node.name].join('/') : undefined);
  if (!text) return;
  const node = findByPath(s.data, text);
  if (!node || node.kind !== 'plan') throw new Error(`Plan « ${text} » introuvable dans le projet.`);
  await attachPlanUnderlay(ctx, app, node.id);
});

/** Fonds de plan liés dont le plan source a été enregistré depuis. */
export async function outdatedLinks(app: AppHost, tab: DocTab = app.tab): Promise<UnderlayDef[]> {
  const s = app.project;
  if (!s) return [];
  await s.refresh().catch(() => undefined);
  return Object.values(tab.doc.underlays).filter((d) => {
    if (!d.projectPlan) return false;
    const m = s.planMtimes.get(d.projectPlan.id) ?? 0;
    return m > d.projectPlan.mtime;
  });
}

/** Recharge les fonds de plan liés (tous les liens dépassés, ou ceux donnés). */
export async function refreshLinkedUnderlays(app: AppHost, ids?: string[]): Promise<number> {
  const s = needProject(app);
  if (app.doc.readOnly) throw new Error('Plan en lecture seule : ses fonds de plan seront à jour quand son propriétaire les aura rechargés.');
  const list = ids ? ids.map((id) => app.doc.underlays[id]).filter((d): d is UnderlayDef => !!d?.projectPlan) : await outdatedLinks(app);
  let n = 0;
  for (const d of list) {
    if (!s.planNode(d.projectPlan!.id)) {
      app.log(`Fond de plan « ${d.name} » : son plan a été supprimé du projet (contenu gardé tel quel).`);
      continue;
    }
    const { def } = await linkedDef(app, d.projectPlan!.id, d);
    app.doc.setUnderlayDef(def, `Mettre à jour ${d.name}`);
    n++;
  }
  return n;
}

const refreshLinks = cmd('PROJECTXREFUPDATE', 'PROJETMAJFDP', ['PRMAJFDP'], 'Met à jour les fonds de plan liés à des plans du projet qui ont changé', async (ctx, app) => {
  needProject(app);
  const n = await refreshLinkedUnderlays(app);
  ctx.print(n ? `${n} fond(s) de plan lié(s) mis à jour.` : 'Les fonds de plan liés sont à jour.');
});

const projectInfo = cmd('PROJECTINFO', 'PROJETINFO', ['PRINFO'], 'Arborescence du projet, plans verrouillés et personnes connectées', async (ctx, app) => {
  const s = needProject(app);
  await s.refresh();
  ctx.print(
    treeText(s.data, (n) => {
      if (n.kind !== 'plan') return '';
      const other = s.lockedByOther(n.id);
      return other ? `  🔒 ${lockText(other)}` : s.mine.has(n.id) ? '  ✎ moi' : '';
    }),
  );
  ctx.print(s.presence.length ? `Aussi ouvert par : ${s.presence.map((p) => `${p.user}${p.host ? ` (${p.host})` : ''}`).join(', ')}.` : 'Personne d’autre n’a le projet ouvert.');
  if (s.checkout) ctx.print(`Projet sorti par ${lockText(s.checkout)}.`);
});

const openPlanCmd = cmd('PROJECTPLAN', 'PROJETPLAN', ['PRPLAN'], 'Ouvre un plan du projet par son chemin (ex. Plan Elec/Elec1) : verrouillé pour vous, ou en lecture seule s’il est pris', async (ctx, app) => {
  const s = needProject(app);
  const text = await getString(ctx, 'Plan à ouvrir (chemin, ex. Plan Elec/Elec1)');
  if (!text) return;
  const node = findByPath(s.data, text);
  if (!node || node.kind !== 'plan') throw new Error(`Plan « ${text} » introuvable dans le projet.`);
  // la commande se termine avant l'ouverture (qui lance sa propre commande dans l'onglet)
  setTimeout(() => void openPlan(app, node.id).catch((e: Error) => app.ui.toast(e.message, 'error')), 0);
});

export const projectCommands: CommandDefinition[] = [projectBar, newProject, openProj, closeProj, saveProj, restoreProj, checkOut, checkIn, options, attachPlan, refreshLinks, projectInfo, openPlanCmd];

