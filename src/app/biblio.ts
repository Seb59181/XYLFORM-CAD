/**
 * Bibliothèques métier gardées sur l'ordinateur (base du navigateur / de l'application, pas dans
 * les dessins) : bibliothèques importées, favoris (symbole + réglages de pose), derniers symboles
 * posés. Partage par fichier .xlib (JSON compressé).
 */
import type { Vec3 } from '../core/commands/types';
import type { NewEntity } from '../core/document/Document';
import { curvePoints } from '../core/entities/geometry';
import type { BiblioFamily, BiblioLibrary, BiblioSolid, BiblioSymbol } from '../core/biblio/library';
import { has3d, isoLines } from '../core/biblio/solids';
import { addTab, defaultTabs, normalizeTabs, restoreTab, type BiblioTab, type TabRef, type TabsConfig } from '../core/biblio/tabs';

// ---------------------------------------------------------------------------
// Stockage des bibliothèques (IndexedDB : plusieurs Mo par bibliothèque)
// ---------------------------------------------------------------------------

const DB_NAME = 'xylform-biblio';
const STORE = 'libraries';
/** Sauvegardes datées : une copie à chaque suppression ou remplacement d'une bibliothèque. */
const BACKUPS = 'backups';
/** Corbeille : onglets et symboles supprimés, à remettre en place. */
const TRASH = 'trash';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('Stockage local indisponible.'));
    const rq = indexedDB.open(DB_NAME, 3);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(BACKUPS)) db.createObjectStore(BACKUPS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(TRASH)) db.createObjectStore(TRASH, { keyPath: 'id' });
    };
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error ?? new Error('Stockage local indisponible.'));
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>, store = STORE): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const r = run(db.transaction(store, mode).objectStore(store));
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error ?? new Error('Stockage local indisponible.'));
    });
  } finally {
    db.close();
  }
}

/** Plusieurs écritures sur les deux magasins en une seule transaction (tout ou rien). */
async function txBoth(run: (libs: IDBObjectStore, backups: IDBObjectStore) => void): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction([STORE, BACKUPS], 'readwrite');
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error ?? new Error('Stockage local indisponible.'));
      t.onabort = () => reject(t.error ?? new Error('Enregistrement annulé (disque plein ?).'));
      run(t.objectStore(STORE), t.objectStore(BACKUPS));
    });
  } finally {
    db.close();
  }
}

let cache: BiblioLibrary[] | null = null;
let loading: Promise<BiblioLibrary[]> | null = null;
let backupCache: BiblioBackupInfo[] | null = null;
let trashCache: TrashEntry[] | null = null;
const listeners = new Set<() => void>();

/** Abonnement aux changements (bibliothèques, favoris, récents, sauvegardes). */
export function onBiblioChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const changed = () => listeners.forEach((f) => f());

/** Bibliothèques chargées (null tant que la lecture n'est pas finie : `loadLibraries`). */
export const libraries = (): BiblioLibrary[] | null => cache;

/** Bibliothèques données directement, sans lecture du stockage (scripts, tests). */
export function primeLibraries(libs: BiblioLibrary[]): void {
  cache = [...libs].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  changed();
}

/** Oublie ce qui est en mémoire (la prochaine lecture repart du stockage ; tests). */
export function resetBiblioCache(): void {
  cache = null;
  loading = null;
  backupCache = null;
  trashCache = null;
}

export function loadLibraries(): Promise<BiblioLibrary[]> {
  if (cache) return Promise.resolve(cache);
  loading ??= tx<BiblioLibrary[]>('readonly', (s) => s.getAll() as IDBRequest<BiblioLibrary[]>)
    .catch(() => [] as BiblioLibrary[])
    .then((l) => {
      cache = l.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
      loading = null;
      changed();
      // première ouverture en 1.18.0 : reprise des symboles de l'ancienne palette « Symboles »
      void migrateOldSymbols().catch(() => 0);
      return cache;
    });
  return loading;
}

/** Pourquoi une sauvegarde a été faite. */
export type BackupReason = 'suppression' | 'remplacement' | 'restauration';

/** Sauvegarde datée d'une bibliothèque (avec ses favoris), gardée jusqu'à ce qu'on l'efface soi-même. */
export interface BiblioBackup {
  id: string;
  /** Date de la sauvegarde (ms). */
  at: number;
  reason: BackupReason;
  library: BiblioLibrary;
  favorites: BiblioFavorite[];
}

/** Ce que la palette affiche d'une sauvegarde (sans les symboles, qui pèsent lourd). */
export interface BiblioBackupInfo {
  id: string;
  at: number;
  reason: BackupReason;
  libId: string;
  name: string;
  families: number;
  symbols: number;
  favorites: number;
}

const backupInfo = (b: BiblioBackup): BiblioBackupInfo => ({
  id: b.id,
  at: b.at,
  reason: b.reason,
  libId: b.library.id,
  name: b.library.name,
  families: b.library.families.length,
  symbols: b.library.families.reduce((n, f) => n + f.symbols.length, 0),
  favorites: b.favorites.length,
});

let lastStamp = 0;
function makeBackup(lib: BiblioLibrary, reason: BackupReason): BiblioBackup {
  // horodatage strictement croissant : deux sauvegardes de la même milliseconde ne s'écrasent pas
  const at = Math.max(Date.now(), lastStamp + 1);
  lastStamp = at;
  return { id: `${lib.id}@${new Date(at).toISOString()}`, at, reason, library: lib, favorites: readFavorites().filter((f) => f.lib === lib.id) };
}

