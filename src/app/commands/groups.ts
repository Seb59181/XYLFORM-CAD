/**
 * Groupes nommés : GROUPE (créer, ajouter, retirer, renommer, sélectionnable, liste),
 * DEGROUPER, SELGROUPE (sélection par groupe active ou non, Ctrl+Maj+A).
 */
import type { NamedGroup } from '../../core/document/Document';
import type { AppHost } from '../AppHost';
import { cmd, getKeyword, getString, kw, selectObjects } from './helpers';

const fold = (s: string) => s.trim().toLocaleLowerCase('fr');

function live(app: AppHost): NamedGroup[] {
  return app.doc.groups.map((g) => ({ ...g, handles: g.handles.filter((h) => !!app.doc.get(h)) })).filter((g) => g.handles.length);
}

function freeName(app: AppHost): string {
  let i = 1;
  while (app.doc.groups.some((g) => fold(g.name) === fold(`Groupe${i}`))) i++;
  return `Groupe${i}`;
}

async function askGroup(ctx: Parameters<Parameters<typeof cmd>[4]>[0], app: AppHost, message: string): Promise<NamedGroup | null> {
  const gs = live(app);
  if (!gs.length) {
    ctx.print('Aucun groupe dans ce dessin.');
    return null;
  }
  const name = await getString(ctx, `${message} (${gs.map((g) => g.name).join(', ')})`, gs[0]!.name);
  const g = name ? gs.find((x) => fold(x.name) === fold(name)) : undefined;
  if (!g) ctx.print(`Groupe « ${name ?? ''} » introuvable.`);
  return g ?? null;
}

/** Crée un groupe (utilisé aussi par les tests et le menu contextuel). */
export function createGroup(app: AppHost, name: string, handles: string[], description?: string): NamedGroup | string {
  const n = name.trim();
  if (!n) return 'Nom vide.';
  if (app.doc.groups.some((g) => fold(g.name) === fold(n))) return `Le groupe « ${n} » existe déjà.`;
  const hs = handles.filter((h) => !!app.doc.get(h));
  if (!hs.length) return 'Aucun objet.';
  const g: NamedGroup = { name: n, handles: hs, selectable: true, ...(description ? { description } : {}) };
  app.doc.setGroups([...live(app), g], `Groupe ${n}`);
  return g;
}

const group = cmd('GROUP', 'GROUPE', ['GRP', 'GROUPER'], 'Groupes nommés : un clic sur un membre sélectionne tout le groupe ; ajouter, retirer, renommer, rendre (non) sélectionnable, liste', async (ctx, app) => {
  const k = await getKeyword(ctx, 'Groupe', [
    kw('Create', 'Créer', 'C', 'Nouveau groupe avec les objets choisis'),
    kw('Add', 'Ajouter', 'A', 'Ajoute des objets à un groupe'),
    kw('Remove', 'Retirer', 'R', 'Retire des objets d’un groupe'),
    kw('Rename', 'Renommer', 'RE'),
    kw('Selectable', 'Sélectionnable', 'S', 'Un clic sélectionne tout le groupe, ou un seul objet'),
    kw('List', 'Liste', 'L'),
  ], 'Create');
  if (k === 'List') {
    const gs = live(app);
    if (!gs.length) ctx.print('Aucun groupe dans ce dessin.');
    for (const g of gs) ctx.print(`${g.name} : ${g.handles.length} objet(s)${g.selectable ? '' : ', non sélectionnable'}${g.description ? ` — ${g.description}` : ''}`);
    ctx.print(`Sélection par groupe : ${app.doc.groupSelect ? 'active' : 'inactive'} (SELGROUPE ou Ctrl+Maj+A).`);
    return;
  }
  if (k === 'Create') {
    const hs = await selectObjects(ctx, 'Objets du nouveau groupe');
    if (!hs.length) return;
    const name = await getString(ctx, 'Nom du groupe', freeName(app));
    if (name === null) return;
    const desc = await getString(ctx, 'Description (facultative)', '');
    const r = createGroup(app, name || freeName(app), hs, desc || undefined);
    ctx.print(typeof r === 'string' ? r : `Groupe « ${r.name} » : ${r.handles.length} objet(s).`);
    return;
  }
  const g = await askGroup(ctx, app, k === 'Rename' ? 'Groupe à renommer' : 'Nom du groupe');
  if (!g) return;
  const others = live(app).filter((x) => x.name !== g.name);
  if (k === 'Rename') {
    const n = (await getString(ctx, 'Nouveau nom', g.name))?.trim();
    if (!n || n === g.name) return;
    if (others.some((x) => fold(x.name) === fold(n))) return ctx.print(`Le groupe « ${n} » existe déjà.`);
    app.doc.setGroups([...others, { ...g, name: n }], 'Renommer le groupe');
    ctx.print(`Groupe renommé « ${n} ».`);
  } else if (k === 'Selectable') {
    app.doc.setGroups([...others, { ...g, selectable: !g.selectable }], 'Groupe sélectionnable');
    ctx.print(`Groupe « ${g.name} » ${g.selectable ? 'non sélectionnable : ses objets se choisissent un par un' : 'sélectionnable'}.`);
  } else {
    app.doc.groupSelect = false; // choisir des objets un par un
    let hs: string[];
    try {
      hs = await selectObjects(ctx, k === 'Add' ? 'Objets à ajouter' : 'Objets à retirer');
    } finally {
      app.doc.groupSelect = true;
    }
    if (!hs.length) return;
    const handles = k === 'Add' ? [...g.handles, ...hs] : g.handles.filter((h) => !hs.includes(h));
    app.doc.setGroups(handles.length ? [...others, { ...g, handles }] : others, k === 'Add' ? 'Ajouter au groupe' : 'Retirer du groupe');
    ctx.print(handles.length ? `Groupe « ${g.name} » : ${new Set(handles).size} objet(s).` : `Groupe « ${g.name} » vide : supprimé.`);
  }
});

const ungroup = cmd('UNGROUP', 'DEGROUPER', ['DEGROUPE', 'DISSOCIER'], 'Supprime les groupes des objets choisis (les objets restent)', async (ctx, app) => {
  const hs = await selectObjects(ctx, 'Choisissez un objet du groupe');
  if (!hs.length) return;
  const gone = live(app).filter((g) => g.handles.some((h) => hs.includes(h)));
  if (!gone.length) return ctx.print('Ces objets ne font partie d’aucun groupe.');
  app.doc.setGroups(live(app).filter((g) => !gone.some((x) => x.name === g.name)), 'Dégrouper');
  ctx.print(`Groupe(s) supprimé(s) : ${gone.map((g) => g.name).join(', ')}.`);
});

const pickStyle = cmd('PICKSTYLE', 'SELGROUPE', ['SELECTIONGROUPE'], 'Active ou désactive la sélection par groupe (Ctrl+Maj+A)', async (ctx, app) => {
  app.doc.groupSelect = !app.doc.groupSelect;
  ctx.print(`Sélection par groupe ${app.doc.groupSelect ? 'active' : 'inactive : les objets se choisissent un par un'}.`);
});

export const groupCommands = [group, ungroup, pickStyle];
