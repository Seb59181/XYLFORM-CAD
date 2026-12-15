// 1.21.0 : option « Précédent » des invites de sélection, dessin sur la feuille, cartouche modifiable.
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { createTitleBlock } from '../src/app/commands/templates';
import { layoutPage, newLayout, reformatLayout } from '../src/app/layouts';
import {
  addSheetObjects,
  dragSheetGrip,
  moveSheetObject,
  removeSheetObjects,
  restoreTitleBlock,
  sheetEntities,
  sheetHit,
  sheetInWindow,
  titleBlockObjects,
  unlockTitleBlock,
} from '../src/app/sheetObjects';
import { TITLE_BLOCK_MODELS } from '../src/app/titleBlocks';
import type { Entity, NewEntity } from '../src/core/document/Document';
import { loadProject, saveProject } from '../src/io/project';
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

describe('Choisir les objets : option Précédent (P)', () => {
  it('DEPLACER puis P reprend la dernière sélection', async () => {
    const app = new AppHost(registerAll, kernel);
    const a = app.addEntity({ type: 'LINE', start: P(0, 0), end: P(10, 0) });
    const b = app.addEntity({ type: 'LINE', start: P(0, 5), end: P(10, 5) });
    const c = app.addEntity({ type: 'LINE', start: P(0, 50), end: P(10, 50) });
    app.selection.set([a, b]);
    await run(app, 'DEPLACER', '0,0', '100,0');
    expect(line(app, a).start.x).toBeCloseTo(100);
    await run(app, 'DEPLACER', 'P', '', '0,0', '0,20');
    expect(line(app, a).start).toMatchObject({ x: 100, y: 20 });
    expect(line(app, b).start).toMatchObject({ x: 100, y: 25 });
    expect(line(app, c).start).toMatchObject({ x: 0, y: 50 });
  });

  it('Précédent s’ajoute aux objets cliqués, ignore les objets supprimés', async () => {
    const app = new AppHost(registerAll, kernel);
    const a = app.addEntity({ type: 'LINE', start: P(0, 0), end: P(10, 0) });
    const b = app.addEntity({ type: 'LINE', start: P(0, 5), end: P(10, 5) });
    const c = app.addEntity({ type: 'LINE', start: P(0, 50), end: P(10, 50) });
    app.selection.set([a, b]);
    await run(app, 'COPIER', '0,0', '0,100', '');
    app.doc.removeEntity(b);
    await run(app, 'DEPLACER');
    app.selection.add([c]);
    await run(app, 'P', '', '0,0', '1,0');
    expect(line(app, a).start.x).toBeCloseTo(1);
    expect(line(app, c).start.x).toBeCloseTo(1);
  });

  it('sans sélection précédente : message, la commande attend toujours', async () => {
    const app = new AppHost(registerAll, kernel);
    app.addEntity({ type: 'LINE', start: P(0, 0), end: P(10, 0) });
    await run(app, 'EFFACER', 'P');
    expect(app.lines.join('\n')).toMatch(/Aucun jeu de sélection précédent/);
    expect(app.processor.activePrompt?.kind).toBe('selection');
  });
});