/** Sauvegardes, les plus récentes d'abord (null tant que la lecture n'est pas finie). */
export const backups = (): BiblioBackupInfo[] | null => backupCache;

export async function loadBackups(): Promise<BiblioBackupInfo[]> {
  if (backupCache) return backupCache;
  const all = await tx<BiblioBackup[]>('readonly', (s) => s.getAll() as IDBRequest<BiblioBackup[]>, BACKUPS).catch(() => [] as BiblioBackup[]);
  backupCache = all.map(backupInfo).sort((a, b) => b.at - a.at);
  changed();
  return backupCache;
}

export async function getBackup(id: string): Promise<BiblioBackup | null> {
  return (await tx<BiblioBackup | undefined>('readonly', (s) => s.get(id) as IDBRequest<BiblioBackup | undefined>, BACKUPS)) ?? null;
}

function noteBackup(b: BiblioBackup): void {
  if (backupCache) backupCache = [backupInfo(b), ...backupCache.filter((x) => x.id !== b.id)].sort((x, y) => y.at - x.at);
}

/**
 * Enregistre une bibliothèque. Si elle en remplace une (même nom), l'ancienne version est d'abord
 * sauvegardée avec la date : un réimport ne fait rien perdre.
 */
export async function saveLibrary(lib: BiblioLibrary, opts: { backupReason?: BackupReason } = {}): Promise<BiblioBackup | null> {
  const old = await tx<BiblioLibrary | undefined>('readonly', (s) => s.get(lib.id) as IDBRequest<BiblioLibrary | undefined>).catch(() => undefined);
  const bak = old ? makeBackup(old, opts.backupReason ?? 'remplacement') : null;
  await txBoth((libs, baks) => {
    if (bak) baks.put(bak);
    libs.put(lib);
  });
  if (bak) noteBackup(bak);
  cache = [...(cache ?? []).filter((l) => l.id !== lib.id), lib].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  changed();
  return bak;
}

/**
 * Retire une bibliothèque de l'ordinateur. Une sauvegarde datée (bibliothèque + favoris) est écrite
 * dans la même opération : si elle ne peut pas l'être, rien n'est supprimé.
 */
export async function deleteLibrary(id: string): Promise<BiblioBackup | null> {
  const lib = (await tx<BiblioLibrary | undefined>('readonly', (s) => s.get(id) as IDBRequest<BiblioLibrary | undefined>).catch(() => undefined)) ?? cache?.find((l) => l.id === id);
  const bak = lib ? makeBackup(lib, 'suppression') : null;
  await txBoth((libs, baks) => {
    if (bak) baks.put(bak);
    libs.delete(id);
  });
  if (bak) noteBackup(bak);
  cache = (cache ?? []).filter((l) => l.id !== id);
  writeFavorites(readFavorites().filter((f) => f.lib !== id));
  changed();
  return bak;
}

/**
 * Remet une sauvegarde en place, avec ses favoris. Si une bibliothèque du même nom est installée,
 * elle est d'abord sauvegardée à son tour (rien ne se perd). La sauvegarde restaurée est gardée.
 */
export async function restoreBackup(id: string): Promise<BiblioLibrary> {
  const b = await getBackup(id);
  if (!b) throw new Error('Sauvegarde introuvable.');
  await loadLibraries();
  await saveLibrary(b.library, { backupReason: 'restauration' });
  mergeFavorites(b.favorites);
  return b.library;
}

/** Efface une sauvegarde pour de bon. */
export async function deleteBackup(id: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(id), BACKUPS);
  if (backupCache) backupCache = backupCache.filter((b) => b.id !== id);
  changed();
}

