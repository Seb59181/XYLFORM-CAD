/**
 * Actions de la barre Projet sur l'arborescence (nouveau dossier, nouveau plan, renommer, ranger,
 * dupliquer, supprimer, importer des fichiers comme plans). Chaque action relit l'arborescence
 * sous verrou court : deux personnes peuvent ranger le projet en même temps.
 */
import { addFolder, addPlan, locate, moveNode, plansUnder, renameNode, type ProjectNode } from '../../core/project/model';
import { lockText } from '../../core/project/locks';
import { extension } from '../../io/fileAccess';
import type { AppHost } from '../AppHost';
import { openPlan, savePlanTab } from './controller';

const need = (app: AppHost) => {
  if (!app.project) throw new Error('Aucun projet ouvert.');
  return app.project;
};

const done = (app: AppHost) => {
  app.emit('project');
  app.emit('tabs');
};

export async function newFolder(app: AppHost, parentId: string | null, name = 'Nouveau dossier'): Promise<ProjectNode | undefined> {
  const s = need(app);
  const node = await s.mutate((p) => {
    const r = addFolder(p, parentId, name);
    return { project: r.project, result: r.node };
  });
  done(app);
  return node;
}

export async function newPlan(app: AppHost, parentId: string | null, name = 'Nouveau plan'): Promise<ProjectNode | undefined> {
  const s = need(app);
  const node = await s.mutate((p) => {
    const r = addPlan(p, parentId, name);
    return { project: r.project, result: r.node };
  });
  done(app);
  return node;
}

export async function renameItem(app: AppHost, id: string, name: string): Promise<void> {
  const s = need(app);
  await s.mutate((p) => renameNode(p, id, name));
  // plan ouvert ici : le nom de l'onglet suit
  const n = s.planNode(id);
  for (const t of app.docs) if (t.plan?.id === id && n) t.doc.fileName = `${n.name}.xcad`;
  done(app);
}

export async function moveItem(app: AppHost, id: string, parentId: string | null, index?: number): Promise<void> {
  const s = need(app);
  await s.mutate((p) => moveNode(p, id, parentId, index));
  done(app);
}

/** Supprime un dossier ou un plan (corbeille du projet) ; ses plans ouverts ici sont fermés d'abord. */
export async function removeItem(app: AppHost, id: string): Promise<boolean> {
  const s = need(app);
  const l = locate(s.data, id);
  if (!l) return false;
  await s.refresh();
  const busy = s.lockedUnder(id);
  if (busy.length) {
    app.ui.toast(`« ${busy[0]!.node.name} » est ouvert par ${lockText(busy[0]!.holder)} : suppression impossible.`, 'error');
    return false;
  }
  const plans = plansUnder(s.data, id);
  const what = l.node.kind === 'folder' ? `le dossier « ${l.node.name} »${plans.length ? ` et ses ${plans.length} plan(s)` : ''}` : `le plan « ${l.node.name} »`;
  if (!(await app.ui.confirm(`Supprimer ${what} ?\n\nLes plans vont dans la corbeille du projet (dossier « corbeille »), d’où ils peuvent être récupérés.`, 'Supprimer', { ok: 'Supprimer', cancel: 'Annuler' }, { destructive: true }))) return false;
  const { closeTab } = await import('../commands/files');
  const ids = new Set(plans.map((n) => n.id));
  for (const t of app.docs.filter((d) => d.plan && ids.has(d.plan.id))) if (!(await closeTab(app, t))) return false;
  await s.removeToTrash(id);
  done(app);
  return true;
}

/** Copie d'un plan enregistré, à côté de l'original. */
export async function duplicatePlan(app: AppHost, id: string): Promise<ProjectNode | undefined> {
  const s = need(app);
  const l = locate(s.data, id);
  if (!l || l.node.kind !== 'plan') return undefined;
  const bytes = await s.readPlan(id);
  const node = await s.mutate((p) => {
    const r = addPlan(p, l.parent?.id ?? null, `${l.node.name} (copie)`);
    return { project: r.project, result: r.node };
  });
  if (node && bytes) await s.writeNewPlan(node.id, bytes);
  done(app);
  return node;
}

/** Formats acceptés pour devenir un plan du projet. */
export const PLAN_IMPORT = /\.(xcad|dwg|dxf|pdf|png|jpe?g)$/i;

/**
 * Fichiers déposés dans un dossier (ou choisis) : chacun devient un plan. Un .xcad est copié tel
 * quel ; un DWG/DXF est importé, un PDF ou une image attaché comme fond de plan, puis le plan est
 * enregistré dans le projet.
 */
export async function importAsPlans(app: AppHost, parentId: string | null, files: File[]): Promise<number> {
  const s = need(app);
  let n = 0;
  for (const file of files) {
    if (!PLAN_IMPORT.test(file.name)) {
      app.ui.toast(`« ${file.name} » : format non pris en charge pour un plan (DWG, DXF, PDF, image, .xcad).`, 'error');
      continue;
    }
    const name = file.name.replace(/\.[^.]+$/, '');
    const node = await s.mutate((p) => {
      const r = addPlan(p, parentId, name);
      return { project: r.project, result: r.node };
    });
    if (!node) continue;
    if (extension(file.name) === 'xcad') {
      await s.writeNewPlan(node.id, new Uint8Array(await file.arrayBuffer()));
      n++;
      continue;
    }
    const tab = await openPlan(app, node.id, { quiet: true });
    if (!tab || tab.plan?.readOnly) continue;
    const { openDroppedFile } = await import('../commands/files');
    await openDroppedFile(app, file);
    if (app.tab === tab && tab.doc.size > 0) {
      await savePlanTab(app, (m) => app.log(m));
      n++;
    }
  }
  done(app);
  return n;
}
