/**
 * Ouverture rapide des grands dessins : copie du maillage d'affichage dans le `.xcad`,
 * solides relus par paquets sans contrôle ni remaillage, avancement signalé.
 */
import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import initOpenCascade from 'opencascade.js/dist/node.js';
import { decodeDisplay, encodeDisplay, hasMesh } from '../src/io/meshCache';
import type { DisplayMesh, KernelRequest, SolidResult } from '../src/kernel/protocol';
import { OccKernel } from '../src/kernel/OccKernel';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { run as runKernel } from '../src/kernel/dispatch';
import type { KernelClient } from '../src/kernel/KernelClient';
import { loadProject, saveProject } from '../src/io/project';

const sample = (): DisplayMesh => ({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
  indices: new Uint32Array([0, 1, 2, 0, 1, 3, 1, 2, 3, 0, 2, 3]),
  faceIds: new Uint32Array([0, 1, 2, 3]),
  edgePoints: new Float32Array([0, 0, 0, 1, 0, 0]),
  edgeOffsets: new Uint32Array([0, 2]),
  volume: 1 / 6,
  area: 2.37,
  bbox: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } },
  faceCount: 4,
  edgeCount: 6,
  solidCount: 1,
});

describe('copie du maillage d’affichage (.xcad)', () => {
  it('aller-retour exact', () => {
    const d = sample();
    const back = decodeDisplay(encodeDisplay(d))!;
    expect(back).toEqual(d);
    // copie non alignée (contenu d'une archive ZIP)
    const bin = encodeDisplay({ ...d, meshTriangles: 4 });
    const shifted = new Uint8Array(bin.length + 1);
    shifted.set(bin, 1);
    expect(decodeDisplay(shifted.subarray(1))!.meshTriangles).toBe(4);
  });

  it('refuse des données abîmées (le solide est alors remaillé)', () => {
    const bin = encodeDisplay(sample());
    expect(decodeDisplay(bin.subarray(0, bin.length - 4))).toBeNull();
    const bad = bin.slice();
    bad[0] = 0;
    expect(decodeDisplay(bad)).toBeNull();
    const d = sample();
    d.indices[0] = 99; // sommet inexistant
    expect(decodeDisplay(encodeDisplay(d))).toBeNull();
    expect(hasMesh({ ...sample(), positions: new Float32Array(0) })).toBe(false);
  });
});

describe.skipIf(!process.env.OCC)('ouverture d’un grand dessin (noyau)', () => {
  it('maillages relus du fichier, solides par paquets, avancement, anciens fichiers', async () => {
    const k = new OccKernel(await initOpenCascade());
    const ops: string[] = [];
    const kernel = {
      status: 'ready', busy: 0, ready: Promise.resolve(), start: () => Promise.resolve(), onStatus: () => undefined, onProgress: () => undefined,
      call: (r: KernelRequest) => (ops.push(r.op), Promise.resolve(runKernel(k, r))),
    } as unknown as KernelClient;
    const app = new AppHost(registerAll, kernel);
    const N = 30;
    for (let i = 0; i < N; i++) {
      const w = k.box({ x: i * 50, y: 0, z: 0 }, { x: 40, y: 10, z: 30 });
      const hole = k.cylinder({ x: i * 50 + 20, y: -1, z: 15 }, 5, 12, { x: 0, y: 1, z: 0 });
      const r: SolidResult = k.boolean('subtract', [w.shapeId], [hole.shapeId]);
      app.doc.addEntity({ type: '3DSOLID', layer: '0', name: `mur${i}`, shapeId: r.shapeId, display: r.display } as never);
    }
    const before = app.doc.all().map((e) => (e.type === '3DSOLID' ? e.display : null));
    const bytes = await saveProject(app);
    const files = unzipSync(bytes);
    expect(Object.keys(files).filter((f) => f.startsWith('meshes/'))).toHaveLength(N);

    app.newTab();
    ops.length = 0;
    const steps: number[] = [];
    await loadProject(app, bytes, 'maison.xcad', undefined, (done, total) => steps.push(done / total));
    expect(ops.every((o) => o === 'loadBreps')).toBe(true);
    expect(ops.length).toBeLessThanOrEqual(Math.ceil(N / 20));
    expect(steps[0]).toBe(0);
    expect(steps.at(-1)).toBe(1);
    const after = app.doc.all().map((e) => (e.type === '3DSOLID' ? e.display : null));
    expect(after).toEqual(before);
    // la forme exacte est bien chargée dans le noyau : une opération dessus fonctionne
    const s0 = app.doc.all()[0]!;
    if (s0.type !== '3DSOLID') throw new Error('solide attendu');
    const m = k.display(s0.shapeId);
    expect(m.volume).toBeCloseTo(before[0]!.volume, 3);

    // fichier d'une version précédente (sans maillages) : remaillé à l'ouverture, même résultat
    const json = JSON.parse(strFromU8(files['document.json']!));
    for (const e of json.entities) delete e.mesh;
    const old: Record<string, Uint8Array> = { 'document.json': strToU8(JSON.stringify(json)) };
    for (const [f, d] of Object.entries(files)) if (f.startsWith('solids/')) old[f] = d;
    app.newTab();
    await loadProject(app, zipSync(old), 'ancien.xcad');
    const again = app.doc.all().map((e) => (e.type === '3DSOLID' ? e : null))!;
    expect(again).toHaveLength(N);
    expect(again[0]!.display.indices.length).toBeGreaterThan(0);
    expect(again[0]!.display.volume).toBeCloseTo(before[0]!.volume, 3);
  }, 120_000);
});