/** Libellé d'une sauvegarde : « 09/12/2026 11:42:05 ». */
export const backupDate = (at: number): string =>
  new Date(at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** Nom de fichier daté d'une sauvegarde : « CVC (sauvegarde 2026-12-09 11h42).xlib ». */
export function backupFileName(b: Pick<BiblioBackupInfo, 'name' | 'at'>): string {
  const d = new Date(b.at);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${b.name} (sauvegarde ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}h${p(d.getMinutes())}).xlib`;
}

/** Identifiant d'une bibliothèque d'après son nom (réimporter remplace, favoris gardés). */
export const libraryId = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'bibliotheque';

// ---------------------------------------------------------------------------
// Fichier .xlib (partage, sauvegarde)
// ---------------------------------------------------------------------------

const XLIB_FORMAT = 'xylform-biblio';

/** Contenu d'un fichier .xlib : une ou plusieurs bibliothèques, avec leurs favoris. */
export interface XlibContent {
  libraries: BiblioLibrary[];
  favorites: BiblioFavorite[];
  /** Onglets de la palette qui montrent ces bibliothèques (fichiers 1.17.0 et suivants). */
  tabs: BiblioTab[];
  /** Bibliothèques rangées dans un onglet choisi (hors des onglets par métier). */
  placed: string[];
}

async function gzip(json: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(json);
  if (typeof CompressionStream === 'undefined') return bytes;
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/**
 * Fichier .xlib d'une ou plusieurs bibliothèques. Les favoris de ces bibliothèques sont joints
 * (ceux du poste, ou ceux donnés : sauvegarde).
 */
export async function exportXlib(libs: BiblioLibrary | BiblioLibrary[], favorites?: BiblioFavorite[], tabs?: BiblioTab[]): Promise<Uint8Array> {
  const list = Array.isArray(libs) ? libs : [libs];
  const ids = new Set(list.map((l) => l.id));
  const favs = (favorites ?? readFavorites()).filter((f) => ids.has(f.lib));
  // onglets à soi qui contiennent des symboles de ces bibliothèques (références vers elles seules)
  const tabList = (tabs ?? readTabs().tabs)
    .map((t) => ({ ...t, items: t.items.filter((r) => ids.has(r.lib)), hidden: t.hidden.filter((r) => ids.has(r.lib)) }))
    .filter((t) => t.items.length > 0);
  const body = list.length === 1 ? { library: list[0] } : { libraries: list };
  const placed = readTabs().placedLibs.filter((id) => ids.has(id));
  return gzip(JSON.stringify({ format: XLIB_FORMAT, version: 3, ...body, favorites: favs, tabs: tabList, placed }));
}

export async function importXlib(bytes: Uint8Array): Promise<XlibContent> {
  let data = bytes;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Décompression indisponible.');
    const out = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
    data = new Uint8Array(await new Response(out).arrayBuffer());
  }
  const bad = new Error('Ce fichier n’est pas une bibliothèque Xylform (.xlib).');
  let o: { format?: string; library?: BiblioLibrary; libraries?: BiblioLibrary[]; favorites?: BiblioFavorite[]; tabs?: BiblioTab[]; placed?: string[] };
  try {
    o = JSON.parse(new TextDecoder().decode(data)) as typeof o;
  } catch {
    throw bad;
  }
  const libs = o.libraries ?? (o.library ? [o.library] : []);
  if (o.format !== XLIB_FORMAT || !libs.length || libs.some((l) => !l?.families)) throw bad;
  const ids = new Set(libs.map((l) => l.id));
  return { libraries: libs, favorites: (o.favorites ?? []).filter((f) => f && ids.has(f.lib)), tabs: Array.isArray(o.tabs) ? normalizeTabs({ tabs: o.tabs }).tabs : [], placed: Array.isArray(o.placed) ? o.placed.filter((x) => ids.has(x)) : [] };
}

/** Ajoute les favoris d'un fichier .xlib qui ne sont pas déjà là. */
export function mergeFavorites(add: BiblioFavorite[]): number {
  const favs = readFavorites();
  const fresh = add.filter((f) => !favs.some((x) => x.id === f.id || sameSettings(x, f)));
  if (fresh.length) writeFavorites([...favs, ...fresh]);
  return fresh.length;
}

// ---------------------------------------------------------------------------
// Favoris et récents (réglages de pose compris)
// ---------------------------------------------------------------------------

export interface PlacementSettings {
  /** Valeurs des variantes. */
  variant: Record<string, string>;
  /** Hauteur de pose (mm). */
  heightMm: number;
  /** Échelle du symbole. */
  scale: number;
  /** Rotation (degrés). */
  rotation: number;
}

export interface BiblioFavorite extends PlacementSettings {
  id: string;
  lib: string;
  family: string;
  /** Libellé affiché (nom de famille + variante). */
  label: string;
}

const FAV_KEY = 'xylform.biblio.favorites';
const RECENT_KEY = 'xylform.biblio.recents';
const MAX_RECENTS = 8;

function readList(key: string): BiblioFavorite[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '[]') as BiblioFavorite[];
  } catch {
    return [];
  }
}
function writeList(key: string, list: BiblioFavorite[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* stockage indisponible */
  }
  changed();
}

export const readFavorites = (): BiblioFavorite[] => readList(FAV_KEY);
export const writeFavorites = (l: BiblioFavorite[]): void => writeList(FAV_KEY, l);
export const readRecents = (): BiblioFavorite[] => readList(RECENT_KEY);

/** Libellé d'un réglage : « Prise 2P+T — Encastré, Etanche ». */
export function settingsLabel(f: BiblioFamily, s: Pick<PlacementSettings, 'variant'>): string {
  const v = f.params.map((p) => s.variant[p.label]).filter((x) => x && x !== '—');
  return v.length ? `${f.name} — ${v.join(', ')}` : f.name;
}

const sameSettings = (a: BiblioFavorite, b: Omit<BiblioFavorite, 'id'>) =>
  a.lib === b.lib && a.family === b.family && JSON.stringify(a.variant) === JSON.stringify(b.variant) && a.heightMm === b.heightMm && a.scale === b.scale && a.rotation === b.rotation;

export function addFavorite(lib: string, f: BiblioFamily, s: PlacementSettings): BiblioFavorite {
  const list = readFavorites();
  const fav = { lib, family: f.id, label: settingsLabel(f, s), ...s };
  const dup = list.find((x) => sameSettings(x, fav));
  if (dup) return dup;
  const item = { id: `F${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ...fav };
  writeFavorites([...list, item]);
  return item;
}

export const removeFavorite = (id: string): void => writeFavorites(readFavorites().filter((f) => f.id !== id));

export function renameFavorite(id: string, label: string): void {
  writeFavorites(readFavorites().map((f) => (f.id === id ? { ...f, label } : f)));
}

