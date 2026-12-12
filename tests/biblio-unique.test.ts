/**
 * 1.18.0 : une seule bibliothèque. Reprise de l'ancienne palette « Symboles », remplacement de
 * symboles posés, sélection des copies, mise à jour des copies, redéfinition d'un symbole.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { libraries, loadBackups, loadLibraries, migrateOldSymbols, PERSO_LIB_ID, primeLibraries, readTabs, resetBiblioCache, saveLibrary } from '../src/app/biblio';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { copiesOf, replaceInserts, requestPlacement, requestRedefine, selectCopies, takeFromDrawing, updateCopies } from '../src/app/commands/biblio';
import { defineBlock } from '../src/app/commands/blocks';
import type { BiblioFamily, BiblioLibrary } from '../src/core/biblio/library';
import { tabEntries } from '../src/core/biblio/tabs';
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
const circle = (r: number): NewEntity => ({ type: 'CIRCLE', center: P(0, 0), radius: r, layer: 'SYM' }) as NewEntity;
const family = (id: string, r: number): BiblioFamily => ({ id, name: id, trade: 'commun', type: 'Repères', heightMm: 0, params: [], symbols: [{ block: id, variant: {}, layer: 'SYM', entities: [circle(r)] }] }) as unknown as BiblioFamily;
const lib = (): BiblioLibrary => ({ id: 'a', name: 'A', source: 'a.dwg', importedAt: 0, units: 4, layers: [{ name: 'SYM', color: '#ff0000' }], families: [family('Rond', 5), family('Carré', 8)] }) as BiblioLibrary;

beforeEach(async () => {
  store.clear();
  resetBiblioCache();
  await new Promise<void>((r) => {
    const rq = indexedDB.deleteDatabase('xylform-biblio');
    rq.onsuccess = rq.onerror = rq.onblocked = () => r();
  });
});

const place = async (app: AppHost, fam: string, at = P(0, 0), rotation = 0) => {
  requestPlacement(app, { lib: 'a', family: fam, settings: { variant: {}, heightMm: 0, scale: 1, rotation }, at });
  await settle();
  return app.doc.all().filter((e) => e.type === 'UNDERLAY').at(-1)! as Extract<Entity, { type: 'UNDERLAY' }>;
};

describe('reprise de l’ancienne palette « Symboles »', () => {
  it('ses symboles passent dans « Mes symboles », groupes gardés, une seule fois', async () => {
    store.set('xylform.components', JSON.stringify([
      { name: 'Nord', group: 'Repères', entities: [circle(20)], layers: [{ name: 'SYM', color: '#00ff00', visible: true }], savedAt: 1 },
      { name: 'Prise', entities: [circle(6)], layers: [], savedAt: 1 },
    ]));
    await loadLibraries();
    await migrateOldSymbols();
    const perso = libraries()!.find((l) => l.id === PERSO_LIB_ID)!;
    expect(perso.families.map((f) => [f.name, f.type])).toEqual([['Nord', 'Repères'], ['Prise', 'Mes symboles']]);
    expect(perso.units).toBe(0);
    const cfg = readTabs();
    const tab = cfg.tabs.find((t) => t.name === 'Mes symboles')!;
    expect(tabEntries(tab, libraries()!, cfg).map((e) => e.family.name)).toEqual(['Nord', 'Prise']);
    // une seule fois ; l'ancien stockage reste en place
    expect(await migrateOldSymbols()).toBe(0);
    expect(libraries()!.find((l) => l.id === PERSO_LIB_ID)!.families).toHaveLength(2);
    expect(store.get('xylform.components')).toBeTruthy();
  });

  it('rien à reprendre : aucune bibliothèque ni onglet créés', async () => {
    await loadLibraries();
    expect(await migrateOldSymbols()).toBe(0);
    expect(libraries()!.some((l) => l.id === PERSO_LIB_ID)).toBe(false);
    expect(readTabs().tabs.map((t) => t.name)).toEqual(['Électricité', 'CVC', 'Commun']);
  });

  it('SYMBOLES ouvre la palette Bibliothèques, INSERERSYMBOLE pose par le nom', async () => {
    const app = new AppHost(registerAll, kernel);
    primeLibraries([lib()]);
    app.processor.submit('SYMBOLES');
    await settle();
    expect(app.settings.panel).toBe('biblio');
    expect(readTabs().tabs.some((t) => t.name === 'Mes symboles')).toBe(true);
    app.processor.submit('INSERERSYMBOLE');
    await settle();
    app.processor.submit('Carré');
    await settle();
    app.processor.pick(P(10, 10));
    await settle();
    app.processor.submit('');
    await settle();
    expect(app.doc.all().filter((e) => e.type === 'UNDERLAY')).toHaveLength(1);
  });
});

describe('copies posées', () => {
  it('sélectionner les copies d’un symbole', async () => {
    const app = new AppHost(registerAll, kernel);
    primeLibraries([lib()]);
    await place(app, 'Rond', P(0, 0));
    await place(app, 'Rond', P(20, 0));
    await place(app, 'Carré', P(40, 0));
    const rond = libraries()![0]!.families[0]!;
    expect(copiesOf(app, rond)).toHaveLength(2);
    expect(selectCopies(app, rond)).toBe(2);
    expect(app.selection.size).toBe(2);
  });

  it('remplacer : position, rotation, calque gardés ; Ctrl+Z revient', async () => {
    const app = new AppHost(registerAll, kernel);
    primeLibraries([lib()]);
    const a = await place(app, 'Rond', P(30, 15), 90);
    app.doc.addLayer('MON-CALQUE', '#ffffff');
    app.doc.replaceEntity(a.handle, { layer: 'MON-CALQUE' } as Partial<NewEntity>);
    const carre = libraries()![0]!.families[1]!;
    expect(replaceInserts(app, [a.handle], libraries()![0]!, carre)).toBe(1);
    const b = app.doc.get(a.handle) as typeof a;
    expect(app.doc.underlays[b.ref]!.name).toBe('Carré');
    expect(b.position).toEqual(P(30, 15));
    expect(b.rotation).toBeCloseTo(Math.PI / 2);
    expect(b.layer).toBe('MON-CALQUE');
    app.doc.undo();
    expect(app.doc.underlays[(app.doc.get(a.handle) as typeof a).ref]!.name).toBe('Rond');
  });

  it('mettre à jour les copies d’après la bibliothèque, et reprendre la version du dessin', async () => {
    const app = new AppHost(registerAll, kernel);
    const l = lib();
    await saveLibrary(l);
    const a = await place(app, 'Rond');
    // le symbole change dans la bibliothèque : les copies suivent à la demande
    const l2 = { ...l, families: l.families.map((f) => (f.id === 'Rond' ? { ...f, symbols: [{ ...f.symbols[0]!, entities: [circle(12)] }] } : f)) };
    await saveLibrary(l2);
    expect(updateCopies(app, l2, l2.families[0]!)).toBe(1);
    expect((app.doc.underlays[(app.doc.get(a.handle) as typeof a).ref]!.entities![0] as { radius: number }).radius).toBe(12);
    // bloc modifié dans le dessin (MODIFBLOC) : repris dans la bibliothèque, ancienne version sauvegardée
    defineBlock(app, 'Rond', [circle(3)]);
    const before = (await loadBackups()).length;
    expect(await takeFromDrawing(app, l2, l2.families[0]!)).toBe(true);
    const sym = libraries()!.find((x) => x.id === 'a')!.families[0]!.symbols[0]!;
    expect((sym.entities[0] as { radius: number }).radius).toBe(3);
    expect((await loadBackups()).length).toBe(before + 1);
  });

  it('redéfinir un symbole depuis des objets du dessin : bibliothèque et copies mises à jour', async () => {
    const app = new AppHost(registerAll, kernel);
    await saveLibrary(lib());
    const a = await place(app, 'Rond', P(100, 0));
    const c = app.addEntity({ type: 'CIRCLE', center: P(500, 500), radius: 9, layer: '0' } as NewEntity);
    app.selection.set([c]);
    requestRedefine(app, { lib: 'a', family: 'Rond', block: 'Rond' });
    await settle();
    app.processor.pick(P(500, 500));
    await settle(12);
    const sym = libraries()!.find((x) => x.id === 'a')!.families[0]!.symbols[0]!;
    expect(sym.entities).toHaveLength(1);
    expect(sym.entities[0]).toMatchObject({ type: 'CIRCLE', center: { x: 0, y: 0 }, radius: 9 });
    expect((app.doc.underlays[(app.doc.get(a.handle) as typeof a).ref]!.entities![0] as { radius: number }).radius).toBe(9);
    expect((await loadBackups()).some((b) => b.reason === 'remplacement')).toBe(true);
  });
});
