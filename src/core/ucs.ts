/**
 * Système de coordonnées utilisateur (SCU) : repère orthonormé (origine, axes X = u, Y = v,
 * Z = n) dans lequel se font les saisies, la grille, l'ortho et le polaire. Le SCU général
 * (absent) est le repère du dessin. Les SCU nommés sont enregistrés avec le dessin.
 */
import type { Vec3 } from './commands/types';

export interface UcsFrame {
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  n: Vec3;
}

export interface NamedUcs extends UcsFrame {
  name: string;
}

export const WORLD: UcsFrame = { origin: { x: 0, y: 0, z: 0 }, u: { x: 1, y: 0, z: 0 }, v: { x: 0, y: 1, z: 0 }, n: { x: 0, y: 0, z: 1 } };

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
function unit(a: Vec3): Vec3 | null {
  const l = len(a);
  return l < 1e-12 ? null : { x: a.x / l, y: a.y / l, z: a.z / l };
}
const clean = (a: Vec3): Vec3 => ({ x: Math.abs(a.x) < 1e-13 ? 0 : a.x, y: Math.abs(a.y) < 1e-13 ? 0 : a.y, z: Math.abs(a.z) < 1e-13 ? 0 : a.z });

/** Point du SCU → coordonnées du dessin. */
export function toWorld(f: UcsFrame, p: Vec3): Vec3 {
  return {
    x: f.origin.x + f.u.x * p.x + f.v.x * p.y + f.n.x * p.z,
    y: f.origin.y + f.u.y * p.x + f.v.y * p.y + f.n.y * p.z,
    z: f.origin.z + f.u.z * p.x + f.v.z * p.y + f.n.z * p.z,
  };
}

/** Vecteur du SCU → vecteur du dessin. */
export function dirToWorld(f: UcsFrame, d: Vec3): Vec3 {
  return { x: f.u.x * d.x + f.v.x * d.y + f.n.x * d.z, y: f.u.y * d.x + f.v.y * d.y + f.n.y * d.z, z: f.u.z * d.x + f.v.z * d.y + f.n.z * d.z };
}

/** Point du dessin → coordonnées dans le SCU. */
export function toLocal(f: UcsFrame, p: Vec3): Vec3 {
  const d = sub(p, f.origin);
  return { x: dot(d, f.u), y: dot(d, f.v), z: dot(d, f.n) };
}

/** Le repère est le SCU général (à la précision près). */
export function isWorld(f: UcsFrame | null | undefined): boolean {
  if (!f) return true;
  const e = 1e-9;
  return len(f.origin) < e && Math.abs(f.u.x - 1) < e && Math.abs(f.v.y - 1) < e && Math.abs(f.n.z - 1) < e;
}

/** Le SCU est parallèle au plan XY du dessin (rotation autour de Z et déplacement seulement). */
export const isFlat = (f: UcsFrame | null | undefined): boolean => !f || Math.abs(f.n.z - 1) < 1e-9;

/** Repère par 3 points : origine, point sur l'axe X, point du côté Y positif du plan XY. */
export function frameFrom3Points(o: Vec3, px: Vec3, py?: Vec3): UcsFrame | null {
  const u = unit(sub(px, o));
  if (!u) return null;
  let yDir = py ? sub(py, o) : null;
  // sans troisième point : Y horizontal si possible (perpendiculaire à X dans le plan du sol)
  if (!yDir || len(cross(u, yDir)) < 1e-9 * Math.max(1, len(yDir))) yDir = Math.abs(u.z) < 0.999 ? cross({ x: 0, y: 0, z: 1 }, u) : { x: 0, y: 1, z: 0 };
  const n = unit(cross(u, yDir));
  if (!n) return null;
  const v = cross(n, u);
  return { origin: { ...o }, u: clean(u), v: clean(v), n: clean(n) };
}

/** Repère de normale `n` : X horizontal (Z × n), Y vers le haut de la pente. */
export function frameFromNormal(origin: Vec3, normal: Vec3): UcsFrame | null {
  const n = unit(normal);
  if (!n) return null;
  const u = Math.abs(n.z) > 0.999999 ? { x: n.z > 0 ? 1 : -1, y: 0, z: 0 } : unit({ x: -n.y, y: n.x, z: 0 })!;
  const v = cross(n, u);
  return { origin: { ...origin }, u: clean(u), v: clean(v), n: clean(n) };
}

/** Rotation du SCU autour de son axe X, Y ou Z (angle en radians, sens trigonométrique). */
export function rotateFrame(f: UcsFrame, axis: 'X' | 'Y' | 'Z', a: number): UcsFrame {
  const c = Math.cos(a), s = Math.sin(a);
  const rot = (p: Vec3, q: Vec3): [Vec3, Vec3] => [
    { x: p.x * c + q.x * s, y: p.y * c + q.y * s, z: p.z * c + q.z * s },
    { x: q.x * c - p.x * s, y: q.y * c - p.y * s, z: q.z * c - p.z * s },
  ];
  if (axis === 'Z') {
    const [u, v] = rot(f.u, f.v);
    return { ...f, u: clean(u), v: clean(v) };
  }
  if (axis === 'X') {
    const [v, n] = rot(f.v, f.n);
    return { ...f, v: clean(v), n: clean(n) };
  }
  const [n, u] = rot(f.n, f.u);
  return { ...f, n: clean(n), u: clean(u) };
}

/** Normalise un repère lu dans un fichier (axes unitaires, orthogonaux) ; null s'il est dégénéré. */
export function sanitizeFrame(f: Partial<UcsFrame> | null | undefined): UcsFrame | null {
  if (!f?.origin || !f.u || !f.v) return null;
  const r = frameFrom3Points(f.origin, { x: f.origin.x + f.u.x, y: f.origin.y + f.u.y, z: f.origin.z + f.u.z }, { x: f.origin.x + f.v.x, y: f.origin.y + f.v.y, z: f.origin.z + f.v.z });
  return r;
}

/** Angle (radians) de l'axe X du SCU dans le plan XY du dessin. */
export const frameAngle = (f: UcsFrame) => Math.atan2(f.u.y, f.u.x);

let active: UcsFrame | null = null;
/** SCU courant du dessin affiché (posé par l'application), pour les constructions dans son plan. */
export function setActiveUcs(f: UcsFrame | null): void {
  active = f && !isWorld(f) ? f : null;
}
export const activeUcs = (): UcsFrame | null => active;
