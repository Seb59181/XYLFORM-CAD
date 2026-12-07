/**
 * Outils 2D : MESURER, MODIFLONG, EDITPOLY, NUAGE, MULTILIGNE, ALIGNER, CONTOUR.
 */
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import type { Entity } from '../src/core/document/Document';
import { lengthen, lengthOf, measurePoints, multiline, revisionCloud, reversePolyline, insertVertex, removeVertex } from '../src/core/entities/tools2d';
import type { KernelClient } from '../src/kernel/KernelClient';

const kernel = { status: 'idle', busy: 0, generation: 0, onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const P = (x: number, y: number, z = 0) => ({ x, y, z });
const tick = () => new Promise((r) => setTimeout(r, 0));
async function run(app: AppHost, ...inputs: (string | { handle: string; point: { x: number; y: number; z: number } })[]) {
  for (const s of inputs) {
    if (typeof s === 'string') app.processor.submit(s);
    else app.processor.pickEntity(s);
    await tick();
    await tick();
  }
}
type Line = Extract<Entity, { type: 'LINE' }>;
type Poly = Extract<Entity, { type: 'POLYLINE' }>;
const line = (a: [number, number], b: [number, number]) => ({ type: 'LINE', start: P(...a), end: P(...b), layer: '0', handle: 'x' }) as Line;

describe('géométrie des outils 2D', () => {
  it('MESURER : points tous les 25 sur une ligne de 100 et sur une polyligne', () => {
    expect(measurePoints(line([0, 0], [100, 0]), 25).map((p) => p.point.x)).toEqual([25, 50, 75]);
    const pl = { type: 'POLYLINE', points: [P(0, 0), P(30, 0), P(30, 30)], closed: false, layer: '0', handle: 'p' } as Poly;
    const m = measurePoints(pl, 20);
    expect(m.length).toBe(2);
    expect(m[1]!.point.x).toBeCloseTo(30);
    expect(m[1]!.point.y).toBeCloseTo(10);
  });

  it('MODIFLONG : ligne allongée au bout, raccourcie au début ; arc', () => {
    const l = line([0, 0], [100, 0]);
    expect((lengthen(l, true, 20) as Partial<Line>).end!.x).toBeCloseTo(120);
    expect((lengthen(l, false, -30) as Partial<Line>).start!.x).toBeCloseTo(30);
    expect(typeof lengthen(l, true, -200)).toBe('string');
    const arc = { type: 'ARC', center: P(0, 0), radius: 10, startAngle: 0, endAngle: Math.PI / 2, layer: '0', handle: 'a' } as Entity;
    const r = lengthen(arc, true, (10 * Math.PI) / 2);
    expect(lengthOf({ ...arc, ...(r as object) } as Entity)).toBeCloseTo(10 * Math.PI);
  });

  it('EDITPOLY : inverser, ajouter puis supprimer un sommet', () => {
    const pl = { type: 'POLYLINE', points: [P(0, 0), P(10, 0), P(10, 10)], closed: false, layer: '0', handle: 'p' } as Poly;
    expect(reversePolyline(pl).points.map((p) => p.y)).toEqual([10, 0, 0]);
    const ins = insertVertex(pl, 0, P(5, 0));
    expect(ins.points.length).toBe(4);
    expect(removeVertex({ ...pl, ...ins }, 1)!.points.length).toBe(3);
  });

  it('NUAGE : arcs de même sens sur tout le contour', () => {
    const c = revisionCloud([P(0, 0), P(100, 0), P(100, 50), P(0, 50)], 10);
    expect(c.points.length).toBeGreaterThan(20);
    const signs = new Set(c.bulges.map((b) => Math.sign(b)));
    expect(signs.size).toBe(1);
  });

  it('MULTILIGNE : deux traits à ±e/2 et extrémités fermées', () => {
    const ents = multiline([P(0, 0), P(1000, 0)], false, 200, 'zero', true);
    const ys = ents.flatMap((e) => (e.type === 'POLYLINE' ? e.points.map((p) => p.y) : e.type === 'LINE' ? [e.start.y, e.end.y] : []));
    expect(Math.max(...ys)).toBeCloseTo(100);
    expect(Math.min(...ys)).toBeCloseTo(-100);
  });
});

describe('commandes des outils 2D', () => {
  it('MODIFLONG en mode Total, EDITPOLY Fermer', async () => {
    const app = new AppHost(registerAll, kernel);
    const h = app.addEntity({ type: 'LINE', start: P(0, 0), end: P(50, 0) });
    await run(app, 'MODIFLONG', 'T', '80', { handle: h, point: P(49, 0) }, '');
    expect(lengthOf(app.doc.get(h)!)).toBeCloseTo(80);
    const p = app.addEntity({ type: 'POLYLINE', points: [P(0, 10), P(10, 10), P(10, 20)], closed: false });
    await run(app, 'EDITPOLY', { handle: p, point: P(0, 10) }, 'F', '');
    expect((app.doc.get(p) as Poly).closed).toBe(true);
  });

  it('MULTILIGNE et NUAGE créent les objets, Ctrl+Z en une fois', async () => {
    const app = new AppHost(registerAll, kernel);
    const n0 = app.doc.all().length;
    await run(app, 'MULTILIGNE', 'E', '20', '0,0', '100,0', '100,100', '');
    const n1 = app.doc.all().length;
    expect(n1).toBeGreaterThan(n0);
    await run(app, 'NUAGE', '0,0', '50,30');
    expect(app.doc.all().length).toBe(n1 + 1);
    app.doc.undo();
    app.doc.undo();
    expect(app.doc.all().length).toBe(n0);
  });

  it('ALIGNER : déplacement + rotation de 90°', async () => {
    const app = new AppHost(registerAll, kernel);
    const h = app.addEntity({ type: 'LINE', start: P(0, 0), end: P(10, 0) });
    app.selection.set([h]);
    await run(app, 'ALIGNER', '0,0', '#100,100', '#10,0', '#100,110', 'N');
    const e = app.doc.get(h) as Line;
    expect(e.start.x).toBeCloseTo(100);
    expect(e.end.x).toBeCloseTo(100);
    expect(e.end.y).toBeCloseTo(110);
  });

  it('CONTOUR : polyligne fermée autour d’un point dans 4 lignes', async () => {
    const app = new AppHost(registerAll, kernel);
    for (const [a, b] of [[[0, 0], [100, 0]], [[100, 0], [100, 50]], [[100, 50], [0, 50]], [[0, 50], [0, 0]]] as [number, number][][]) app.addEntity({ type: 'LINE', start: P(...a!), end: P(...b!) });
    await run(app, 'CONTOUR', '#50,25', '');
    const pl = app.doc.all().find((e) => e.type === 'POLYLINE') as Poly;
    expect(pl?.closed).toBe(true);
    expect(pl.points.length).toBe(4);
  });
});
