/**
 * Bibliothèques métier gardées sur l'ordinateur (base du navigateur / de l'application, pas dans
 * les dessins) : bibliothèques importées, favoris (symbole + réglages de pose), derniers symboles
 * posés. Partage par fichier .xlib (JSON compressé).
 */
import type { Vec3 } from '../core/commands/types';
import type { NewEntity } from '../core/document/Document';
import { curvePoints } from '../core/entities/geometry';
import type { BiblioFamily, BiblioLibrary, BiblioSymbol } from '../core/biblio/library';

// ---------------------------------------------------------------------------
// Stockage des bibliothèques (IndexedDB : plusieurs Mo par bibliothèque)
// ---------------------------------------------------------------------------

const DB_NAME = 'xylform-biblio';
const STORE = 'libraries';
/** Sauvegardes datées : une copie à chaque suppression ou remplacement d'une bibliothèque. */
const BACKUPS = 'backups';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('Stockage local indisponible.'));
    const rq = indexedDB.open(DB_NAME, 2);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(BACKUPS)) db.createObjectStore(BACKUPS, { keyPath: 'id' });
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
}

export function loadLibraries(): Promise<BiblioLibrary[]> {
  if (cache) return Promise.resolve(cache);
  loading ??= tx<BiblioLibrary[]>('readonly', (s) => s.getAll() as IDBRequest<BiblioLibrary[]>)
    .catch(() => [] as BiblioLibrary[])
    .then((l) => {
      cache = l.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
      loading = null;
      changed();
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
export async function exportXlib(libs: BiblioLibrary | BiblioLibrary[], favorites?: BiblioFavorite[]): Promise<Uint8Array> {
  const list = Array.isArray(libs) ? libs : [libs];
  const ids = new Set(list.map((l) => l.id));
  const favs = (favorites ?? readFavorites()).filter((f) => ids.has(f.lib));
  const body = list.length === 1 ? { library: list[0] } : { libraries: list };
  return gzip(JSON.stringify({ format: XLIB_FORMAT, version: 2, ...body, favorites: favs }));
}

export async function importXlib(bytes: Uint8Array): Promise<XlibContent> {
  let data = bytes;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Décompression indisponible.');
    const out = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
    data = new Uint8Array(await new Response(out).arrayBuffer());
  }
  const bad = new Error('Ce fichier n’est pas une bibliothèque Xylform (.xlib).');
  let o: { format?: string; library?: BiblioLibrary; libraries?: BiblioLibrary[]; favorites?: BiblioFavorite[] };
  try {
    o = JSON.parse(new TextDecoder().decode(data)) as typeof o;
  } catch {
    throw bad;
  }
  const libs = o.libraries ?? (o.library ? [o.library] : []);
  if (o.format !== XLIB_FORMAT || !libs.length || libs.some((l) => !l?.families)) throw bad;
  const ids = new Set(libs.map((l) => l.id));
  return { libraries: libs, favorites: (o.favorites ?? []).filter((f) => f && ids.has(f.lib)) };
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
  const t = makeThumb(s.entities);
  thumbCache.set(s, t);
  return t;
}

export function makeThumb(entities: NewEntity[], size = 100): Thumb {
  const lines: Vec3[][] = [];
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
