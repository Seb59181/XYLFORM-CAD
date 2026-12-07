/**
 * Édition de faces (noyau B-rep) : supprimer, déplacer, tourner, décaler, dépouille, copier.
 * Lent (WASM) : OCC=1 npx vitest run tests/faceedit.test.ts
 */
import { beforeAll, describe, expect, it } from 'vitest';
import initOpenCascade from 'opencascade.js/dist/node.js';
import { OccKernel } from '../src/kernel/OccKernel';
import { faceInfo } from '../src/core/geometry/faces';
import type { SolidResult } from '../src/kernel/protocol';

let k: OccKernel;
const P = (x: number, y: number, z: number) => ({ x, y, z });

/** Indice de la face dont la normale et le centre conviennent. */
function faceWhere(r: SolidResult, pred: (n: { x: number; y: number; z: number }, c: { x: number; y: number; z: number }, planar: boolean) => boolean): number[] {
  const ids = [...new Set(Array.from(r.display.faceIds ?? []))];
  return ids.filter((i) => {
    const f = faceInfo(r.display, i);
    return !!f && pred(f.normal, f.centroid, f.planar);
  });
}

/** Plaque 100 × 60 × 10 percée d'un trou Ø10 en (30, 30). */
function plateWithHole(): SolidResult {
  const plate = k.box(P(0, 0, 0), P(100, 60, 10));
  const hole = k.cylinder(P(30, 30, -1), 5, 12);
  return k.boolean('subtract', [plate.shapeId], [hole.shapeId]);
}

describe.skipIf(!process.env.OCC)('Édition de faces', () => {
  beforeAll(async () => {
    k = new OccKernel(await initOpenCascade());
  }, 120_000);

  it('supprimer : le trou disparaît', () => {
    const s = plateWithHole();
    const hole = faceWhere(s, (_n, _c, planar) => !planar);
    expect(hole.length).toBeGreaterThan(0);
    const r = k.faceEdit({ op: 'faceEdit', shapeId: s.shapeId, faces: hole, mode: 'delete' });
    expect(k.check(r.shapeId).volume).toBeCloseTo(100 * 60 * 10, 3);
  });

  it('déplacer : le trou suit, le volume reste', () => {
    const s = plateWithHole();
    const v0 = k.check(s.shapeId).volume;
    const hole = faceWhere(s, (_n, _c, planar) => !planar);
    const r = k.faceEdit({ op: 'faceEdit', shapeId: s.shapeId, faces: hole, mode: 'move', vector: P(40, 0, 0) });
    expect(k.check(r.shapeId).volume).toBeCloseTo(v0, 2);
    const cyl = faceWhere(r, (_n, _c, planar) => !planar).map((i) => faceInfo(r.display, i)!.centroid.x);
    expect(cyl.every((x) => Math.abs(x - 70) < 1)).toBe(true);
  });

  it('déplacer une face de bord : la boîte s’allonge', () => {
    const b = k.box(P(0, 0, 0), P(10, 10, 10));
    const right = faceWhere(b, (n) => n.x > 0.99);
    const r = k.faceEdit({ op: 'faceEdit', shapeId: b.shapeId, faces: right, mode: 'move', vector: P(5, 0, 0) });
    expect(k.check(r.shapeId).volume).toBeCloseTo(1500, 3);
  });

  it('décaler deux faces planes', () => {
    const b = k.box(P(0, 0, 0), P(10, 10, 10));
    const faces = faceWhere(b, (n) => n.x > 0.99 || n.z > 0.99);
    const r = k.faceEdit({ op: 'faceEdit', shapeId: b.shapeId, faces, mode: 'offset', distance: 2 });
    expect(k.check(r.shapeId).volume).toBeCloseTo(12 * 10 * 12, 3);
    const back = k.faceEdit({ op: 'faceEdit', shapeId: b.shapeId, faces: faceWhere(b, (n) => n.x > 0.99), mode: 'offset', distance: -3 });
    expect(k.check(back.shapeId).volume).toBeCloseTo(700, 3);
  });

  it('tourner un bossage', () => {
    const base = k.box(P(0, 0, 0), P(100, 100, 10));
    const boss = k.box(P(40, 10, 10), P(20, 40, 10));
    const s = k.boolean('union', [base.shapeId], [boss.shapeId]);
    const v0 = k.check(s.shapeId).volume;
    const faces = faceWhere(s, (n, c) => c.z > 10 + 1e-6 && (n.z > 0.99 || Math.abs(n.z) < 1e-6));
    expect(faces.length).toBe(5);
    const r = k.faceEdit({ op: 'faceEdit', shapeId: s.shapeId, faces, mode: 'rotate', origin: P(50, 50, 0), dir: P(0, 0, 1), angleDeg: 90 });
    expect(k.check(r.shapeId).volume).toBeCloseTo(v0, 2);
  });

  it('dépouille de 5° sur les côtés', () => {
    const b = k.box(P(0, 0, 0), P(20, 20, 10));
    const sides = faceWhere(b, (n) => Math.abs(n.z) < 1e-6);
    const r = k.faceEdit({ op: 'faceEdit', shapeId: b.shapeId, faces: sides, mode: 'taper', dir: P(0, 0, 1), origin: P(0, 0, 0), angleDeg: 5 });
    const v = k.check(r.shapeId).volume;
    expect(v).toBeLessThan(4000);
    expect(v).toBeGreaterThan(3000);
  });

  it('copier une face en surface', () => {
    const b = k.box(P(0, 0, 0), P(10, 10, 10));
    const top = faceWhere(b, (n) => n.z > 0.99);
    const r = k.copyFaces(b.shapeId, top, P(0, 0, 20));
    const c = k.check(r.shapeId);
    expect(c.solids).toBe(0);
    expect(c.faces).toBe(1);
  });

  it('réparer : les 6 faces d’une boîte copiées en deux coques se recousent en solide', () => {
    const b = k.box(P(0, 0, 0), P(10, 20, 30));
    const ids = [...new Set(Array.from(b.display.faceIds))];
    const a = k.copyFaces(b.shapeId, ids.slice(0, 3), P(0, 0, 0));
    const c = k.copyFaces(b.shapeId, ids.slice(3), P(0, 0, 0));
    expect(a.display.solidCount).toBe(0);
    const r = k.heal([a.shapeId, c.shapeId], 1e-3);
    expect(r.display.solidCount).toBe(1);
    expect(r.display.volume).toBeCloseTo(6000, 3);
  });
});
