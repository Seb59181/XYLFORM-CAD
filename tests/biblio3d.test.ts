/** 1.28.0 : pièces 3D dans les bibliothèques — outils sans noyau (matrices, arêtes, vignettes, repères). */
import { describe, expect, it } from 'vitest';
import { makeThumb, symbolThumb } from '../src/app/biblio';
import { fileBase } from '../src/app/commands/biblio';
import type { BiblioSolid, BiblioSymbol } from '../src/core/biblio/library';
import { edgesBox, fromBase64, isoLines, placedEdges, placementMatrix, solidEdges, toBase64 } from '../src/core/biblio/solids';
import { placeBiblio, type NewEntity } from '../src/core/document/Document';
import { apply, IDENTITY, translation } from '../src/core/math/affine';

const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-9);
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 20, z: 30 } };

describe('pièces 3D : outils', () => {
  it('base64 aller-retour, gros tableaux compris', () => {
    const bytes = new Uint8Array(200_000).map((_, i) => (i * 37) % 256);
    expect(Array.from(fromBase64(toBase64(bytes)).subarray(0, 50))).toEqual(Array.from(bytes.subarray(0, 50)));
    expect(fromBase64(toBase64(bytes)).length).toBe(bytes.length);
  });

  it('matrice de pose : échelle, rotation autour de Z, point d’insertion', () => {
    const m = placementMatrix({ x: 100, y: 50, z: 7 }, Math.PI / 2, 2);
    const p = apply(m, { x: 1, y: 0, z: 1 });
    near(p.x, 100), near(p.y, 52), near(p.z, 9);
  });

  it('arêtes allégées dans la limite, bouts gardés ; sans arêtes : cadre de la boîte', () => {
    const n = 5000;
    const edgePoints = new Float32Array(n * 3).map((_, i) => (i % 3 === 0 ? i / 3 : 0));
    const edges = solidEdges({ edgePoints, edgeOffsets: new Uint32Array([0]), bbox: box }, translation({ x: 1, y: 0, z: 0 }), 1000);
    expect(edges).toHaveLength(1);
    expect(edges[0]!.length / 3).toBeLessThanOrEqual(1001);
    expect(edges[0]!.slice(-3)).toEqual([n, 0, 0]);
    const frame = solidEdges({ edgePoints: new Float32Array(), edgeOffsets: new Uint32Array(), bbox: box }, IDENTITY);
    expect(frame).toHaveLength(12);
    expect(edgesBox(frame)).toEqual(box);
  });

  it('vignette isométrique et aperçu de pose', () => {
    const solid: BiblioSolid = { name: 'Caisse', data: '', layer: '0', edges: solidEdges({ edgePoints: new Float32Array(), edgeOffsets: new Uint32Array(), bbox: box }, IDENTITY), bbox: box };
    const sym: BiblioSymbol = { block: 'Caisse', entities: [], layer: '0', variant: {}, solids: [solid] };
    const t = symbolThumb(sym);
    expect(t.strokes).toHaveLength(12);
    expect(isoLines([solid]).every((pl) => pl.every((p) => p.z === 0))).toBe(true);
    // le dessin 2D seul garde sa vignette à plat
    const flat = makeThumb([{ type: 'LINE', start: { x: 0, y: 0, z: 0 }, end: { x: 5, y: 0, z: 0 }, layer: '0' } as NewEntity]);
    expect(flat.strokes).toHaveLength(1);
    const ghost = placedEdges([solid], placementMatrix({ x: 100, y: 0, z: 0 }, 0, 1));
    expect(Math.min(...ghost.flat().map((p) => p.x))).toBe(100);
  });

  it('point de base d’un fichier 3D : centre en plan, posé sur le dessous', () => {
    expect(fileBase([], [{ display: { bbox: { min: { x: 100, y: 200, z: 5 }, max: { x: 120, y: 260, z: 40 } } } }])).toEqual({ x: 110, y: 230, z: 5 });
    // origine dans l'emprise : gardée
    expect(fileBase([], [{ display: { bbox: { min: { x: -5, y: -5, z: 0 }, max: { x: 5, y: 5, z: 10 } } } }])).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('repère de pose : suit les déplacements, nouveau numéro pour les copies', () => {
    const b = { lib: 'l', family: 'f', block: 'Caisse', copy: 'c1', matrix: IDENTITY };
    const moved = placeBiblio(b, translation({ x: 5, y: 0, z: 0 }))!;
    expect(moved.copy).toBe('c1');
    expect(moved.matrix[3]).toBe(5);
    const fresh = new Map<string, string>();
    const a1 = placeBiblio(b, IDENTITY, fresh)!, a2 = placeBiblio(b, IDENTITY, fresh)!;
    expect(a1.copy).not.toBe('c1');
    // deux solides de la même pose copiée : même nouveau numéro
    expect(a2.copy).toBe(a1.copy);
    expect(placeBiblio(undefined, IDENTITY)).toBeUndefined();
  });
});
