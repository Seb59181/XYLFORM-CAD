// Gestionnaire de mise en page (1.16.0) : papier, zone, échelle, centrage, épaisseurs ; mises en page nommées enregistrées.
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { extentRegion, layoutFromRegion, layoutPage, layoutPages, reformatLayout } from '../src/app/layouts';
import { applyPageSetup, dimLabel, freeSetupName, itemsBounds, pageSetupOf, plotPlacement, sanitizePageSetup, setupPaper, THIN_LINE } from '../src/app/pageSetup';
import { DEFAULT_PAGE_SETUP, type PrintLayout } from '../src/core/document/Document';
import type { PdfItem, PdfPage } from '../src/io/pdf';
import { loadProject, saveProject } from '../src/io/project';
import type { KernelClient } from '../src/kernel/KernelClient';

const kernel = { status: 'idle', busy: 0, ready: Promise.resolve(), start: () => Promise.resolve(), onStatus: () => undefined, onProgress: () => undefined } as unknown as KernelClient;
const P = (x: number, y: number, z = 0) => ({ x, y, z });

function plan() {
  const app = new AppHost(registerAll, kernel);
  app.doc.addEntity({ type: 'POLYLINE', points: [P(0, 0), P(12000, 0), P(12000, 9000), P(0, 9000)], closed: true } as never);
  const { layout } = layoutFromRegion(app, extentRegion(app.doc, { view: 'plan' })!, { format: 'A1', landscape: true, ratio: 50, fill: 'page', title: 'Plan' });
  app.doc.putLayout(layout);
  return { app, layout };
}

const sheet = (l: Pick<PrintLayout, 'format' | 'landscape' | 'setup'>, items: PdfItem[] = []): PdfPage => {
  const p = setupPaper({ ...l, setup: undefined });
  return { w: p.w, h: p.h, items };
};

describe('mise en page d’impression', () => {
  it('par défaut : la feuille sort telle quelle (même objet, rien de recalculé)', () => {
    const l: Pick<PrintLayout, 'format' | 'landscape' | 'setup'> = { format: 'A3', landscape: true };
    const page = sheet(l, [{ kind: 'path', pts: [[10, 10], [100, 10]], width: 0.5 }]);
    expect(applyPageSetup(l, page)).toBe(page);
    expect(pageSetupOf(l)).toEqual(DEFAULT_PAGE_SETUP);
  });

  it('A1 ajustée sur A4 paysage : réduite et centrée, épaisseurs gardées', () => {
    const l = { format: 'A1' as const, landscape: true, setup: sanitizePageSetup({ paper: 'A4', fit: true }) };
    const page = sheet(l, [{ kind: 'path', pts: [[0, 0], [841, 594]], width: 0.5 }]);
    const out = applyPageSetup(l, page);
    expect([out.w, out.h]).toEqual([297, 210]);
    const k = Math.min(297 / 841, 210 / 594);
    const it = out.items[0] as Extract<PdfItem, { kind: 'path' }>;
    expect(it.pts[1]![0] - it.pts[0]![0]).toBeCloseTo(841 * k, 6);
    // centré
    expect(it.pts[0]![0]).toBeCloseTo((297 - 841 * k) / 2, 6);
    expect(it.pts[0]![1]).toBeCloseTo((210 - 594 * k) / 2, 6);
    expect(it.width).toBe(0.5);
  });

  it('orientation du papier imposée, échelle en %, sans centrage avec décalage', () => {
    const l = { format: 'A4' as const, landscape: true, setup: sanitizePageSetup({ orientation: 'portrait', scale: 0.5, center: false, offsetX: 5, offsetY: 7 }) };
    expect(setupPaper(l)).toMatchObject({ w: 210, h: 297, landscape: false });
    const out = applyPageSetup(l, sheet(l, [{ kind: 'text', x: 100, y: 20, size: 4, text: 'A' }]));
    const t = out.items[0] as Extract<PdfItem, { kind: 'text' }>;
    expect([t.x, t.y, t.size]).toEqual([55, 17, 2]);
  });

  it('zone « étendue » : seul le contenu, cadré sur le papier ; fenêtres comptées par leur rectangle', () => {
    const items: PdfItem[] = [
      { kind: 'path', pts: [[50, 60], [150, 60]] },
      { kind: 'clip', rect: [40, 50, 160, 140], items: [{ kind: 'path', pts: [[0, 0], [1000, 1000]] }] },
    ];
    expect(itemsBounds(items)).toEqual({ x0: 40, y0: 50, x1: 160, y1: 140 });
    const l = { format: 'A3' as const, landscape: true, setup: sanitizePageSetup({ area: 'extents', fit: true, paper: 'A4' }) };
    const p = plotPlacement(l, sheet(l, items));
    expect(p.s).toBeCloseTo(Math.min(297 / 120, 210 / 90), 9);
    expect(p.clipped).toBe(false);
  });

  it('dépassement signalé ; épaisseurs non imprimées = trait fin ; épaisseurs à l’échelle', () => {
    const big = { format: 'A1' as const, landscape: true, setup: sanitizePageSetup({ paper: 'A4' }) };
    expect(plotPlacement(big, sheet(big)).clipped).toBe(true);
    const thin = { format: 'A3' as const, landscape: true, setup: sanitizePageSetup({ lineweights: false }) };
    const o1 = applyPageSetup(thin, sheet(thin, [{ kind: 'path', pts: [[0, 0], [1, 1]], width: 0.7 }]));
    expect((o1.items[0] as { width?: number }).width).toBe(THIN_LINE);
    const sc = { format: 'A3' as const, landscape: true, setup: sanitizePageSetup({ scale: 0.5, scaleLineweights: true }) };
    const o2 = applyPageSetup(sc, sheet(sc, [{ kind: 'path', pts: [[0, 0], [1, 1]], width: 0.7, dash: [2, 1] }]));
    expect((o2.items[0] as { width?: number }).width).toBeCloseTo(0.35, 9);
    expect((o2.items[0] as { dash?: number[] }).dash).toEqual([1, 0.5]);
  });

  it('valeurs incorrectes ramenées aux valeurs par défaut ; libellés ; noms libres', () => {
    const s = sanitizePageSetup({ paper: 'Z9' as never, scale: -3, units: 'xx' as never, device: 'fax' as never });
    expect(s).toMatchObject({ paper: 'sheet', scale: 1, units: 'mm', device: 'pdf' });
    expect(dimLabel(297, 210, 'mm')).toBe('297,0 × 210,0 mm');
    expect(dimLabel(297, 210, 'in')).toBe('11,69 × 8,27 in');
    expect(freeSetupName([{ name: 'Mise en page 1' }])).toBe('Mise en page 2');
  });
});

