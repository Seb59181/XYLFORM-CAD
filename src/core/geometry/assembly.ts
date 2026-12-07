/**
 * Contraintes d'assemblage (positionnement) : faces planes plaquées ou alignées, axes de
 * cylindres confondus, insertion (axe + appui). Les faces sont lues sur le maillage
 * d'affichage : normale et centre des faces planes, axe et rayon des faces cylindriques.
 */
import type { Vec3 } from '../commands/types';
import { add, apply, applyVector, cross, dot, len, multiply, norm, rotationAxis, scale, sub, translation, type Affine } from '../math/affine';
import type { DisplayMesh } from '../../kernel/protocol';

export interface Plane {
  point: Vec3;
  normal: Vec3;
}
export interface Axis {
  point: Vec3;
  dir: Vec3;
  radius?: number;
}

type M3 = [number, number, number, number, number, number, number, number, number];

function mulM3(m: M3, v: Vec3): Vec3 {
  return { x: m[0] * v.x + m[1] * v.y + m[2] * v.z, y: m[3] * v.x + m[4] * v.y + m[5] * v.z, z: m[6] * v.x + m[7] * v.y + m[8] * v.z };
}

/** Vecteur propre de plus grande valeur propre d'une matrice symétrique (itération de puissance). */
function topEigen(m: M3, seed: Vec3): { v: Vec3; l: number } {
  let v = norm(seed);
  for (let i = 0; i < 200; i++) {
    const w = mulM3(m, v);
    const l = len(w);
    if (l < 1e-300) return { v, l: 0 };
    v = scale(w, 1 / l);
  }
  return { v, l: dot(v, mulM3(m, v)) };
}

/** Axe et rayon d'une face cylindrique (null si la face n'est pas un cylindre). */
export function cylinderInfo(d: DisplayMesh, face: number): Axis | null {
  const P = d.positions, I = d.indices;
  const vt = (i: number): Vec3 => ({ x: P[3 * i]!, y: P[3 * i + 1]!, z: P[3 * i + 2]! });
  const M: M3 = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const pts: Vec3[] = [];
  let area = 0;
  for (let t = 0; t < d.faceIds.length; t++) {
    if (d.faceIds[t] !== face) continue;
    const a = vt(I[3 * t]!), b = vt(I[3 * t + 1]!), c = vt(I[3 * t + 2]!);
    const n = cross(sub(b, a), sub(c, a));
    const ar = len(n) / 2;
    if (ar <= 0) continue;
    const u = scale(n, 1 / (2 * ar));
    M[0] += ar * u.x * u.x; M[1] += ar * u.x * u.y; M[2] += ar * u.x * u.z;
    M[3] += ar * u.y * u.x; M[4] += ar * u.y * u.y; M[5] += ar * u.y * u.z;
    M[6] += ar * u.z * u.x; M[7] += ar * u.z * u.y; M[8] += ar * u.z * u.z;
    area += ar;
    pts.push(a, b, c);
  }
  if (area <= 0 || pts.length < 9) return null;
  // axe = direction de plus petite valeur propre de M : plus grande de (tr·I − M)
  const tr = M[0] + M[4] + M[8];
  const C: M3 = [tr - M[0], -M[1], -M[2], -M[3], tr - M[4], -M[5], -M[6], -M[7], tr - M[8]];
  const e1 = topEigen(C, { x: 0.31, y: 0.57, z: 0.76 });
  const axis = e1.v;
  const smallest = (tr - e1.l) / area;
  // normales toutes dans un plan (≈ 0) et pas toutes identiques (face plane)
  const spread = (tr - smallest * area) / area; // somme des deux autres valeurs
  if (smallest > 0.02 || spread < 0.05) return null;
  const big = topEigen(M, { x: 0.8, y: -0.3, z: 0.5 });
  if (big.l / area > 0.985) return null; // une seule direction de normale : plan
  // cercle des sommets projetés sur le plan perpendiculaire à l'axe (moindres carrés)
  const ex = norm(Math.abs(axis.x) < 0.9 ? cross(axis, { x: 1, y: 0, z: 0 }) : cross(axis, { x: 0, y: 1, z: 0 }));
  const ey = cross(axis, ex);
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, sxz = 0, syz = 0, sz = 0, sAx = 0;
  const n = pts.length;
  for (const p of pts) {
    const x = dot(p, ex), y = dot(p, ey), z = x * x + y * y;
    sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y; sxz += x * z; syz += y * z; sz += z;
    sAx += dot(p, axis);
  }
  // [sxx sxy sx; sxy syy sy; sx sy n] [A B C] = [sxz syz sz] ; centre (A/2, B/2)
  const det = sxx * (syy * n - sy * sy) - sxy * (sxy * n - sy * sx) + sx * (sxy * sy - syy * sx);
  if (Math.abs(det) < 1e-18) return null;
  const A = (sxz * (syy * n - sy * sy) - sxy * (syz * n - sy * sz) + sx * (syz * sy - syy * sz)) / det;
  const B = (sxx * (syz * n - sz * sy) - sxz * (sxy * n - sy * sx) + sx * (sxy * sz - syz * sx)) / det;
  const Cc = (sxx * (syy * sz - sy * syz) - sxy * (sxy * sz - syz * sx) + sxz * (sxy * sy - syy * sx)) / det;
  const cx = A / 2, cy = B / 2;
  const r = Math.sqrt(Math.max(0, Cc + cx * cx + cy * cy));
  if (!(r > 0)) return null;
  const point = add(add(scale(ex, cx), scale(ey, cy)), scale(axis, sAx / n));
  return { point, dir: axis, radius: r };
}

