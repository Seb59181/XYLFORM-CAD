/** Bibliothèques : export (une ou toutes, avec favoris), sauvegarde datée à chaque suppression, restauration. */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addFavorite,
  deleteBackup,
  deleteLibrary,
  exportXlib,
  importXlib,
  libraries,
  loadBackups,
  loadLibraries,
  readFavorites,
  resetBiblioCache,
  restoreBackup,
  saveLibrary,
} from '../src/app/biblio';
import type { BiblioFamily, BiblioLibrary } from '../src/core/biblio/library';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

const family = (id: string): BiblioFamily =>
  ({ id, name: id, trade: 'elec', type: 'Prises', heightMm: 300, params: [], symbols: [{ block: id, variant: {}, layer: '0', entities: [] }] }) as unknown as BiblioFamily;
const lib = (id: string, fams: string[]): BiblioLibrary =>
  ({ id, name: id.toUpperCase(), source: `${id}.dwg`, importedAt: 0, units: 4, layers: [], families: fams.map(family) }) as unknown as BiblioLibrary;

beforeEach(async () => {
  store.clear();
  resetBiblioCache();
  await new Promise<void>((r) => {
    const rq = indexedDB.deleteDatabase('xylform-biblio');
    rq.onsuccess = rq.onerror = rq.onblocked = () => r();
  });
});

describe('sauvegardes des bibliothèques', () => {
  it('chaque suppression laisse une sauvegarde datée, restaurable avec ses favoris', async () => {
    await saveLibrary(lib('elec', ['prise', 'baes']));
    addFavorite('elec', family('prise'), { variant: {}, heightMm: 300, scale: 1, rotation: 0 });
    expect(readFavorites()).toHaveLength(1);

    const bak = await deleteLibrary('elec');
    expect(bak?.reason).toBe('suppression');
    expect(libraries()).toEqual([]);
    expect(readFavorites()).toHaveLength(0);

    // relu depuis le stockage (comme après un redémarrage)
    resetBiblioCache();
    expect(await loadLibraries()).toEqual([]);
    const list = await loadBackups();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ libId: 'elec', name: 'ELEC', reason: 'suppression', families: 2, favorites: 1 });
    expect(list[0]!.id).toMatch(/^elec@\d{4}-\d\d-\d\dT/);

    await restoreBackup(list[0]!.id);
    expect(libraries()!.map((l) => l.id)).toEqual(['elec']);
    expect(readFavorites()).toHaveLength(1);
    // la sauvegarde reste disponible après la restauration
    expect(await loadBackups()).toHaveLength(1);
  });

  it('supprimer deux fois garde deux sauvegardes distinctes ; un remplacement est sauvegardé aussi', async () => {
    await saveLibrary(lib('cvc', ['chaudiere']));
    await deleteLibrary('cvc');
    await saveLibrary(lib('cvc', ['chaudiere', 'bouche']));
    expect(await loadBackups()).toHaveLength(1);
    const repl = await saveLibrary(lib('cvc', ['vmc']));
    expect(repl?.reason).toBe('remplacement');
    expect(repl?.library.families).toHaveLength(2);
    await deleteLibrary('cvc');
    const list = await loadBackups();
    expect(list.map((b) => b.reason)).toEqual(['suppression', 'remplacement', 'suppression']);
    expect(new Set(list.map((b) => b.id)).size).toBe(3);
    // les plus récentes d'abord
    expect(list[0]!.at).toBeGreaterThan(list[2]!.at);
  });

  it('restaurer par-dessus une bibliothèque installée sauvegarde d’abord celle-ci', async () => {
    await saveLibrary(lib('elec', ['a']));
    await deleteLibrary('elec');
    await saveLibrary(lib('elec', ['b', 'c']));
    const old = (await loadBackups())[0]!;
    await restoreBackup(old.id);
    expect(libraries()![0]!.families.map((f) => f.id)).toEqual(['a']);
    const list = await loadBackups();
    expect(list[0]).toMatchObject({ reason: 'restauration', families: 2 });
  });

  it('une sauvegarde ne s’efface que volontairement', async () => {
    await saveLibrary(lib('elec', ['a']));
    await deleteLibrary('elec');
    const [b] = await loadBackups();
    await deleteBackup(b!.id);
    resetBiblioCache();
    expect(await loadBackups()).toEqual([]);
  });
});

describe('export .xlib', () => {
  it('une bibliothèque avec ses favoris', async () => {
    await saveLibrary(lib('elec', ['prise']));
    addFavorite('elec', family('prise'), { variant: {}, heightMm: 1100, scale: 1, rotation: 90 });
    const back = await importXlib(await exportXlib(libraries()![0]!));
    expect(back.libraries.map((l) => l.id)).toEqual(['elec']);
    expect(back.favorites).toHaveLength(1);
    expect(back.favorites[0]).toMatchObject({ heightMm: 1100, rotation: 90 });
  });

  it('toutes les bibliothèques dans un seul fichier', async () => {
    await saveLibrary(lib('elec', ['prise']));
    await saveLibrary(lib('cvc', ['chaudiere']));
    const back = await importXlib(await exportXlib(libraries()!));
    expect(back.libraries.map((l) => l.id).sort()).toEqual(['cvc', 'elec']);
  });

  it('les anciens fichiers .xlib (une bibliothèque, sans favoris) se relisent', async () => {
    const old = new TextEncoder().encode(JSON.stringify({ format: 'xylform-biblio', version: 1, library: lib('x', ['a']) }));
    expect((await importXlib(old)).libraries[0]!.id).toBe('x');
    await expect(importXlib(new TextEncoder().encode('{"format":"autre"}'))).rejects.toThrow('.xlib');
  });
});
