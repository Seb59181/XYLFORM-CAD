/**
 * Composants techniques (équipements de bassin, raccords, tuyaux…) portés par un solide 3D :
 * identifiant unique stable, catégorie personnalisée, propriétés techniques (référence,
 * fabricant, DN, débit, puissance, prix) et champs libres, points de raccordement (position,
 * direction, diamètre), relations avec d'autres composants. Les points de raccordement sont
 * définis dans le repère d'origine du composant et suivent ses déplacements (`matrix`).
 *
 * Calculs purs : placement d'un point sur un autre (raccordement), assemblage automatique par
 * diamètres compatibles, décalages d'une vue éclatée, tracé d'un tuyau entre deux points.
 */
import type { Vec3 } from './commands/types';
import { add, apply, applyVector, cross, dist, dot, IDENTITY, len, multiply, norm, rotationAxis, scale, sub, translation, type Affine } from './math/affine';

/**
 * Nature d'un point de raccordement : `entree` / `sortie` (sens de l'eau), `eau` (dans les deux
 * sens), `air` (réseau d'air), `electrique`. `rejet` (buse, jet dans le bassin), `prise` (bonde,
 * skimmer : eau aspirée dans le bassin) et `bulles` (diffuseur) ne se raccordent pas : ils
 * servent à l'animation de l'eau.
 */
export type PortKind = 'entree' | 'sortie' | 'eau' | 'air' | 'electrique' | 'rejet' | 'prise' | 'bulles';

export const PORT_KINDS: { kind: PortKind; label: string }[] = [
  { kind: 'eau', label: 'Eau (deux sens)' },
  { kind: 'entree', label: 'Entrée d’eau' },
  { kind: 'sortie', label: 'Sortie d’eau' },
  { kind: 'air', label: 'Air' },
  { kind: 'electrique', label: 'Électrique' },
  { kind: 'rejet', label: 'Rejet dans le bassin (buse)' },
  { kind: 'prise', label: 'Prise d’eau dans le bassin (bonde, skimmer)' },
  { kind: 'bulles', label: 'Sortie de bulles (diffuseur)' },
];

export const portKindLabel = (k: PortKind | undefined): string => PORT_KINDS.find((p) => p.kind === (k ?? 'eau'))?.label ?? 'Eau';
export const isPortKind = (s: unknown): s is PortKind => PORT_KINDS.some((p) => p.kind === s);

/** Point de raccordement, dans le repère d'origine du composant. */
export interface Port {
  /** Identifiant du point dans le composant (P1, P2…, ou nom donné : « aspiration »). */
  id: string;
  /** Libellé lisible. */
  name?: string;
  at: Vec3;
  /** Direction sortante (vers la pièce qui s'y raccorde), unitaire. */
  dir: Vec3;
  /** Diamètre nominal du tube raccordé (mm, Ø extérieur du tube PVC). */
  dn: number;
  kind?: PortKind;
}

/** Relation vers un autre composant (désigné par son identifiant unique). */
export interface Relation {
  /** `raccorde` (point sur point, créé par le raccordement) ou type libre (« alimente », « commande »…). */
  type: string;
  to: string;
  port?: string;
  toPort?: string;
  /** Tracé de l'eau (axe du tuyau), pour l'animation de la circulation. */
  path?: Vec3[];
}

/** Propriétés techniques normalisées (toutes facultatives). */
export interface TechProps {
  ref?: string;
  maker?: string;
  /** Diamètre nominal principal (mm). */
  dn?: number;
  /** Débit (m³/h). */
  flow?: number;
  /** Puissance (W). */
  power?: number;
  /** Prix (€ HT). */
  price?: number;
}

export interface ComponentInfo extends TechProps {
  /** Identifiant unique stable (gardé à l'enregistrement, aux déplacements, à l'export IFC). */
  id: string;
  /** Type d'équipement (pompe, filtre…) quand le composant vient du catalogue. */
  type?: string;
  category?: string;
  /** Champs libres (nom → valeur). */
  fields?: Record<string, string>;
  ports?: Port[];
  links?: Relation[];
  /** Placement subi depuis la définition des points (repère d'origine → dessin). */
  matrix: Affine;
  /** Composant du catalogue : de quoi le reconstruire avec d'autres cotes. */
  part?: { id: string; values: Record<string, number | string> };
  /** Décalage de la vue éclatée en cours (annulé par « Rétablir »). */
  explode?: Vec3;
  /** Bassin créé par BASSIN : forme intérieure (repère d'origine), pour remplir l'eau exactement. */
  pool?: PoolShape;
}