/** Rotation minimale qui amène la direction `from` sur `to`, autour du point `c`. */
export function alignDirections(c: Vec3, from: Vec3, to: Vec3): Affine {
  const a = norm(from), b = norm(to);
  const cs = Math.max(-1, Math.min(1, dot(a, b)));
  if (cs > 1 - 1e-12) return translation({ x: 0, y: 0, z: 0 });
  let ax = cross(a, b);
  if (len(ax) < 1e-9) ax = Math.abs(a.x) < 0.9 ? cross(a, { x: 1, y: 0, z: 0 }) : cross(a, { x: 0, y: 1, z: 0 });
  return rotationAxis(c, norm(ax), Math.acos(cs));
}

/**
 * Plaquer (`mate` : faces face à face) ou aligner (`flush` : même sens) la face mobile sur la
 * face fixe, à `offset` près.
 */
export function planeMatrix(fixed: Plane, moving: Plane, mode: 'mate' | 'flush', offset = 0): Affine {
  const target = mode === 'mate' ? scale(fixed.normal, -1) : fixed.normal;
  const R = alignDirections(moving.point, moving.normal, target);
  const p = apply(R, moving.point);
  const n = norm(fixed.normal);
  // translation le long de la normale seulement : la face glisse dans son plan si on ne fait rien d'autre
  const d = dot(sub(fixed.point, p), n) + offset;
  return multiply(translation(scale(n, d)), R);
}

/** Axes confondus (sens le plus proche conservé), position le long de l'axe inchangée. */
export function axisMatrix(fixed: Axis, moving: Axis, flip = false): Affine {
  let to = norm(fixed.dir);
  if (dot(to, moving.dir) < 0) to = scale(to, -1);
  if (flip) to = scale(to, -1);
  const R = alignDirections(moving.point, moving.dir, to);
  const p = apply(R, moving.point);
  const v = sub(fixed.point, p);
  const perp = sub(v, scale(to, dot(v, to)));
  return multiply(translation(perp), R);
}

/** Applique une matrice à un plan ou à un axe. */
export const movePlane = (m: Affine, p: Plane): Plane => ({ point: apply(m, p.point), normal: norm(applyVector(m, p.normal)) });
export const moveAxis = (m: Affine, a: Axis): Axis => ({ ...a, point: apply(m, a.point), dir: norm(applyVector(m, a.dir)) });

/**
 * Insertion : axes confondus puis appui plan contre plan le long de l'axe (vis dans un trou,
 * axe dans un palier).
 */
export function insertMatrix(fixedAxis: Axis, movingAxis: Axis, fixedPlane: Plane, movingPlane: Plane, offset = 0): Affine {
  // sens choisi pour que les faces d'appui se fassent face
  let m1 = axisMatrix(fixedAxis, movingAxis);
  if (dot(movePlane(m1, movingPlane).normal, fixedPlane.normal) > 0) m1 = axisMatrix(fixedAxis, movingAxis, true);
  const mp = movePlane(m1, movingPlane);
  const ax = norm(fixedAxis.dir);
  const gap = dot(sub(fixedPlane.point, mp.point), ax);
  return multiply(translation(scale(ax, gap + offset * Math.sign(dot(fixedPlane.normal, ax) || 1))), m1);
}
