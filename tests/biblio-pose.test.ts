/** 1.20.0 : coller au mur, pose en série, nomenclature des symboles posés. */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { primeLibraries, resetBiblioCache, setWallMode } from '../src/app/biblio';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { requestPlacement } from '../src/app/commands/biblio';
import { bomCells, buildBom } from '../src/core/biblio/bom';
import type { BiblioFamily, BiblioLibrary } from '../src/core/biblio/library';
import { seriesPoints, wallFit } from '../src/core/biblio/place';
import { addTab, addToTab, defaultTabs } from '../src/core/biblio/tabs';
import type { Entity, NewEntity } from '../src/core/document/Document';
import type { KernelClient } from '../src/kernel/KernelClient';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

const kernel = { status: 'idle', busy: 0, generation: 0, onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 8) => {
  for (let i = 0; i < n; i++) await tick();
};
const P = (x: number, y: number) => ({ x, y, z: 0 });
const square = { type: 'POLYLINE', points: [P(-5, 0), P(5, 0), P(5, 10), P(-5, 10)], closed: true, layer: 'SYM' } as NewEntity;
const fam = (id: string, trade = 'elec', params: BiblioFamily['params'] = [], symbols?: BiblioFamily['symbols']): BiblioFamily =>
  ({ id, name: id, trade, type: 'Prises', heightMm: 0, params, symbols: symbols ?? [{ block: id, variant: {}, layer: 'SYM', entities: [square] }] }) as unknown as BiblioFamily;
const lib = (fams: BiblioFamily[]): BiblioLibrary => ({ id: 'a', name: 'Fabricant', source: 'a.dwg', importedAt: 0, units: 4, layers: [], families: fams }) as BiblioLibrary;

beforeEach(() => {
  store.clear();
  resetBiblioCache();
});

describe('coller au mur', () => {
  const wall = [{ a: P(0, 0), b: P(100, 0) }, { a: P(0, 0), b: P(0, 100) }];

  it('point projeté sur le mur, haut du symbole tourné vers le curseur', () => {
    expect(wallFit(P(50, 10), wall, 20)).toMatchObject({ point: P(50, 0), angle: 0 });
    expect(wallFit(P(50, -10), wall, 20)!.angle).toBeCloseTo(Math.PI);
    // mur vertical (vers le haut), curseur à droite : le haut du symbole regarde vers +X
    const f = wallFit(P(8, 50), wall, 20)!;
    expect(f.point).toMatchObject({ x: 0, y: 50 });
    expect(Math.round(-Math.sin(f.angle))).toBe(1);
    expect(Math.cos(f.angle)).toBeCloseTo(0);
  });

  it('aucun mur assez proche : pose libre', () => {
    expect(wallFit(P(50, 50), wall, 20)).toBeNull();
    expect(wallFit(P(50, 50), [], 1000)).toBeNull();
  });

  it('symbole lâché près d’une ligne en mode Mur : collé et orienté', async () => {
    const app = new AppHost(registerAll, kernel);
    primeLibraries([lib([fam('Prise')])]);
    app.addEntity({ type: 'LINE', start: P(0, 0), end: P(1000, 0) } as NewEntity);
    setWallMode(true);
    requestPlacement(app, { lib: 'a', family: 'Prise', settings: { variant: {}, heightMm: 0, scale: 1, rotation: 0 }, at: P(400, -12) });
    await settle();
    const ins = app.doc.all().find((e) => e.type === 'UNDERLAY') as Extract<Entity, { type: 'UNDERLAY' }>;
    expect(ins.position).toMatchObject({ x: 400, y: 0 });
    expect(ins.rotation).toBeCloseTo(Math.PI);
  });
});

