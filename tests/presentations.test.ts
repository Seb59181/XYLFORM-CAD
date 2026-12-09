// Présentations 1.14.0 : vue de l'écran, fenêtre, échelle, format automatique, page entière, onglets.
import { describe, expect, it } from 'vitest';
import { AppHost, type ViewState } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import {
  cameraAxes,
  classifyView,
  contentExtent,
  dirOf,
  duplicateLayout,
  extentRegion,
  fillPage,
  frameRegion,
  layoutArea,
  layoutFromRegion,
  layoutPage,
  layoutScaleLabel,
  screenRegion,
  windowRegion,
} from '../src/app/layouts';
import { loadProject, saveProject } from '../src/io/project';
import type { KernelClient } from '../src/kernel/KernelClient';

const kernel = { status: 'idle', busy: 0, ready: Promise.resolve(), start: () => Promise.resolve(), onStatus: () => undefined, onProgress: () => undefined } as unknown as KernelClient;
const P = (x: number, y: number, z = 0) => ({ x, y, z });

function withScreen(app: AppHost, s: ViewState, w = 1600, h = 900) {
  app.viewport = { getViewState: () => s, container: { clientWidth: w, clientHeight: h } } as unknown as AppHost['viewport'];
}

function house() {
  const app = new AppHost(registerAll, kernel);
  app.doc.addEntity({ type: 'POLYLINE', points: [P(0, 0), P(12000, 0), P(12000, 9000), P(0, 9000)], closed: true } as never);
  return app;
}

