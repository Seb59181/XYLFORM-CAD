/**
 * 1.31.0 : règles d'implantation pièce par pièce (IMPLANTATION, outil IA xylform_implantation),
 * contrôle du plan équipé, recherche de la bibliothèque par mots entiers.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetBiblioCache, saveLibrary } from '../src/app/biblio';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { layoutText } from '../src/app/commands/mepLayout';
import { handleMcp } from '../src/app/mcp/mcpTools';
import { biblioInfo, wordIndex } from '../src/app/mcp/mcpBiblio';
import { checkLayout, dwellingRules, layoutKinds, roomRules } from '../src/core/mep/layoutRules';
import { defaultRoom } from '../src/core/mep/building';
import type { BiblioFamily, BiblioLibrary } from '../src/core/biblio/library';
import type { NewEntity } from '../src/core/document/Document';
import type { KernelClient } from '../src/kernel/KernelClient';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

const kernel = { status: 'idle', busy: 0, generation: 0, onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const P = (x: number, y: number) => ({ x, y, z: 0 });
const square = { type: 'POLYLINE', points: [P(-50, -50), P(50, -50), P(50, 50), P(-50, 50)], closed: true, layer: 'SYM' } as NewEntity;

function lib(): BiblioLibrary {
  const fam = (id: string, name: string, extra: Partial<BiblioFamily> = {}): BiblioFamily =>
    ({ id, name, trade: 'elec', type: 'Prises', heightMm: 300, params: [], symbols: [{ block: id, variant: {}, layer: 'E', entities: [square] }], ...extra }) as unknown as BiblioFamily;
  return {
    id: 'equip',
    name: 'Équipements',
    source: 'equip.dwg',
    importedAt: 0,
    units: 4,
    layers: [{ name: 'E', color: '#ff0000' }],
    families: [
      fam('pc', 'Prise de courant 2P+T', { device: 'socket', tags: ['PC'] }),
      fam('dcl', 'Point lumineux DCL', { device: 'light' }),
      fam('inter', 'Interrupteur simple allumage', { device: 'switch', heightMm: 1100 }),
      fam('bouche', 'Bouche hygro cuisine', { trade: 'ventilation', type: 'Bouches et entrées d’air', heightMm: 2400 }),
      fam('cpt', 'Chaudière compacte', { trade: 'chauffage', type: 'Chaudières' }),
      fam('pac', 'Pompe à chaleur air/eau', { trade: 'chauffage', type: 'Chaudières', tags: ['PAC'] }),
      fam('ea', 'Entrée d’air 22', { trade: 'ventilation', type: 'Bouches et entrées d’air' }),
    ],
  } as BiblioLibrary;
}

function newApp(): AppHost {
  const app = new AppHost(registerAll, kernel);
  app.set('metier', true);
  return app;
}

/** Pièce rectangulaire (mm) avec ses données de LOCAL. */
function room(app: AppHost, usage: string, x0: number, y0: number, w: number, h: number, n: number) {
  app.addEntity({ type: 'POLYLINE', points: [P(x0, y0), P(x0 + w, y0), P(x0 + w, y0 + h), P(x0, y0 + h)], closed: true, layer: '0', mep: defaultRoom(usage, n) } as NewEntity);
}

beforeEach(async () => {
  store.clear();
  resetBiblioCache();
  await new Promise<void>((res) => {
    const r = indexedDB.deleteDatabase('xylform-biblio');
    r.onsuccess = r.onerror = r.onblocked = () => res();
  });
  resetBiblioCache();
});

