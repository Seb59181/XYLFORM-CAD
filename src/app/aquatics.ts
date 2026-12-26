/**
 * Composants techniques et bassins, côté application : propriétés et catégories, points de
 * raccordement, raccordement point sur point, assemblage automatique, tuyau entre deux points,
 * relations, vue éclatée, bassin et eau (volume, temps de renouvellement). Utilisé par les
 * commandes (commands/aquatics.ts).
 */
import type { CommandContext, Vec3 } from '../core/commands';
import {
  emptyComponent,
  explodeOffsets,
  incompatibility,
  mateMatrix,
  pathLength,
  pipeRoute,
  planAssembly,
  toLocal,
  turnover,
  usedPorts,
  withProps,
  worldPort,
  worldPorts,
  type ComponentInfo,
  type Port,
  type PortKind,
  type Relation,
  type WaterInfo,
  type WorldPort,
  type PoolShape,
  offsetPolygon,
} from '../core/components';
import type { Entity } from '../core/document/Document';
import { add, apply, dist, dot, IDENTITY, len, norm, scale, sub, translation, type Affine } from '../core/math/affine';
import type { SolidResult } from '../kernel/protocol';
import type { AppHost } from './AppHost';
import { insertPart, partById, partComponent, partMatrix, type PartAxis, type PartValues, defaultValues, buildPart } from './parts';
import { poolPartByType } from './poolParts';

export type Solid3D = Extract<Entity, { type: '3DSOLID' }>;

export const COMPONENT_LAYER = 'EQUIPEMENTS';
export const PIPE_LAYER = 'TUYAUX';
export const WATER_LAYER = 'EAU';
export const POOL_LAYER = 'BASSIN';

const solidOf = (app: AppHost, h: string): Solid3D | undefined => {
  const e = app.doc.get(h);
  return e?.type === '3DSOLID' ? e : undefined;
};

/** Solides portant un composant. */
export function componentSolids(app: AppHost): Solid3D[] {
  return app.doc.all().filter((e): e is Solid3D => e.type === '3DSOLID' && !!e.comp);
}

/** Handle du solide d'un composant : identifiant unique (XC-…), handle, ou nom de script ($nom). */
export function findComponent(app: AppHost, ref: string): Solid3D | undefined {
  const r = ref.trim();
  if (!r) return undefined;
  const byId = componentSolids(app).find((s) => s.comp!.id.toLowerCase() === r.toLowerCase());
  if (byId) return byId;
  const named = app.script.names.get(r.replace(/^\$/, '').toLowerCase());
  if (named?.length) return solidOf(app, named[0]!);
  return solidOf(app, r.toUpperCase());
}

/** Composant d'un solide (créé vide au besoin, non enregistré). */
export const compOrNew = (s: Solid3D): ComponentInfo => s.comp ?? emptyComponent();

/** Modifie le composant d'un solide (annulable). */
export function setComponent(app: AppHost, handle: string, patch: Partial<ComponentInfo>, label = 'Propriétés techniques'): ComponentInfo {
  const s = solidOf(app, handle);
  if (!s) throw new Error('Solide introuvable.');
  const comp = withProps(compOrNew(s), patch);
  app.doc.transaction(label, () => app.doc.replaceEntity(handle, { comp }));
  return comp;
}

/** Ajoute un point de raccordement (coordonnées du dessin) à un solide. */
export function addPort(app: AppHost, handle: string, at: Vec3, dir: Vec3, dn: number, kind: PortKind = 'eau', name?: string): Port {
  const s = solidOf(app, handle);
  if (!s) throw new Error('Solide introuvable.');
  if (!(dn > 0)) throw new Error('Le diamètre doit être positif.');
  if (len(dir) < 1e-9) throw new Error('Direction nulle.');
  const c = compOrNew(s);
  const ports = c.ports ?? [];
  let n = ports.length + 1;
  while (ports.some((p) => p.id === `P${n}`)) n++;
  const local = toLocal(c, at, norm(dir));
  const p: Port = { id: name?.trim() ? uniquePortId(ports, name.trim()) : `P${n}`, ...(name?.trim() ? { name: name.trim() } : {}), at: local.at, dir: local.dir, dn, kind };
  setComponent(app, handle, { ports: [...ports, p] }, 'Point de raccordement');
  return p;
}

function uniquePortId(ports: Port[], base: string): string {
  const id = base.toLowerCase().replace(/[^a-z0-9àâçéèêëîïôûùüÿñæœ_-]+/gi, '-').replace(/^-|-$/g, '') || 'P';
  let out = id, i = 2;
  while (ports.some((p) => p.id === out)) out = `${id}-${i++}`;
  return out;
}

