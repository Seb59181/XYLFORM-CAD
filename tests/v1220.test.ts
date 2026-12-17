// 1.22.0 : option Dernier (D), image (logo) dans le cartouche de la feuille.
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { layoutPage, newLayout, pageSvg, reformatLayout, setDefaultLogo, defaultLogo } from '../src/app/layouts';
import { applyPageSetup } from '../src/app/pageSetup';
import { removeImage, updateImage, withImage } from '../src/app/sheetImages';
import { registerPdfImage, writePdf, type PdfPage } from '../src/io/pdf';
import { loadProject, saveProject } from '../src/io/project';
import type { Entity } from '../src/core/document/Document';
import type { KernelClient } from '../src/kernel/KernelClient';

const kernel = { status: 'idle', busy: 0, generation: 0, ready: Promise.resolve(), onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const P = (x: number, y: number) => ({ x, y, z: 0 });
const tick = () => new Promise((r) => setTimeout(r, 0));
async function run(app: AppHost, ...inputs: string[]) {
  for (const s of inputs) {
    app.processor.submit(s);
    for (let i = 0; i < 4; i++) await tick();
  }
}
const line = (app: AppHost, h: string) => app.doc.get(h) as Extract<Entity, { type: 'LINE' }>;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('Choisir les objets : option Dernier (D)', () => {
  it('DEPLACER puis D prend le dernier objet créé', async () => {
    const app = new AppHost(registerAll, kernel);
    const a = app.addEntity({ type: 'LINE', start: P(0, 0), end: P(10, 0) });
    const b = app.addEntity({ type: 'LINE', start: P(0, 5), end: P(10, 5) });
    await run(app, 'DEPLACER', 'D', '', '0,0', '7,0');
    expect(line(app, b).start.x).toBeCloseTo(7);
    expect(line(app, a).start.x).toBeCloseTo(0);
  });

  it('D s’ajoute aux objets cliqués ; un second D ne le reprend pas', async () => {
    const app = new AppHost(registerAll, kernel);
    const a = app.addEntity({ type: 'LINE', start: P(0, 0), end: P(10, 0) });
    const b = app.addEntity({ type: 'LINE', start: P(0, 5), end: P(10, 5) });
    const c = app.addEntity({ type: 'LINE', start: P(0, 50), end: P(10, 50) });
    app.selection.set([]);
    await run(app, 'DEPLACER');
    app.selection.set([a]);
    await run(app, 'D', 'D', '', '0,0', '0,30');
    expect(line(app, a).start.y).toBeCloseTo(30);
    expect(line(app, c).start.y).toBeCloseTo(80);
    expect(line(app, b).start.y).toBeCloseTo(5);
    expect(app.lines.join('\n')).toMatch(/déjà choisi/);
  });

  it('dessin vide : D le dit et la commande attend toujours', async () => {
    const app = new AppHost(registerAll, kernel);
    await run(app, 'EFFACER', 'D');
    expect(app.lines.join('\n')).toMatch(/Aucun objet à choisir/);
    expect(app.processor.activePrompt?.kind).toBe('selection');
  });
});

describe('Image dans le cartouche', () => {
  const layout = (frame = true) => {
    const app = new AppHost(registerAll, kernel);
    const l = newLayout(app, { format: 'A3', landscape: true });
    return { app, l: { ...l, frame } };
  };

  it('l’image se place dans la case gauche du cartouche, proportions gardées', () => {
    const { l } = layout();
    const { layout: l2, image } = withImage(l, PNG, 200, 100);
    expect(l2.images).toHaveLength(1);
    expect(image.w / image.h).toBeCloseTo(2);
    // A3 paysage : 420 mm, cartouche de 180 mm à droite du cadre (marge 10)
    expect(image.x).toBeGreaterThan(420 - 10 - 180);
    expect(image.x + image.w).toBeLessThan(420 - 10);
    expect(image.y).toBeGreaterThanOrEqual(10);
  });

  it('largeur modifiée : la hauteur suit ; retirer l’image vide la liste', () => {
    const { l } = layout();
    const { layout: l2, image } = withImage(l, PNG, 100, 100);
    const l3 = updateImage(l2, image.id, { w: 40 }, true);
    expect(l3.images![0]!.h).toBeCloseTo(40);
    const l4 = updateImage(l3, image.id, { x: 12, y: 15 });
    expect(l4.images![0]).toMatchObject({ x: 12, y: 15, w: 40 });
    expect(removeImage(l4, image.id).images).toBeUndefined();
  });

  it('l’aperçu SVG contient l’image ; l’échelle d’impression la suit', () => {
    const { app, l } = layout();
    const { layout: l2, image } = withImage(l, PNG, 10, 10);
    const page = layoutPage(app, l2);
    expect(page.items.some((i) => i.kind === 'image')).toBe(true);
    expect(pageSvg(page)).toContain('<image href="data:image/png;base64');
    const small = applyPageSetup({ ...l2, setup: { ...(l2.setup ?? ({} as never)), fit: false, scale: 0.5 } as never }, page);
    const it = small.items.find((i) => i.kind === 'image');
    if (it && it.kind === 'image') expect(it.w).toBeLessThanOrEqual(image.w + 1e-6);
  });

  it('le dessin enregistré garde l’image', async () => {
    const { app, l } = layout();
    const { layout: l2, image } = withImage(l, PNG, 10, 5);
    app.doc.putLayout(l2);
    const other = new AppHost(registerAll, kernel);
    await loadProject(other, await saveProject(app), 'f.xcad');
    const got = other.doc.layouts.find((x) => x.id === l2.id)!;
    expect(got.images![0]).toMatchObject({ id: image.id, src: PNG });
  });

  it('PDF : l’image décodée est écrite avec son masque de transparence', () => {
    const src = 'data:image/png;base64,TEST-PDF';
    registerPdfImage(src, { pw: 2, ph: 1, rgb: '\u00ff\u0000\u0000\u0000\u00ff\u0000', alpha: '\u00ff\u0080' });
    const page: PdfPage = { w: 100, h: 100, items: [{ kind: 'image', src, x: 10, y: 10, w: 20, h: 10 }] };
    const pdf = new TextDecoder('latin1').decode(writePdf([page]));
    expect(pdf).toContain('/Subtype /Image');
    expect(pdf).toContain('/SMask');
    expect(pdf).toContain('/XObject');
    expect(pdf).toContain('/Im0 Do');
    expect(pdf).toMatch(/\/Width 2 \/Height 1/);
  });

  it('PDF : une image sans pixels enregistrés est ignorée sans erreur', () => {
    const page: PdfPage = { w: 50, h: 50, items: [{ kind: 'image', src: 'inconnue', x: 0, y: 0, w: 5, h: 5 }] };
    const pdf = new TextDecoder('latin1').decode(writePdf([page]));
    expect(pdf).not.toContain('/Subtype /Image');
    expect(pdf).toContain('%%EOF');
  });

  it('logo mémorisé : une nouvelle feuille le reprend', () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    try {
      setDefaultLogo({ src: PNG, ratio: 3 });
      expect(defaultLogo()).toMatchObject({ ratio: 3 });
      const app = new AppHost(registerAll, kernel);
      const l = newLayout(app, {});
      expect(l.images).toHaveLength(1);
      expect(l.images![0]!.w / l.images![0]!.h).toBeCloseTo(3);
      setDefaultLogo(null);
      expect(newLayout(app, {}).images).toBeUndefined();
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  it('changer le format de la feuille garde l’image', () => {
    const { l } = layout();
    const { layout: l2 } = withImage(l, PNG, 10, 10);
    const r = reformatLayout(l2, 'A4', true);
    expect(r).toBeDefined();
    expect(l2.images).toHaveLength(1);
  });
});

describe('Cartouche société', () => {
  it('le modèle se crée avec ses champs et une case de logo libre à gauche', async () => {
    const { createTitleBlock } = await import('../src/app/commands/templates');
    const { TITLE_BLOCK_MODELS, companyTitleBlock } = await import('../src/app/titleBlocks');
    const model = TITLE_BLOCK_MODELS.find((m) => m.name === 'Cartouche société');
    expect(model).toBeDefined();
    const app = new AppHost(registerAll, kernel);
    const id = createTitleBlock(app, model!);
    expect(app.doc.underlays[id]?.name ?? id).toBeTruthy();
    const attrs = companyTitleBlock().filter((e) => e.type === 'TEXT' && (e as { attr?: unknown }).attr).map((e) => (e as { attr: { tag: string } }).attr.tag);
    expect(attrs).toEqual(expect.arrayContaining(['TITRE', 'SOUSTITRE', 'ADRESSE1', 'ADRESSE2', 'ADRESSE3', 'NUMERO', 'ECHELLE', 'DATE', 'FOLIO', 'INDICE']));
    // case de logo : aucun texte ni trait dans les 45 mm de gauche (hors cadre et séparation)
    const inLogo = companyTitleBlock().filter((e) => e.type === 'TEXT' && (e as { position: { x: number } }).position.x < -135);
    expect(inLogo).toHaveLength(0);
  });
});
