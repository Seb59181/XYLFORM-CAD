/**
 * Palette Bibliothèques 1.17.0 : onglets choisis par l'utilisateur, symboles à soi (depuis le
 * dessin, un dossier de fichiers), corbeille, pose au lâcher, palette hors du module métier.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addFamilies,
  editFamily,
  exportXlib,
  importXlib,
  libraries,
  loadBackups,
  loadLibraries,
  loadTrash,
  mergeTabs,
  PERSO_LIB_ID,
  primeLibraries,
  purgeTrash,
  readTabs,
  resetBiblioCache,
  restoreTrash,
  saveLibrary,
  trashFamily,
  trashTab,
  updateTabs,
  writeTabs,
} from '../src/app/biblio';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { fileSymbol, requestAddToTab, requestPlacement, storeInTab } from '../src/app/commands/biblio';
import type { BiblioFamily, BiblioLibrary } from '../src/core/biblio/library';
import { addTab, addToTab, defaultTabs, moveTab, moveToTab, normalizeTabs, parseTags, removeFromTab, renameTab, searchFamilies, setTabLayer, tabEntries, type TabsConfig } from '../src/core/biblio/tabs';
import type { NewEntity } from '../src/core/document/Document';
import type { KernelClient } from '../src/kernel/KernelClient';
import { shownMenus } from '../src/ui/MenuBar';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

const kernel = { status: 'idle', busy: 0, generation: 0, onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 6) => {
  for (let i = 0; i < n; i++) await tick();
};
const P = (x: number, y: number) => ({ x, y, z: 0 });
const square: NewEntity = { type: 'POLYLINE', points: [P(0, 0), P(10, 0), P(10, 10), P(0, 10)], closed: true, layer: 'SYM' } as NewEntity;

const family = (id: string, trade = 'elec', extra: Partial<BiblioFamily> = {}): BiblioFamily =>
  ({ id, name: id, trade, type: 'Prises', heightMm: 300, params: [], symbols: [{ block: `B-${id}`, variant: {}, layer: 'SYM', entities: [square] }], ...extra }) as unknown as BiblioFamily;
const lib = (id: string, fams: BiblioFamily[]): BiblioLibrary => ({ id, name: id.toUpperCase(), source: `${id}.dwg`, importedAt: 0, units: 4, layers: [{ name: 'SYM', color: '#ff0000' }], families: fams }) as BiblioLibrary;

beforeEach(async () => {
  store.clear();
  resetBiblioCache();
  await new Promise<void>((r) => {
    const rq = indexedDB.deleteDatabase('xylform-biblio');
    rq.onsuccess = rq.onerror = rq.onblocked = () => r();
  });
});

describe('onglets de la palette (modèle)', () => {
  const libs = [lib('a', [family('prise'), family('inter'), family('vmc', 'ventilation'), family('nord', 'commun')])];

  it('onglets de départ : Électricité, CVC, Commun, remplis par métier', () => {
    const cfg = defaultTabs();
    expect(cfg.tabs.map((t) => t.name)).toEqual(['Électricité', 'CVC', 'Commun']);
    expect(tabEntries(cfg.tabs[0]!, libs, cfg).map((e) => e.family.id)).toEqual(['prise', 'inter']);
    expect(tabEntries(cfg.tabs[1]!, libs, cfg).map((e) => e.family.id)).toEqual(['vmc']);
    expect(tabEntries(cfg.tabs[2]!, libs, cfg).map((e) => e.family.id)).toEqual(['nord']);
  });

  it('créer, renommer (nom libre), réordonner, calque de pose', () => {
    let { cfg, tab } = addTab(defaultTabs(), 'Salle de bain');
    expect(cfg.tabs.at(-1)!.name).toBe('Salle de bain');
    cfg = addTab(cfg, 'salle de bain').cfg;
    expect(cfg.tabs.at(-1)!.name).toBe('salle de bain (2)');
    cfg = renameTab(cfg, tab.id, 'Électricité');
    expect(cfg.tabs.find((t) => t.id === tab.id)!.name).toBe('Électricité (2)');
    cfg = moveTab(cfg, tab.id, 0);
    expect(cfg.tabs[0]!.id).toBe(tab.id);
    cfg = moveTab(cfg, tab.id, { by: 1 });
    expect(cfg.tabs[1]!.id).toBe(tab.id);
    cfg = setTabLayer(cfg, tab.id, ' ELEC ');
    expect(cfg.tabs[1]!.layer).toBe('ELEC');
    expect(setTabLayer(cfg, tab.id, '').tabs[1]!.layer).toBeUndefined();
  });

  it('ajouter, ordonner, déplacer, retirer des symboles', () => {
    let { cfg, tab } = addTab(defaultTabs(), 'Mon onglet');
    const prise = { lib: 'a', family: 'prise' }, inter = { lib: 'a', family: 'inter' }, nord = { lib: 'a', family: 'nord' };
    cfg = addToTab(cfg, tab.id, prise);
    cfg = addToTab(cfg, tab.id, nord);
    cfg = addToTab(cfg, tab.id, inter, nord);
    const ids = (c: TabsConfig, id: string) => tabEntries(c.tabs.find((t) => t.id === id)!, libs, c).map((e) => e.family.id);
    expect(ids(cfg, tab.id)).toEqual(['prise', 'inter', 'nord']);
    // retirer d'un onglet par métier : masqué là, toujours dans sa bibliothèque
    cfg = removeFromTab(cfg, 'elec', prise);
    expect(ids(cfg, 'elec')).toEqual(['inter']);
    // le remettre le fait réapparaître
    cfg = addToTab(cfg, 'elec', prise);
    expect(ids(cfg, 'elec')).toContain('prise');
    // déplacer d'un onglet à l'autre
    cfg = moveToTab(cfg, tab.id, 'commun', inter);
    expect(ids(cfg, tab.id)).toEqual(['prise', 'nord']);
    expect(ids(cfg, 'commun')).toEqual(['inter', 'nord']);
  });

  it('une bibliothèque rangée dans un onglet ne se répand pas dans les onglets par métier', () => {
    const fab = lib('fab', [family('tableau'), family('disjoncteur')]);
    const all = [...libs, fab];
    const r = addTab(defaultTabs(), 'Fabricant');
    let cfg = r.cfg;
    expect(tabEntries(cfg.tabs[0]!, all, cfg).map((e) => e.family.id)).toContain('tableau');
    cfg = { ...cfg, placedLibs: ['fab'], tabs: cfg.tabs.map((t) => (t.id === r.tab.id ? { ...t, items: fab.families.map((f) => ({ lib: 'fab', family: f.id })) } : t)) };
    expect(tabEntries(cfg.tabs[0]!, all, cfg).map((e) => e.family.id)).not.toContain('tableau');
    expect(tabEntries(cfg.tabs.at(-1)!, all, cfg).map((e) => e.family.id)).toEqual(['tableau', 'disjoncteur']);
  });

  it('recherche dans toutes les bibliothèques, mots-clés compris', () => {
    const l2 = [lib('b', [family('Prise USB', 'elec', { tags: ['cuisine', 'plan de travail'] }), family('Radiateur', 'chauffage')])];
    expect(searchFamilies(l2, 'cuisine').map((r) => r.family.id)).toEqual(['Prise USB']);
    expect(searchFamilies(l2, 'prise travail').map((r) => r.family.id)).toEqual(['Prise USB']);
    expect(searchFamilies(l2, 'chauffage').map((r) => r.family.id)).toEqual(['Radiateur']);
    expect(searchFamilies(l2, '')).toEqual([]);
    expect(parseTags('prise, salle de bain ; étanche,, prise')).toEqual(['prise', 'salle de bain', 'étanche']);
  });

  it('configuration abîmée ou ancienne : relue sans erreur', () => {
    expect(normalizeTabs(null).tabs.length).toBe(3);
    const n = normalizeTabs({ tabs: [{ id: 'x', name: 'A', trades: ['elec', 'nimporte'] }, { id: 'x', name: 'B' }, { foo: 1 }] });
    expect(n.tabs.map((t) => t.name)).toEqual(['A', 'B']);
    expect(n.tabs[0]!.trades).toEqual(['elec']);
    expect(n.tabs[1]!.id).not.toBe('x');
    expect(n.placedLibs).toEqual([]);
  });
});

describe('stockage : symboles à soi, corbeille, export', () => {
  it('ajouter des symboles et modifier nom ou mots-clés sans sauvegarde datée', async () => {
    const { library, added } = await addFamilies([{ name: 'Prise USB', type: 'Cuisine', entities: [square], layer: 'SYM', tags: ['usb'] }]);
    expect(library.id).toBe(PERSO_LIB_ID);
    expect(added[0]!.symbols[0]!.block).toBe('Prise USB');
    // même nom : bloc rendu unique
    const second = await addFamilies([{ name: 'Prise USB', type: 'Cuisine', entities: [square], layer: 'SYM' }]);
    expect(second.added[0]!.symbols[0]!.block).toBe('Prise USB (2)');
    await editFamily(PERSO_LIB_ID, added[0]!.id, { name: 'Prise USB-C', tags: ['usb', 'chargeur'] });
    const f = libraries()!.find((l) => l.id === PERSO_LIB_ID)!.families.find((x) => x.id === added[0]!.id)!;
    expect(f.name).toBe('Prise USB-C');
    expect(f.tags).toEqual(['usb', 'chargeur']);
    expect(await loadBackups()).toEqual([]);
    resetBiblioCache();
    expect((await loadLibraries()).find((l) => l.id === PERSO_LIB_ID)!.families).toHaveLength(2);
  });

  it('un symbole supprimé va à la corbeille et revient à sa place dans ses onglets', async () => {
    await saveLibrary(lib('a', [family('prise'), family('inter'), family('nord', 'commun')]));
    const r = addTab(readTabs(), 'Mon onglet');
    writeTabs(['prise', 'inter', 'nord'].reduce((c, id) => addToTab(c, r.tab.id, { lib: 'a', family: id }), r.cfg));
    await trashFamily('a', 'inter');
    expect(libraries()!.find((l) => l.id === 'a')!.families.map((f) => f.id)).toEqual(['prise', 'nord']);
    expect((await loadTrash()).map((x) => x.kind)).toEqual(['symbol']);
    // relu depuis le stockage
    resetBiblioCache();
    const t = await loadTrash();
    expect(t).toHaveLength(1);
    await restoreTrash(t[0]!.id);
    expect(libraries()!.find((l) => l.id === 'a')!.families.map((f) => f.id)).toContain('inter');
    expect(readTabs().tabs.find((x) => x.id === r.tab.id)!.items.map((i) => i.family)).toEqual(['prise', 'inter', 'nord']);
    expect(await loadTrash()).toEqual([]);
  });

  it('un onglet supprimé va à la corbeille et revient à sa place ; effacement volontaire seulement', async () => {
    const before = readTabs().tabs.map((t) => t.name);
    await trashTab('cvc');
    expect(readTabs().tabs.map((t) => t.name)).toEqual(['Électricité', 'Commun']);
    const [entry] = await loadTrash();
    await restoreTrash(entry!.id);
    expect(readTabs().tabs.map((t) => t.name)).toEqual(before);
    await trashTab('commun');
    await trashTab('elec');
    expect(await loadTrash()).toHaveLength(2);
    await purgeTrash((await loadTrash())[0]!.id);
    expect(await loadTrash()).toHaveLength(1);
    await purgeTrash();
    expect(await loadTrash()).toEqual([]);
  });

  it('le fichier .xlib emporte les onglets et le rangement, et les rapporte à l’import', async () => {
    const a = lib('a', [family('prise'), family('inter')]);
    await saveLibrary(a);
    storeInTab('new', a, 'Fabricant');
    const bytes = await exportXlib(a);
    const back = await importXlib(bytes);
    expect(back.tabs.map((t) => t.name)).toEqual(['Fabricant']);
    expect(back.tabs[0]!.items).toHaveLength(2);
    expect(back.placed).toEqual(['a']);
    // sur un autre poste : l'onglet est créé, la bibliothèque y reste rangée
    store.clear();
    expect(mergeTabs(back.tabs, back.placed)).toBe(1);
    const cfg = readTabs();
    expect(cfg.tabs.map((t) => t.name)).toEqual(['Électricité', 'CVC', 'Commun', 'Fabricant']);
    expect(cfg.placedLibs).toEqual(['a']);
    // un onglet du même nom reçoit les symboles au lieu d'être recréé
    expect(mergeTabs(back.tabs)).toBe(0);
    expect(readTabs().tabs).toHaveLength(4);
  });
});

describe('palette hors du module métier, pose et création de symboles', () => {
  const app0 = () => {
    const app = new AppHost(registerAll, kernel);
    primeLibraries([lib('a', [family('prise'), family('nord', 'commun', { heightMm: 0 })])]);
    return app;
  };

  it('BIBLIO et son menu sont là sans le module métier', () => {
    const app = app0();
    expect(app.settings.metier).toBeFalsy();
    for (const c of ['BIBLIO', 'BIBLIOIMPORT', 'BIBLIOAJOUTER', 'BIBLIODOSSIER', 'BIBLIOEXPORT']) expect(app.registry.resolve(c)).not.toBeNull();
    const menu = shownMenus(app).find((m) => m.label === 'Bibliothèques');
    expect(menu?.items.some((i) => typeof i === 'object' && 'cmd' in i && i.cmd === 'BIBLIO')).toBe(true);
  });

  it('symbole lâché sur le dessin : posé au point, sur le calque de l’onglet, sans appareil métier', async () => {
    const app = app0();
    updateTabs((c) => setTabLayer(c, 'elec', 'ELEC-PRISES'));
    requestPlacement(app, { lib: 'a', family: 'prise', settings: { variant: {}, heightMm: 0, scale: 1, rotation: 0 }, tab: 'elec', at: P(50, 20) });
    await settle();
    const ins = app.doc.all().filter((e) => e.type === 'UNDERLAY');
    expect(ins).toHaveLength(1);
    expect(ins[0]).toMatchObject({ position: P(50, 20), layer: 'ELEC-PRISES' });
    expect((ins[0] as { mep?: unknown }).mep).toBeUndefined();
    expect(app.processor.isIdle).toBe(true);
  });

  it('un symbole posé se déplace en le glissant (clic gauche maintenu)', async () => {
    const app = app0();
    requestPlacement(app, { lib: 'a', family: 'nord', settings: { variant: {}, heightMm: 0, scale: 1, rotation: 0 }, at: P(0, 0) });
    await settle();
    const h = app.doc.all().find((e) => e.type === 'UNDERLAY')!.handle;
    app.startDragMove([h], P(0, 0), []);
    await tick();
    app.processor.pick(P(30, 40));
    await settle();
    expect((app.doc.get(h) as { position: { x: number; y: number } }).position).toMatchObject({ x: 30, y: 40 });
    app.doc.undo();
    expect((app.doc.get(h) as { position: { x: number } }).position.x).toBe(0);
  });

  it('créer un symbole depuis le dessin, rangé dans l’onglet choisi', async () => {
    const app = app0();
    await loadLibraries();
    const r = addTab(readTabs(), 'Mes repères');
    writeTabs(r.cfg);
    app.doc.addLayer('SYM', '#00ff00');
    const a = app.addEntity({ type: 'CIRCLE', center: P(100, 100), radius: 5, layer: 'SYM' } as NewEntity);
    app.ui.form = async (spec) => ({ ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), name: 'Repère', tags: 'niveau, cote' });
    app.selection.set([a]);
    requestAddToTab(app, r.tab.id);
    await settle();
    app.processor.pick(P(100, 100));
    await settle(10);
    const perso = libraries()!.find((l) => l.id === PERSO_LIB_ID)!;
    const fam = perso.families.find((f) => f.name === 'Repère')!;
    expect(fam.tags).toEqual(['niveau', 'cote']);
    // point de base ramené à l'origine
    expect(fam.symbols[0]!.entities[0]).toMatchObject({ type: 'CIRCLE', center: { x: 0, y: 0 }, layer: 'SYM' });
    const tab = readTabs().tabs.find((t) => t.id === r.tab.id)!;
    expect(tab.items).toEqual([{ lib: PERSO_LIB_ID, family: fam.id }]);
    // pas dans l'onglet Commun : rangé dans l'onglet choisi seulement
    expect(tabEntries(readTabs().tabs.find((t) => t.id === 'commun')!, libraries()!, readTabs()).some((e) => e.family.id === fam.id)).toBe(false);
  });

  it('un fichier = un symbole : centré, sauf si l’origine est dans le dessin', () => {
    const far = [{ type: 'LINE', start: P(1000, 1000), end: P(1020, 1010) } as NewEntity];
    expect(fileSymbol(far)[0]).toMatchObject({ start: { x: -10, y: -5 }, end: { x: 10, y: 5 } });
    const around = [{ type: 'LINE', start: P(-5, 0), end: P(5, 0) } as NewEntity];
    expect(fileSymbol(around)[0]).toMatchObject({ start: { x: -5 } });
    expect(fileSymbol([{ type: '3DSOLID' } as NewEntity])).toEqual([]);
  });
});