/** Retire un point de raccordement (et les relations qui l'utilisaient). */
export function removePort(app: AppHost, handle: string, portId: string): void {
  const s = solidOf(app, handle);
  if (!s?.comp?.ports?.some((p) => p.id === portId)) throw new Error(`Point « ${portId} » introuvable.`);
  const id = s.comp.id;
  app.doc.transaction('Retirer le point de raccordement', () => {
    app.doc.replaceEntity(handle, { comp: withProps(s.comp!, { ports: s.comp!.ports!.filter((p) => p.id !== portId), links: s.comp!.links?.filter((l) => l.port !== portId) }) });
    for (const o of componentSolids(app)) {
      if (o.handle === handle || !o.comp!.links?.some((l) => l.to === id && l.toPort === portId)) continue;
      app.doc.replaceEntity(o.handle, { comp: withProps(o.comp!, { links: o.comp!.links!.filter((l) => !(l.to === id && l.toPort === portId)) }) });
    }
  });
}

/** Point d'un composant par identifiant ou nom ; à défaut le premier point libre. */
export function portOf(s: Solid3D, id?: string): WorldPort {
  const c = s.comp;
  if (!c?.ports?.length) throw new Error(`« ${s.name} » n’a pas de point de raccordement (POINTRACCORD pour en ajouter).`);
  if (id) {
    const p = worldPort(c, id);
    if (!p) throw new Error(`« ${s.name} » n’a pas de point « ${id} » (points : ${c.ports.map((x) => x.id).join(', ')}).`);
    return p;
  }
  const used = usedPorts(c);
  const free = worldPorts(c).filter((p) => !used.has(p.id) && p.kind !== 'rejet' && p.kind !== 'prise' && p.kind !== 'bulles');
  if (!free.length) throw new Error(`« ${s.name} » n’a plus de point libre.`);
  return free[0]!;
}

/** Point le plus proche d'une position (désignation à la souris). */
export function nearestPort(s: Solid3D, at: Vec3): WorldPort | undefined {
  let best: WorldPort | undefined;
  for (const p of worldPorts(s.comp ?? emptyComponent())) if (!best || dist(p.at, at) < dist(best.at, at)) best = p;
  return best;
}

/** Note une relation sur le composant `from` (et l'inverse pour un raccordement). */
function linkPatch(c: ComponentInfo, l: Relation): ComponentInfo {
  const links = (c.links ?? []).filter((x) => !(x.type === l.type && x.to === l.to && x.port === l.port && x.toPort === l.toPort));
  return withProps(c, { links: [...links, l] });
}

/**
 * Raccorde le point `mp` du composant `moving` au point `fp` du composant `fixed` : le
 * composant (avec son groupe) est déplacé, puis les deux points sont notés raccordés.
 * `force` : diamètres ou natures différents acceptés (avertissement).
 */
export async function connectPorts(app: AppHost, moving: string, mp: string | undefined, fixed: string, fp: string | undefined, opts: { gap?: number; roll?: number; move?: boolean; force?: boolean; ctx?: CommandContext } = {}): Promise<{ moved: string[]; warning?: string }> {
  const ms = solidOf(app, moving), fs = solidOf(app, fixed);
  if (!ms || !fs) throw new Error('Composant introuvable.');
  if (moving === fixed) throw new Error('Choisissez deux composants différents.');
  const a = portOf(ms, mp), b = portOf(fs, fp);
  const bad = incompatibility(a, b);
  if (bad && !opts.force) throw new Error(`Raccordement impossible : ${bad}.`);
  let moved: string[] = [];
  app.doc.beginGroup('Raccorder');
  try {
    if (opts.move !== false) {
      const m = mateMatrix(b, a, opts.gap ?? 0, opts.roll ?? 0);
      moved = app.doc.expandGroups([moving]);
      await app.transformEntities(moved, m, { label: 'Raccorder', ctx: opts.ctx });
    }
    const ms2 = solidOf(app, moving)!, fs2 = solidOf(app, fixed)!;
    app.doc.transaction('Raccorder', () => {
      app.doc.replaceEntity(moving, { comp: linkPatch(ms2.comp!, { type: 'raccorde', to: fs2.comp!.id, port: a.id, toPort: b.id }) });
      app.doc.replaceEntity(fixed, { comp: linkPatch(fs2.comp!, { type: 'raccorde', to: ms2.comp!.id, port: b.id, toPort: a.id }) });
    });
  } finally {
    app.doc.endGroup();
  }
  return { moved, warning: bad ? `Attention : ${bad}.` : undefined };
}

/** Taille d'un solide (choix de la base de l'assemblage). */
const sizeOf = (s: Solid3D) => {
  const { min, max } = s.display.bbox;
  return s.display.volume > 0 ? s.display.volume : (max.x - min.x) * (max.y - min.y) * (max.z - min.z);
};

/**
 * Assemblage automatique des composants : la base (le plus gros, ou celui donné) reste en place,
 * les autres se raccordent par leurs points libres compatibles (même DN). Annulable en une fois.
 */