/** Déplace un favori avant un autre (glisser-déposer dans la palette). */
export function moveFavorite(id: string, before: string | null): void {
  const list = readFavorites();
  const item = list.find((f) => f.id === id);
  if (!item) return;
  const rest = list.filter((f) => f.id !== id);
  const at = before ? rest.findIndex((f) => f.id === before) : -1;
  rest.splice(at < 0 ? rest.length : at, 0, item);
  writeFavorites(rest);
}

export function pushRecent(lib: string, f: BiblioFamily, s: PlacementSettings): void {
  const item: BiblioFavorite = { id: `R${Date.now().toString(36)}`, lib, family: f.id, label: settingsLabel(f, s), ...s };
  writeList(RECENT_KEY, [item, ...readRecents().filter((x) => !sameSettings(x, item))].slice(0, MAX_RECENTS));
}

/** Famille d'un favori ou d'un récent (null si sa bibliothèque a été retirée). */
export function resolveFavorite(fav: Pick<BiblioFavorite, 'lib' | 'family'>): { lib: BiblioLibrary; family: BiblioFamily } | null {
  const lib = cache?.find((l) => l.id === fav.lib);
  const family = lib?.families.find((f) => f.id === fav.family);
  return lib && family ? { lib, family } : null;
}

// ---------------------------------------------------------------------------
// Vignettes (dessinées depuis le bloc d'origine : traits, remplissages, textes)
// ---------------------------------------------------------------------------

export interface Thumb {
  viewBox: string;
  strokes: string[];
  fills: string[];
  texts: { x: number; y: number; size: number; text: string; anchor: 'start' | 'middle' | 'end'; rotate: number }[];
}

const thumbCache = new WeakMap<BiblioSymbol, Thumb>();

export function symbolThumb(s: BiblioSymbol): Thumb {
  const hit = thumbCache.get(s);
  if (hit) return hit;
  // pièce 3D : vue isométrique de ses arêtes
  const t = has3d(s) ? makeThumb([], 100, isoLines(s.solids!)) : makeThumb(s.entities);
  thumbCache.set(s, t);
  return t;
}

export function makeThumb(entities: NewEntity[], size = 100, extra: Vec3[][] = []): Thumb {
  const lines: Vec3[][] = [...extra];
  const fills: Vec3[][] = [];
  const texts: { at: Vec3; h: number; text: string; anchor: Thumb['texts'][number]['anchor']; rot: number; w: number }[] = [];
  for (const e of entities) {
    if (e.type === 'TEXT') {
      const t = String(e.text ?? '').replace(/\s+/g, ' ').trim();
      if (!t) continue;
      const anchor = e.align === 'center' ? 'middle' : e.align === 'right' ? 'end' : 'start';
      const dy = e.valign === 'middle' ? -e.height / 2 : e.valign === 'top' ? -e.height : 0;
      texts.push({ at: { ...e.position, y: e.position.y + dy }, h: e.height, text: t, anchor, rot: e.rotation ?? 0, w: e.height * 0.62 * t.length });
      continue;
    }
    try {
      const pls = curvePoints({ ...e, handle: '', layer: e.layer ?? '0' } as never);
      if (e.type === 'HATCH' && e.pattern === 'SOLID') fills.push(...pls);
      else lines.push(...pls);
    } catch {
      /* objet sans tracé */
    }
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (x: number, y: number) => ((x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y)));
  for (const pl of [...lines, ...fills]) for (const p of pl) grow(p.x, p.y);
  for (const t of texts) {
    const dx = t.anchor === 'middle' ? t.w / 2 : t.anchor === 'end' ? t.w : 0;
    grow(t.at.x - dx, t.at.y);
    grow(t.at.x - dx + t.w, t.at.y + t.h);
  }
  if (!Number.isFinite(x0)) return { viewBox: `0 0 ${size} ${size}`, strokes: [], fills: [], texts: [] };
  const span = Math.max(x1 - x0, y1 - y0, 1e-9);
  const k = (size * 0.88) / span;
  const ox = (size - (x1 - x0) * k) / 2, oy = (size - (y1 - y0) * k) / 2;
  const X = (x: number) => +(ox + (x - x0) * k).toFixed(1);
  const Y = (y: number) => +(size - oy - (y - y0) * k).toFixed(1);
  const path = (pl: Vec3[]) => pl.map((p, i) => `${i ? 'L' : 'M'}${X(p.x)} ${Y(p.y)}`).join('');
  return {
    viewBox: `0 0 ${size} ${size}`,
    strokes: lines.filter((pl) => pl.length > 1).map(path),
    fills: fills.filter((pl) => pl.length > 2).map((pl) => `${path(pl)}Z`),
    texts: texts.map((t) => ({ x: X(t.at.x), y: Y(t.at.y), size: +(t.h * k).toFixed(1), text: t.text, anchor: t.anchor, rotate: -(t.rot * 180) / Math.PI })),
  };
}

// ---------------------------------------------------------------------------
// Onglets de la palette (choisis par l'utilisateur, gardés sur l'ordinateur)
// ---------------------------------------------------------------------------

const TABS_KEY = 'xylform.biblio.tabs';

/** Onglets de la palette (les onglets de départ tant qu'on n'en a rien changé). */
export function readTabs(): TabsConfig {
  try {
    const raw = localStorage.getItem(TABS_KEY);
    return raw ? normalizeTabs(JSON.parse(raw)) : defaultTabs();
  } catch {
    return defaultTabs();
  }
}

