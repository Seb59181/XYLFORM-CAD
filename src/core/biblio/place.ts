/**
 * Aides de pose des symboles : collage au mur (le symbole se pose sur la ligne la plus proche,
 * tourné pour lui faire face) et pose en série le long d'une ligne (nombre ou pas).
 */
import type { Vec3 } from '../commands/types';

export interface Seg {
  a: Vec3;
  b: Vec3;
}

export interface WallFit {
  /** Point posé sur le mur (projection du curseur). */
  point: Vec3;
  /** Angle (rad) qui tourne le haut du symbole (+Y) vers le côté du curseur. */
  angle: number;
  /** Distance du curseur au mur. */
  dist: number;
}

/**
 * Mur le plus proche du point, à moins de `maxDist` : point projeté sur le segment et angle qui
 * oriente le symbole perpendiculairement au mur, son haut (+Y) tourné vers le curseur (la pièce).
 */
export function wallFit(p: Vec3, segs: Seg[], maxDist: number): WallFit | null {
  let best: WallFit | null = null;
  for (const { a, b } of segs) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const L2 = dx * dx + dy * dy;
    if (L2 < 1e-18) continue;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
    const q = { x: a.x + dx * t, y: a.y + dy * t, z: a.z + (b.z - a.z) * t };
    const dist = Math.hypot(p.x - q.x, p.y - q.y);
    if (dist > maxDist || (best && dist >= best.dist)) continue;
    // côté du curseur : à gauche de a→b, le +Y local suit la normale gauche
    const left = dx * (p.y - a.y) - dy * (p.x - a.x) >= 0;
    const angle = norm(Math.atan2(dy, dx) + (left ? 0 : Math.PI));
    best = { point: { x: q.x, y: q.y, z: p.z }, angle, dist };
  }
  return best;
}

const norm = (a: number) => {
  const t = a % (2 * Math.PI);
  const r = t < 0 ? t + 2 * Math.PI : t;
  return Math.abs(r - 2 * Math.PI) < 1e-9 ? 0 : r;
};

/** Segments d'une suite de polylignes (contours des objets du dessin). */
export function segmentsOf(polylines: Vec3[][]): Seg[] {
  const out: Seg[] = [];
  for (const pl of polylines) for (let i = 1; i < pl.length; i++) out.push({ a: pl[i - 1]!, b: pl[i]! });
  return out;
}

export interface SeriesOptions {
  /** Nombre de symboles, extrémités comprises (1 : au milieu). */
  count?: number;
  /** Pas entre deux symboles, depuis le début. */
  pitch?: number;
}

/** Points d'une pose en série de `a` à `b` (par nombre, ou par pas depuis `a`). */
export function seriesPoints(a: Vec3, b: Vec3, o: SeriesOptions): Vec3[] {
  const L = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  const at = (t: number): Vec3 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
  if (o.pitch && o.pitch > 0) {
    if (L < 1e-12) return [a];
    const n = Math.min(10000, Math.floor(L / o.pitch + 1e-9));
    return Array.from({ length: n + 1 }, (_, i) => at((i * o.pitch!) / L));
  }
  const n = Math.max(1, Math.min(10000, Math.round(o.count ?? 2)));
  if (n === 1) return [at(0.5)];
  return Array.from({ length: n }, (_, i) => at(i / (n - 1)));
}