export async function autoAssemble(app: AppHost, handles: string[], base?: string, ctx?: CommandContext): Promise<{ base: string; connected: number; left: string[] }> {
  const items = handles.map((h) => solidOf(app, h)).filter((s): s is Solid3D => !!s?.comp?.ports?.length).map((s) => ({ handle: s.handle, comp: s.comp!, size: sizeOf(s) }));
  if (items.length < 2) throw new Error('Choisissez au moins deux composants qui ont des points de raccordement.');
  const plan = planAssembly(items, base);
  const byId = new Map(items.map((i) => [i.comp.id, i.handle]));
  app.doc.beginGroup('Assemblage automatique');
  try {
    for (const mv of plan.moves) await app.transformEntities([mv.handle], mv.matrix, { label: 'Assemblage automatique', ctx });
    app.doc.transaction('Assemblage automatique', () => {
      for (const l of plan.links) {
        const ha = byId.get(l.a.comp)!, hb = byId.get(l.b.comp)!;
        const sa = solidOf(app, ha)!, sb = solidOf(app, hb)!;
        app.doc.replaceEntity(ha, { comp: linkPatch(sa.comp!, { type: 'raccorde', to: l.b.comp, port: l.a.port, toPort: l.b.port }) });
        const sb2 = solidOf(app, hb)!;
        app.doc.replaceEntity(hb, { comp: linkPatch(sb2.comp!, { type: 'raccorde', to: l.a.comp, port: l.b.port, toPort: l.a.port }) });
        void sb;
      }
    });
  } finally {
    app.doc.endGroup();
  }
  return { base: plan.base, connected: plan.links.length, left: plan.left };
}

/**
 * Tuyau entre deux points de raccordement (tracé droit, ou à angles droits) : tube PVC creux
 * du DN des points, composant à deux points (A, B) raccordés aux deux extrémités, avec le
 * tracé noté pour l'animation de la circulation.
 */
export async function pipeBetween(app: AppHost, a: { handle: string; port?: string }, b: { handle: string; port?: string }, opts: { wall?: number; ctx?: CommandContext } = {}): Promise<string> {
  const sa = solidOf(app, a.handle), sb = solidOf(app, b.handle);
  if (!sa || !sb) throw new Error('Composant introuvable.');
  const pa = portOf(sa, a.port), pb = portOf(sb, b.port);
  const bad = incompatibility(pa, { ...pb, kind: pb.kind === 'entree' || pb.kind === 'sortie' ? 'eau' : pb.kind });
  if (bad && !/natures/.test(bad)) throw new Error(`Tuyau impossible : ${bad}.`);
  const dn = pa.dn;
  const wall = opts.wall ?? Math.max(1.5, Math.round(dn * 0.05 * 10) / 10);
  const route = pipeRoute(pa, pb, Math.max(dn * 1.5, 50));
  let shape: SolidResult;
  try {
    shape = await tubeAlong(app, route, dn / 2, dn / 2 - wall, opts.ctx);
  } catch (e) {
    if (e instanceof Error && e.message) throw e;
    throw new Error('Le noyau 3D n’a pas pu construire le tuyau (tracé trop serré entre les deux points ?).');
  }
  const L = pathLength(route);
  const air = pa.kind === 'air';
  const comp: ComponentInfo = {
    id: emptyComponent().id,
    type: 'tuyau',
    category: air ? 'Tuyau d’air' : 'Tuyau',
    dn,
    fields: { Longueur: `${Math.round(L)} mm`, Matière: air ? 'Tuyau souple' : 'PVC' },
    ports: [
      { id: 'A', at: route[0]!, dir: norm(sub(route[0]!, route[1]!)), dn, kind: air ? 'air' : 'eau' },
      { id: 'B', at: route[route.length - 1]!, dir: norm(sub(route[route.length - 1]!, route[route.length - 2]!)), dn, kind: air ? 'air' : 'eau' },
    ],
    links: [
      { type: 'raccorde', to: sa.comp!.id, port: 'A', toPort: pa.id, path: route },
      { type: 'raccorde', to: sb.comp!.id, port: 'B', toPort: pb.id },
    ],
    matrix: [...IDENTITY] as Affine,
  };
  let h = '';
  app.doc.transaction('Tuyau entre deux points', () => {
    h = app.addSolid(shape, `${air ? 'Tuyau d’air' : 'Tuyau PVC'} Ø${dn} L ${Math.round(L)}`, undefined, opts.ctx);
    app.doc.replaceEntity(h, { comp, layer: app.doc.addLayer(PIPE_LAYER, air ? '#9ad0ff' : '#c8ccd2') });
    const sa2 = solidOf(app, a.handle)!;
    app.doc.replaceEntity(a.handle, { comp: linkPatch(sa2.comp!, { type: 'raccorde', to: comp.id, port: pa.id, toPort: 'A' }) });
    const sb2 = solidOf(app, b.handle)!;
    app.doc.replaceEntity(b.handle, { comp: linkPatch(sb2.comp!, { type: 'raccorde', to: comp.id, port: pb.id, toPort: 'B' }) });
  });
  return h;
}

