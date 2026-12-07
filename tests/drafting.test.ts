/**
 * Tableaux, tolérances géométriques, marques de centre, échelles d'annotation, coupure et
 * espacement des cotes.
 */
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { autoBreaks, setAnnoScale, spaceDimensions } from '../src/app/commands/drafting';
import { placeTable, rebuildTable, tableOf } from '../src/app/commands/tables';
import { parseAnnoScale } from '../src/core/annotative';
import type { Entity } from '../src/core/document/Document';
import { dimensionGeometry, dimScaleOf } from '../src/core/entities/geometry';
import { gdtEntities } from '../src/core/gdt';
import { cellAt, cellValue, emptyTable, parseCsv, tableEntities, tableToCsv } from '../src/core/tables';
import { loadProject, saveProject } from '../src/io/project';
import type { KernelClient } from '../src/kernel/KernelClient';

const kernel = { status: 'idle', busy: 0, generation: 0, onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const P = (x: number, y: number) => ({ x, y, z: 0 });
const tick = () => new Promise((r) => setTimeout(r, 0));
async function run(app: AppHost, ...inputs: string[]) {
  for (const s of inputs) {
    app.processor.submit(s);
    await tick();
    await tick();
  }
}
type Dim = Extract<Entity, { type: 'DIMENSION' }>;
type Text = Extract<Entity, { type: 'TEXT' }>;

describe('Tableaux', () => {
  it('formules, CSV aller-retour, cellule sous un point', () => {
    const d = { ...emptyTable(4, 2), cells: [['Article', 'Qté'], ['Vis', '12'], ['Écrou', '3,5'], ['Total', '=SOMME']], title: 'Nomenclature' };
    expect(cellValue(d, 3, 1)).toBe('15,5');
    const csv = tableToCsv(d);
    expect(parseCsv(csv)).toEqual([['Nomenclature', ''], ['Article', 'Qté'], ['Vis', '12'], ['Écrou', '3,5'], ['Total', '15,5']].map((r) => (r[1] === '' ? [r[0]!] : r)).map((r) => [...r, ...Array(2 - r.length).fill('')]));
    expect(parseCsv('a,b\n"c,d",e\n')).toEqual([['a', 'b'], ['c,d', 'e']]);
    const t = { data: d, origin: P(0, 0) };
    expect(cellAt(t, P(5, -d.rowHeight * 0.5))).toEqual({ row: -1, col: 0 });
    expect(cellAt(t, P(d.colWidths[0]! + 1, -d.rowHeight * 2.5))).toEqual({ row: 1, col: 1 });
    const ents = tableEntities(d, P(0, 0));
    expect(ents.filter((e) => e.type === 'TEXT').length).toBe(1 + 8);
  });

  it('TABLEAU vide, modification, déplacement suivi, enregistrement', async () => {
    const app = new AppHost(registerAll, kernel);
    await run(app, 'TABLEAU', 'V', '3', '2', 'Essai', '#10,100');
    const g = app.doc.groups.find((x) => x.table)!;
    expect(g.name).toBe('Tableau1');
    expect(g.table!.data.cells.length).toBe(3);
    const d2 = { ...g.table!.data, cells: [['A', 'B'], ['1', '2'], ['=SOMME', '=SOMME']] };
    // déplacé de +50 en x : le tableau redessiné reste à sa nouvelle place
    for (const h of g.handles) {
      const e = app.doc.get(h)!;
      if (e.type === 'LINE') app.doc.replaceEntity(h, { start: { ...e.start, x: e.start.x + 50 }, end: { ...e.end, x: e.end.x + 50 } });
    }
    const g2 = rebuildTable(app, tableOf(app, g.handles[0]!)!, d2);
    expect(g2.table!.origin.x).toBeCloseTo(60);
    const texts = g2.handles.map((h) => app.doc.get(h)).filter((e): e is Text => e?.type === 'TEXT').map((e) => e.text);
    expect(texts).toContain('2');
    const other = new AppHost(registerAll, kernel);
    await loadProject(other, await saveProject(app), 't.xcad');
    expect(other.doc.groups[0]!.table!.data.cells[2]).toEqual(['=SOMME', '=SOMME']);
    expect(placeTable(other, d2, P(0, 0))).toBe('Tableau2');
  });
});

describe('Tolérances et axes', () => {
  it('cadre de localisation Ø avec références', () => {
    const ents = gdtEntities({ kind: 'position', tolerance: '0,1', diameter: true, modifier: 'M', datums: ['A', 'B'] }, P(0, 0), 5);
    const texts = ents.filter((e) => e.type === 'TEXT').map((e) => (e as Text).text);
    expect(texts).toEqual(['0,1', 'M', 'A', 'B']);
    expect(ents.filter((e) => e.type === 'CIRCLE').length).toBe(3); // symbole, Ø, Ⓜ
  });

  it('TOLGEO et MARQUECENTRE à la ligne de commande', async () => {
    const app = new AppHost(registerAll, kernel);
    await run(app, 'TOLGEO', 'PL', '0,02', 'A', '#0,0');
    expect(app.doc.groups[0]!.name).toBe('Tolérance1');
    const c = app.addEntity({ type: 'CIRCLE', center: P(100, 100), radius: 10 });
    app.selection.set([c]);
    await run(app, 'MARQUECENTRE', '3');
    const axes = app.doc.all().filter((e) => e.layer === 'Axes');
    expect(axes.length).toBe(6);
    expect(app.doc.layer('Axes')!.linetype).toBe('CENTER');
  });
});

describe('Cotes', () => {
  it('échelle d’annotation : textes redimensionnés, cotes à l’échelle, enregistrée', async () => {
    const app = new AppHost(registerAll, kernel);
    expect(parseAnnoScale('1:50')).toBe(50);
    expect(parseAnnoScale('2:1')).toBe(0.5);
    app.doc.sysvars.ANNOAUTO = 1;
    app.doc.sysvars.ANNOSCALE = 20;
    const t = app.addEntity({ type: 'TEXT', position: P(0, 0), height: 2.5, text: 'Séjour', rotation: 0 });
    const d = app.addEntity({ type: 'DIMENSION', dimType: 'aligned', p1: P(0, 0), p2: P(1000, 0), offsetPoint: P(0, 200) });
    expect((app.doc.get(t) as Text).height).toBeCloseTo(50);
    expect(dimScaleOf(app.doc.get(d) as Dim)).toBe(20);
    setAnnoScale(app, 100);
    expect((app.doc.get(t) as Text).height).toBeCloseTo(250);
    expect(dimScaleOf(app.doc.get(d) as Dim)).toBe(100);
    app.doc.undo();
    expect((app.doc.get(t) as Text).height).toBeCloseTo(50);
  });

  it('coupure automatique au croisement d’une ligne, espacement des cotes', () => {
    const app = new AppHost(registerAll, kernel);
    const h = app.addEntity({ type: 'DIMENSION', dimType: 'aligned', p1: P(0, 0), p2: P(100, 0), offsetPoint: P(0, 20) });
    app.addEntity({ type: 'LINE', start: P(50, -10), end: P(50, 40) });
    const pts = autoBreaks(app, app.doc.get(h) as Dim);
    expect(pts.length).toBe(1);
    expect(pts[0]!.x).toBeCloseTo(50);
    expect(pts[0]!.y).toBeCloseTo(20);
    app.doc.replaceEntity(h, { breaks: pts, breakSize: 4 });
    const g = dimensionGeometry(app.doc.get(h) as Dim);
    const dimLine = g.lines.filter((l) => l.length === 2 && Math.abs(l[0]!.y - 20) < 1e-9 && Math.abs(l[1]!.y - 20) < 1e-9);
    expect(dimLine.length).toBe(2);
    expect(Math.max(...dimLine.map((l) => Math.min(l[0]!.x, l[1]!.x)))).toBeCloseTo(52);
    const a = app.addEntity({ type: 'DIMENSION', dimType: 'aligned', p1: P(0, 0), p2: P(50, 0), offsetPoint: P(0, 33) });
    const b = app.addEntity({ type: 'DIMENSION', dimType: 'aligned', p1: P(50, 0), p2: P(100, 0), offsetPoint: P(0, 27) });
    expect(spaceDimensions(app, app.doc.get(h) as Dim, [a, b].map((x) => app.doc.get(x) as Dim), 8)).toBe(2);
    expect((app.doc.get(b) as Dim).offsetPoint.y).toBeCloseTo(28);
    expect((app.doc.get(a) as Dim).offsetPoint.y).toBeCloseTo(36);
  });
});