export function writeTabs(cfg: TabsConfig): void {
  try {
    localStorage.setItem(TABS_KEY, JSON.stringify(cfg));
  } catch {
    /* stockage indisponible */
  }
  changed();
}

/** Modifie les onglets d'un coup (lecture, changement, écriture). */
export const updateTabs = (f: (cfg: TabsConfig) => TabsConfig): TabsConfig => {
  const next = f(readTabs());
  writeTabs(next);
  return next;
};

/** Remet les onglets de départ (Électricité, CVC, Commun) ; les onglets à soi vont à la corbeille. */
export async function resetTabs(): Promise<void> {
  const cur = readTabs();
  for (const t of cur.tabs) await putTrash({ kind: 'tab', tab: t, at: cur.tabs.indexOf(t) });
  writeTabs(defaultTabs());
}

// ---------------------------------------------------------------------------
// Modifications d'une bibliothèque sans sauvegarde (renommer, mots-clés, ajout d'un symbole)
// ---------------------------------------------------------------------------

async function txStores(stores: string[], run: (s: Record<string, IDBObjectStore>) => void): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(stores, 'readwrite');
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error ?? new Error('Stockage local indisponible.'));
      t.onabort = () => reject(t.error ?? new Error('Enregistrement annulé (disque plein ?).'));
      run(Object.fromEntries(stores.map((n) => [n, t.objectStore(n)])));
    });
  } finally {
    db.close();
  }
}

const putCache = (lib: BiblioLibrary) => {
  cache = [...(cache ?? []).filter((l) => l.id !== lib.id), lib].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
};

/** Enregistre une bibliothèque modifiée sur place (sans sauvegarde datée : ce n'est pas un remplacement). */
export async function updateLibrary(lib: BiblioLibrary): Promise<void> {
  await txStores([STORE], (s) => s[STORE]!.put(lib));
  putCache(lib);
  changed();
}

/** Change le nom ou les mots-clés d'un symbole. */
export async function editFamily(libId: string, familyId: string, patch: { name?: string; tags?: string[]; heightMm?: number }): Promise<void> {
  const lib = (await loadLibraries()).find((l) => l.id === libId);
  if (!lib) throw new Error('Bibliothèque introuvable.');
  const families = lib.families.map((f) => {
    if (f.id !== familyId) return f;
    const n: BiblioFamily = { ...f };
    if (patch.name?.trim()) n.name = patch.name.trim();
    if (patch.heightMm !== undefined && Number.isFinite(patch.heightMm)) n.heightMm = patch.heightMm;
    if (patch.tags) {
      if (patch.tags.length) n.tags = patch.tags;
      else delete n.tags;
    }
    return n;
  });
  await updateLibrary({ ...lib, families });
}

/** Bibliothèque « Mes symboles » : symboles créés depuis le dessin ou importés un par fichier. */
export const PERSO_LIB_ID = 'mes-symboles';
export const PERSO_LIB_NAME = 'Mes symboles';

/** Nom de bloc libre dans toutes les bibliothèques (« Prise », « Prise (2) »…). */
export function freeBlockName(name: string, libs: BiblioLibrary[] = cache ?? []): string {
  const base = name.trim() || 'Symbole';
  const taken = (n: string) => libs.some((l) => l.families.some((f) => f.symbols.some((s) => s.block.toLowerCase() === n.toLowerCase())));
  if (!taken(base)) return base;
  let i = 2;
  while (taken(`${base} (${i})`)) i++;
  return `${base} (${i})`;
}

/**
 * Ajoute des symboles à une bibliothèque (créée si besoin : « Mes symboles » par défaut), sans
 * sauvegarde datée. Renvoie la bibliothèque et les symboles ajoutés.
 */
export async function addFamilies(
  add: { name: string; type: string; entities: NewEntity[]; layer: string; heightMm?: number; tags?: string[]; solids?: BiblioSolid[] }[],
  target: { id: string; name: string; source?: string; units: number; layers: { name: string; color: string }[] } = { id: PERSO_LIB_ID, name: PERSO_LIB_NAME, units: 4, layers: [] },
): Promise<{ library: BiblioLibrary; added: BiblioFamily[] }> {
  const libs = await loadLibraries();
  const cur = libs.find((l) => l.id === target.id);
  const lib: BiblioLibrary = cur
    ? { ...cur, families: [...cur.families], layers: [...cur.layers] }
    : { id: target.id, name: target.name, source: target.source ?? target.name, importedAt: Date.now(), units: target.units, layers: [], families: [] };
  for (const l of target.layers) if (!lib.layers.some((x) => x.name === l.name)) lib.layers.push(l);
  const added: BiblioFamily[] = [];
  const all = () => [...libs.filter((l) => l.id !== lib.id), lib];
  for (const a of add) {
    const block = freeBlockName(a.name, all());
    let id = `perso-${libraryId(block)}`;
    let i = 2;
    while (lib.families.some((f) => f.id === id)) id = `perso-${libraryId(block)}-${i++}`;
    const family: BiblioFamily = {
      id,
      name: a.name.trim() || block,
      trade: 'commun',
      type: a.type.trim() || PERSO_LIB_NAME,
      params: [],
      symbols: [{ block, entities: a.entities, layer: a.layer, variant: {}, ...(a.solids?.length ? { solids: a.solids } : {}) }],
      heightMm: a.heightMm ?? 0,
      ...(a.tags?.length ? { tags: a.tags } : {}),
    };
    lib.families.push(family);
    added.push(family);
  }
  await updateLibrary(lib);
  return { library: lib, added };
}

