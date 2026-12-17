/**
 * Outils communs aux commandes : saisies typées, sélection (PICKFIRST), mots-clés.
 */
import { ask, CommandCancelled, type CommandContext, type CommandDefinition, type EntityPick, type Keyword, type PickMode, type PromptSpec, type Vec3 } from '../../core/commands';
import type { Entity } from '../../core/document/Document';
import { curvePoints } from '../../core/entities/geometry';
import type { AppHost } from '../AppHost';

export const host = (ctx: CommandContext): AppHost => ctx.document as AppHost;

export const kw = (global: string, local: string, alias?: string, description?: string): Keyword => ({ global, local, alias, description });

export function cmd(name: string, localName: string, aliases: string[], description: string, run: (ctx: CommandContext, app: AppHost) => Promise<void>, extra: Partial<CommandDefinition> = {}): CommandDefinition {
  return { name, localName, aliases, description, run: (ctx) => run(ctx, host(ctx)), ...extra };
}

type Opt = Partial<Omit<PromptSpec, 'kind' | 'message'>>;

/** Point obligatoire (ou mot-clé si `keywords`). */
export async function getPoint(ctx: CommandContext, message: string, opts: Opt = {}): Promise<Vec3> {
  const r = await ask(ctx, { kind: 'point', message, ...opts });
  if (r.kind !== 'point') throw new CommandCancelled();
  return r.value;
}

export async function getPointOrKeyword(ctx: CommandContext, message: string, opts: Opt = {}): Promise<{ point?: Vec3; keyword?: string; none?: boolean }> {
  const r = await ask(ctx, { kind: 'point', message, ...opts });
  if (r.kind === 'point') return { point: r.value };
  if (r.kind === 'keyword') return { keyword: r.value };
  if (r.kind === 'number' && opts.basePoint) return { point: opts.basePoint };
  return { none: true };
}

export async function getDistance(ctx: CommandContext, message: string, opts: Opt = {}): Promise<number | string> {
  const r = await ask(ctx, { kind: 'distance', message, ...opts });
  if (r.kind === 'number') return r.value;
  if (r.kind === 'keyword') return r.value;
  throw new CommandCancelled();
}

export async function getNumber(ctx: CommandContext, message: string, opts: Opt & { integer?: boolean } = {}): Promise<number | string> {
  const { integer, ...rest } = opts;
  const r = await ask(ctx, { kind: integer ? 'integer' : 'real', message, ...rest });
  if (r.kind === 'number') return r.value;
  if (r.kind === 'keyword') return r.value;
  throw new CommandCancelled();
}

/** Angle en radians. */
export async function getAngle(ctx: CommandContext, message: string, opts: Opt = {}): Promise<number | string> {
  const r = await ask(ctx, { kind: 'angle', message, allowNegative: true, ...opts });
  if (r.kind === 'number') return r.value;
  if (r.kind === 'keyword') return r.value;
  throw new CommandCancelled();
}

export async function getKeyword(ctx: CommandContext, message: string, keywords: Keyword[], defaultValue?: string): Promise<string> {
  const r = await ask(ctx, { kind: 'keyword', message, keywords, defaultValue });
  if (r.kind === 'keyword') return r.value;
  throw new CommandCancelled();
}

export async function getString(ctx: CommandContext, message: string, defaultValue?: string): Promise<string | null> {
  const r = await ask(ctx, { kind: 'string', message, defaultValue, allowNone: true });
  if (r.kind === 'string') return r.value;
  return null;
}

const KW_ALL = kw('All', 'Tout', 'TO', 'Tous les objets visibles');
const KW_PREVIOUS = kw('Previous', 'Précédent', 'P', 'Reprend le dernier jeu de sélection');
const KW_LAST = kw('Last', 'Dernier', 'D', 'Choisit le dernier objet créé');

/** Dernier objet créé du dessin (le plus récent des objets sélectionnables, acceptés par le filtre). */
export function lastCreated(app: Pick<AppHost, 'doc'>, filter?: (h: string) => boolean): string | null {
  const all = app.doc.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const e = all[i]!;
    if (app.doc.isPickable(e) && (!filter || filter(e.handle))) return e.handle;
  }
  return null;
}

/** Dernier jeu de sélection validé, par dessin (option « Précédent » des invites de sélection). */
const lastSets = new WeakMap<object, string[]>();

/** Mémorise le jeu de sélection validé d'une commande (pour l'option « Précédent »). */
export function rememberSelection(app: Pick<AppHost, 'doc'>, hs: string[]): string[] {
  if (hs.length) lastSets.set(app.doc, [...hs]);
  return hs;
}

/** Objets du jeu de sélection précédent encore présents, sélectionnables et acceptés par le filtre. */
export function previousSelection(app: Pick<AppHost, 'doc'>, filter?: (h: string) => boolean): string[] {
  return (lastSets.get(app.doc) ?? []).filter((h) => {
    const e = app.doc.get(h);
    return !!e && app.doc.isPickable(e) && (!filter || filter(h));
  });
}

/**
 * Sélection d'objets : présélection (PICKFIRST) sinon prompt « Choisissez les objets »
 * (clics, fenêtre, capture), validé par Entrée. « P » (Précédent) ajoute le dernier jeu de
 * sélection validé, « D » (Dernier) le dernier objet créé, « TO » (Tout) prend tous les objets visibles.
 */
