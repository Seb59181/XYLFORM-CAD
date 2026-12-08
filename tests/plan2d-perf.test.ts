/** Grands plans 2D : index spatial, recherche des calques, lecture DXF par parcours du texte. */
import { describe, expect, it } from 'vitest';
import { SpatialIndex } from '../src/core/spatialIndex';
import { DrawingDocument } from '../src/core/document/Document';
import { readDxf, writeDxf } from '../src/io/dxf';

const box = (x0: number, y0: number, x1: number, y1: number) => ({ min: { x: x0, y: y0 }, max: { x: x1, y: y1 } });

describe('index spatial (grands plans)', () => {
  it('niveau très peuplé dans peu de cellules : seuls les objets des cellules visitées sont testés', () => {
    const idx = new SpatialIndex();
    // 20 000 petits objets regroupés dans deux cellules éloignées
    for (let i = 0; i < 10000; i++) idx.insert(`A${i}`, box(0.1 + (i % 100) * 1e-4, 0.1, 0.2 + (i % 100) * 1e-4, 0.2));
    for (let i = 0; i < 10000; i++) idx.insert(`B${i}`, box(1e5, 1e5, 1e5 + 0.1, 1e5 + 0.1));
    expect(idx.query(-1, -1, 1, 1).length).toBe(10000);
    expect(idx.query(1e5 - 1, 1e5 - 1, 1e5 + 1, 1e5 + 1).length).toBe(10000);
    // rectangle couvrant plus de cellules qu'il n'en existe : réponse exacte aussi
    expect(idx.query(-1e6, -1e6, 1e6, 1e6).length).toBe(20000);
    expect(idx.query(50, 50, 60, 60)).toEqual([]);
    idx.remove('A0');
    idx.insert('B0', box(0.15, 0.15, 0.16, 0.16));
    expect(idx.query(-1, -1, 1, 1).length).toBe(10000);
    expect(idx.size).toBe(19999);
  });
});

describe('calques', () => {
  it('recherche par nom à jour après ajout, renommage, remplacement et suppression', () => {
    const doc = new DrawingDocument();
    expect(doc.layer('0')?.name).toBe('0');
    doc.layers.push({ name: 'ELEC', color: '#ff0000', lineweight: 0.25, visible: true, frozen: false, locked: false });
    expect(doc.layer('ELEC')?.color).toBe('#ff0000');
    doc.layer('ELEC')!.name = 'ELEC-PRISES';
    expect(doc.layer('ELEC')).toBeUndefined();
    expect(doc.layer('ELEC-PRISES')?.color).toBe('#ff0000');
    const i = doc.layers.findIndex((l) => l.name === 'ELEC-PRISES');
    doc.layers[i] = { ...doc.layers[i]!, color: '#00ff00' };
    expect(doc.layer('ELEC-PRISES')?.color).toBe('#00ff00');
    doc.layers = doc.layers.filter((l) => l.name !== 'ELEC-PRISES');
    expect(doc.layer('ELEC-PRISES')).toBeUndefined();
    expect(doc.layer('INCONNU')).toBeUndefined();
  });
});

describe('lecture DXF', () => {
  it('plan de 20 000 lignes lu entièrement', () => {
    const doc = new DrawingDocument();
    doc.transaction('x', () => {
      for (let i = 0; i < 20000; i++) doc.addEntity({ type: 'LINE', start: { x: i, y: 0, z: 0 }, end: { x: i, y: 10, z: 0 } });
    });
    const r = readDxf(writeDxf(doc.all(), doc.layers));
    expect(r.entities.length).toBe(20000);
    const last = r.entities[19999] as { start: { x: number } };
    expect(last.start.x).toBe(19999);
  });
});

describe('grille', () => {
  it('fondu mesuré jusqu’au plan de la grille, même si la cible est à une autre altitude', async () => {
    const THREE = await import('three');
    const { AdaptiveGrid } = await import('../src/render/AdaptiveGrid');
    const frame = new THREE.Group();
    const grid = new AdaptiveGrid();
    frame.add(grid);
    const cam = new THREE.OrthographicCamera(-150, 150, 150, -150, -1e7, 1e7);
    for (const tz of [0, 1e5, -2e5]) {
      cam.position.set(10, 20, tz + 500);
      cam.lookAt(10, 20, tz);
      cam.updateMatrixWorld();
      grid.update(cam, new THREE.Vector3(10, 20, tz));
      expect(grid.planeDepth).toBeCloseTo(tz + 500, 6);
      // vue de 300 de haut : la grille est vue à cette distance, quelle que soit l'altitude de la cible
      expect(grid.material.uniforms.uShift!.value + 0).toBeCloseTo(tz + 500 - 300, 6);
    }
  });
});