describe('présentations et mises en page dans le dessin', () => {
  it('layoutPages applique la mise en page de chaque présentation', async () => {
    const { app, layout } = plan();
    app.doc.putLayout({ ...layout, setup: sanitizePageSetup({ paper: 'A3', fit: true }) });
    const [page] = await layoutPages(app, [app.doc.printLayout(layout.id)!]);
    expect([page!.w, page!.h]).toEqual([420, 297]);
    expect(layoutPage(app, app.doc.printLayout(layout.id)!).w).toBe(841);
  });

  it('changer le format de la feuille garde les vues à leur place relative', () => {
    const { layout } = plan();
    const r = reformatLayout(layout, 'A3', true);
    expect(r.format).toBe('A3');
    expect(r.viewports[0]!.w).toBeLessThan(layout.viewports[0]!.w);
  });

  it('mises en page nommées et réglages des présentations : enregistrés dans le .xcad, rechargés, annulables', async () => {
    const { app, layout } = plan();
    const named = { ...sanitizePageSetup({ paper: 'A4', fit: true, lineweights: false }), name: 'A4 réduit' };
    app.doc.setPageSetups([named]);
    app.doc.putLayout({ ...layout, name: 'RDC', setup: named });
    const app2 = new AppHost(registerAll, kernel);
    await loadProject(app2, await saveProject(app), 'p.xcad');
    expect(app2.doc.pageSetups).toEqual([named]);
    const l2 = app2.doc.layouts[0]!;
    expect(l2.name).toBe('RDC');
    expect(l2.setup).toEqual(named);
    // annuler : la mise en page nommée disparaît
    app2.doc.setPageSetups([]);
    expect(app2.doc.pageSetups).toEqual([]);
    app2.doc.undo();
    expect(app2.doc.pageSetups).toEqual([named]);
  });

  it('ancien fichier sans mise en page : valeurs par défaut', async () => {
    const { app } = plan();
    const app2 = new AppHost(registerAll, kernel);
    await loadProject(app2, await saveProject(app), 'p.xcad');
    expect(app2.doc.pageSetups).toEqual([]);
    expect(pageSetupOf(app2.doc.layouts[0]!)).toEqual(DEFAULT_PAGE_SETUP);
  });

  it('commande GESTMEP : ouvre le gestionnaire et exécute l’action demandée', async () => {
    const { app, layout } = plan();
    let asked: string | undefined = 'none';
    app.ui = { ...app.ui, pageSetupManager: async (id?: string) => ((asked = id), { action: 'open', ids: [layout.id] }) };
    await app.run('GESTMEP');
    await new Promise((r) => setTimeout(r, 0));
    expect(asked).toBeUndefined();
    expect(app.layoutOpen).toBe(layout.id);
  });
});