/** Tube creux le long d'un tracé (segments droits, rotules sphériques aux coudes). */
async function tubeAlong(app: AppHost, pts: Vec3[], ro: number, ri: number, ctx?: CommandContext): Promise<SolidResult> {
  const k = (req: Parameters<AppHost['solid']>[1]) => app.solid(ctx, { ...req, lazy: true } as never);
  const outer: SolidResult[] = [], inner: SolidResult[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!, d = sub(b, a), L = len(d), u = norm(d);
    if (L < 1e-6) continue;
    outer.push(await k({ op: 'cylinder', center: a, radius: ro, height: L, axis: u }));
    // l'alésage dépasse aux deux bouts : extrémités ouvertes, coudes percés
    inner.push(await k({ op: 'cylinder', center: sub(a, scale(u, i === 0 ? 1 : ri)), radius: ri, height: L + (i === 0 ? 1 : ri) + (i + 2 === pts.length ? 1 : ri), axis: u }));
  }
  for (let i = 1; i + 1 < pts.length; i++) {
    outer.push(await k({ op: 'sphere', center: pts[i]!, radius: ro }));
    inner.push(await k({ op: 'sphere', center: pts[i]!, radius: ri }));
  }
  const all = [...outer, ...inner].map((r) => r.shapeId);
  const body = outer.length > 1 ? await k({ op: 'boolean', kind: 'union', targets: outer.map((r) => r.shapeId), tools: [] }) : outer[0]!;
  const r = await app.solid(ctx, { op: 'boolean', kind: 'subtract', targets: [body.shapeId], tools: inner.map((x) => x.shapeId) });
  void app.kernel.call({ op: 'release', shapeIds: [...all, body.shapeId].filter((id) => id !== r.shapeId) }).catch(() => undefined);
  return r;
}

/** Relation libre entre deux composants (« alimente », « commande », « contenu dans »…). */
export function relate(app: AppHost, from: string, to: string, type: string, remove = false): void {
  const a = solidOf(app, from), b = solidOf(app, to);
  if (!a || !b) throw new Error('Composant introuvable.');
  if (from === to) throw new Error('Choisissez deux objets différents.');
  const t = type.trim();
  if (!t) throw new Error('Type de relation vide.');
  app.doc.transaction(remove ? 'Retirer la relation' : 'Relation', () => {
    const ca = compOrNew(a);
    if (!b.comp) app.doc.replaceEntity(to, { comp: emptyComponent() });
    const idB = solidOf(app, to)!.comp!.id;
    const links = (ca.links ?? []).filter((l) => !(l.type.toLowerCase() === t.toLowerCase() && l.to === idB));
    app.doc.replaceEntity(from, { comp: withProps(ca, { links: remove ? links : [...links, { type: t, to: idB }] }) });
  });
}

/** Relations d'un composant, dans les deux sens, avec les noms lisibles. */
export function relationsOf(app: AppHost, s: Solid3D): { type: string; direction: 'vers' | 'depuis'; other: Solid3D | undefined; otherId: string; port?: string; otherPort?: string }[] {
  const id = s.comp?.id;
  if (!id) return [];
  const byId = new Map(componentSolids(app).map((x) => [x.comp!.id, x]));
  const out: ReturnType<typeof relationsOf> = [];
  for (const l of s.comp!.links ?? []) out.push({ type: l.type, direction: 'vers', other: byId.get(l.to), otherId: l.to, port: l.port, otherPort: l.toPort });
  for (const o of byId.values()) {
    if (o === s) continue;
    for (const l of o.comp!.links ?? []) if (l.to === id && l.type !== 'raccorde') out.push({ type: l.type, direction: 'depuis', other: o, otherId: o.comp!.id });
  }
  return out;
}

// --- Vue éclatée ---------------------------------------------------------------------

/** Éclate les objets (décalés en s'éloignant du centre) ; refaire = repartir de l'assemblé. */
export async function explode(app: AppHost, handles: string[], factor: number, mode: 'radial' | 'vertical' = 'radial', ctx?: CommandContext): Promise<number> {
  const solids = handles.map((h) => solidOf(app, h)).filter((s): s is Solid3D => !!s);
  if (solids.length < 2) throw new Error('Choisissez au moins deux solides.');
  app.doc.beginGroup('Vue éclatée');
  try {
    // repart de la position assemblée
    await unexplode(app, solids.map((s) => s.handle), ctx);
    const centers = solids.map((s) => {
      const e = solidOf(app, s.handle)!;
      const { min, max } = e.display.bbox;
      return { handle: e.handle, center: scale(add(min, max), 0.5), size: Math.max(max.x - min.x, max.y - min.y, max.z - min.z) };
    });
    const offs = explodeOffsets(centers, factor, mode);
    for (const [h, d] of offs) {
      if (len(d) < 1e-9) continue;
      await app.transformEntities([h], translation(d), { label: 'Vue éclatée', ctx });
      const e = solidOf(app, h)!;
      app.doc.transaction('Vue éclatée', () => app.doc.replaceEntity(h, { comp: withProps(compOrNew(e), { explode: d }) }));
    }
    return offs.size;
  } finally {
    app.doc.endGroup();
  }
}

