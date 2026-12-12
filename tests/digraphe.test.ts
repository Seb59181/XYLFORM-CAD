/** Digraphe ±45° (mode diagonale de TEXTEFLIP) : lettres en pixels, volume étanche, découpe plateau. */
import { describe, expect, it } from 'vitest';
import { buildDigraphe, DEFAULT_PARAMS, GRID_H, GRID_W, individualLetters, MaskCache, minLetterGap, partsToMeshes, partVolume, recommendedSpacing, sliceForBed, type Build, type DigraphParams, type Part } from '../src/core/digraphe/engine';
import { glyphMask, maskSource } from '../src/core/digraphe/raster';
import { loadFont } from '../src/core/geometry/text3d';
import { padWords, pieceFileName, pieceOffsets } from '../src/app/commands/flipDiagonal';
import { checkManifold } from '../src/core/mesh/ManifoldCheck';

const font = await loadFont('sans-bold');
const src = { kind: 'three' as const, font };
const masks = () => new MaskCache(maskSource(src));
const params = (p: Partial<DigraphParams>): DigraphParams => ({ ...DEFAULT_PARAMS, ...p });

const ink = (m: Uint8Array) => m.reduce((s, v) => s + v, 0);
const rowsOf = (m: Uint8Array) => {
  let lo = GRID_H, hi = -1, x0 = GRID_W, x1 = -1;
  for (let y = 0; y < GRID_H; y++) for (let x = 0; x < GRID_W; x++) if (m[y * GRID_W + x]) (lo = Math.min(lo, y)), (hi = Math.max(hi, y)), (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x));
  return { lo, hi, x0, x1 };
};
const closed = (p: Part) => {
  const r = checkManifold({ positions: Float64Array.from(p.positions), indices: p.indices });
  return r.isWatertight;
};
const totalVolume = (parts: Part[]) => parts.reduce((s, p) => s + partVolume(p), 0);

describe('masques de lettres', () => {
  it('une lettre est posée sur la ligne du bas, à hauteur de majuscule et centrée', () => {
    const b = rowsOf(glyphMask(src, 'H'));
    expect(b.lo).toBe(0);
    expect(b.hi).toBeGreaterThan(95);
    expect(b.hi).toBeLessThan(110);
    expect(Math.abs((b.x0 + b.x1) / 2 - GRID_W / 2)).toBeLessThan(2);
  });

  it('une lettre trop large est comprimée', () => {
    const b = rowsOf(glyphMask(src, 'W'));
    expect(b.x1 - b.x0 + 1).toBeLessThanOrEqual(GRID_W - 12 + 1);
  });

  it('les symboles dessinés remplissent le masque, le cœur est symétrique', () => {
    for (const s of ['♥', '★', '∞', '♦', '+']) expect(ink(glyphMask(src, s)), s).toBeGreaterThan(500);
    const h = glyphMask(src, '♥');
    let diff = 0;
    for (let y = 0; y < GRID_H; y++) for (let x = 0; x < GRID_W / 2; x++) diff += h[y * GRID_W + x]! !== h[y * GRID_W + (GRID_W - 1 - x)]! ? 1 : 0;
    expect(diff / ink(h)).toBeLessThan(0.03);
  });

  it('un trou (O) reste un trou', () => {
    const m = glyphMask(src, 'O');
    expect(m[60 * GRID_W + GRID_W / 2]).toBe(0);
    expect(m[60 * GRID_W + 20]).toBe(1);
  });
});

