/**
 * Styles de tracé : couleurs, gris, tramage, calques non imprimés, blocs imprimés, présentations.
 */
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { pdfItems } from '../src/app/commands/drawing';
import { layoutPage, newLayout } from '../src/app/layouts';
import { findPlotStyle, plotAppearance, screened } from '../src/core/plotStyles';
import { writeDxf2000 } from '../src/io/dxf2000';
import { readDxf } from '../src/io/dxf';
import { loadProject, saveProject } from '../src/io/project';
import type { KernelClient } from '../src/kernel/KernelClient';

const kernel = { status: 'idle', busy: 0, generation: 0, onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const P = (x: number, y: number) => ({ x, y, z: 0 });
const O = P(0, 0);

describe('Styles de tracé', () => {
  it('noir, gris, couleurs, tramage, règles par calque', () => {
    const mono = findPlotStyle({}, 'Noir et blanc'), gray = findPlotStyle({}, 'Niveaux de gris'), color = findPlotStyle({}, 'Couleurs');
    expect(plotAppearance(mono, 'A', '#ff0000', 0.35)).toEqual({ color: '#000000', width: 0.35 });
    expect(plotAppearance(color, 'A', '#ff0000', 0.35)?.color).toBe('#ff0000');
    expect(plotAppearance(color, 'A', '#ffffff', 0.35)?.color).toBe('#000000');
    expect(plotAppearance(gray, 'A', '#ff0000', 0.35)?.color).toBe('#4c4c4c');
    expect(screened('#000000', 30)).toBe('#b3b3b3');
    const custom = { name: 'Plan CVC', mode: 'mono' as const, weightScale: 2, layers: { Existant: { screen: 30 }, Notes: { off: true } } };
    expect(plotAppearance(custom, 'Existant', '#ff0000', 0.25)).toEqual({ color: '#b3b3b3', width: 0.5 });
    expect(plotAppearance(custom, 'Notes', '#ff0000', 0.25)).toBeNull();
    expect(plotAppearance(mono, 'A', '#ff0000', 0.25, true)).toBeNull();
  });

  it('PDF : calque non imprimé absent, copies de blocs imprimées', () => {
    const app = new AppHost(registerAll, kernel);
    app.doc.addLayer('Notes');
    app.doc.updateLayer('Notes', { noPlot: true });
    app.addEntity({ type: 'LINE', start: P(0, 0), end: P(10, 0) });
    app.addEntity({ type: 'LINE', start: P(0, 5), end: P(10, 5), layer: 'Notes' });
    app.doc.setUnderlayDef({ id: 'B1', name: 'Croix', kind: 'block', fileName: '', loaded: true, fade: 0, monochrome: false, loadedAt: 0, bounds: { min: { x: -1, y: -1, z: 0 }, max: { x: 1, y: 1, z: 0 } }, entities: [{ type: 'LINE', start: P(-1, 0), end: P(1, 0) }, { type: 'LINE', start: P(0, -1), end: P(0, 1) }] });
    app.addEntity({ type: 'UNDERLAY', ref: 'B1', position: P(20, 20), scale: 1, rotation: 0, bounds: { min: { x: -1, y: -1, z: 0 }, max: { x: 1, y: 1, z: 0 } } });
    const items = pdfItems(app, app.doc.all(), O, 1, true);
    expect(items).toHaveLength(3);
    const xs = items.flatMap((it) => (it.kind === 'path' ? it.pts.map((p) => p[0]) : []));
    expect(Math.max(...xs)).toBe(21);
  });

  it('présentation : style choisi, enregistré avec le dessin ; drapeau DXF « ne pas imprimer »', async () => {
    const app = new AppHost(registerAll, kernel);
    app.doc.addLayer('Existant');
    app.addEntity({ type: 'LINE', start: P(0, 0), end: P(100, 0), layer: 'Existant' });
    app.doc.plotStyles = { Rénovation: { name: 'Rénovation', mode: 'mono', layers: { Existant: { screen: 30 } } } };
    const l = { ...newLayout(app, { format: 'A4' }), frame: false, plotStyle: 'Rénovation' };
    const strokes = layoutPage(app, l).items.flatMap((it) => (it.kind === 'clip' ? it.items : [it])).flatMap((it) => (it.kind === 'path' && it.stroke ? [it.stroke] : []));
    expect(strokes).toContain('#b3b3b3');
    app.doc.putLayout(l);
    const other = new AppHost(registerAll, kernel);
    await loadProject(other, await saveProject(app), 'p.xcad');
    expect(other.doc.plotStyles['Rénovation']?.layers?.Existant?.screen).toBe(30);
    expect(other.doc.layouts[0]?.plotStyle).toBe('Rénovation');
    app.doc.updateLayer('Existant', { noPlot: true });
    const back = readDxf(writeDxf2000({ entities: app.doc.all(), layers: app.doc.layers }));
    expect(back.layers.find((x) => x.name === 'Existant')?.noPlot).toBe(true);
  });
});
