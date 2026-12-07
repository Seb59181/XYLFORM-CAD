/** Xylform CAD 1.10.0 : index spatial, régions de lettres, texte flip, formats de papier, peintures. */
import { describe, expect, it } from 'vitest';
import { SpatialIndex } from '../src/core/spatialIndex';
import { fontFromCollection, loopsToRegions } from '../src/core/geometry/fontOutlines';
import { PAPER, PAPER_GROUPS, paperLabel, paperShort, paperSize } from '../src/app/drawing';
import { MATERIALS } from '../src/core/materials';

const box = (x0: number, y0: number, x1: number, y1: number) => ({ min: { x: x0, y: y0 }, max: { x: x1, y: y1 } });

describe('index spatial', () => {
  it('trouve les objets du rectangle, quelles que soient leurs tailles', () => {
    const idx = new SpatialIndex();
    for (let i = 0; i < 1000; i++) idx.insert(`L${i}`, box(i * 10, 0, i * 10 + 8, 5));
    idx.insert('BIG', box(-1e6, -1e6, 1e6, 1e6));
    idx.insert('FAR', box(6.5e9, 6.8e9, 6.5e9 + 1, 6.8e9 + 1));
    expect(idx.query(95, 1, 105, 2).sort()).toEqual(['BIG', 'L10', 'L9']);
    expect(idx.query(6.5e9, 6.8e9, 6.5e9 + 0.5, 6.8e9 + 0.5)).toEqual(['FAR']);
    idx.remove('L10');
    idx.insert('L9', box(500, 500, 501, 501));
    expect(idx.query(95, 1, 105, 2)).toEqual(['BIG']);
    expect(idx.size).toBe(1001);
  });
});

describe('lettres des polices', () => {
  it('contour extérieur et trou, quel que soit le sens des contours', () => {
    const sq = (s: number, cw: boolean) => {
      const p: [number, number][] = [[-s, -s], [s, -s], [s, s], [-s, s]];
      return cw ? p.reverse() : p;
    };
    for (const cw of [true, false]) {
      const r = loopsToRegions([sq(10, cw), sq(5, cw), sq(2, cw)], 1e-6);
      // carré plein, carré évidé, petit carré plein dans le trou
      expect(r.length).toBe(2);
      const big = r.find((x) => Math.abs(x.outer[0]![0]) === 10)!;
      expect(big.holes.length).toBe(1);
    }
  });

  it('collection de polices : extraction d’une police autonome', () => {
    // en-tête « ttcf » avec une police à une table
    const buf = new ArrayBuffer(12 + 4 + 12 + 16 + 4);
    const dv = new DataView(buf);
    dv.setUint32(0, 0x74746366);
    dv.setUint32(8, 1);
    dv.setUint32(12, 16);
    dv.setUint32(16, 0x00010000);
    dv.setUint16(20, 1);
    dv.setUint32(28, 0x68656164); // head
    dv.setUint32(36, 44);
    dv.setUint32(40, 4);
    dv.setUint32(44, 0xdeadbeef);
    const out = new DataView(fontFromCollection(buf));
    expect(out.getUint32(0)).toBe(0x00010000);
    expect(out.getUint16(4)).toBe(1);
    expect(out.getUint32(12 + 8)).toBe(28);
    expect(out.getUint32(28)).toBe(0xdeadbeef);
  });
});

describe('formats de papier', () => {
  it('série A, allongés et rouleau 1200 mm', () => {
    expect(PAPER.A5).toEqual([210, 148]);
    expect(paperSize('R1200x3000', true)).toEqual([3000, 1200]);
    expect(paperSize('A0x2', false)).toEqual([1189, 1682]);
    expect(paperLabel('R1200x2000')).toBe('Rouleau 1200 × 2000');
    expect(paperShort('A1x3')).toBe('A1×3');
    // tous les formats du rouleau tiennent dans 1200 mm de large
    for (const f of PAPER_GROUPS[2]!.formats) expect(Math.min(...PAPER[f])).toBeLessThanOrEqual(1200);
    expect(PAPER_GROUPS.flatMap((g) => g.formats).length).toBe(Object.keys(PAPER).length);
  });
});

describe('peintures', () => {
  it('du mat au laqué : rugosité décroissante, couleur de l’objet', () => {
    const p = MATERIALS.filter((m) => m.group === 'Peintures');
    expect(p.length).toBeGreaterThanOrEqual(6);
    const r = ['paint-matte', 'paint-satin', 'paint-gloss', 'paint-lacquer'].map((id) => p.find((m) => m.id === id)!.roughness);
    expect([...r].sort((a, b) => b - a)).toEqual(r);
    expect(p.every((m) => !m.color || m.id === 'paint-metallic')).toBe(true);
  });
});