describe('présentation depuis la vue de l’écran', () => {
  it('vue de dessus = plan, centre et taille de l’écran', () => {
    const app = house();
    withScreen(app, { projection: 'orthographic', position: P(3000, 2000, 5000), target: P(3000, 2000, 0), up: P(0, 1, 0), halfHeight: 1500 });
    const r = screenRegion(app)!;
    expect(r.view).toBe('plan');
    expect(r.cx).toBeCloseTo(3000);
    expect(r.cy).toBeCloseTo(2000);
    expect(r.h).toBeCloseTo(3000);
    expect(r.w).toBeCloseTo(3000 * (1600 / 900));
  });

  it('orbite libre : vue « custom » gardée avec sa direction', () => {
    const app = house();
    withScreen(app, { projection: 'perspective', position: P(10000, -8000, 6000), target: P(6000, 4500, 0), up: P(0, 0, 1), halfHeight: 4000 });
    const r = screenRegion(app)!;
    expect(r.view).toBe('custom');
    const { dir, xDir } = dirOf(r);
    expect(Math.hypot(dir.x, dir.y, dir.z)).toBeCloseTo(1);
    expect(dir.x * xDir.x + dir.y * xDir.y + dir.z * xDir.z).toBeCloseTo(0);
    expect(xDir.z).toBeCloseTo(0); // horizon horizontal
  });

  it('vues normalisées reconnues', () => {
    const front = cameraAxes(P(0, -10, 0), P(0, 0, 0), P(0, 0, 1));
    expect(classifyView(front.dir, front.xDir).view).toBe('front');
    const iso = cameraAxes(P(-10, -10, 10), P(0, 0, 0), P(0, 0, 1));
    expect(classifyView(iso.dir, iso.xDir).view).toBe('iso');
  });

  it('échelle imposée et format automatique : le plus petit qui contient la zone', () => {
    const app = house();
    const region = extentRegion(app.doc, { view: 'plan' })!;
    // 12 m × 9 m au 1:50 = 240 × 180 mm : tient en A3 paysage, pas en A4
    const { layout, warning } = layoutFromRegion(app, region, { format: 'auto', ratio: 50 });
    expect(warning).toBeUndefined();
    expect(layout.format).toBe('A3');
    expect(layout.landscape).toBe(true);
    expect(layoutScaleLabel(app, layout.viewports[0]!.k)).toBe('1:50');
    // au 1:20 (600 × 450 mm) : A1
    expect(layoutFromRegion(app, region, { format: 'auto', ratio: 20 }).layout.format).toBe('A1');
  });

  it('format imposé trop petit : zone rognée et avertissement', () => {
    const app = house();
    const region = extentRegion(app.doc, { view: 'plan' })!;
    const { layout, warning } = layoutFromRegion(app, region, { format: 'A4', landscape: true, ratio: 20 });
    expect(layout.format).toBe('A4');
    expect(warning).toMatch(/rognée/);
  });

  it('ajuster à la page : échelle normalisée ; page entière ou juste la zone', () => {
    const app = house();
    const region = extentRegion(app.doc, { view: 'plan' })!;
    const page = layoutFromRegion(app, region, { format: 'A3', landscape: true, ratio: null, fill: 'page' }).layout;
    expect(layoutScaleLabel(app, page.viewports[0]!.k)).toBe('1:50');
    const a = layoutArea(page);
    expect(page.viewports[0]!.w).toBeCloseTo(a.x1 - a.x0);
    const zone = layoutFromRegion(app, region, { format: 'A3', landscape: true, ratio: null, fill: 'content' }).layout;
    expect(zone.viewports[0]!.w).toBeCloseTo(240);
    expect(zone.viewports[0]!.h).toBeCloseTo(180);
    // page entière depuis l'éditeur
    const full = fillPage(zone, zone.viewports[0]!);
    expect(full.w).toBeCloseTo(a.x1 - a.x0);
  });

  it('fenêtre désignée par deux coins', () => {
    const app = house();
    const r = windowRegion({ view: 'plan' }, P(1000, 1000), P(5000, 4000));
    expect(r).toMatchObject({ view: 'plan', cx: 3000, cy: 2500, w: 4000, h: 3000 });
    const { layout } = layoutFromRegion(app, r, { format: 'A4', landscape: true, ratio: 25, fill: 'content' });
    expect(layout.viewports[0]!.w).toBeCloseTo(160);
    expect(layoutPage(app, layout).items.length).toBeGreaterThan(0);
  });

  it('vue de l’écran reprise dans une fenêtre existante, enregistrée avec le dessin', async () => {
    const app = house();
    withScreen(app, { projection: 'orthographic', position: P(9000, -9000, 9000), target: P(6000, 4500, 0), up: P(0, 0, 1), halfHeight: 6000 });
    const region = screenRegion(app)!;
    const { layout } = layoutFromRegion(app, extentRegion(app.doc, { view: 'plan' })!, { format: 'A3', landscape: true });
    const vp = frameRegion(app, layout.viewports[0]!, region);
    expect(vp.view).toBe('custom');
    expect(vp.dir).toBeDefined();
    expect(contentExtent(app.doc, vp)).not.toBeNull(); // le plan 2D est projeté dans la vue
    app.doc.putLayout({ ...layout, viewports: [vp] });
    const app2 = new AppHost(registerAll, kernel);
    await loadProject(app2, await saveProject(app), 'p.xcad');
    expect(app2.doc.layouts[0]!.viewports[0]!.dir).toEqual(vp.dir);
  });
});

describe('objets 2D en vue 3D', () => {
  it('plan dessiné en vue isométrique : courbes projetées, cadrage sur elles', () => {
    const app = house();
    const r = extentRegion(app.doc, { view: 'iso' })!;
    expect(r).not.toBeNull();
    const { layout } = layoutFromRegion(app, r, { format: 'A3', landscape: true });
    const page = layoutPage(app, layout);
    const clip = page.items.find((i) => i.kind === 'clip') as { items: unknown[] };
    expect(clip.items.length).toBeGreaterThan(0);
  });
});

describe('onglets des présentations', () => {
  it('dupliquer, déplacer, annuler', () => {
    const app = house();
    const region = extentRegion(app.doc, { view: 'plan' })!;
    const a = layoutFromRegion(app, region).layout;
    app.doc.putLayout(a);
    const b = duplicateLayout(app.doc, a);
    expect(b.id).toBe('P2');
    expect(b.name).toBe(`${a.name} (copie)`);
    expect(b.viewports[0]!.id).not.toBe(a.viewports[0]!.id);
    app.doc.putLayout(b);
    app.doc.moveLayout('P2', 0);
    expect(app.doc.layouts.map((l) => l.id)).toEqual(['P2', 'P1']);
    app.doc.undo();
    expect(app.doc.layouts.map((l) => l.id)).toEqual(['P1', 'P2']);
  });
});
