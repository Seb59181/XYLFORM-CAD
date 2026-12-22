/**
 * Détection des conflits entre réseaux (tuyaux, gaines, chemins de câbles), murs et structure
 * (poutres, poteaux) :
 *   - deux réseaux trop proches (distance entre axes < somme des rayons + écart minimal) ;
 *   - un réseau qui longe l'intérieur d'un mur ;
 *   - un réseau qui touche une poutre ou un poteau (boîte englobante) ;
 *   - un réseau qui traverse un mur : réservation à prévoir (position et taille), sans conflit.
 * Toutes les longueurs sont dans l'unité du dessin.
 */
import type { Vec3 } from '../commands/types';

export interface ClashRun {
  handle: string;
  /** « Tuyau EF 16×2 », « Gaine SOU Ø160 »… */
  label: string;
  points: Vec3[];
  /** Rayon d'encombrement (unités du dessin). */
  r: number;
}
export interface ClashWall {
  handle: string;
  /** Contour en plan (sommets dans l'ordre), altitudes basse et haute. */
  outline: Vec3[];
  z0: number;
  z1: number;
  thickness: number;
}
export interface ClashObstacle {
  handle: string;
  label: string;
  min: Vec3;
  max: Vec3;
}

export interface Clash {
  kind: 'reseaux' | 'mur' | 'structure' | 'traversee';
  a: string;
  b: string;
  at: Vec3;
  text: string;
  /** Traversée : taille de la réservation (diamètre ou côté, unités du dessin). */
  size?: number;
}

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const mul = (a: Vec3, k: number): Vec3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/** Points les plus proches de deux segments [p1,q1] et [p2,q2] et leur distance. */
export function segmentDistance(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): { d: number; c1: Vec3; c2: Vec3 } {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s: number, t: number;
  if (a <= 1e-18 && e <= 1e-18) (s = 0), (t = 0);
  else if (a <= 1e-18) (s = 0), (t = clamp(f / e, 0, 1));
  else {
    const c = dot(d1, r);
    if (e <= 1e-18) (t = 0), (s = clamp(-c / a, 0, 1));
    else {
      const b = dot(d1, d2), den = a * e - b * b;
      s = den > 1e-18 ? clamp((b * f - c * e) / den, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) (t = 0), (s = clamp(-c / a, 0, 1));
      else if (t > 1) (t = 1), (s = clamp((b - c) / a, 0, 1));
    }
  }
  const c1 = add(p1, mul(d1, s)), c2 = add(p2, mul(d2, t));
  return { d: len(sub(c1, c2)), c1, c2 };
}

