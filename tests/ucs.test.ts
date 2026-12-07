/**
 * SCU : repères, saisie de coordonnées dans le SCU, commande SCU, SCU nommés, enregistrement.
 */
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import type { Entity } from '../src/core/document/Document';
import { parsePoint } from '../src/core/commands/InputParser';
import { frameFrom3Points, frameFromNormal, rotateFrame, toLocal, toWorld, WORLD } from '../src/core/ucs';
import { loadProject, saveProject } from '../src/io/project';
import type { KernelClient } from '../src/kernel/KernelClient';

const kernel = { status: 'idle', busy: 0, generation: 0, onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const P = (x: number, y: number, z = 0) => ({ x, y, z });
const tick = () => new Promise((r) => setTimeout(r, 0));
async function run(app: AppHost, ...inputs: string[]) {
  for (const s of inputs) {
    app.processor.submit(s);
    await tick();
  }
}
const close = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => {
  expect(a.x).toBeCloseTo(b.x, 9);
  expect(a.y).toBeCloseTo(b.y, 9);
  expect(a.z).toBeCloseTo(b.z, 9);
};

describe('Repères', () => {
  it('3 points, normale, rotation ; aller-retour local ↔ dessin', () => {
    const f = frameFrom3Points(P(10, 0, 0), P(10, 5, 0))!;
    close(f.u, P(0, 1, 0));
    close(f.v, P(-1, 0, 0));
    close(toWorld(f, P(2, 3, 0)), P(7, 2, 0));
    close(toLocal(f, P(7, 2, 4)), P(2, 3, 4));
    const wall = frameFromNormal(P(0, 0, 0), P(0, -1, 0))!; // façade sud
    close(wall.u, P(1, 0, 0));
    close(wall.v, P(0, 0, 1));
    const r = rotateFrame(WORLD, 'X', Math.PI / 2);
    close(r.v, P(0, 0, 1));
    close(r.n, P(0, -1, 0));
  });

  it('saisie : absolu et relatif dans le SCU, « * » = repère du dessin', () => {
    const f = rotateFrame({ ...WORLD, origin: P(100, 0, 0) }, 'Z', Math.PI / 2);
    const env = { lastPoint: P(100, 0, 0), ucs: f };
    close(parsePoint('10,0', env)!, P(100, 10, 0));
    close(parsePoint('@10,0', env)!, P(100, 10, 0));
    close(parsePoint('@10<90', env)!, P(90, 0, 0));
    close(parsePoint('*10,0', env)!, P(10, 0, 0));
    close(parsePoint('0,0,5', env)!, P(100, 0, 5));
  });
});

describe('Commande SCU', () => {
  it('origine + rotation Z : rectangle aligné sur le SCU ; Général ; Précédent', async () => {
    const app = new AppHost(registerAll, kernel);
    await run(app, 'SCU', '50,50', '');
    close(app.doc.ucs!.origin, P(50, 50, 0));
    await run(app, 'SCU', 'Z', '30');
    expect((Math.atan2(app.doc.ucs!.u.y, app.doc.ucs!.u.x) * 180) / Math.PI).toBeCloseTo(30, 9);
    await run(app, 'RECTANGLE', '0,0', '20,10');
    const rect = app.doc.all().find((e) => e.type === 'POLYLINE') as Extract<Entity, { type: 'POLYLINE' }>;
    close(rect.points[0]!, P(50, 50, 0));
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    close(rect.points[1]!, P(50 + 20 * c, 50 + 20 * s, 0));
    close(rect.points[2]!, P(50 + 20 * c - 10 * s, 50 + 20 * s + 10 * c, 0));
    await run(app, 'SCU', 'P');
    expect((Math.atan2(app.doc.ucs!.u.y, app.doc.ucs!.u.x) * 180) / Math.PI).toBeCloseTo(0, 9);
    await run(app, 'SCU', 'G');
    expect(app.doc.ucs).toBeNull();
  });

  it('SCU vertical (axe Z) : ligne tracée dans la façade', async () => {
    const app = new AppHost(registerAll, kernel);
    await run(app, 'SCU', 'AZ', '0,0,0', '0,-1,0');
    await run(app, 'LIGNE', '0,0', '@0,3', '');
    const l = app.doc.all().find((e) => e.type === 'LINE') as Extract<Entity, { type: 'LINE' }>;
    close(l.end, P(0, 0, 3));
  });

  it('SCU nommés : enregistrer, restaurer, garder dans le .xcad', async () => {
    const app = new AppHost(registerAll, kernel);
    await run(app, 'SCU', '0,0,0', '0,10,0', '');
    await run(app, 'SCU', 'N', 'E', 'Pignon');
    expect(app.doc.namedUcs.map((u) => u.name)).toEqual(['Pignon']);
    await run(app, 'SCU', 'G');
    await run(app, 'SCU', 'N', 'R', 'Pignon');
    close(app.doc.ucs!.u, P(0, 1, 0));
    const other = new AppHost(registerAll, kernel);
    await loadProject(other, await saveProject(app), 'u.xcad');
    expect(other.doc.namedUcs[0]?.name).toBe('Pignon');
    close(other.doc.ucs!.u, P(0, 1, 0));
    expect(other.processor.ucs).toEqual(other.doc.ucs);
  });
});