// ---------------------------------------------------------------------------
// Corbeille : onglets et symboles supprimés, à remettre en place
// ---------------------------------------------------------------------------

export type TrashEntry =
  | { id: string; at: number; kind: 'tab'; tab: BiblioTab; position: number }
  | { id: string; at: number; kind: 'symbol'; lib: string; libName: string; family: BiblioFamily; tabs: { tab: string; before: TabRef | null }[] };

let trashStamp = 0;
const trashId = () => {
  const at = Math.max(Date.now(), trashStamp + 1);
  trashStamp = at;
  return { id: `X${at.toString(36)}${Math.random().toString(36).slice(2, 6)}`, at };
};

async function putTrash(e: { kind: 'tab'; tab: BiblioTab; at: number }): Promise<TrashEntry> {
  const { id, at } = trashId();
  const entry: TrashEntry = { id, at, kind: 'tab', tab: e.tab, position: e.at };
  await txStores([TRASH], (s) => s[TRASH]!.put(entry));
  if (trashCache) trashCache = [entry, ...trashCache];
  changed();
  return entry;
}

/** Corbeille, les plus récents d'abord (null tant que la lecture n'est pas finie). */
export const trash = (): TrashEntry[] | null => trashCache;

export async function loadTrash(): Promise<TrashEntry[]> {
  if (trashCache) return trashCache;
  const all = await tx<TrashEntry[]>('readonly', (s) => s.getAll() as IDBRequest<TrashEntry[]>, TRASH).catch(() => [] as TrashEntry[]);
  trashCache = all.sort((a, b) => b.at - a.at);
  changed();
  return trashCache;
}

/** Supprime un onglet : il va à la corbeille (ses symboles restent dans leurs bibliothèques). */
export async function trashTab(id: string): Promise<TrashEntry | null> {
  const cfg = readTabs();
  const i = cfg.tabs.findIndex((t) => t.id === id);
  if (i < 0) return null;
  await loadTrash();
  const entry = await putTrash({ kind: 'tab', tab: cfg.tabs[i]!, at: i });
  writeTabs({ ...cfg, tabs: cfg.tabs.filter((t) => t.id !== id) });
  return entry;
}

/**
 * Supprime un symbole de sa bibliothèque : il va à la corbeille, dans la même opération (si la
 * corbeille ne peut pas être écrite, rien n'est supprimé). Les onglets qui le montraient le
 * retrouvent à la restauration.
 */
export async function trashFamily(libId: string, familyId: string): Promise<TrashEntry> {
  const lib = (await loadLibraries()).find((l) => l.id === libId);
  const family = lib?.families.find((f) => f.id === familyId);
  if (!lib || !family) throw new Error('Symbole introuvable.');
  await loadTrash();
  const cfg = readTabs();
  const tabs = cfg.tabs
    .filter((t) => t.items.some((r) => r.lib === libId && r.family === familyId))
    .map((t) => {
      const i = t.items.findIndex((r) => r.lib === libId && r.family === familyId);
      return { tab: t.id, before: t.items[i + 1] ?? null };
    });
  const { id, at } = trashId();
  const entry: TrashEntry = { id, at, kind: 'symbol', lib: lib.id, libName: lib.name, family, tabs };
  const next: BiblioLibrary = { ...lib, families: lib.families.filter((f) => f.id !== familyId) };
  await txStores([STORE, TRASH], (s) => {
    s[TRASH]!.put(entry);
    s[STORE]!.put(next);
  });
  putCache(next);
  trashCache = [entry, ...(trashCache ?? [])];
  writeFavorites(readFavorites().filter((f) => !(f.lib === libId && f.family === familyId)));
  changed();
  return entry;
}

/** Remet en place un élément de la corbeille (et le retire de la corbeille). */
export async function restoreTrash(id: string): Promise<string> {
  const list = await loadTrash();
  const e = list.find((x) => x.id === id);
  if (!e) throw new Error('Élément introuvable dans la corbeille.');
  let label: string;
  if (e.kind === 'tab') {
    writeTabs(restoreTab(readTabs(), e.tab, e.position));
    await txStores([TRASH], (s) => s[TRASH]!.delete(id));
    label = `onglet « ${e.tab.name} »`;
  } else {
    const libs = await loadLibraries();
    // bibliothèque retirée entre-temps : le symbole revient dans « Mes symboles »
    const lib = libs.find((l) => l.id === e.lib) ?? libs.find((l) => l.id === PERSO_LIB_ID) ?? { id: PERSO_LIB_ID, name: PERSO_LIB_NAME, source: PERSO_LIB_NAME, importedAt: Date.now(), units: 4, layers: [], families: [] };
    const family = lib.families.some((f) => f.id === e.family.id) ? { ...e.family, id: `${e.family.id}-${Date.now().toString(36)}` } : e.family;
    const next: BiblioLibrary = { ...lib, families: [...lib.families, family] };
    await txStores([STORE, TRASH], (s) => {
      s[STORE]!.put(next);
      s[TRASH]!.delete(id);
    });
    putCache(next);
    let cfg = readTabs();
    for (const t of e.tabs) {
      const tab = cfg.tabs.find((x) => x.id === t.tab);
      if (!tab) continue;
      const items = tab.items.filter((r) => !(r.lib === next.id && r.family === family.id));
      const at = t.before ? items.findIndex((r) => r.lib === t.before!.lib && r.family === t.before!.family) : -1;
      items.splice(at < 0 ? items.length : at, 0, { lib: next.id, family: family.id });
      cfg = { ...cfg, tabs: cfg.tabs.map((x) => (x.id === tab.id ? { ...x, items } : x)) };
    }
    writeTabs(cfg);
    label = `symbole « ${family.name} »${next.id !== e.lib ? ` (dans « ${next.name} »)` : ''}`;
  }
  trashCache = (trashCache ?? []).filter((x) => x.id !== id);
  changed();
  return label;
}

