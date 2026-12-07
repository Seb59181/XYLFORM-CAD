/**
 * Contraintes d'assemblage : axe d'une face cylindrique lu sur le maillage, plaquer, aligner,
 * axes confondus, insertion.
 */
import { describe, expect, it } from 'vitest';
import { axisMatrix, cylinderInfo, insertMatrix, planeMatrix } from '../src/core/geometry/assembly';
import { apply, applyVector } from '../src/core/math/affine';
import type { DisplayMesh } from '../src/kernel/protocol';

const V = (x: number, y: number, z: number) => ({ x, y, z });
const close = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, p = 6) => {
  expect(a.x).toBeCloseTo(b.x, p);
  expect(a.y).toBeCloseTo(b.y, p);
  expect(a.z).toBeCloseTo(b.z, p);
};

/** Cylindre d'axe (c, d) de rayon r et hauteur h, maillé en 32 facettes, face 0 ; disque du bas en face 1. */
function cylinderMesh(c: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, r: number, h: number): DisplayMesh {
  const l = Math.hypot(d.x, d.y, d.z);
  const u = V(d.x / l, d.y / l, d.z / l);
  const ex = Math.abs(u.x) < 0.9 ? V(0, u.z, -u.y) : V(-u.z, 0, u.x);
  const el = Math.hypot(ex.x, ex.y, ex.z);
  const e1 = V(ex.x / el, ex.y / el, ex.z / el);
  const e2 = V(u.y * e1.z - u.z * e1.y, u.z * e1.x - u.x * e1.z, u.x * e1.y - u.y * e1.x);
  const pos: number[] = [], idx: number[] = [], fid: number[] = [];
  const at = (a: number, t: number) => V(c.x + r * (Math.cos(a) * e1.x + Math.sin(a) * e2.x) + t * u.x, c.y + r * (Math.cos(a) * e1.y + Math.sin(a) * e2.y) + t * u.y, c.z + r * (Math.cos(a) * e1.z + Math.sin(a) * e2.z) + t * u.z);
  const push = (p: { x: number; y: number; z: number }) => (pos.push(p.x, p.y, p.z), pos.length / 3 - 1);
  const N = 32;
  for (let i = 0; i < N; i++) {
    const a0 = (2 * Math.PI * i) / N, a1 = (2 * Math.PI * (i + 1)) / N;
    const p0 = push(at(a0, 0)), p1 = push(at(a1, 0)), p2 = push(at(a1, h)), p3 = push(at(a0, h));
    idx.push(p0, p1, p2, p0, p2, p3);
    fid.push(0, 0);
    const cc = push(c), q0 = push(at(a0, 0)), q1 = push(at(a1, 0));
    idx.push(cc, q1, q0);
    fid.push(1);
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx), faceIds: new Uint32Array(fid) } as unknown as DisplayMesh;
}

describe('Contraintes d’assemblage', () => {
  it('axe et rayon d’une face cylindrique inclinée ; un disque plan n’est pas un cylindre', () => {
    const m = cylinderMesh(V(10, 20, 5), V(1, 1, 2), 4, 30);
    const a = cylinderInfo(m, 0)!;
    expect(a.radius).toBeCloseTo(4, 2);
    const d = V(1 / Math.sqrt(6), 1 / Math.sqrt(6), 2 / Math.sqrt(6));
    expect(Math.abs(a.dir.x * d.x + a.dir.y * d.y + a.dir.z * d.z)).toBeCloseTo(1, 5);
    // le point est sur l'axe
    const v = V(a.point.x - 10, a.point.y - 20, a.point.z - 5);
    const t = v.x * d.x + v.y * d.y + v.z * d.z;
    expect(Math.hypot(v.x - t * d.x, v.y - t * d.y, v.z - t * d.z)).toBeLessThan(1e-3);
    expect(cylinderInfo(m, 1)).toBeNull();
  });

  it('plaquer et aligner deux faces', () => {
    const fixed = { point: V(0, 0, 10), normal: V(0, 0, 1) };
    const moving = { point: V(50, 3, 0), normal: V(1, 0, 0) };
    const m = planeMatrix(fixed, moving, 'mate', 0.5);
    close(applyVector(m, moving.normal), V(0, 0, -1));
    expect(apply(m, moving.point).z).toBeCloseTo(10.5);
    const f = planeMatrix(fixed, moving, 'flush');
    close(applyVector(f, moving.normal), V(0, 0, 1));
    expect(apply(f, moving.point).z).toBeCloseTo(10);
  });

  it('axes confondus et insertion avec appui', () => {
    const hole = { point: V(100, 0, 0), dir: V(0, 0, 1), radius: 3.2 };
    const screw = { point: V(0, 0, 0), dir: V(1, 0, 0), radius: 3 };
    const m = axisMatrix(hole, screw);
    const p = apply(m, V(7, 0, 0));
    expect(p.x).toBeCloseTo(100);
    expect(p.y).toBeCloseTo(0);
    // vis : dessous de tête en x = 2 (normale -x), plaque : dessus en z = 8 (normale +z)
    const ins = insertMatrix(hole, screw, { point: V(100, 0, 8), normal: V(0, 0, 1) }, { point: V(2, 0, 0), normal: V(-1, 0, 0) });
    const head = apply(ins, V(2, 0, 0));
    expect(head.z).toBeCloseTo(8);
    expect(head.x).toBeCloseTo(100);
    expect(applyVector(ins, V(-1, 0, 0)).z).toBeCloseTo(-1);
  });
});

import { meshVolume, subdivide, weld } from '../src/core/geometry/subdivide';

describe('Maillages de subdivision', () => {
  it('un cube soudé puis lissé reste fermé et s’arrondit (volume réduit)', () => {
    // cube 0..10 : 8 sommets dupliqués par face comme le maillage d'affichage
    const c = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10]];
    const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
    const pos: number[] = [], idx: number[] = [];
    for (const q of quads) {
      const b = pos.length / 3;
      for (const i of q) pos.push(...c[i]!);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    const w = weld(pos, idx);
    expect(w.positions.length / 3).toBe(8);
    expect(meshVolume(w)).toBeCloseTo(1000);
    const s = subdivide(w, 2);
    expect(s.indices.length / 3).toBe(12 * 16);
    const v = meshVolume(s);
    expect(v).toBeGreaterThan(300);
    expect(v).toBeLessThan(1000);
  });
});
