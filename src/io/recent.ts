/**
 * Dessins récents (page Démarrage) : nom, chemin sur le disque (version bureau), date et
 * miniature, gardés dans le stockage local. Dans le navigateur, sans chemin, un récent rouvre
 * la boîte Ouvrir. Les 10 derniers sont gardés.
 */
export interface RecentFile {
  name: string;
  path?: string;
  time: number;
}

const KEY = 'sebcad.recent';
const THUMBS = 'xylform.recentThumbs';
export const MAX_RECENT = 10;

export function recentFiles(): RecentFile[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as RecentFile[]) : [];
    return Array.isArray(list) ? list.filter((r) => r && typeof r.name === 'string').slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

const same = (a: RecentFile, b: { name: string; path?: string }) => (a.path && b.path ? a.path.toLowerCase() === b.path.toLowerCase() : !a.path && !b.path && a.name === b.name);

/** Clé d'un récent (chemin complet, sinon nom) : miniatures et état « introuvable ». */
export const recentKey = (r: { name: string; path?: string }) => (r.path ? r.path.toLowerCase() : `nom:${r.name}`);

function readThumbs(): Record<string, string> {
  try {
    const raw = localStorage.getItem(THUMBS);
    const v = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function writeThumbs(t: Record<string, string>): void {
  // seules les miniatures des récents encore listés sont gardées
  const keep = new Set(recentFiles().map(recentKey));
  const out = Object.fromEntries(Object.entries(t).filter(([k]) => keep.has(k)));
  try {
    localStorage.setItem(THUMBS, JSON.stringify(out));
  } catch {
    /* stockage plein : pas de miniature */
  }
}

export function addRecent(name: string, path?: string): void {
  const entry: RecentFile = { name, ...(path ? { path } : {}), time: Date.now() };
  const list = [entry, ...recentFiles().filter((r) => !same(r, entry))].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* stockage indisponible */
  }
}

export function removeRecent(r: RecentFile): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(recentFiles().filter((x) => !same(x, r))));
  } catch {
    /* ignoré */
  }
  writeThumbs(readThumbs());
}

/** Vide l'historique des dessins récents (et leurs miniatures). */
export function clearRecents(): void {
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(THUMBS);
  } catch {
    /* ignoré */
  }
}

export function recentThumb(r: { name: string; path?: string }): string | undefined {
  return readThumbs()[recentKey(r)];
}

export function setRecentThumb(r: { name: string; path?: string }, dataUrl: string): void {
  const t = readThumbs();
  t[recentKey(r)] = dataUrl;
  writeThumbs(t);
}