describe('construction du digraphe', () => {
  const build = (p: Partial<DigraphParams>): Build => buildDigraphe(params({ word1: 'AMOUR', word2: 'LOVES', ...p }), masks());

  it('une case par paire de lettres, les espaces sont ignorés', () => {
    expect(build({}).slots.map((s) => s.order)).toEqual([1, 2, 3, 4, 5]);
    expect(build({ word1: 'A B', word2: 'C D' }).slots.map((s) => s.order)).toEqual([1, 3]);
    expect(build({ word1: 'A', word2: ' ' }).slots).toHaveLength(0);
  });

  it('chaque lettre et le socle sont des surfaces étanches aux normales sortantes', () => {
    for (const smooth of [0, 3]) {
      const b = build({ smooth3D: smooth, letterSpacing: 40 });
      for (const s of b.slots) {
        expect(closed(s), `lettre ${s.order} lissage ${smooth}`).toBe(true);
        expect(partVolume(s)).toBeGreaterThan(50);
      }
      expect(closed(b.base!)).toBe(true);
      expect(partVolume(b.base!)).toBeGreaterThan(0);
    }
  }, 30000);

  it('les dimensions suivent la hauteur demandée', () => {
    const b = build({ letterHeight: 40, baseType: 'none' });
    expect(b.dimensions.height).toBeGreaterThan(36);
    expect(b.dimensions.height).toBeLessThan(42);
    expect(b.base).toBeNull();
  });

  it('les lettres sont enfoncées dans le socle', () => {
    const b = build({ baseThickness: 3 });
    expect(b.letterY0).toBeCloseTo(2.8, 5);
    expect(b.dimensions.height).toBeGreaterThan(30);
  });

  it('l’espacement conseillé laisse 3 mm entre les lettres', () => {
    const b = build({ letterSpacing: 14 });
    expect(minLetterGap(b)).toBeLessThan(3);
    const rec = recommendedSpacing(b);
    const again = build({ letterSpacing: rec });
    expect(minLetterGap(again)).toBeGreaterThanOrEqual(2.9);
  });

  it('les types de socle donnent des socles étanches', () => {
    for (const baseType of ['rounded', 'rect', 'bar'] as const)
      for (const baseBevel of ['round', 'chamfer', 'none'] as const) {
        const b = build({ word1: 'IT', word2: 'LI', baseType, baseBevel, letterSpacing: 40, smooth3D: 0 });
        expect(closed(b.base!), `${baseType}/${baseBevel}`).toBe(true);
      }
  }, 30000);

  it('conversion vers Xylform : Z vers le haut, volume conservé', () => {
    const b = build({ letterSpacing: 40 });
    const [m] = partsToMeshes([b.slots[0]!], 0, 0);
    let zmax = -Infinity;
    for (let i = 2; i < m!.positions.length; i += 3) zmax = Math.max(zmax, m!.positions[i]!);
    expect(zmax).toBeCloseTo(b.slots[0]!.maxY, 3);
    const r = checkManifold(m!);
    expect(r.volume).toBeCloseTo(partVolume(b.slots[0]!), 0);
  });
});

describe('surface étanche', () => {
  it('des cases qui ne se touchent que par une arête ou un sommet sont comblées', () => {
    // « a » : deux barres décalées qui se touchent par une arête ; « b » : un bloc plein
    const bars = (ch: string) => {
      const m = new Uint8Array(GRID_W * GRID_H);
      for (let y = 0; y < 100; y++) for (let x = ch === 'a' ? (y < 50 ? 30 : 41) : 30; x <= (ch === 'a' ? (y < 50 ? 40 : 50) : 50); x++) m[y * GRID_W + x] = 1;
      return m;
    };
    const b = buildDigraphe(params({ word1: 'A', word2: 'B', boldness: 0, round2D: 0, smooth3D: 0, baseType: 'none' }), new MaskCache((ch) => bars(ch === 'A' ? 'a' : 'b')));
    expect(b.slots).toHaveLength(1);
    expect(b.slots[0]!.filledVoxels).toBeGreaterThan(0);
    expect(closed(b.slots[0]!)).toBe(true);
    // contact par un seul sommet : deux blocs en diagonale dans les trois directions
    const diag = (ch: string) => {
      const m = new Uint8Array(GRID_W * GRID_H);
      for (let y = 0; y < 60; y++) for (let x = ch === 'a' ? (y < 30 ? 30 : 41) : (y < 30 ? 30 : 41); x <= (ch === 'a' ? (y < 30 ? 40 : 50) : (y < 30 ? 40 : 50)); x++) m[y * GRID_W + x] = 1;
      return m;
    };
    const c = buildDigraphe(params({ word1: 'A', word2: 'B', boldness: 0, round2D: 0, smooth3D: 0, baseType: 'none' }), new MaskCache(diag));
    expect(closed(c.slots[0]!)).toBe(true);
  });
});

