/**
 * Bâtiment : murs (contour en plan à partir de l'axe, onglets aux angles), portes et fenêtres
 * (symboles en plan dans l'épaisseur du mur), pièces (usages, consignes, aire, volume).
 */
import type { Vec3 } from '../commands/types';
import type { OpeningInfo, OpeningType, RoomInfo, WallGeometry } from './types';

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const len2 = (v: Vec3) => Math.hypot(v.x, v.y);

/** Direction unitaire (plan) et normale à gauche de l'axe a → b. */
export function frame(a: Vec3, b: Vec3): { d: Vec3; n: Vec3; L: number } {
  const v = sub(b, a);
  const L = len2(v) || 1;
  const d = { x: v.x / L, y: v.y / L, z: 0 };
  return { d, n: { x: -d.y, y: d.x, z: 0 }, L: len2(v) };
}

/** Intersection des droites p + s·d et q + t·e (plan), null si parallèles. */
function intersect(p: Vec3, d: Vec3, q: Vec3, e: Vec3): Vec3 | null {
  const den = d.x * e.y - d.y * e.x;
  if (Math.abs(den) < 1e-9) return null;
  const s = ((q.x - p.x) * e.y - (q.y - p.y) * e.x) / den;
  return { x: p.x + d.x * s, y: p.y + d.y * s, z: p.z };
}

/**
 * Contour fermé d'un mur (4 sommets : gauche début, gauche fin, droite fin, droite début), coupé
 * en onglet avec les murs voisins dont l'axe arrive en `a` (depuis `prev`) ou repart de `b`
 * (vers `next`).
 */
export function wallOutline(w: WallGeometry & { prev?: Vec3; next?: Vec3 }): Vec3[] {
  const { a, b, thickness: t } = w;
  const { d, n } = frame(a, b);
  const h = t / 2;
  const off = (p: Vec3, s: number): Vec3 => ({ x: p.x + n.x * h * s, y: p.y + n.y * h * s, z: a.z });
  const end = (p: Vec3, other: Vec3 | undefined, atStart: boolean, s: number): Vec3 => {
    const base = off(p, s);
    if (!other || len2(sub(other, p)) < 1e-9) return base;
    const f = atStart ? frame(other, p) : frame(p, other);
    const q = { x: p.x + f.n.x * h * s, y: p.y + f.n.y * h * s, z: a.z };
    const x = intersect(base, d, q, f.d);
    // angle très aigu : onglet borné à 3 épaisseurs
    if (!x || len2(sub(x, base)) > 3 * t) return base;
    return { ...x, z: a.z };
  };
  return [end(a, w.prev, true, 1), end(b, w.next, false, 1), end(b, w.next, false, -1), end(a, w.prev, true, -1)];
}

const mid = (p: Vec3, q: Vec3): Vec3 => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 });

/** Axe et épaisseur d'un mur d'après son contour (4 sommets), null si le contour n'en est pas un. */
export function wallGeometry(pts: Vec3[]): WallGeometry | null {
  if (pts.length !== 4) return null;
  const a = mid(pts[0]!, pts[3]!), b = mid(pts[1]!, pts[2]!);
  const f = frame(a, b);
  if (f.L < 1e-9) return null;
  const t = Math.abs((pts[0]!.x - pts[3]!.x) * f.n.x + (pts[0]!.y - pts[3]!.y) * f.n.y);
  return t > 1e-9 ? { a, b, thickness: t } : null;
}

/** Axe et largeur d'un contour fermé tracé autour d'un axe (côté gauche à l'aller, droit au retour). */
export function ribbonAxis(pts: Vec3[]): { axis: Vec3[]; width: number } | null {
  const n = pts.length;
  if (n < 4 || n % 2) return null;
  const k = n / 2;
  const axis = Array.from({ length: k }, (_, i) => mid(pts[i]!, pts[n - 1 - i]!));
  const f = frame(axis[0]!, axis[1]!);
  const width = Math.abs((pts[0]!.x - pts[n - 1]!.x) * f.n.x + (pts[0]!.y - pts[n - 1]!.y) * f.n.y);
  return { axis, width };
}