describe('règles d’implantation', () => {
  it('séjour : une prise par 4 m², 5 à 7 ; cuisine de plus de 4 m² : 4 au plan de travail + 32 A + bouche', () => {
    const sejour = (a: number) => roomRules('sejour', a).find((r) => r.kind === 'socket')!.count;
    expect([sejour(12), sejour(24), sejour(40)]).toEqual([5, 6, 7]);
    const cuisine = roomRules('cuisine', 9);
    expect(cuisine.find((r) => r.kind === 'worktopSocket')).toMatchObject({ count: 4, heightMm: 1100 });
    expect(cuisine.map((r) => r.kind)).toEqual(expect.arrayContaining(['socket32', 'extract', 'light', 'switch']));
    expect(roomRules('cuisine', 3.5).find((r) => r.kind === 'worktopSocket')!.count).toBe(3);
    expect(roomRules('wc', 2).map((r) => r.kind)).toEqual(['light', 'switch', 'extract']);
    expect(roomRules('chambre', 11).map((r) => r.kind)).toEqual(expect.arrayContaining(['rj45', 'airInlet', 'emitter']));
    expect(dwellingRules(60, 3).find((r) => r.kind === 'tv')!.count).toBe(2);
    expect(dwellingRules(30, 1).find((r) => r.kind === 'tv')!.count).toBe(1);
  });

  it('éléments comptés : appareil du symbole, sinon nom et mots-clés', () => {
    expect(layoutKinds('socket')).toEqual(['socket']);
    expect(layoutKinds('twoWay')).toEqual(['switch']);
    expect(layoutKinds(undefined, { name: 'Bouche hygro WC' })).toEqual(['extract']);
    expect(layoutKinds(undefined, { name: 'Liaison bouche VMC Ø125' })).toEqual([]);
    expect(layoutKinds(undefined, { name: 'Entrée d’air hygroréglable' })).toEqual(['airInlet']);
    expect(layoutKinds(undefined, { name: 'DAAF (détecteur de fumée)' })).toEqual(['daaf']);
    expect(layoutKinds(undefined, { name: 'Radiateur à tête thermostatique' })).toEqual(['emitter']);
  });

  it('contrôle : ce qui manque par pièce et pour le logement', () => {
    const r = checkLayout(
      [{ name: 'Cuisine', usage: 'cuisine', areaM2: 9, contains: (p) => p.x < 10 }],
      [
        { at: { x: 1, y: 0 }, kinds: ['socket'] },
        { at: { x: 2, y: 0 }, kinds: ['light'] },
        { at: { x: 50, y: 0 }, kinds: ['extract'] },
      ],
    );
    const miss = r.rooms[0]!.missing.map((m) => [m.kind, m.have, m.need]);
    expect(miss).toContainEqual(['worktopSocket', 1, 4]);
    expect(miss).toContainEqual(['extract', 0, 1]);
    expect(miss.find((m) => m[0] === 'light')).toBeUndefined();
    expect(r.dwelling.map((d) => d.kind)).toEqual(expect.arrayContaining(['panel', 'daaf', 'socket20', 'socket32']));
  });

  it('IMPLANTATION et outil IA : pièces du dessin, ouvertures, posé, à compléter', async () => {
    const app = newApp();
    await saveLibrary(lib());
    resetBiblioCache();
    room(app, 'cuisine', 0, 0, 3000, 3000, 1);
    room(app, 'wc', 3000, 0, 1000, 2000, 2);
    expect(layoutText(app, { usage: 'Salle de bains', surface: 5 }).text).toMatch(/Salle de bains de 5 m²[\s\S]*Bouche d’extraction/);
    expect(layoutText(app, { usage: 'grenier' }).isError).toBe(true);
    const req = (tool: string, args: Record<string, unknown> = {}) => handleMcp(app, { id: 1, tool, args, outputDir: '/tmp' }, null);
    const s = await req('xylform_executer_script', {
      script: ['INSERERSYMBOLE "Prise de courant 2P+T" 500,200 1000,200 1500,200 2000,200 2500,200 500,2800 ""', 'INSERERSYMBOLE "Point lumineux DCL" 1500,1500 3500,1000 ""', 'INSERERSYMBOLE "Bouche hygro cuisine" 2800,2800 3500,1800 ""'].join('\n'),
    });
    expect(s.isError).toBe(false);
    const t = ((await req('xylform_implantation')).content[0] as { text: string }).text;
    expect(t).toMatch(/2 pièce\(s\), 11 m²/);
    expect(t).toMatch(/## 1 Cuisine — Cuisine, 9 m², contour 0,0 → 3000,3000/);
    expect(t).toMatch(/Posé : 6 × Prise de courant 16 A, 1 × Point lumineux \(DCL\), 1 × Bouche d’extraction VMC/);
    expect(t).toMatch(/À compléter : Sortie cuisson 32 A 0\/1/);
    expect(t).toMatch(/## 2 WC[\s\S]*À compléter : Commande d’éclairage/);
    expect(t).toContain('[recherche : « interrupteur »]');
    const c = ((await req('xylform_implantation', { controle_seul: true })).content[0] as { text: string }).text;
    expect(c).not.toContain('[recherche');
    expect(c).toMatch(/point\(s\) à compléter/);
  });
});

describe('recherche de la bibliothèque par mots entiers', () => {
  it('un mot cherché commence un mot du texte, éventuellement sur plusieurs mots', () => {
    const w = wordIndex('Chaudière murale Compact, Ventouse Ø125, 230 V, Prise 2P+T, Entrée d’air');
    expect(w.has('compact')).toBe(true);
    expect(w.has('pac')).toBe(false);
    expect(w.has('chaudiere')).toBe(true);
    expect(w.has('125')).toBe(true);
    expect(w.has('230v')).toBe(true);
    expect(w.has('2p')).toBe(true);
    expect(w.has('dair')).toBe(true);
    expect(w.has('urale')).toBe(false);
  });

  it('« pac » ne trouve plus « compacte »', async () => {
    await saveLibrary(lib());
    resetBiblioCache();
    const t = (await biblioInfo({ recherche: 'pac' })).text;
    expect(t).toContain('Pompe à chaleur air/eau');
    expect(t).not.toContain('Chaudière compacte');
    expect((await biblioInfo({ recherche: 'entrée d’air' })).text).toContain('Entrée d’air 22');
  });
});
