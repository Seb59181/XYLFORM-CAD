import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DrawingDocument, type UnderlayDef } from '../src/core/document/Document';
import { dxfName, mtextString, writeDxf2000 } from '../src/io/dxf2000';
import { dxfToDwg, loadDwgWriter } from '../src/io/dwgWrite';
import { readDxf } from '../src/io/dxf';
import { splineBezier, splinePoints } from '../src/core/entities/geometry';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

function sample() {
  const doc = new DrawingDocument();
  doc.addEntity({ type: 'LINE', start: { x: 0, y: 0, z: 0 }, end: { x: 10, y: 5, z: 0 }, layer: 'Murs été' });
  doc.addEntity({ type: 'CIRCLE', center: { x: 5, y: 5, z: 0 }, radius: 3, color: '#ff0000' });
  doc.addEntity({ type: 'ARC', center: { x: 0, y: 0, z: 0 }, radius: 4, startAngle: 0, endAngle: Math.PI / 2 });
  doc.addEntity({ type: 'POLYLINE', points: [{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 10, y: 10, z: 0 }], closed: true, bulges: [0, 0.5, 0] });
  doc.addEntity({ type: 'TEXT', position: { x: 1, y: 2, z: 0 }, height: 2.5, text: 'Bonjour Ø20', rotation: 0 });
  doc.addEntity({ type: 'TEXT', position: { x: 1, y: 20, z: 0 }, height: 2.5, text: 'Ligne 1\nLigne 2', rotation: 0, align: 'center' });
  doc.addEntity({ type: 'ELLIPSE', center: { x: 30, y: 0, z: 0 }, majorAxis: { x: 10, y: 0, z: 0 }, ratio: 0.5 });
  doc.addEntity({ type: 'SPLINE', fitPoints: [{ x: 0, y: 30, z: 0 }, { x: 10, y: 35, z: 0 }, { x: 20, y: 30, z: 0 }], closed: false });
  doc.addEntity({ type: 'HATCH', boundaries: [[{ x: 50, y: 0, z: 0 }, { x: 60, y: 0, z: 0 }, { x: 60, y: 10, z: 0 }, { x: 50, y: 10, z: 0 }]], pattern: 'ANSI31', scale: 1, angle: 0 });
  doc.addEntity({ type: 'DIMENSION', dimType: 'aligned', p1: { x: 0, y: 0, z: 0 }, p2: { x: 10, y: 0, z: 0 }, offsetPoint: { x: 5, y: -5, z: 0 } });
  const blk: UnderlayDef = {
    id: 'B1', name: 'Porte', kind: 'block', fileName: '', loaded: true, fade: 0, monochrome: false, loadedAt: 0,
    entities: [{ type: 'LINE', start: { x: 0, y: 0, z: 0 }, end: { x: 9, y: 0, z: 0 } }],
    bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 9, y: 9, z: 0 } },
  };
  doc.addEntity({ type: 'UNDERLAY', ref: 'B1', position: { x: 100, y: 0, z: 0 }, scale: 1, rotation: 0, bounds: blk.bounds });
  return { entities: doc.all(), layers: doc.layers, blocks: [blk] };
}

describe('DXF 2000 et DWG', () => {
  it('chaînes : accents en \\U+, noms valides, MTEXT protégé', () => {
    expect(dxfName('a<b>:c')).toBe('a_b__c');
    expect(mtextString('é{x}\\\nfin')).toBe('\\U+00E9\\{x\\}\\\\\\Pfin');
  });

  it('spline : courbes de Bézier exactes sur la spline affichée', () => {
    const fit = [{ x: 0, y: 0, z: 0 }, { x: 10, y: 5, z: 0 }, { x: 20, y: -3, z: 0 }, { x: 25, y: 8, z: 0 }];
    const b = splineBezier(fit, false);
    expect(b.length).toBe(10);
    const pts = splinePoints(fit, false, 16);
    // milieu du 2e intervalle : Bézier en u = 0,5
    const [p0, c1, c2, p1] = b.slice(3, 7) as typeof fit;
    const mid = { x: (p0!.x + 3 * c1!.x + 3 * c2!.x + p1!.x) / 8, y: (p0!.y + 3 * c1!.y + 3 * c2!.y + p1!.y) / 8 };
    expect(mid.x).toBeCloseTo(pts[16 + 8]!.x, 9);
    expect(mid.y).toBeCloseTo(pts[16 + 8]!.y, 9);
  });

  it('DXF 2000 : structure complète, relu par notre lecteur', () => {
    const text = writeDxf2000(sample());
    expect(text).toContain('AC1015');
    for (const s of ['BLOCK_RECORD', '*Model_Space', 'LAYOUT', 'ACAD_GROUP', 'LWPOLYLINE', 'MTEXT', 'AcDbRotatedDimension'.slice(0, 0) + 'AcDbAlignedDimension', 'INSERT', 'Murs \\U+00E9t\\U+00E9'])
      expect(text).toContain(s);
    const handles = [...text.matchAll(/\r\n {2}5\r\n([0-9A-F]+)\r\n/g)].map((m) => m[1]);
    expect(new Set(handles).size).toBe(handles.length);
    const r = readDxf(text);
    expect(r.entities.some((e) => e.type === 'ELLIPSE')).toBe(true);
    expect(r.layers.map((l) => l.name)).toContain('Murs été');
  });

  it('DWG 2000 : conversion puis relecture DWG → DXF', async () => {
    await loadDwgWriter({ wasmBinary: readFileSync(here('../src/vendor/libredwg-writer/xydwg.wasm')) });
    const dwg = await dxfToDwg(writeDxf2000(sample()));
    expect(new TextDecoder().decode(dwg.slice(0, 6))).toBe('AC1015');
    const mod = await import('@mlightcad/libredwg-web');
    const inst = await mod.createModule({ wasmBinary: readFileSync(here('../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm')) } as never);
    const lib = mod.LibreDwg.createByWasmInstance(inst);
    const back = lib.dwg_write_dxf(dwg.slice().buffer);
    expect(back).toBeTruthy();
    const r = readDxf(new TextDecoder().decode(back!));
    const types = r.entities.map((e) => e.type);
    for (const t of ['LINE', 'CIRCLE', 'ARC', 'POLYLINE', 'TEXT', 'ELLIPSE', 'SPLINE', 'HATCH'] as const) expect(types).toContain(t);
    expect(r.layers.map((l) => l.name)).toContain('Murs été');
  }, 60000);
});