/** Partie d'un segment à l'intérieur d'un polygone convexe en plan (paramètres t0, t1), ou null. */
export function clipConvex(p: Vec3, q: Vec3, poly: Vec3[]): [number, number] | null {
  let t0 = 0, t1 = 1;
  const n = poly.length;
  // orientation du polygone
  let area = 0;
  for (let i = 0; i < n; i++) area += poly[i]!.x * poly[(i + 1) % n]!.y - poly[(i + 1) % n]!.x * poly[i]!.y;
  const sgn = area >= 0 ? 1 : -1;
  const dx = q.x - p.x, dy = q.y - p.y;
  for (let i = 0; i < n; i++) {
    const a = poly[i]!, b = poly[(i + 1) % n]!;
    // normale intérieure
    const nx = -(b.y - a.y) * sgn, ny = (b.x - a.x) * sgn;
    const num = nx * (p.x - a.x) + ny * (p.y - a.y);
    const den = nx * dx + ny * dy;
    if (Math.abs(den) < 1e-15) {
      if (num < 0) return null;
      continue;
    }
    const t = -num / den;
    if (den > 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return t1 - t0 > 1e-12 ? [t0, t1] : null;
}

/** Intersection segment / boîte (paramètres), boîte déjà grossie du rayon. */
function clipBox(p: Vec3, q: Vec3, min: Vec3, max: Vec3): [number, number] | null {
  let t0 = 0, t1 = 1;
  for (const k of ['x', 'y', 'z'] as const) {
    const d = q[k] - p[k];
    if (Math.abs(d) < 1e-15) {
      if (p[k] < min[k] || p[k] > max[k]) return null;
      continue;
    }
    let a = (min[k] - p[k]) / d, b = (max[k] - p[k]) / d;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

const lerp = (p: Vec3, q: Vec3, t: number): Vec3 => add(p, mul(sub(q, p), t));

/**
 * Conflits d'un ensemble de réseaux. `clearance` : écart minimal entre deux réseaux (unités du
 * dessin). Deux réseaux qui se rejoignent (extrémité de l'un sur l'autre) ne sont pas en conflit.
 */
export function detectClashes(runs: ClashRun[], walls: ClashWall[], obstacles: ClashObstacle[], clearance: number): Clash[] {
  const out: Clash[] = [];
  // réseaux entre eux
  for (let i = 0; i < runs.length; i++) {
    for (let j = i + 1; j < runs.length; j++) {
      const A = runs[i]!, B = runs[j]!;
      const lim = A.r + B.r + clearance;
      const joinTol = A.r + B.r + 1e-9;
      const ends = (R: ClashRun) => [R.points[0]!, R.points[R.points.length - 1]!];
      const near = (p: Vec3, R: ClashRun) => R.points.some((_, k) => k > 0 && segmentDistance(p, p, R.points[k - 1]!, R.points[k]!).d <= joinTol);
      if (ends(A).some((p) => near(p, B)) || ends(B).some((p) => near(p, A))) continue;
      let best: { d: number; c1: Vec3; c2: Vec3 } | null = null;
      for (let a = 1; a < A.points.length; a++)
        for (let b = 1; b < B.points.length; b++) {
          const s = segmentDistance(A.points[a - 1]!, A.points[a]!, B.points[b - 1]!, B.points[b]!);
          if (!best || s.d < best.d) best = s;
        }
      if (best && best.d < lim) {
        const gap = best.d - A.r - B.r;
        out.push({ kind: 'reseaux', a: A.handle, b: B.handle, at: lerp(best.c1, best.c2, 0.5), text: `${A.label} / ${B.label} : ${gap < 0 ? 'se touchent' : 'trop proches'}` });
      }
    }
  }
  // réseaux / murs
  for (const R of runs) {
    for (const W of walls) {
      for (let k = 1; k < R.points.length; k++) {
        const p = R.points[k - 1]!, q = R.points[k]!;
        const c = clipConvex(p, q, W.outline);
        if (!c) continue;
        const a = lerp(p, q, c[0]), b = lerp(p, q, c[1]);
        const zLo = Math.min(a.z, b.z) - R.r, zHi = Math.max(a.z, b.z) + R.r;
        if (zHi <= W.z0 || zLo >= W.z1) continue;
        const inPlan = Math.hypot(b.x - a.x, b.y - a.y);
        const mid = lerp(a, b, 0.5);
        if (inPlan > W.thickness * 1.5 + 2 * R.r) out.push({ kind: 'mur', a: R.handle, b: W.handle, at: mid, text: `${R.label} dans l’épaisseur d’un mur` });
        else out.push({ kind: 'traversee', a: R.handle, b: W.handle, at: mid, size: 2 * R.r + 2 * clearance, text: `${R.label} traverse un mur : réservation` });
      }
    }
    // réseaux / structure
    for (const O of obstacles) {
      const min = sub(O.min, { x: R.r, y: R.r, z: R.r }), max = add(O.max, { x: R.r, y: R.r, z: R.r });
      for (let k = 1; k < R.points.length; k++) {
        const p = R.points[k - 1]!, q = R.points[k]!;
        const c = clipBox(p, q, min, max);
        if (!c) continue;
        out.push({ kind: 'structure', a: R.handle, b: O.handle, at: lerp(p, q, (c[0] + c[1]) / 2), text: `${R.label} / ${O.label}` });
        break;
      }
    }
  }
  return out;
}

export const CLASH_LABELS: Record<Clash['kind'], string> = { reseaux: 'Réseaux trop proches', mur: 'Réseau dans un mur', structure: 'Réseau contre la structure', traversee: 'Traversée de mur (réservation)' };