export async function selectObjects(ctx: CommandContext, message = 'Choisissez les objets', filter?: (e: Entity) => boolean, allowNone = false): Promise<string[]> {
  const app = host(ctx);
  const f = filter ? (h: string) => { const e = app.doc.get(h); return !!e && filter(e); } : undefined;
  const pre = app.takePreselection(f);
  if (pre.length) {
    ctx.print(`${pre.length} objet(s) présélectionné(s)`);
    return rememberSelection(app, pre);
  }
  app.selection.clear();
  for (;;) {
    const r = await ask(ctx, { kind: 'selection', message, keywords: [KW_ALL, KW_PREVIOUS, KW_LAST], filter: f, allowNone });
    if (r.kind === 'selection') return rememberSelection(app, r.value);
    if (r.kind === 'keyword' && r.value === 'All') {
      const all = app.doc.all().filter((e) => app.doc.isPickable(e) && (!filter || filter(e))).map((e) => e.handle);
      ctx.print(`${all.length} trouvé(s)`);
      return rememberSelection(app, all);
    }
    if (r.kind === 'keyword' && r.value === 'Previous') {
      const prev = previousSelection(app, f);
      if (!prev.length) ctx.print('Aucun jeu de sélection précédent (ou ses objets ont été supprimés).');
      else {
        const added = prev.filter((h) => !app.selection.has(h)).length;
        app.selection.add(prev);
        ctx.print(`${prev.length} trouvé(s)${added < prev.length ? ` (${prev.length - added} déjà choisi(s))` : ''}, ${app.selection.size} au total`);
      }
      continue;
    }
    if (r.kind === 'keyword' && r.value === 'Last') {
      const h = lastCreated(app, f);
      if (!h) ctx.print('Aucun objet à choisir.');
      else {
        const was = app.selection.has(h);
        app.selection.add([h]);
        ctx.print(`1 trouvé${was ? ' (déjà choisi)' : ''}, ${app.selection.size} au total`);
      }
      continue;
    }
    if (r.kind === 'none') return [];
  }
}

/** Désignation d'un objet unique (ou d'une arête / face de solide). */
export async function pickEntity(ctx: CommandContext, message: string, opts: { filter?: (e: Entity) => boolean; pickMode?: PickMode; keywords?: Keyword[]; allowNone?: boolean } = {}): Promise<EntityPick | string | null> {
  const app = host(ctx);
  const f = opts.filter ? (h: string) => { const e = app.doc.get(h); return !!e && opts.filter!(e); } : undefined;
  const r = await ask(ctx, { kind: 'entity', message, filter: f, pickMode: opts.pickMode, keywords: opts.keywords, allowNone: opts.allowNone });
  if (r.kind === 'entity') return r.value;
  if (r.kind === 'keyword') return r.value;
  if (r.kind === 'none') return null;
  throw new CommandCancelled();
}

export async function pickRequired(ctx: CommandContext, message: string, filter?: (e: Entity) => boolean, pickMode?: PickMode): Promise<{ e: Entity; pick: EntityPick }> {
  const app = host(ctx);
  for (;;) {
    const r = await pickEntity(ctx, message, { filter, pickMode });
    if (r && typeof r === 'object') {
      const e = app.doc.get(r.handle);
      if (e) return { e, pick: r };
    }
  }
}

export const is = (...types: Entity['type'][]) => (e: Entity) => types.includes(e.type);

export const isSolid = (e: Entity) => e.type === '3DSOLID' && e.display.solidCount > 0;
export const isSurface = (e: Entity) => e.type === '3DSOLID' && e.display.solidCount === 0;
export const isBody = (e: Entity) => e.type === '3DSOLID';

export const fmt = (v: number, p = 4) => {
  const s = v.toFixed(p);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
};

export const fmtPt = (p: Vec3) => `${fmt(p.x)},${fmt(p.y)},${fmt(p.z)}`;

export const DEG = Math.PI / 180;

/** Contours (polylignes) des entités, pour les aperçus de transformation. */
export function outlines(app: AppHost, handles: string[], budget = 40000): Vec3[][] {
  const out: Vec3[][] = [];
  let count = 0;
  for (const h of handles) {
    const e = app.doc.get(h);
    if (!e) continue;
    if (e.type === '3DSOLID') {
      const d = e.display;
      for (let i = 0; i + 1 < d.edgeOffsets.length && count < budget; i++) {
        const pts: Vec3[] = [];
        for (let k = d.edgeOffsets[i]!; k < d.edgeOffsets[i + 1]!; k++) pts.push({ x: d.edgePoints[3 * k]!, y: d.edgePoints[3 * k + 1]!, z: d.edgePoints[3 * k + 2]! });
        if (pts.length > 1) out.push(pts), (count += pts.length);
      }
    } else
      for (const pl of curvePoints(e)) {
        out.push(pl);
        count += pl.length;
      }
    if (count > budget) break;
  }
  return out;
}

/** Objets à exporter : sélection courante sinon tout le visible. */
export function exportSet(app: AppHost, accept: (e: Entity) => boolean): Entity[] {
  // les fonds de plan restent des références ; les lignes de construction ne sortent pas
  const filter = (e: Entity) => e.type !== 'UNDERLAY' && !(e.type === 'LINE' && e.guide) && accept(e);
  const pre = app.takePreselection().map((h) => app.doc.get(h)).filter((e): e is Entity => !!e && filter(e));
  return pre.length ? pre : app.visible().filter(filter);
}