/** Forme intérieure d'un bassin. */
export interface PoolShape {
  kind: 'rect' | 'round' | 'contour';
  /** Contour intérieur (plan, fermé) ou centre + rayon. */
  points?: Vec3[];
  center?: Vec3;
  radius?: number;
  bottom: number;
  top: number;
}

/** Catégorie personnalisée : nom, couleur et champs proposés à ses composants. */
export interface CategoryDef {
  name: string;
  color?: string;
  fields?: string[];
}

/** Libellés des propriétés techniques (fenêtres, nomenclature, API). */
export const TECH_FIELDS: { key: keyof TechProps; label: string; api: string; unit?: string; numeric?: boolean }[] = [
  { key: 'ref', label: 'Référence', api: 'reference' },
  { key: 'maker', label: 'Fabricant', api: 'fabricant' },
  { key: 'dn', label: 'DN', api: 'dn', unit: 'mm', numeric: true },
  { key: 'flow', label: 'Débit', api: 'debit', unit: 'm³/h', numeric: true },
  { key: 'power', label: 'Puissance', api: 'puissance', unit: 'W', numeric: true },
  { key: 'price', label: 'Prix', api: 'prix', unit: '€ HT', numeric: true },
];

let seq = 0;
/** Nouvel identifiant unique : XC- + date + compteur + hasard (lisible, sans collision pratique). */
export function newComponentId(): string {
  const rnd = Math.floor(Math.random() * 36 ** 4).toString(36).padStart(4, '0');
  return `XC-${Date.now().toString(36).toUpperCase()}-${(seq++ % 1296).toString(36).padStart(2, '0').toUpperCase()}${rnd.toUpperCase()}`;
}

/** Composant vide (identifiant neuf) : un solide devient composant dès qu'on lui donne une propriété. */
export const emptyComponent = (): ComponentInfo => ({ id: newComponentId(), matrix: [...IDENTITY] as Affine });

/**
 * Composant après la transformation `m` (le placement suit). `fresh` : copie — nouvel
 * identifiant et relations oubliées (la copie n'est raccordée à rien).
 */
export function placeComponent(c: ComponentInfo | undefined, m: Affine, fresh?: unknown): ComponentInfo | undefined {
  if (!c) return undefined;
  const out: ComponentInfo = { ...c, matrix: multiply(m, c.matrix) };
  if (fresh) {
    out.id = newComponentId();
    delete out.links;
    delete out.explode;
  }
  return out;
}

/** Point de raccordement dans le dessin. */
export interface WorldPort extends Port {
  /** Identifiant du composant. */
  comp: string;
}

export function worldPorts(c: ComponentInfo): WorldPort[] {
  return (c.ports ?? []).map((p) => ({ ...p, comp: c.id, at: apply(c.matrix, p.at), dir: norm(applyVector(c.matrix, p.dir)) }));
}

export function worldPort(c: ComponentInfo, id: string): WorldPort | undefined {
  return worldPorts(c).find((p) => p.id.toLowerCase() === id.toLowerCase() || p.name?.toLowerCase() === id.toLowerCase());
}

/** Point exprimé dans le repère d'origine du composant (inverse du placement). */
export function toLocal(c: ComponentInfo, p: Vec3, dir: Vec3): { at: Vec3; dir: Vec3 } {
  const inv = invert(c.matrix);
  return { at: apply(inv, p), dir: norm(applyVector(inv, dir)) };
}

/** Inverse d'une transformation affine (3×3 + translation). */
export function invert(m: Affine): Affine {
  const [a, b, c, tx, d, e, f, ty, g, h, i, tz] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-300) return [...IDENTITY] as Affine;
  const r = 1 / det;
  const m00 = A * r, m01 = -(b * i - c * h) * r, m02 = (b * f - c * e) * r;
  const m10 = B * r, m11 = (a * i - c * g) * r, m12 = -(a * f - c * d) * r;
  const m20 = C * r, m21 = -(a * h - b * g) * r, m22 = (a * e - b * d) * r;
  return [m00, m01, m02, -(m00 * tx + m01 * ty + m02 * tz), m10, m11, m12, -(m10 * tx + m11 * ty + m12 * tz), m20, m21, m22, -(m20 * tx + m21 * ty + m22 * tz)];
}