/** Remet en place les objets éclatés (tous, ou ceux donnés). */
export async function unexplode(app: AppHost, handles?: string[], ctx?: CommandContext): Promise<number> {
  const list = (handles ? handles.map((h) => solidOf(app, h)) : componentSolids(app)).filter((s): s is Solid3D => !!s?.comp?.explode);
  for (const s of list) {
    const d = s.comp!.explode!;
    await app.transformEntities([s.handle], translation(scale(d, -1)), { label: 'Rétablir l’assemblage', ctx });
    const e = solidOf(app, s.handle)!;
    app.doc.transaction('Rétablir l’assemblage', () => app.doc.replaceEntity(s.handle, { comp: withProps(e.comp!, { explode: undefined }) }));
  }
  return list.length;
}

// --- Composants du catalogue ----------------------------------------------------------

/**
 * Pose un équipement du catalogue bassin (ou toute pièce de la bibliothèque) : type de l'API
 * (pompe, filtre…) ou identifiant de pièce, valeurs (cotes, DN, débit…), position, axe et
 * rotation autour de Z (degrés). Renvoie le handle du solide principal.
 */
export async function createComponent(app: AppHost, type: string, values: PartValues, at: Vec3, opts: { axis?: PartAxis; rotation?: number; ctx?: CommandContext } = {}): Promise<string> {
  const def = poolPartByType(type) ?? partById(type);
  if (!def) throw new Error(`Type d’équipement inconnu : « ${type} ».`);
  const { size, ...rest } = values as PartValues & { size?: unknown };
  let v: PartValues = defaultValues(def);
  if (size !== undefined) {
    if (!def.sizes?.includes(String(size)) || !def.applySize) throw new Error(`Taille « ${String(size)} » inconnue${def.sizes ? ` (tailles : ${def.sizes.join(', ')})` : ''}.`);
    v = def.applySize(String(size), v);
  }
  v = { ...v, ...normalizeValues(def.params, rest) };
  const hs = await insertPart(app, opts.ctx, def, v, opts.axis ?? 'Z', at);
  if (opts.rotation) {
    const { rotationAxis } = await import('../core/math/affine');
    await app.transformEntities(hs, rotationAxis(at, { x: 0, y: 0, z: 1 }, (opts.rotation * Math.PI) / 180), { label: 'Rotation', ctx: opts.ctx });
  }
  app.doc.transaction('Calque des équipements', () => {
    const lay = app.doc.addLayer(def.category.startsWith('Bassin') ? COMPONENT_LAYER : PIPE_LAYER, def.category.startsWith('Bassin') ? '#e2a847' : '#c8ccd2');
    for (const h of hs) app.doc.replaceEntity(h, { layer: lay });
  });
  return hs[0]!;
}

function normalizeValues(params: { key: string; value: number | string; options?: { value: string }[] }[], values: PartValues): PartValues {
  const out: PartValues = {};
  for (const [k, v] of Object.entries(values)) {
    const p = params.find((x) => x.key.toLowerCase() === k.toLowerCase());
    if (!p) throw new Error(`Cote « ${k} » inconnue (cotes : ${params.map((x) => x.key).join(', ')}).`);
    if (p.options) {
      const s = String(v);
      if (!p.options.some((o) => o.value === s)) throw new Error(`« ${k} » : valeur « ${s} » non proposée (${p.options.map((o) => o.value).join(', ')}).`);
      out[p.key] = s;
    } else {
      const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
      if (!Number.isFinite(n)) throw new Error(`« ${k} » doit être un nombre.`);
      out[p.key] = n;
    }
  }
  return out;
}

/**
 * Reconstruit un composant du catalogue avec d'autres cotes, à la même place : les points de
 * raccordement suivent, l'identifiant, les propriétés saisies et les relations sont gardés.
 */
export async function rebuildComponent(app: AppHost, handle: string, values: PartValues, ctx?: CommandContext): Promise<void> {
  const s = solidOf(app, handle);
  const part = s?.comp?.part;
  if (!s || !part) throw new Error('Ce solide n’est pas un composant du catalogue (cotes non modifiables).');
  const def = partById(part.id);
  if (!def) throw new Error(`Pièce inconnue : ${part.id}`);
  const v = { ...part.values, ...normalizeValues(def.params, values) };
  const r = await buildPart((req) => app.solid(ctx, req), def.id, v, 0, s.comp!.matrix, true);
  const fresh = partComponent(def, v, s.comp!.matrix)!;
  // propriétés saisies à la main gardées ; DN, débit et puissance suivent les nouvelles cotes
  const keep = { ...s.comp!, ports: fresh.ports, part: { id: def.id, values: v }, ...(fresh.dn !== undefined ? { dn: fresh.dn } : {}), ...(fresh.flow !== undefined ? { flow: fresh.flow } : {}), ...(fresh.power !== undefined ? { power: fresh.power } : {}) };
  app.doc.transaction('Cotes du composant', () => app.doc.replaceEntity(handle, { shapeId: r.shapeId, display: r.display, name: def.title(v), comp: keep }));
}