/** Efface définitivement un élément de la corbeille, ou toute la corbeille. */
export async function purgeTrash(id?: string): Promise<void> {
  await txStores([TRASH], (s) => (id ? s[TRASH]!.delete(id) : s[TRASH]!.clear()));
  trashCache = id ? (trashCache ?? []).filter((x) => x.id !== id) : [];
  changed();
}

/** Libellé d'un élément de la corbeille. */
export const trashLabel = (e: TrashEntry): string => (e.kind === 'tab' ? `Onglet « ${e.tab.name} »` : `${e.family.name} (${e.libName})`);

/** Ajoute les onglets d'un fichier .xlib : un onglet du même nom reçoit les symboles, sinon il est créé. */
export function mergeTabs(tabs: BiblioTab[], placed: string[] = []): number {
  let added = 0;
  updateTabs((cfg0) => {
    let cfg: TabsConfig = { ...cfg0, placedLibs: [...new Set([...cfg0.placedLibs, ...placed])] };
    for (const t of tabs) {
      const same = cfg.tabs.find((x) => x.name.toLowerCase() === t.name.toLowerCase());
      if (!same) {
        cfg = restoreTab(cfg, t);
        added++;
        continue;
      }
      const items = [...same.items];
      for (const r of t.items) if (!items.some((x) => x.lib === r.lib && x.family === r.family)) items.push(r);
      cfg = { ...cfg, tabs: cfg.tabs.map((x) => (x.id === same.id ? { ...x, items } : x)) };
    }
    return cfg;
  });
  return added;
}

/** Type des données glissées depuis la palette (vers un onglet ou sur le dessin). */
export const BIBLIO_DRAG = 'application/x-xylform-biblio';

/** Ce que transporte un symbole glissé depuis la palette. */
export interface BiblioDrag {
  lib: string;
  family: string;
  /** Onglet d'origine (déplacer d'un onglet à l'autre ; calque de pose de l'onglet). */
  from?: string;
  /** Réglages de pose (favori, récent) ; sinon ceux du symbole. */
  settings?: PlacementSettings;
}

/** Réglages de pose par défaut d'un symbole. */
export const defaultSettings = (f: BiblioFamily): PlacementSettings => ({ variant: { ...(f.symbols[0]?.variant ?? {}) }, heightMm: f.heightMm, scale: 1, rotation: 0 });

// ---------------------------------------------------------------------------
// Reprise de l'ancienne palette « Symboles » (une seule fois, 1.18.0)
// ---------------------------------------------------------------------------

/** Ancien stockage de la palette Symboles et de MESCOMPOSANTS (gardé tel quel, par prudence). */
const OLD_SYMBOLS_KEY = 'xylform.components';
const MIGRATED_KEY = 'xylform.components.biblio';
/** Onglet qui reçoit les symboles repris. */
export const PERSO_TAB_NAME = 'Mes symboles';

interface OldSymbol {
  name: string;
  group?: string;
  entities: NewEntity[];
  layers?: { name: string; color: string }[];
}

/** Onglet « Mes symboles » (créé s'il manque) ; renvoie son identifiant. */
export function persoTabId(): string {
  let id = '';
  updateTabs((cfg) => {
    const found = cfg.tabs.find((t) => t.name.toLowerCase() === PERSO_TAB_NAME.toLowerCase());
    if (found) {
      id = found.id;
      return cfg;
    }
    const r = addTab(cfg, PERSO_TAB_NAME);
    id = r.tab.id;
    return r.cfg;
  });
  return id;
}

let migrating: Promise<number> | null = null;

/**
 * Les symboles de l'ancienne palette « Symboles » passent dans la bibliothèque « Mes symboles »,
 * rangés dans l'onglet « Mes symboles » (leurs groupes deviennent des groupes de l'onglet). Fait
 * une seule fois ; l'ancien stockage n'est pas effacé. Renvoie le nombre de symboles repris.
 */