const CONNECTABLE: PortKind[] = ['entree', 'sortie', 'eau', 'air', 'electrique'];
const WATER: PortKind[] = ['entree', 'sortie', 'eau'];

/** Diamètres égaux à 0,5 mm près. */
export const sameDn = (a: number, b: number): boolean => Math.abs(a - b) <= 0.5;

/** Deux points peuvent-ils se raccorder (nature compatible, sans regarder le diamètre) ? */
export function kindsCompatible(a: PortKind | undefined, b: PortKind | undefined): boolean {
  const ka = a ?? 'eau', kb = b ?? 'eau';
  if (!CONNECTABLE.includes(ka) || !CONNECTABLE.includes(kb)) return false;
  if (WATER.includes(ka) && WATER.includes(kb)) return !((ka === 'entree' && kb === 'entree') || (ka === 'sortie' && kb === 'sortie'));
  return ka === kb;
}

/** Raison pour laquelle deux points ne se raccordent pas (null = raccordables). */
export function incompatibility(a: Port, b: Port): string | null {
  if (!kindsCompatible(a.kind, b.kind)) return `natures incompatibles (${portKindLabel(a.kind)} / ${portKindLabel(b.kind)})`;
  if (!sameDn(a.dn, b.dn)) return `diamètres différents (DN ${a.dn} / DN ${b.dn})`;
  return null;
}