// --- Bassin et eau ------------------------------------------------------------------

/**
 * Bassin : cuve à parois d'épaisseur `wall` et fond d'épaisseur `floor` autour d'un intérieur
 * rectangulaire (L × l), rond (Ø) ou d'un contour fermé, de profondeur `depth` sous `top`.
 */
export async function createPool(app: AppHost, shape: { kind: 'rect'; corner: Vec3; L: number; W: number } | { kind: 'round'; center: Vec3; D: number } | { kind: 'contour'; points: Vec3[] }, depth: number, wall: number, floor: number, ctx?: CommandContext): Promise<string> {
  if (!(depth > 0) || !(wall > 0) || !(floor >= 0)) throw new Error('Profondeur et épaisseurs positives attendues.');
  const top = shape.kind === 'rect' ? shape.corner.z : shape.kind === 'round' ? shape.center.z : shape.points[0]!.z;
  const bottom = top - depth;
  let inner: PoolShape;
  let outerReq, innerReq;
  if (shape.kind === 'rect') {
    const { corner: c, L, W } = shape;
    if (!(L > 0 && W > 0)) throw new Error('Dimensions positives attendues.');
    outerReq = { op: 'box' as const, corner: { x: c.x - wall, y: c.y - wall, z: bottom - floor }, size: { x: L + 2 * wall, y: W + 2 * wall, z: depth + floor } };
    innerReq = { op: 'box' as const, corner: { x: c.x, y: c.y, z: bottom }, size: { x: L, y: W, z: depth + 1 } };
    inner = { kind: 'rect', points: [c, { x: c.x + L, y: c.y, z: top }, { x: c.x + L, y: c.y + W, z: top }, { x: c.x, y: c.y + W, z: top }].map((p) => ({ ...p, z: top })), bottom, top };
  } else if (shape.kind === 'round') {
    const { center: c, D } = shape;
    if (!(D > 0)) throw new Error('Diamètre positif attendu.');
    outerReq = { op: 'cylinder' as const, center: { ...c, z: bottom - floor }, radius: D / 2 + wall, height: depth + floor };
    innerReq = { op: 'cylinder' as const, center: { ...c, z: bottom }, radius: D / 2, height: depth + 1 };
    inner = { kind: 'round', center: { ...c, z: top }, radius: D / 2, bottom, top };
  } else {
    const pts = shape.points.map((p) => ({ ...p, z: top }));
    if (pts.length < 3) throw new Error('Contour fermé d’au moins 3 points attendu.');
    const outer = offsetPolygon(pts, wall);
    outerReq = { op: 'extrude' as const, profile: { kind: 'poly' as const, points: outer.map((p) => ({ ...p, z: bottom - floor })), closed: true }, height: depth + floor, taperDeg: 0 };
    innerReq = { op: 'extrude' as const, profile: { kind: 'poly' as const, points: pts.map((p) => ({ ...p, z: bottom })), closed: true }, height: depth + 1, taperDeg: 0 };
    inner = { kind: 'contour', points: pts, bottom, top };
  }
  const o = await app.solid(ctx, { ...outerReq, lazy: true } as never);
  const i = await app.solid(ctx, { ...innerReq, lazy: true } as never);
  const r = await app.solid(ctx, { op: 'boolean', kind: 'subtract', targets: [o.shapeId], tools: [i.shapeId] });
  void app.kernel.call({ op: 'release', shapeIds: [o.shapeId, i.shapeId] }).catch(() => undefined);
  let h = '';
  app.doc.transaction('Bassin', () => {
    h = app.addSolid(r, shape.kind === 'round' ? `Bassin Ø${shape.D}` : shape.kind === 'rect' ? `Bassin ${shape.L}×${shape.W}×${depth}` : `Bassin ${depth}`, undefined, ctx);
    app.doc.replaceEntity(h, { layer: app.doc.addLayer(POOL_LAYER, '#7aa6c2'), material: 'concrete', comp: { ...emptyComponent(), type: 'bassin', category: 'Bassin', fields: { Profondeur: `${depth} mm`, 'Épaisseur des parois': `${wall} mm` }, pool: inner } });
  });
  return h;
}

/** Forme intérieure d'un bassin (après ses déplacements). */
export function poolShapeOf(s: Solid3D): PoolShape | undefined {
  const p = s.comp?.pool;
  if (!p) return undefined;
  const m = s.comp!.matrix;
  const z = (v: number) => apply(m, { x: 0, y: 0, z: v }).z;
  return { ...p, points: p.points?.map((q) => apply(m, q)), center: p.center ? apply(m, p.center) : undefined, bottom: z(p.bottom), top: z(p.top) };
}