export function migrateOldSymbols(): Promise<number> {
  migrating ??= (async () => {
    let old: OldSymbol[] = [];
    try {
      if (localStorage.getItem(MIGRATED_KEY)) return 0;
      const raw = localStorage.getItem(OLD_SYMBOLS_KEY);
      old = raw ? (JSON.parse(raw) as OldSymbol[]) : [];
    } catch {
      return 0;
    }
    const usable = (Array.isArray(old) ? old : []).filter((c) => c && typeof c.name === 'string' && Array.isArray(c.entities) && c.entities.length);
    if (!usable.length) {
      try {
        localStorage.setItem(MIGRATED_KEY, '1');
      } catch {
        /* stockage indisponible */
      }
      return 0;
    }
    const layers = new Map<string, string>();
    for (const c of usable) for (const l of c.layers ?? []) if (!layers.has(l.name)) layers.set(l.name, l.color);
    const used = (c: OldSymbol) => {
      const n = new Map<string, number>();
      for (const e of c.entities) n.set(e.layer ?? '0', (n.get(e.layer ?? '0') ?? 0) + 1);
      return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '0';
    };
    // l'ancienne palette posait les symboles à l'échelle 1, quelles que soient les unités : bibliothèque sans unité
    const { library, added } = await addFamilies(
      usable.map((c) => ({ name: c.name, type: c.group || PERSO_TAB_NAME, entities: c.entities.map((e) => ({ ...e, layer: e.layer ?? '0' }) as NewEntity), layer: used(c) })),
      { id: PERSO_LIB_ID, name: PERSO_LIB_NAME, units: 0, layers: [...layers].map(([name, color]) => ({ name, color })) },
    );
    const tab = persoTabId();
    updateTabs((cfg) => {
      let c: TabsConfig = { ...cfg, placedLibs: [...new Set([...cfg.placedLibs, library.id])] };
      for (const f of added) c = { ...c, tabs: c.tabs.map((t) => (t.id === tab ? { ...t, items: [...t.items, { lib: library.id, family: f.id }] } : t)) };
      return c;
    });
    try {
      localStorage.setItem(MIGRATED_KEY, '1');
    } catch {
      /* stockage indisponible */
    }
    return added.length;
  })().finally(() => {
    migrating = null;
  });
  return migrating;
}

/** Symbole d'une bibliothèque par son nom (anciennes commandes INSERERSYMBOLE, scripts). */
export function familyByName(name: string): { lib: BiblioLibrary; family: BiblioFamily } | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  for (const lib of cache ?? []) for (const family of lib.families) if (family.name.toLowerCase() === n || family.symbols.some((s) => s.block.toLowerCase() === n)) return { lib, family };
  return null;
}

/**
 * Symbole désigné au clavier ou par un script : nom exact (sans tenir compte des accents ni des
 * majuscules), nom de bloc (variante précise), « Bibliothèque › Nom », puis mots cherchés dans les
 * noms, types, variantes et mots-clés quand un seul symbole convient. Message d'erreur sinon.
 */
export function findSymbol(text: string, libs: BiblioLibrary[] = cache ?? []): { lib: BiblioLibrary; family: BiblioFamily; symbol?: BiblioSymbol } | { error: string } {
  const f = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  let t = f(text);
  if (!t) return { error: 'Aucun symbole choisi.' };
  if (!libs.length) return { error: 'Aucune bibliothèque installée : BIBLIOIMPORT (fichier DWG/DXF/.xlib), BIBLIODOSSIER ou BIBLIOAJOUTER.' };
  let pool = libs;
  const sep = /\s*(?:›|>|::)\s*/.exec(t);
  if (sep) {
    const libName = t.slice(0, sep.index);
    const inLib = libs.filter((l) => f(l.name) === libName || l.id === libName);
    if (inLib.length) {
      pool = inLib;
      t = t.slice(sep.index + sep[0].length);
    }
  }
  const all = pool.flatMap((lib) => lib.families.map((family) => ({ lib, family })));
  const byName = all.filter((x) => f(x.family.name) === t);
  if (byName.length === 1) return byName[0]!;
  for (const x of all) {
    const symbol = x.family.symbols.find((s) => f(s.block) === t);
    if (symbol) return { ...x, symbol };
  }
  const words = t.split(' ').filter(Boolean);
  const hits = byName.length > 1 ? byName : all.filter((x) => {
    const hay = f(`${x.family.name} ${x.family.type} ${(x.family.tags ?? []).join(' ')} ${x.family.symbols.map((s) => `${s.block} ${Object.values(s.variant).join(' ')}`).join(' ')}`);
    return words.every((w) => hay.includes(w));
  });
  if (hits.length === 1) return hits[0]!;
  const label = (x: { lib: BiblioLibrary; family: BiblioFamily }) => `« ${x.lib.name} › ${x.family.name} »`;
  if (!hits.length) return { error: `Symbole « ${text.trim()} » introuvable dans les bibliothèques (la liste est donnée par l’outil bibliothèque de l’assistant, ou la palette BIBLIO).` };
  return { error: `« ${text.trim()} » désigne ${hits.length} symboles : ${hits.slice(0, 12).map(label).join(', ')}${hits.length > 12 ? '…' : ''}. Donnez le nom exact, au besoin « Bibliothèque › Nom ».` };
}

/** Onglet à montrer à la prochaine ouverture ou mise à jour de la palette (commandes). */
let wantedTab: string | null = null;
export function showBiblioTab(id: string): void {
  wantedTab = id;
  try {
    localStorage.setItem('xylform.biblio.tab', id);
  } catch {
    /* stockage indisponible */
  }
  changed();
}
export function takeWantedTab(): string | null {
  const t = wantedTab;
  wantedTab = null;
  return t;
}

/** « Coller au mur » : pose des symboles sur la ligne la plus proche, orientés face à elle. */
const WALL_KEY = 'xylform.biblio.wall';
export function wallMode(): boolean {
  try {
    return localStorage.getItem(WALL_KEY) === '1';
  } catch {
    return false;
  }
}
export function setWallMode(on: boolean): void {
  try {
    localStorage.setItem(WALL_KEY, on ? '1' : '0');
  } catch {
    /* stockage indisponible */
  }
  changed();
}