/** Rotation (autour de `c`) qui amène la direction `a` sur la direction `b`. */
export function rotationBetween(a: Vec3, b: Vec3, c: Vec3 = { x: 0, y: 0, z: 0 }): Affine {
  const u = norm(a), v = norm(b);
  const d = Math.max(-1, Math.min(1, dot(u, v)));
  if (d > 1 - 1e-12) return [...IDENTITY] as Affine;
  let axis = cross(u, v);
  if (len(axis) < 1e-9) {
    // directions opposées : demi-tour autour de l'axe perpendiculaire le plus vertical possible
    const ref = Math.abs(u.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
    axis = sub(ref, scale(u, dot(ref, u)));
  }
  return rotationAxis(c, norm(axis), Math.acos(d));
}

/**
 * Placement qui amène le point `moving` du composant à déplacer sur le point `fixed` : points
 * confondus (à `gap` près, le long de la direction du point fixe), directions opposées. `roll` :
 * rotation supplémentaire (degrés) autour de l'axe du raccordement.
 */
export function mateMatrix(fixed: { at: Vec3; dir: Vec3 }, moving: { at: Vec3; dir: Vec3 }, gap = 0, roll = 0): Affine {
  const target = scale(norm(fixed.dir), -1);
  const r = rotationBetween(moving.dir, target, moving.at);
  const goal = add(fixed.at, scale(norm(fixed.dir), gap));
  let m = multiply(translation(sub(goal, moving.at)), r);
  if (roll) m = multiply(rotationAxis(goal, norm(fixed.dir), (roll * Math.PI) / 180), m);
  return m;
}

/** Composant vu par l'assemblage : identifiant, handle du solide, taille (choix de la base). */
export interface AssemblyItem {
  handle: string;
  comp: ComponentInfo;
  /** Volume (ou taille) : le plus gros sert de base fixe par défaut. */
  size: number;
}

export interface AssemblyMove {
  handle: string;
  /** Transformation à appliquer au solide (depuis sa position actuelle). */
  matrix: Affine;
}

export interface AssemblyLink {
  a: { comp: string; port: string };
  b: { comp: string; port: string };
}

export interface AssemblyPlan {
  base: string;
  moves: AssemblyMove[];
  links: AssemblyLink[];
  /** Composants qu'aucun point libre compatible n'a pu raccorder. */
  left: string[];
}

/** Points déjà raccordés d'un composant (relations « raccorde »). */
export function usedPorts(c: ComponentInfo): Set<string> {
  return new Set((c.links ?? []).filter((l) => l.type === 'raccorde' && l.port).map((l) => l.port!));
}

/** Préférence d'un couple de points : sortie → entrée d'abord, puis eau, puis le plus proche. */
function pairScore(a: Port, b: Port): number {
  const ka = a.kind ?? 'eau', kb = b.kind ?? 'eau';
  if ((ka === 'sortie' && kb === 'entree') || (ka === 'entree' && kb === 'sortie')) return 0;
  if (ka === kb) return 1;
  return 2;
}

/**
 * Assemblage automatique : la base reste en place ; tant que c'est possible, un composant non
 * placé se raccorde par un point libre compatible (même DN, natures compatibles) à un point
 * libre d'un composant déjà placé. Ordre : points de la base d'abord (dans l'ordre des points),
 * couples sortie → entrée préférés, puis le composant le plus proche.
 */
export function planAssembly(items: AssemblyItem[], baseHandle?: string): AssemblyPlan {
  if (!items.length) return { base: '', moves: [], links: [], left: [] };
  const base = items.find((i) => i.handle === baseHandle) ?? [...items].sort((a, b) => b.size - a.size)[0]!;
  const placed = new Map<string, ComponentInfo>([[base.handle, base.comp]]);
  const used = new Map<string, Set<string>>(items.map((i) => [i.handle, usedPorts(i.comp)]));
  const moves = new Map<string, Affine>();
  const links: AssemblyLink[] = [];
  const pending = items.filter((i) => i !== base);
  // composants déjà raccordés à la base (directement ou de proche en proche) : en place
  for (let grew = true; grew; ) {
    grew = false;
    const ids = new Set([...placed.values()].map((c) => c.id));
    for (const it of [...pending]) {
      const linked = (it.comp.links ?? []).some((l) => l.type === 'raccorde' && ids.has(l.to)) || [...placed.values()].some((c) => (c.links ?? []).some((l) => l.type === 'raccorde' && l.to === it.comp.id));
      if (!linked) continue;
      placed.set(it.handle, it.comp);
      pending.splice(pending.indexOf(it), 1);
      grew = true;
    }
  }
  for (;;) {
    let best = null as { item: AssemblyItem; fixedHandle: string; fp: WorldPort; mp: WorldPort; score: number } | null;
    for (const [fh, fc] of placed) {
      for (const fp of worldPorts(fc)) {
        if (used.get(fh)!.has(fp.id)) continue;
        for (const it of pending) {
          for (const mp of worldPorts(it.comp)) {
            if (used.get(it.handle)!.has(mp.id) || incompatibility(fp, mp)) continue;
            const score = pairScore(fp, mp) * 1e12 + dist(fp.at, mp.at);
            if (!best || score < best.score) best = { item: it, fixedHandle: fh, fp, mp, score };
          }
        }
      }
    }
    if (!best) break;
    const b = best;
    const m = mateMatrix(b.fp, b.mp);
    const comp = { ...b.item.comp, matrix: multiply(m, b.item.comp.matrix) };
    moves.set(b.item.handle, multiply(m, moves.get(b.item.handle) ?? ([...IDENTITY] as Affine)));
    placed.set(b.item.handle, comp);
    used.get(b.fixedHandle)!.add(b.fp.id);
    used.get(b.item.handle)!.add(b.mp.id);
    links.push({ a: { comp: b.fp.comp, port: b.fp.id }, b: { comp: comp.id, port: b.mp.id } });
    pending.splice(pending.indexOf(b.item), 1);
  }
  return { base: base.handle, moves: [...moves].map(([handle, matrix]) => ({ handle, matrix })), links, left: pending.map((p) => p.handle) };
}

/**
 * Vue éclatée : décalage de chaque objet, éloigné du centre de l'ensemble de `factor` fois sa
 * distance au centre (`mode` radial), ou seulement en hauteur (`vertical`, empilement selon Z).
 * Un objet au centre exact est écarté selon +Z.
 */
export function explodeOffsets(centers: { handle: string; center: Vec3; size: number }[], factor: number, mode: 'radial' | 'vertical' = 'radial'): Map<string, Vec3> {
  const out = new Map<string, Vec3>();
  if (!centers.length) return out;
  const n = centers.length;
  const g = scale(centers.reduce((s, c) => add(s, c.center), { x: 0, y: 0, z: 0 }), 1 / n);
  const span = Math.max(1, ...centers.map((c) => c.size));
  if (mode === 'vertical') {
    const order = [...centers].sort((a, b) => a.center.z - b.center.z);
    order.forEach((c, i) => out.set(c.handle, { x: 0, y: 0, z: (i - (n - 1) / 2) * factor * span * 0.6 }));
    return out;
  }
  for (const c of centers) {
    const d = sub(c.center, g);
    out.set(c.handle, len(d) < 1e-6 * span ? { x: 0, y: 0, z: factor * span * 0.5 } : scale(d, factor));
  }
  return out;
}

/**
 * Tracé d'un tuyau entre deux points de raccordement (directions sortantes) : départ droit de
 * `stub` dans l'axe de chaque point, puis segments parallèles aux axes X, Y, Z. Points alignés
 * et face à face : un seul segment droit.
 */
export function pipeRoute(a: { at: Vec3; dir: Vec3 }, b: { at: Vec3; dir: Vec3 }, stub: number): Vec3[] {
  const da = norm(a.dir), db = norm(b.dir);
  const ab = sub(b.at, a.at);
  const L = len(ab);
  if (L < 1e-9) return [a.at, b.at];
  // face à face sur le même axe
  if (dot(da, db) < -0.9999 && dot(norm(ab), da) > 0.9999) return [a.at, b.at];
  const A1 = add(a.at, scale(da, stub)), B1 = add(b.at, scale(db, stub));
  // essai des 6 ordres d'axes : pas de demi-tour (tuyau qui repasse sur lui-même), le moins de coudes
  const perms: ('x' | 'y' | 'z')[][] = [['x', 'y', 'z'], ['x', 'z', 'y'], ['y', 'x', 'z'], ['y', 'z', 'x'], ['z', 'x', 'y'], ['z', 'y', 'x']];
  let best: { pts: Vec3[]; score: number } | null = null;
  for (const order of perms) {
    const pts: Vec3[] = [a.at, A1];
    let cur = A1;
    for (const k of order) {
      if (Math.abs(B1[k] - cur[k]) < 1e-9) continue;
      cur = { ...cur, [k]: B1[k] };
      pts.push(cur);
    }
    pts.push(B1, b.at);
    const path = simplifyPath(pts);
    let reversals = 0;
    for (let i = 2; i < path.length; i++) if (dot(norm(sub(path[i]!, path[i - 1]!)), norm(sub(path[i - 1]!, path[i - 2]!))) < -1e-9) reversals++;
    const score = reversals * 1000 + path.length;
    if (!best || score < best.score) best = { pts: path, score };
  }
  return best!.pts;
}

/** Retire les points confondus et ceux qui sont alignés avec leurs voisins. */
export function simplifyPath(pts: Vec3[]): Vec3[] {
  const out: Vec3[] = [];
  for (const p of pts) if (!out.length || dist(out[out.length - 1]!, p) > 1e-6) out.push(p);
  for (let i = out.length - 2; i >= 1; i--) {
    const u = norm(sub(out[i]!, out[i - 1]!)), v = norm(sub(out[i + 1]!, out[i]!));
    if (dot(u, v) > 1 - 1e-9) out.splice(i, 1);
  }
  return out;
}

/** Longueur d'un tracé. */
export const pathLength = (pts: Vec3[]): number => pts.slice(1).reduce((s, p, i) => s + dist(pts[i]!, p), 0);

/** Champs techniques lus d'un objet JSON (noms de l'API, en français, ou noms internes). */
export function techFromJson(o: Record<string, unknown>): Partial<TechProps> {
  const out: Partial<TechProps> = {};
  for (const f of TECH_FIELDS) {
    const v = o[f.api] ?? o[f.key];
    if (v === undefined) continue;
    if (v === null || v === '') {
      (out as Record<string, unknown>)[f.key] = undefined;
      continue;
    }
    if (f.numeric) {
      const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
      if (!Number.isFinite(n)) throw new Error(`« ${f.api} » doit être un nombre.`);
      (out as Record<string, unknown>)[f.key] = n;
    } else (out as Record<string, unknown>)[f.key] = String(v);
  }
  return out;
}

/** Composant avec des propriétés modifiées (valeurs undefined retirées). */
export function withProps(c: ComponentInfo, patch: Partial<ComponentInfo>): ComponentInfo {
  const out = { ...c, ...patch } as Record<string, unknown>;
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  if (out.fields && !Object.keys(out.fields as object).length) delete out.fields;
  return out as unknown as ComponentInfo;
}

/**
 * Eau d'un bassin, portée par le solide « Eau » : niveau (z absolu) et fond, bassin d'origine,
 * animation de la circulation et des bulles. Le volume est celui du solide.
 */
export interface WaterInfo {
  /** Solide du bassin (handle), si l'eau a été calculée à partir de lui. */
  basin?: string;
  level: number;
  bottom: number;
  circulation?: boolean;
  bubbles?: boolean;
}

/**
 * Bilan hydraulique simple : volume (m³ et litres), débit de renouvellement (m³/h, somme des
 * pompes) et temps de renouvellement (h), renouvellements par jour.
 */
export function turnover(volumeMm3: number, flowM3h: number): { m3: number; litres: number; hours: number | null; perDay: number | null } {
  const m3 = volumeMm3 / 1e9;
  const hours = flowM3h > 0 ? m3 / flowM3h : null;
  return { m3, litres: m3 * 1000, hours, perDay: hours ? 24 / hours : null };
}

/** Eau après la transformation `m` : niveau et fond suivent un déplacement vertical. */
export function placeWater(w: WaterInfo | undefined, m: Affine): WaterInfo | undefined {
  if (!w) return undefined;
  if (Math.abs(m[8]) > 1e-9 || Math.abs(m[9]) > 1e-9) return w;
  return { ...w, level: m[10] * w.level + m[11], bottom: m[10] * w.bottom + m[11] };
}

/** Aire signée d'un contour (plan XY), positive dans le sens trigonométrique. */
export function signedArea(pts: Vec3[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** Contour décalé vers l'extérieur de `d` (angles en onglet, limités à 4 × d). */
export function offsetPolygon(pts0: Vec3[], d: number): Vec3[] {
  const pts = pts0.length > 2 && dist(pts0[0]!, pts0[pts0.length - 1]!) < 1e-9 ? pts0.slice(0, -1) : pts0;
  const s = signedArea(pts) >= 0 ? 1 : -1; // extérieur à droite du sens de parcours
  const n = pts.length;
  return pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n]!, b = pts[(i + 1) % n]!;
    const u = norm({ x: p.x - a.x, y: p.y - a.y, z: 0 }), v = norm({ x: b.x - p.x, y: b.y - p.y, z: 0 });
    const n1 = { x: u.y * s, y: -u.x * s, z: 0 }, n2 = { x: v.y * s, y: -v.x * s, z: 0 };
    const m = norm(add(n1, n2));
    const c = Math.max(0.25, dot(m, n1));
    return add(p, scale(m, d / c));
  });
}

/** Propriétés d'un composant écrites à l'export IFC (identifiant, catégorie, propriétés, points). */
export function componentIfcProps(c: ComponentInfo): Record<string, string> {
  const out: Record<string, string> = { Identifiant: c.id };
  if (c.type) out['Type d’équipement'] = c.type;
  if (c.category) out.Catégorie = c.category;
  for (const f of TECH_FIELDS) if (c[f.key] !== undefined) out[f.unit ? `${f.label} (${f.unit})` : f.label] = String(c[f.key]);
  for (const [k, v] of Object.entries(c.fields ?? {})) out[k] = v;
  if (c.ports?.length) out['Points de raccordement'] = worldPorts(c).map((p) => `${p.id} DN${p.dn} ${p.kind ?? 'eau'}`).join(', ');
  const n = (c.links ?? []).filter((l) => l.type === 'raccorde').length;
  if (n) out['Raccordé à'] = [...new Set((c.links ?? []).filter((l) => l.type === 'raccorde').map((l) => l.to))].join(', ');
  const rel = (c.links ?? []).filter((l) => l.type !== 'raccorde');
  if (rel.length) out.Relations = rel.map((l) => `${l.type} ${l.to}`).join(', ');
  return out;
}
