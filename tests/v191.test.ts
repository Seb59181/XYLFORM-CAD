/** Xylform CAD 1.9.1 : ordre de tracé, projection rapide, présentations, récents, objets verrouillés. */
import { beforeEach, describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { pickMethod, VIEWS } from '../src/app/drawing';
import { contentExtent, fitScale, layoutPage, layoutScaleLabel, newLayout, pageSvg, ratioLabel } from '../src/app/layouts';
import { HlrCancelled, meshHlr } from '../src/app/meshHlr';
import { drawSorted, planDrawOrder } from '../src/core/drawOrder';
import type { Entity } from '../src/core/document/Document';
import { writePdf } from '../src/io/pdf';
import { loadProject, saveProject } from '../src/io/project';
import { addRecent, clearRecents, MAX_RECENT, recentFiles, recentThumb, removeRecent, setRecentThumb } from '../src/io/recent';
import type { DisplayMesh } from '../src/kernel/protocol';
import type { KernelClient } from '../src/kernel/KernelClient';

const kernel = { status: 'idle', busy: 0, ready: Promise.resolve(), start: () => Promise.resolve(), onStatus: () => undefined, onProgress: () => undefined } as unknown as KernelClient;
const P = (x: number, y: number) => ({ x, y, z: 0 });

describe('ordre de tracé', () => {
  const sq = (h: string, x: number, type: 'LINE' | 'HATCH' = 'LINE', order?: number): Entity =>
    type === 'HATCH'
      ? ({ handle: h, layer: '0', type: 'HATCH', pattern: 'SOLID', scale: 1, angle: 0, boundaries: [[P(x, 0), P(x + 10, 0), P(x + 10, 10), P(x, 10)]], ...(order ? { order } : {}) } as unknown as Entity)
      : ({ handle: h, layer: '0', type: 'LINE', start: P(x, 0), end: P(x + 10, 10), ...(order ? { order } : {}) } as Entity);

  it('à niveau égal : remplissages derrière, puis ordre du document', () => {
    const list = [sq('A', 0), sq('B', 0, 'HATCH'), sq('C', 0)];
    expect(drawSorted(list).map((e) => e.handle)).toEqual(['B', 'A', 'C']);
  });

  it('premier plan : un remplissage passe devant les traits', () => {
    const list = [sq('A', 0), sq('B', 0, 'HATCH'), sq('C', 0)];
    const plan = planDrawOrder(list, ['B'], 'front')!;
    expect(plan.levels.get('B')).toBe(1);
    const after = plan.list.map((e) => (plan.levels.has(e.handle) ? ({ ...e, order: plan.levels.get(e.handle) } as Entity) : e));
    expect(drawSorted(after).map((e) => e.handle)).toEqual(['A', 'C', 'B']);
  });

  it('avancer / reculer : seulement par-dessus l’objet qui chevauche', () => {
    const list = [sq('A', 0), sq('B', 100), sq('C', 2)];
    // A avance : B ne le chevauche pas, A passe juste après C
    const fw = planDrawOrder(list, ['A'], 'forward')!;
    expect(fw.list.map((e) => e.handle)).toEqual(['B', 'C', 'A']);
    // C recule derrière A
    const bw = planDrawOrder(list, ['C'], 'backward')!;
    expect(bw.list.map((e) => e.handle)).toEqual(['C', 'A', 'B']);
    // rien derrière A : rien ne change
    expect(planDrawOrder(list, ['A'], 'backward')).toBeNull();
  });

  it('document : ordre enregistré dans le fichier et annulable', async () => {
    const app = new AppHost(registerAll, kernel);
    const a = app.doc.addEntity({ type: 'LINE', start: P(0, 0), end: P(10, 10) });
    const h = app.doc.addEntity({ type: 'HATCH', pattern: 'SOLID', scale: 1, angle: 0, boundaries: [[P(0, 0), P(10, 0), P(10, 10), P(0, 10)]] } as never);
    expect(app.doc.reorder([h], 'front')).toBe(true);
    expect(app.doc.get(h)?.order).toBe(1);
    const data = await saveProject(app);
    const app2 = new AppHost(registerAll, kernel);
    await loadProject(app2, data, 'ordre.xcad');
    expect(drawSorted(app2.doc.all()).map((e) => e.handle)).toEqual([a, h]);
    app.doc.undo();
    expect(app.doc.get(h)?.order).toBeUndefined();
  });

  it('objet verrouillé : visible mais non sélectionnable', () => {
    const app = new AppHost(registerAll, kernel);
    const a = app.doc.addEntity({ type: 'LINE', start: P(0, 0), end: P(10, 10) });
    app.doc.replaceEntity(a, { locked: true });
    const e = app.doc.get(a)!;
    expect(app.doc.isVisible(e)).toBe(true);
    expect(app.doc.isPickable(e)).toBe(false);
  });
});

/** Boîte (maillage d'affichage avec faces et arêtes B-rep). */
function boxMesh(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): DisplayMesh {
  const c = [
    [x0, y0, z0],
    [x1, y0, z0],
    [x1, y1, z0],
    [x0, y1, z0],
    [x0, y0, z1],
    [x1, y0, z1],
    [x1, y1, z1],
    [x0, y1, z1],
  ];
  const quads = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  const pos: number[] = [], idx: number[] = [], faces: number[] = [];
  quads.forEach((q, f) => {
    const b = pos.length / 3;
    for (const i of q) pos.push(...c[i]!);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    faces.push(f, f);
  });
  const edges = [
    [0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const ep: number[] = [], eo: number[] = [];
  for (const [a, b] of edges) eo.push(ep.length / 3), ep.push(...c[a!]!, ...c[b!]!);
  return {
    positions: Float32Array.from(pos),
    indices: Uint32Array.from(idx),
    faceIds: Uint32Array.from(faces),
    edgePoints: Float32Array.from(ep),
    edgeOffsets: Uint32Array.from(eo),
    volume: (x1 - x0) * (y1 - y0) * (z1 - z0),
    area: 0,
    bbox: { min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } },
    faceCount: 6,
    edgeCount: 12,
    solidCount: 1,
  };
}

const len = (cs: { k: string; a?: [number, number]; b?: [number, number]; pts?: [number, number][] }[]) =>
  cs.reduce((s, c) => {
    const pts = c.k === 'line' ? [c.a!, c.b!] : c.pts!;
    let l = 0;
    for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
    return s + l;
  }, 0);

describe('projection rapide (maillages)', () => {
  it('vue de face : boîte arrière cachée par la boîte avant', async () => {
    const front = boxMesh(0, 0, 0, 100, 10, 100); // devant (y petit = vers l'observateur de face)
    const back = boxMesh(25, 50, 25, 75, 60, 75); // derrière, entièrement masquée
    const v = VIEWS.front;
    const r = await meshHlr([front, back], v.dir, v.xDir, { hidden: true, resolution: 512 });
    // contour visible : carré de 100 (périmètre 400) ; la boîte arrière en caché (périmètre 200)
    expect(len(r.visible)).toBeGreaterThan(395);
    expect(len(r.visible)).toBeLessThan(420);
    expect(len(r.hidden)).toBeGreaterThan(195);
  });

  it('vue de dessus : les deux boîtes visibles', async () => {
    const a = boxMesh(0, 0, 0, 10, 10, 10), b = boxMesh(20, 0, 0, 30, 10, 10);
    const r = await meshHlr([a, b], VIEWS.top.dir, VIEWS.top.xDir, { hidden: false, resolution: 512 });
    expect(len(r.visible)).toBeGreaterThan(79);
    expect(r.hidden.length).toBe(0);
  });

  it('annulation', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(meshHlr([boxMesh(0, 0, 0, 1, 1, 1)], VIEWS.iso.dir, VIEWS.iso.xDir, { hidden: false, signal: ac.signal })).rejects.toBeInstanceOf(HlrCancelled);
  });

  it('méthode automatique : rapide au-delà de 40 solides', () => {
    const s = (n: number) => Array.from({ length: n }, () => ({ display: boxMesh(0, 0, 0, 1, 1, 1) })) as never;
    expect(pickMethod(s(3))).toBe('exact');
    expect(pickMethod(s(41))).toBe('fast');
    expect(pickMethod(s(3), 'fast')).toBe('fast');
  });
});

describe('présentations', () => {
  it('feuille A3 avec vue en plan cadrée à une échelle normalisée, PDF et SVG', async () => {
    const app = new AppHost(registerAll, kernel);
    app.doc.addEntity({ type: 'POLYLINE', points: [P(0, 0), P(12000, 0), P(12000, 9000), P(0, 9000)], closed: true } as never);
    app.doc.addEntity({ type: 'TEXT', position: P(500, 500), height: 250, text: 'Séjour', rotation: 0 } as never);
    const l = newLayout(app, { format: 'A3', landscape: true, title: 'Maison' });
    expect(l.viewports.length).toBe(1);
    const vp = l.viewports[0]!;
    expect(layoutScaleLabel(app, vp.k)).toBe('1:50');
    expect(vp.cx).toBeCloseTo(6000);
    app.doc.putLayout(l);
    const page = layoutPage(app, l);
    expect(page.w).toBe(420);
    expect(page.items.some((i) => i.kind === 'clip')).toBe(true);
    const pdf = new TextDecoder('latin1').decode(writePdf([page]));
    expect(pdf).toMatch(/ re W n/);
    expect(pdf).toContain('Maison');
    const svg = pageSvg(page);
    expect(svg).toContain('clipPath');
    expect(svg).toContain('Séjour');
    // enregistrée et relue
    const data = await saveProject(app);
    const app2 = new AppHost(registerAll, kernel);
    await loadProject(app2, data, 'pres.xcad');
    expect(app2.doc.layouts[0]).toMatchObject({ id: 'P1', format: 'A3', title: 'Maison' });
    expect(app2.doc.nextLayoutId()).toBe('P2');
  });

  it('échelles en mètres et libres', () => {
    const app = new AppHost(registerAll, kernel);
    app.sysvars.INSUNITS = 6; // mètres
    expect(layoutScaleLabel(app, 0.1)).toBe('1:100');
    expect(fitScale(app, { x0: 0, y0: 0, x1: 20, y1: 10 }, 380, 230)).toBeCloseTo(0.075);
    expect(ratioLabel(33)).toBe('1:33');
  });

  it('calques gelés dans une vue', () => {
    const app = new AppHost(registerAll, kernel);
    app.doc.addLayer('Meubles', '#ff0000');
    app.doc.addEntity({ type: 'LINE', layer: 'Meubles', start: P(0, 0), end: P(5000, 5000) });
    app.doc.addEntity({ type: 'LINE', start: P(0, 0), end: P(100, 100) });
    const l = newLayout(app);
    const vp = { ...l.viewports[0]!, layersOff: ['Meubles'] };
    expect(contentExtent(app.doc, vp)).toMatchObject({ x1: 100, y1: 100 });
  });
});

describe('dessins récents', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
  });

  it('10 au plus, miniature gardée avec son dessin, liste vidable', () => {
    for (let i = 0; i < 14; i++) addRecent(`plan${i}.xcad`, `C:\\Plans\\plan${i}.xcad`);
    expect(recentFiles().length).toBe(MAX_RECENT);
    expect(recentFiles()[0]!.name).toBe('plan13.xcad');
    const r = recentFiles()[1]!;
    setRecentThumb(r, 'data:image/jpeg;base64,AAA');
    expect(recentThumb(r)).toBe('data:image/jpeg;base64,AAA');
    removeRecent(r);
    expect(recentThumb(r)).toBeUndefined();
    clearRecents();
    expect(recentFiles()).toEqual([]);
  });
});
