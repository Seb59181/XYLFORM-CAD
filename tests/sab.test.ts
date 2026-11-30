import { describe, expect, it } from 'vitest';
import { parseSab, sabToMesh } from '../src/io/dwg3d/sab';
import { acdsBlobs } from '../src/io/dwg3d/dwgSolids';

/** Écrit un bloc SAB minimal (format ASM 7+) : un cube de côté `a` décalé par une transformation. */
function cubeSab(a: number, shift: [number, number, number]): Uint8Array {
  const out: number[] = [];
  const dv = new DataView(new ArrayBuffer(8));
  const i32 = (v: number) => (dv.setInt32(0, v, true), out.push(...new Uint8Array(dv.buffer, 0, 4)));
  const f64 = (v: number) => (dv.setFloat64(0, v, true), out.push(...new Uint8Array(dv.buffer, 0, 8)));
  const str = (tag: number, s: string) => out.push(tag, s.length, ...[...s].map((c) => c.charCodeAt(0)));
  const ptr = (v: number) => (out.push(0x0c), i32(v));
  const int = (v: number) => (out.push(0x04), i32(v));
  const vec = (v: number[]) => (out.push(0x13), v.forEach(f64));
  const bool = (b: boolean) => out.push(b ? 0x0a : 0x0b);
  const type = (...names: string[]) => names.forEach((n, k) => str(k === names.length - 1 ? 0x0d : 0x0e, n));
  const head = () => (ptr(-1), int(-1), ptr(-1)); // attribut, id, historique
  const end = () => out.push(0x11);
  out.push(...[...'ASM BinaryFile4'].map((c) => c.charCodeAt(0)));
  i32(22300), i32(0), i32(0), i32(0);
  str(0x07, 'test'), str(0x07, 'ASM'), str(0x07, 'date');
  out.push(0x06), f64(1), out.push(0x06), f64(1e-6), out.push(0x06), f64(1e-10);
  const V = [[0, 0, 0], [a, 0, 0], [a, a, 0], [0, a, 0], [0, 0, a], [a, 0, a], [a, a, a], [0, a, a]];
  // faces : sommets dans le sens direct vu de l'extérieur, normale
  const F: [number[], number[]][] = [
    [[0, 3, 2, 1], [0, 0, -1]], [[4, 5, 6, 7], [0, 0, 1]], [[0, 1, 5, 4], [0, -1, 0]],
    [[1, 2, 6, 5], [1, 0, 0]], [[2, 3, 7, 6], [0, 1, 0]], [[3, 0, 4, 7], [-1, 0, 0]],
  ];
  // numérotation des enregistrements
  let n = 0;
  const R = { header: n++, body: n++, lump: n++, tr: n++, shell: n++ };
  const faceIdx = F.map(() => ({ face: n++, loop: n++, surf: n++, co: [n++, n++, n++, n++], ed: [n++, n++, n++, n++] }));
  const vert = V.map(() => n++);
  const pts = V.map(() => n++);
  type('asmheader'), ptr(-1), int(-1), str(0x07, '228'), end();
  type('body'), head(), ptr(R.lump), ptr(-1), ptr(R.tr), end();
  type('lump'), head(), ptr(-1), ptr(R.shell), ptr(R.body), end();
  type('transform'), ptr(-1), int(-1), vec([1, 0, 0]), vec([0, 1, 0]), vec([0, 0, 1]), vec(shift), out.push(0x06), f64(1), bool(false), bool(false), bool(false), end();
  type('shell'), head(), ptr(-1), ptr(-1), ptr(faceIdx[0]!.face), ptr(-1), ptr(R.lump), end();
  F.forEach(([vs, nrm], k) => {
    const x = faceIdx[k]!;
    type('face'), head(), ptr(faceIdx[k + 1]?.face ?? -1), ptr(x.loop), ptr(R.shell), ptr(-1), ptr(x.surf), bool(false), bool(false), end();
    type('loop'), head(), ptr(-1), ptr(x.co[0]!), ptr(x.face), end();
    type('plane', 'surface'), head(), vec(V[vs[0]!]!), vec(nrm), vec([1, 0, 0]), bool(false), end();
    for (let c = 0; c < 4; c++) {
      type('coedge'), head(), ptr(x.co[(c + 1) % 4]!), ptr(x.co[(c + 3) % 4]!), ptr(-1), ptr(x.ed[c]!), bool(false), ptr(x.loop), end();
    }
    for (let c = 0; c < 4; c++) {
      type('edge'), head(), ptr(vert[vs[c]!]!), out.push(0x06), f64(0), ptr(vert[vs[(c + 1) % 4]!]!), out.push(0x06), f64(1), ptr(x.co[c]!), ptr(-1), bool(false), end();
    }
  });
  V.forEach((_, k) => (type('vertex'), head(), ptr(-1), int(0), ptr(pts[k]!), end()));
  V.forEach((p) => (type('point'), head(), vec(p), end()));
  type('End', 'of', 'ASM', 'data');
  return new Uint8Array(out);
}

describe('volumes SAB des DWG', () => {
  it('lit et maille un cube (transformation du corps appliquée, normales sortantes)', () => {
    const data = cubeSab(10, [100, 200, 0]);
    expect(parseSab(data)?.header.version).toBe(22300);
    const m = sabToMesh(data)!;
    expect(m.faces).toBe(6);
    expect(m.indices.length / 3).toBe(12);
    const P = m.positions;
    let vol = 0, minX = Infinity;
    for (let k = 0; k < m.indices.length; k += 3) {
      const [a, b, c] = [m.indices[k]! * 3, m.indices[k + 1]! * 3, m.indices[k + 2]! * 3];
      vol += (P[a]! * (P[b + 1]! * P[c + 2]! - P[b + 2]! * P[c + 1]!) - P[a + 1]! * (P[b]! * P[c + 2]! - P[b + 2]! * P[c]!) + P[a + 2]! * (P[b]! * P[c + 1]! - P[b + 1]! * P[c]!)) / 6;
    }
    for (let k = 0; k < P.length; k += 3) minX = Math.min(minX, P[k]!);
    expect(vol).toBeCloseTo(1000, 6);
    expect(minX).toBeCloseTo(100, 6);
  });

  it('retrouve le handle du bloc dans le magasin de données', () => {
    const blob = cubeSab(1, [0, 0, 0]);
    const ds = new Uint8Array(0x400 + blob.length + 64);
    const v = new DataView(ds.buffer);
    // en-tête : index des segments à 0x200, 2 segments
    v.setUint32(0x18, 0x200, true);
    v.setUint32(0x20, 2, true);
    v.setUint32(0x200 + 0x30 + 12, 0x300, true); // segment 1 : _data_
    v.setUint32(0x200 + 0x30 + 12 + 8, ds.length - 0x300, true);
    ds.set([0xac, 0xd5, ...[...'_data_'].map((c) => c.charCodeAt(0))], 0x300);
    v.setUint32(0x330, 0x14, true);
    v.setUint32(0x338, 0x28d5, true);
    v.setUint32(0x340, 0, true);
    v.setUint32(0x344, 0x62626262, true);
    v.setUint32(0x348, blob.length, true);
    ds.set(blob, 0x34c);
    const map = acdsBlobs(ds);
    expect(map.get('28D5')).toBe(0x34c);
  });
});