describe('pose en série', () => {
  it('par nombre (extrémités comprises) ou par pas', () => {
    expect(seriesPoints(P(0, 0), P(100, 0), { count: 3 }).map((p) => p.x)).toEqual([0, 50, 100]);
    expect(seriesPoints(P(0, 0), P(100, 0), { count: 1 }).map((p) => p.x)).toEqual([50]);
    expect(seriesPoints(P(0, 0), P(100, 0), { pitch: 30 }).map((p) => Math.round(p.x))).toEqual([0, 30, 60, 90]);
    expect(seriesPoints(P(0, 0), P(90, 0), { pitch: 30 })).toHaveLength(4);
  });

  it('option Série de la pose : symboles orientés le long de la ligne, un seul Ctrl+Z', async () => {
    const app = new AppHost(registerAll, kernel);
    primeLibraries([lib([fam('Spot')])]);
    app.ui.form = async (spec) => ({ ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), count: 4 });
    requestPlacement(app, { lib: 'a', family: 'Spot', settings: { variant: {}, heightMm: 0, scale: 1, rotation: 0 } });
    await settle();
    app.processor.submit('S');
    await settle();
    app.processor.pick(P(0, 0));
    await settle();
    app.processor.pick(P(0, 300));
    await settle(12);
    const ins = app.doc.all().filter((e) => e.type === 'UNDERLAY') as Extract<Entity, { type: 'UNDERLAY' }>[];
    expect(ins.map((e) => Math.round(e.position.y))).toEqual([0, 100, 200, 300]);
    expect(ins.every((e) => Math.abs(e.rotation - Math.PI / 2) < 1e-9)).toBe(true);
    app.processor.submit('');
    await settle();
    app.doc.undo();
    expect(app.doc.all().filter((e) => e.type === 'UNDERLAY')).toHaveLength(0);
  });
});

describe('nomenclature des symboles posés', () => {
  const variants = fam('Prise', 'elec', [{ label: 'Pose', options: ['Encastrée', 'Étanche'] }], [
    { block: 'Prise-E', variant: { Pose: 'Encastrée' }, layer: 'SYM', entities: [square] },
    { block: 'Prise-T', variant: { Pose: 'Étanche' }, layer: 'SYM', entities: [square] },
  ]);
  const l = lib([variants, fam('VMC', 'ventilation')]);

  it('quantités par symbole et variante, regroupées par onglet ou par bibliothèque', () => {
    const blocks = ['Prise-E', 'Prise-E', 'Prise-T', 'VMC', 'Cartouche'];
    const byTab = buildBom(blocks, [l], defaultTabs(), { group: 'tab', others: false });
    expect(byTab).toEqual([
      { group: 'Électricité', name: 'Prise', variant: 'Encastrée', count: 2 },
      { group: 'Électricité', name: 'Prise', variant: 'Étanche', count: 1 },
      { group: 'CVC', name: 'VMC', variant: '', count: 1 },
    ]);
    const byLib = buildBom(blocks, [l], defaultTabs(), { group: 'library', others: true });
    expect(byLib.at(-1)).toEqual({ group: 'Autres blocs', name: 'Cartouche', variant: '', count: 1 });
    expect(byLib.filter((r) => r.group === 'Fabricant').reduce((n, r) => n + r.count, 0)).toBe(4);
    // un onglet à soi passe avant les onglets par métier s'il est placé avant
    const r = addTab(defaultTabs(), 'Chantier', { at: 0 });
    const mine = buildBom(['VMC'], [l], addToTab(r.cfg, r.tab.id, { lib: 'a', family: 'VMC' }), { group: 'tab', others: false });
    expect(mine[0]!.group).toBe('Chantier');
  });

  it('tableau : en-tête, lignes et total', () => {
    const cells = bomCells(buildBom(['Prise-E', 'VMC'], [l], defaultTabs(), { group: 'none', others: false }), 'none');
    expect(cells[0]).toEqual(['Symbole', 'Variante', 'Quantité']);
    expect(cells.at(-1)).toEqual(['Total', '', '=SOMME']);
  });

  it('BIBLIONOMENCLATURE pose le tableau dans le dessin', async () => {
    const app = new AppHost(registerAll, kernel);
    primeLibraries([l]);
    for (const x of [0, 50]) {
      requestPlacement(app, { lib: 'a', family: 'Prise', settings: { variant: { Pose: 'Étanche' }, heightMm: 0, scale: 1, rotation: 0 }, at: P(x, 0) });
      await settle();
    }
    app.processor.submit('BIBLIONOMENCLATURE');
    await settle();
    app.processor.pick(P(0, 200));
    await settle();
    const g = app.doc.groups.find((x) => x.table);
    expect(g?.table?.data.title).toBe('Nomenclature des symboles');
    expect(g!.table!.data.cells[1]).toEqual(['Électricité', 'Prise', 'Étanche', '2']);
  });
});