describe('Dessin sur la feuille et cartouche modifiable', () => {
  const setup = () => {
    const app = new AppHost(registerAll, kernel);
    app.doc.addEntity({ type: 'POLYLINE', points: [P(0, 0), P(1000, 0), P(1000, 800), P(0, 800)], closed: true } as never);
    const l = newLayout(app, { format: 'A3', landscape: true, title: 'Plan RDC' });
    app.doc.putLayout(l);
    return { app, l };
  };
  const texts = (app: AppHost, id: string) =>
    layoutPage(app, app.doc.printLayout(id)!)
      .items.flatMap(function flat(i): typeof i[] {
        return i.kind === 'clip' ? i.items.flatMap(flat) : [i];
      })
      .filter((i) => i.kind === 'text')
      .map((i) => (i as { text: string }).text);

  it('objets ajoutés imprimés sur la page, champs remplis, enregistrés dans le .xcad', async () => {
    const { app, l } = setup();
    const { layout, handles } = addSheetObjects(l, [
      { type: 'LINE', layer: '0', start: P(20, 100), end: P(120, 100) } as NewEntity,
      { type: 'TEXT', layer: '0', position: P(20, 105), height: 5, text: 'Note : %<TITRE>%', rotation: 0 } as NewEntity,
    ]);
    expect(handles).toEqual(['S1', 'S2']);
    app.doc.putLayout(layout);
    expect(texts(app, l.id)).toContain('Note : Plan RDC');
    const other = new AppHost(registerAll, kernel);
    await loadProject(other, await saveProject(app), 'f.xcad');
    expect(other.doc.printLayout(l.id)!.sheet).toHaveLength(2);
    app.doc.undo();
    expect(app.doc.printLayout(l.id)!.sheet).toBeUndefined();
  });

  it('désignation, fenêtre, poignées, déplacement, effacement', () => {
    const { app, l } = setup();
    const { layout } = addSheetObjects(l, [
      { type: 'LINE', layer: '0', start: P(20, 100), end: P(120, 100) } as NewEntity,
      { type: 'CIRCLE', layer: '0', center: P(200, 150), radius: 10 } as NewEntity,
      { type: 'TEXT', layer: '0', position: P(20, 200), height: 5, text: 'Bonjour', rotation: 0 } as NewEntity,
    ]);
    const es = sheetEntities(app, layout);
    expect(sheetHit(es, P(60, 100.5), 1)).toBe('S1');
    expect(sheetHit(es, P(210.3, 150), 1)).toBe('S2');
    expect(sheetHit(es, P(25, 201.5), 1)).toBe('S3');
    expect(sheetHit(es, P(400, 250), 1)).toBeNull();
    expect(sheetInWindow(es, P(0, 90), P(130, 110))).toEqual(['S1']);
    const ln = dragSheetGrip(es[0]!, 1, P(120, 140)) as Extract<Entity, { type: 'LINE' }>;
    expect(ln.end).toMatchObject({ x: 120, y: 140 });
    const moved = moveSheetObject(es[1]!, 5, -5) as Extract<Entity, { type: 'CIRCLE' }>;
    expect(moved.center).toMatchObject({ x: 205, y: 145 });
    expect(removeSheetObjects(layout, ['S2']).sheet!.map((e) => e.handle)).toEqual(['S1', 'S3']);
  });

  it('cartouche standard rendu modifiable : plus tracé deux fois, suit le format, retour à l’origine', () => {
    const { app, l } = setup();
    const before = texts(app, l.id);
    expect(before.filter((t) => t === 'Titre')).toHaveLength(1);
    const u = unlockTitleBlock(app, l);
    expect(u.titleOnSheet).toBe(true);
    expect(u.sheet!.every((e) => e.handle.startsWith('T'))).toBe(true);
    app.doc.putLayout(u);
    const after = texts(app, l.id);
    expect(after.filter((t) => t === 'Titre')).toHaveLength(1);
    expect(after).toContain('Plan RDC');
    // le titre peut être déplacé ou effacé comme un objet
    const title = u.sheet!.find((e) => e.type === 'TEXT' && e.text === '%<TITRE>%')!;
    app.doc.putLayout(removeSheetObjects(u, [title.handle]));
    expect(texts(app, l.id)).not.toContain('Plan RDC');
    // format A2 : le cartouche reste au coin bas droit
    const frame0 = u.sheet!.find((e) => e.type === 'POLYLINE') as Extract<Entity, { type: 'POLYLINE' }>;
    const r = reformatLayout(u, 'A2', true);
    const frame1 = r.sheet!.find((e) => e.handle === frame0.handle) as Extract<Entity, { type: 'POLYLINE' }>;
    expect(frame1.points[1]!.x - frame0.points[1]!.x).toBeCloseTo(594 - 420);
    const back = restoreTitleBlock(u);
    expect(back.titleOnSheet).toBeUndefined();
    expect(back.sheet).toEqual([]);
  });

  it('cartouche-bloc à attributs : textes à champs, valeurs propres à la feuille', () => {
    const { app, l } = setup();
    const id = createTitleBlock(app, TITLE_BLOCK_MODELS[0]);
    const l2 = { ...l, titleBlock: id, fields: { CLIENT: 'M. Martin' } };
    const objs = titleBlockObjects(app, l2);
    const t = objs.filter((e) => e.type === 'TEXT').map((e) => (e as { text: string }).text);
    expect(t).toContain('%<TITRE>%');
    expect(t).toContain('M. Martin');
    expect(objs.every((e) => !('attr' in e && (e as { attr?: unknown }).attr))).toBe(true);
    app.doc.putLayout(unlockTitleBlock(app, l2));
    const page = texts(app, l.id);
    expect(page).toContain('Plan RDC');
    expect(page).toContain('M. Martin');
  });
});