describe('découpe pour le plateau', () => {
  const b = buildDigraphe(params({ word1: 'AMOUR', word2: 'LOVES', letterSpacing: 40 }), masks());
  const whole = totalVolume([...b.slots, b.base!]);

  it('tout tient : une seule pièce', () => {
    const l = sliceForBed(b, 400, 400, 5);
    expect(l.pieces).toHaveLength(1);
    expect(l.pieces[0]!.isWhole).toBe(true);
  });

  it('plateau étroit : coupes entre les lettres, volume conservé', () => {
    const l = sliceForBed(b, 100, 250, 5);
    expect(l.pieces.length).toBeGreaterThan(1);
    expect(l.anyLetterCut).toBe(false);
    expect(l.cutPlanesX).toHaveLength(l.pieces.length - 1);
    for (const p of l.pieces) expect(p.width).toBeLessThanOrEqual(90.5);
    const sum = l.pieces.reduce((s, p) => s + totalVolume(p.parts), 0);
    expect(sum).toBeCloseTo(whole, 0);
  });

  it('plateau très étroit : coupe à travers les lettres, sections rebouchées', () => {
    const l = sliceForBed(b, 40, 250, 2);
    expect(l.anyLetterCut).toBe(true);
    const sum = l.pieces.reduce((s, p) => s + totalVolume(p.parts), 0);
    expect(sum / whole).toBeGreaterThan(0.995);
    expect(sum / whole).toBeLessThan(1.005);
  });

  it('plateau peu profond : coupe aussi en profondeur', () => {
    const l = sliceForBed(b, 400, 40, 2);
    expect(Math.max(...l.pieces.map((p) => p.row))).toBeGreaterThan(1);
    const sum = l.pieces.reduce((s, p) => s + totalVolume(p.parts), 0);
    expect(sum / whole).toBeGreaterThan(0.99);
    expect(sum / whole).toBeLessThan(1.01);
  });

  it('lettre par lettre : une pièce par lettre, avec ou sans socle', () => {
    const withBase = individualLetters(b, true);
    expect(withBase.pieces).toHaveLength(5);
    expect(withBase.pieces.every((p) => p.isSingleLetter && p.parts.length === 2)).toBe(true);
    expect(withBase.pieces.reduce((s, p) => s + totalVolume(p.parts), 0)).toBeCloseTo(whole, 0);
    const bare = individualLetters(b, false);
    for (const p of bare.pieces) {
      expect(p.parts).toHaveLength(1);
      expect(Math.min(...Array.from(p.parts[0]!.positions).filter((_, i) => i % 3 === 1))).toBeCloseTo(0, 5);
    }
  });
});

describe('réglages du mode diagonale', () => {
  it('complète le mot le plus court avec des ♥', () => {
    expect(padWords('ANNA', 'LUCAS', 'end')).toEqual(['ANNA♥', 'LUCAS']);
    expect(padWords('ANNA', 'LUCAS', 'start')).toEqual(['♥ANNA', 'LUCAS']);
    expect(padWords('ANNA', 'LUCASSE', 'both')).toEqual(['♥ANNA♥♥', 'LUCASSE']);
    expect(padWords('ANNA', 'LUCA', 'end')).toEqual(['ANNA', 'LUCA']);
    expect(padWords('ANNA', 'LUCAS', 'none')).toEqual(['ANNA', 'LUCAS']);
    expect(padWords('LUCAS', 'ANNA', 'end')).toEqual(['LUCAS', 'ANNA♥']);
  });

  it('noms de fichiers STL sans caractère interdit', () => {
    const b = buildDigraphe(params({ word1: 'A♥', word2: 'B★' }), masks());
    const l = individualLetters(b, true);
    expect(l.pieces.map((p) => pieceFileName('Digraphe_A_B', p))).toEqual(['Digraphe_A_B_Lettre_1_A-B.stl', 'Digraphe_A_B_Lettre_2_COEUR-ETOILE.stl']);
    const whole = sliceForBed(b, 400, 400, 5);
    expect(pieceFileName('X', { ...whole.pieces[0]!, isSingleLetter: false, index: 1, total: 3 })).toBe('X_Piece_1_sur_3.stl');
  });

  it('écart entre pièces : centré sur le point d’insertion, les rangées vont vers l’avant', () => {
    const b = buildDigraphe(params({ word1: 'AMOUR', word2: 'LOVES', letterSpacing: 40 }), masks());
    const l = sliceForBed(b, 400, 40, 2);
    const offs = pieceOffsets(l.pieces, 10);
    expect(offs.reduce((s, o) => s + o.x, 0)).toBeCloseTo(0, 6);
    expect(offs.reduce((s, o) => s + o.y, 0)).toBeCloseTo(0, 6);
    expect(pieceOffsets(l.pieces, 0).every((o) => o.x === 0 && o.y === 0)).toBe(true);
  });
});