/** Contour fermé de largeur `w` autour d'un axe (onglets aux sommets). */
export function ribbonOutline(axis: Vec3[], w: number): Vec3[] {
  const left: Vec3[] = [], right: Vec3[] = [];
  for (let i = 0; i < axis.length - 1; i++) {
    const o = wallOutline({ a: axis[i]!, b: axis[i + 1]!, thickness: w, prev: axis[i - 1], next: axis[i + 2] });
    if (i === 0) left.push(o[0]!), right.push(o[3]!);
    left.push(o[1]!);
    right.push(o[2]!);
  }
  return [...left, ...right.reverse()].map((p, i) => ({ ...p, z: axis[Math.min(i, 2 * axis.length - 1 - i)]?.z ?? p.z }));
}

/** Position (depuis le début de l'axe) et largeur d'un symbole d'ouverture projeté sur le mur. */
export function openingSpan(w: WallGeometry, pts: Vec3[]): { at: number; width: number; center: Vec3 } {
  let lo = Infinity, hi = -Infinity;
  for (const p of pts) {
    const u = alongWall(w, p).u;
    lo = Math.min(lo, u);
    hi = Math.max(hi, u);
  }
  return { at: lo, width: hi - lo, center: wallPoint(w, (lo + hi) / 2, 0) };
}

/** Mur porteur d'un point : celui dont l'axe passe à moins d'une demi-épaisseur. */
export function wallAt<T extends { geom: WallGeometry }>(walls: T[], p: Vec3): T | undefined {
  let best: T | undefined;
  let bd = Infinity;
  for (const w of walls) {
    const { u, v } = alongWall(w.geom, p);
    const L = frame(w.geom.a, w.geom.b).L;
    if (u < -1e-6 || u > L + 1e-6) continue;
    const d = Math.abs(v);
    if (d <= w.geom.thickness / 2 + 1e-6 && d < bd) (bd = d), (best = w);
  }
  return best;
}

/** Point du plan → position le long de l'axe (depuis a) et écart signé (gauche > 0). */
export function alongWall(w: Pick<WallGeometry, 'a' | 'b'>, p: Vec3): { u: number; v: number } {
  const { d, n } = frame(w.a, w.b);
  const r = sub(p, w.a);
  return { u: r.x * d.x + r.y * d.y, v: r.x * n.x + r.y * n.y };
}

/** Repère local du mur (u le long de l'axe, v vers la gauche) → dessin. */
export function wallPoint(w: Pick<WallGeometry, 'a' | 'b'>, u: number, v: number): Vec3 {
  const { d, n } = frame(w.a, w.b);
  return { x: w.a.x + d.x * u + n.x * v, y: w.a.y + d.y * u + n.y * v, z: w.a.z };
}

/** Position du bord d'une ouverture de largeur `width` centrée au plus près de `p`, dans le mur. */
export function openingAt(w: Pick<WallGeometry, 'a' | 'b'>, p: Vec3, width: number): number {
  const L = frame(w.a, w.b).L;
  return Math.max(0, Math.min(L - width, alongWall(w, p).u - width / 2));
}

/**
 * Symbole en plan d'une ouverture (une seule polyligne) : fenêtre = cadre dans l'épaisseur + trait
 * du vitrage ; porte = cadre + vantail ouvert à 90° + arc de débattement.
 */
export function openingSymbol(w: WallGeometry, o: Pick<OpeningInfo, 'type' | 'swing'> & { at: number; width: number }): { points: Vec3[]; bulges: number[] } {
  const h = w.thickness / 2;
  const u0 = o.at, u1 = o.at + o.width;
  const P = (u: number, v: number) => wallPoint(w, u, v);
  if (o.type === 'door') {
    const s = o.swing ?? 1;
    const k = Math.tan(Math.PI / 8) * s;
    const points = [P(u0, -s * h), P(u1, -s * h), P(u1, s * h), P(u0, s * (h + o.width)), P(u0, s * h), P(u0, -s * h)];
    return { points, bulges: [0, 0, k, 0, 0, 0] };
  }
  const points = [P(u0, 0), P(u0, -h), P(u1, -h), P(u1, h), P(u0, h), P(u0, 0), P(u1, 0)];
  if (o.type === 'frenchWindow') {
    // porte-fenêtre : vitrage + second trait de dormant
    points.push(P(u1, h / 3), P(u0, h / 3));
  }
  return { points, bulges: points.map(() => 0) };
}