/**
 * Eau d'un bassin jusqu'au niveau `level` (z absolu) : solide « Eau » translucide. Bassin créé
 * par BASSIN : forme intérieure exacte ; autre solide : boîte du solide jusqu'au niveau moins le
 * solide (bassin creusé dans un bloc) ; ou contour fermé + fond. Remplace l'eau existante du bassin.
 */
export async function fillWater(app: AppHost, src: { basin: string } | { contour: Vec3[]; bottom: number }, level: number, opts: { circulation?: boolean; bubbles?: boolean; ctx?: CommandContext } = {}): Promise<string> {
  let req, bottom: number, basin: string | undefined;
  let release: string[] = [];
  if ('basin' in src) {
    const s = solidOf(app, src.basin);
    if (!s) throw new Error('Bassin introuvable.');
    basin = s.handle;
    const shape = poolShapeOf(s);
    if (shape) {
      bottom = shape.bottom;
      if (level <= bottom) throw new Error(`Le niveau doit être au-dessus du fond (z = ${round(bottom)}).`);
      req = shape.kind === 'round'
        ? { op: 'cylinder' as const, center: { ...shape.center!, z: bottom }, radius: shape.radius!, height: level - bottom }
        : { op: 'extrude' as const, profile: { kind: 'poly' as const, points: shape.points!.map((p) => ({ ...p, z: bottom })), closed: true }, height: level - bottom, taperDeg: 0 };
    } else {
      const { min, max } = s.display.bbox;
      bottom = min.z;
      if (level <= bottom) throw new Error(`Le niveau doit être au-dessus du bas du solide (z = ${round(bottom)}).`);
      const b = await app.solid(opts.ctx, { op: 'box', corner: min, size: { x: max.x - min.x, y: max.y - min.y, z: level - min.z }, lazy: true } as never);
      release = [b.shapeId];
      req = { op: 'boolean' as const, kind: 'subtract' as const, targets: [b.shapeId], tools: [s.shapeId] };
    }
  } else {
    bottom = src.bottom;
    if (src.contour.length < 3) throw new Error('Contour fermé d’au moins 3 points attendu.');
    if (level <= bottom) throw new Error('Le niveau doit être au-dessus du fond.');
    req = { op: 'extrude' as const, profile: { kind: 'poly' as const, points: src.contour.map((p) => ({ ...p, z: bottom })), closed: true }, height: level - bottom, taperDeg: 0 };
  }
  const r = await app.solid(opts.ctx, req as never);
  if (release.length) void app.kernel.call({ op: 'release', shapeIds: release }).catch(() => undefined);
  if (!(r.display.volume > 0)) throw new Error('Aucun volume d’eau : vérifiez le niveau et le bassin.');
  const water: WaterInfo = { ...(basin ? { basin } : {}), level, bottom, circulation: opts.circulation ?? true, bubbles: opts.bubbles ?? true };
  let h = '';
  app.doc.transaction('Eau du bassin', () => {
    for (const w of waters(app)) if (basin && w.water!.basin === basin) app.doc.removeEntity(w.handle);
    h = app.addSolid(r, 'Eau', undefined, opts.ctx);
    app.doc.replaceEntity(h, { layer: app.doc.addLayer(WATER_LAYER, '#2b7fc4'), color: '#2b7fc4', material: 'eau', water });
  });
  return h;
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export const waters = (app: AppHost): Solid3D[] => app.doc.all().filter((e): e is Solid3D => e.type === '3DSOLID' && !!e.water);

/** Le point est-il dans l'eau (emprise XY de la boîte et entre fond et niveau) ? */
export function inWater(w: Solid3D, p: Vec3, margin = 1): boolean {
  const { min, max } = w.display.bbox;
  return p.x >= min.x - margin && p.x <= max.x + margin && p.y >= min.y - margin && p.y <= max.y + margin && p.z >= w.water!.bottom - margin && p.z <= w.water!.level + margin;
}

export interface WaterReport {
  handle: string;
  basin?: string;
  level: number;
  bottom: number;
  volumeM3: number;
  litres: number;
  /** Débit des pompes qui renouvellent l'eau (m³/h). */
  flow: number;
  pumps: string[];
  hours: number | null;
  perDay: number | null;
}

/**
 * Bilan de l'eau : volume, débit (pompes du dessin, ou celles en relation avec le bassin s'il
 * y en a), temps de renouvellement. `flowOverride` : débit imposé (m³/h).
 */
export function waterReport(app: AppHost, flowOverride?: number): WaterReport[] {
  const pumps = componentSolids(app).filter((s) => s.comp!.type === 'pompe' && (s.comp!.flow ?? 0) > 0);
  return waters(app).map((w) => {
    const basinComp = w.water!.basin ? solidOf(app, w.water!.basin)?.comp : undefined;
    const related = basinComp ? pumps.filter((p) => relationsOf(app, p).some((r) => r.otherId === basinComp.id)) : [];
    const used = related.length ? related : pumps;
    const flow = flowOverride ?? used.reduce((s, p) => s + (p.comp!.flow ?? 0), 0);
    const t = turnover(w.display.volume, flow);
    return { handle: w.handle, basin: w.water!.basin, level: w.water!.level, bottom: w.water!.bottom, volumeM3: t.m3, litres: t.litres, flow, pumps: used.map((p) => p.handle), hours: t.hours, perDay: t.perDay };
  });
}

/** Texte du bilan de l'eau. */
export function waterText(r: WaterReport): string {
  const n = (v: number, d = 2) => v.toLocaleString('fr-FR', { maximumFractionDigits: d });
  const base = `Eau ${r.handle} : ${n(r.volumeM3, 3)} m³ (${n(r.litres, 0)} litres), niveau z = ${n(r.level)}`;
  if (!r.hours) return `${base} ; aucune pompe avec un débit : temps de renouvellement non calculé.`;
  const h = Math.floor(r.hours), min = Math.round((r.hours - h) * 60);
  return `${base} ; débit ${n(r.flow)} m³/h (${r.pumps.length} pompe(s)) → renouvellement en ${h} h ${String(min).padStart(2, '0')} min, ${n(r.perDay!, 1)} fois par jour.`;
}

// --- Effets visuels de l'eau ----------------------------------------------------------

/** Ce que l'animation montre : surfaces d'eau, colonnes de bulles, filets de circulation. */
export interface WaterFxScene {
  surfaces: { min: Vec3; max: Vec3; level: number }[];
  bubbles: { at: Vec3; top: number; radius: number }[];
  flows: { path: Vec3[]; dn: number; air?: boolean }[];
  jets: { at: Vec3; dir: Vec3; length: number }[];
  intakes: { at: Vec3; dir: Vec3 }[];
}

/** Scène d'animation de l'eau d'après les composants et l'eau du dessin. */
export function waterFx(app: AppHost): WaterFxScene {
  const ws = waters(app).filter((w) => !w.hidden);
  const out: WaterFxScene = { surfaces: [], bubbles: [], flows: [], jets: [], intakes: [] };
  for (const w of ws) out.surfaces.push({ min: w.display.bbox.min, max: w.display.bbox.max, level: w.water!.level });
  const comps = componentSolids(app).filter((s) => !s.hidden);
  const circulating = ws.some((w) => w.water!.circulation !== false);
  const bubbling = ws.some((w) => w.water!.bubbles !== false);
  for (const s of comps) {
    for (const p of worldPorts(s.comp!)) {
      const w = ws.find((x) => inWater(x, p.at, Math.max(5, p.dn)));
      if (p.kind === 'bulles' && w && bubbling && w.water!.bubbles !== false) out.bubbles.push({ at: p.at, top: w.water!.level, radius: Math.max(10, p.dn / 2) });
      if (p.kind === 'rejet' && w && circulating && w.water!.circulation !== false) out.jets.push({ at: p.at, dir: p.dir, length: Math.max(300, (s.comp!.flow ?? 5) * 120) });
      if (p.kind === 'prise' && w && circulating && w.water!.circulation !== false) out.intakes.push({ at: p.at, dir: p.dir });
    }
    if (circulating) for (const l of s.comp!.links ?? []) if (l.path && l.path.length >= 2) out.flows.push({ path: orientFlow(app, s, l), dn: s.comp!.dn ?? 50, air: s.comp!.category === 'Tuyau d’air' });
  }
  return out;
}

/** Sens de l'eau dans un tuyau : de la sortie (pompe, filtre…) vers l'entrée. */
function orientFlow(app: AppHost, pipe: Solid3D, l: Relation): Vec3[] {
  const path = l.path!;
  const other = componentSolids(app).find((s) => s.comp!.id === l.to);
  const p = other && l.toPort ? worldPort(other.comp!, l.toPort) : undefined;
  // le tracé part du point A, raccordé à `l.to` : si ce point est une entrée, l'eau va de B vers A
  return p?.kind === 'entree' ? [...path].reverse() : path;
}

/** Longueur cumulée et point à l'abscisse `t` (0–1) d'un tracé. */
export function pointAlong(path: Vec3[], t: number): Vec3 {
  const L = pathLength(path);
  let d = ((t % 1) + 1) % 1 * L;
  for (let i = 0; i + 1 < path.length; i++) {
    const s = dist(path[i]!, path[i + 1]!);
    if (d <= s || i + 2 === path.length) return add(path[i]!, scale(norm(sub(path[i + 1]!, path[i]!)), Math.min(d, s)));
    d -= s;
  }
  return path[0]!;
}

/** Composants raccordés au composant (par ses relations « raccorde »). */
export function connectedTo(app: AppHost, s: Solid3D): Solid3D[] {
  const ids = new Set((s.comp?.links ?? []).filter((l) => l.type === 'raccorde').map((l) => l.to));
  return componentSolids(app).filter((o) => ids.has(o.comp!.id));
}

/** Direction de la face extérieure la plus proche (ajout d'un point sur une face plane). */
export const outward = (n: Vec3, eye: Vec3): Vec3 => (dot(n, eye) < 0 ? scale(n, -1) : n);
