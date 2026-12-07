/**
 * Échanges : OBJ (écriture, relecture), glTF binaire, comparaison de dessins, paquet.
 */
import { describe, expect, it } from 'vitest';
import { compareEntities, entitySignature } from '../src/app/commands/exchange';
import { exportGlb, exportObj, readObj } from '../src/io/exporters/SceneExporters';
import { readMeshFile } from '../src/io/meshImport';

const cube = () => {
  const c = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10]];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const pos: number[] = [], idx: number[] = [];
  for (const q of quads) {
    const b = pos.length / 3;
    for (const i of q) pos.push(...c[i]!);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
};

describe('OBJ et glTF', () => {
  it('OBJ écrit puis relu : même nombre de triangles, solide étanche', () => {
    const text = exportObj([{ name: 'Cube A', ...cube(), color: '#ff0000' }, { name: 'Cube B', ...cube(), color: '#00ff00' }]);
    expect(text).toContain('o Cube_A');
    const objs = readObj(text);
    expect(objs.map((o) => o.indices.length / 3)).toEqual([12, 12]);
    const m = readMeshFile('x.obj', new TextEncoder().encode(text));
    expect(m.length).toBe(2);
    expect(m[0]!.closed).toBe(true);
    // faces polygonales triangulées en éventail
    expect(readObj('v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1 2 3 4\n')[0]!.indices).toEqual([0, 1, 2, 0, 2, 3]);
  });

  it('glb : en-tête, JSON, axe Y vers le haut, mètres', () => {
    const glb = exportGlb([{ name: 'Cube', ...cube(), color: '#3366cc' }], 0.001);
    const dv = new DataView(glb.buffer);
    expect(dv.getUint32(0, true)).toBe(0x46546c67);
    expect(dv.getUint32(8, true)).toBe(glb.length);
    const jl = dv.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(glb.slice(20, 20 + jl)));
    expect(json.meshes.length).toBe(1);
    const acc = json.accessors[0];
    expect(acc.max[1]).toBeCloseTo(0.01); // z du dessin → y glTF
    expect(acc.min[2]).toBeCloseTo(-0.01);
    expect(json.materials[0].pbrMetallicRoughness.baseColorFactor[2]).toBeCloseTo(0.8, 2);
  });
});

describe('Comparaison', () => {
  it('ajouts, retraits, lignes inversées identiques, poignées ignorées', () => {
    const P = (x: number, y: number) => ({ x, y, z: 0 });
    const a = [
      { type: 'LINE', handle: '1', layer: '0', start: P(0, 0), end: P(10, 0) },
      { type: 'CIRCLE', handle: '2', layer: '0', center: P(5, 5), radius: 2 },
      { type: 'LINE', handle: '3', layer: '0', start: P(0, 0), end: P(0, 10) },
    ];
    const b = [
      { type: 'LINE', handle: 'A', layer: '0', start: P(10, 0), end: P(0, 0) },
      { type: 'CIRCLE', handle: 'B', layer: '0', center: P(5, 5), radius: 2.5 },
    ];
    expect(entitySignature(a[0]!)).toBe(entitySignature(b[0]!));
    const r = compareEntities(a, b);
    expect(r.same).toBe(1);
    expect(r.added).toEqual([1, 2]);
    expect(r.removed).toEqual([1]);
  });
});