export const OPENING_LABELS: Record<OpeningType, string> = { door: 'Porte', window: 'Fenêtre', frenchWindow: 'Porte-fenêtre' };

/** Usages des pièces : consigne (°C), renouvellement d'air (vol/h). */
export const ROOM_USAGES: { id: string; label: string; tInt: number; airChange: number }[] = [
  { id: 'sejour', label: 'Séjour', tInt: 20, airChange: 0.5 },
  { id: 'sejourcuisine', label: 'Séjour avec cuisine ouverte', tInt: 20, airChange: 1 },
  { id: 'chambre', label: 'Chambre', tInt: 18, airChange: 0.5 },
  { id: 'cuisine', label: 'Cuisine', tInt: 20, airChange: 1.5 },
  { id: 'sdb', label: 'Salle de bains', tInt: 22, airChange: 1.5 },
  { id: 'wc', label: 'WC', tInt: 18, airChange: 1.5 },
  { id: 'bureau', label: 'Bureau', tInt: 20, airChange: 0.5 },
  { id: 'circulation', label: 'Entrée, circulation', tInt: 18, airChange: 0.5 },
  { id: 'cellier', label: 'Cellier, buanderie', tInt: 15, airChange: 0.5 },
  { id: 'garage', label: 'Garage (non chauffé)', tInt: 5, airChange: 0.5 },
  { id: 'commun', label: 'Parties communes (escalier, circulation)', tInt: 15, airChange: 0.5 },
  { id: 'autre', label: 'Autre', tInt: 19, airChange: 0.5 },
];

export const usageOf = (id: string) => ROOM_USAGES.find((u) => u.id === id) ?? ROOM_USAGES[ROOM_USAGES.length - 1]!;

export function defaultRoom(usage = 'sejour', n = 1): RoomInfo {
  const u = usageOf(usage);
  return { kind: 'room', name: u.label, number: String(n), usage: u.id, tInt: u.tInt, height: 2500, zone: 'Zone 1', floor: 'chauffe', Ufloor: 0.25, ceiling: 'chauffe', Uceil: 0.15, airChange: u.airChange, flow: 0 };
}

/** Aire signée (sens trigo > 0) d'un contour plan. */
export function signedArea(pts: Vec3[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
    s += p.x * q.y - q.x * p.y;
  }
  return s / 2;
}

/** Centre de gravité d'un contour plan (moyenne des sommets si aire nulle). */
export function centroid(pts: Vec3[]): Vec3 {
  const A = signedArea(pts);
  if (Math.abs(A) < 1e-12) {
    const k = 1 / (pts.length || 1);
    return pts.reduce((c, p) => ({ x: c.x + p.x * k, y: c.y + p.y * k, z: c.z + p.z * k }), { x: 0, y: 0, z: 0 });
  }
  let cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
    const c = p.x * q.y - q.x * p.y;
    cx += (p.x + q.x) * c;
    cy += (p.y + q.y) * c;
  }
  return { x: cx / (6 * A), y: cy / (6 * A), z: pts[0]?.z ?? 0 };
}

/** Point dans un contour plan (règle pair-impair). */
export function inside(p: Vec3, pts: Vec3[]): boolean {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!, b = pts[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** Texte de l'étiquette d'une pièce (nom, numéro, aire en m², consigne). */
export function roomLabel(r: RoomInfo, areaM2: number, extra?: string): string {
  return [`${r.number ? r.number + ' – ' : ''}${r.name}`, `${areaM2.toFixed(2).replace('.', ',')} m² – ${r.tInt} °C`, ...(extra ? [extra] : [])].join('\n');
}
