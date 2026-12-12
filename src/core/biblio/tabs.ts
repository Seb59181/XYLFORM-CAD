/**
 * Onglets de la palette Bibliothèques, choisis par l'utilisateur : chaque onglet montre les
 * symboles des métiers qu'il suit (les bibliothèques ajoutées plus tard y apparaissent seules),
 * plus les symboles qu'on y a ajoutés, moins ceux qu'on en a retirés. Un onglet sans métier
 * ne montre que ses propres symboles, dans l'ordre choisi. Les onglets se créent, se renomment,
 * se réordonnent et se suppriment tous, y compris ceux de départ.
 */
import { CVC_TRADES, fold, tradeLabel, TRADES, type TradeId } from './classify';
import type { BiblioFamily, BiblioLibrary } from './library';

/** Référence d'un symbole (famille) d'une bibliothèque. */
export interface TabRef {
  lib: string;
  family: string;
}

export interface BiblioTab {
  id: string;
  name: string;
  /** Métiers suivis : leurs symboles apparaissent d'eux-mêmes dans l'onglet. */
  trades: TradeId[];
  /** Symboles ajoutés à la main, dans l'ordre choisi. */
  items: TabRef[];
  /** Symboles des métiers suivis retirés de l'onglet. */
  hidden: TabRef[];
  /** Calque de pose des symboles posés depuis cet onglet (vide : calque du symbole). */
  layer?: string;
}

export interface TabsConfig {
  tabs: BiblioTab[];
  /**
   * Bibliothèques rangées dans un onglet choisi à l'import : leurs symboles ne se répandent pas
   * dans les onglets par métier.
   */
  placedLibs: string[];
}

export const refKey = (r: TabRef): string => `${r.lib}::${r.family}`;
const same = (a: TabRef, b: TabRef) => a.lib === b.lib && a.family === b.family;

/** Onglets de départ : ceux des versions précédentes (Électricité, CVC, Commun). */
export function defaultTabs(): TabsConfig {
  const others = TRADES.map((t) => t.id).filter((t) => t !== 'elec' && !CVC_TRADES.includes(t));
  return {
    tabs: [
      { id: 'elec', name: 'Électricité', trades: ['elec'], items: [], hidden: [] },
      { id: 'cvc', name: 'CVC', trades: [...CVC_TRADES], items: [], hidden: [] },
      { id: 'commun', name: 'Commun', trades: others, items: [], hidden: [] },
    ],
    placedLibs: [],
  };
}

/** Relit une configuration enregistrée (champs manquants complétés ; illisible : départ). */
export function normalizeTabs(raw: unknown): TabsConfig {
  const o = raw as Partial<TabsConfig> | null;
  if (!o || !Array.isArray(o.tabs)) return defaultTabs();
  const ids = new Set<string>();
  const tabs: BiblioTab[] = [];
  for (const t of o.tabs) {
    if (!t || typeof t.name !== 'string') continue;
    let id = typeof t.id === 'string' && t.id ? t.id : newTabId();
    while (ids.has(id)) id = newTabId();
    ids.add(id);
    tabs.push({
      id,
      name: t.name,
      trades: Array.isArray(t.trades) ? t.trades.filter((x) => TRADES.some((d) => d.id === x)) : [],
      items: Array.isArray(t.items) ? t.items.filter(isRef) : [],
      hidden: Array.isArray(t.hidden) ? t.hidden.filter(isRef) : [],
      ...(typeof t.layer === 'string' && t.layer.trim() ? { layer: t.layer.trim() } : {}),
    });
  }
  return { tabs, placedLibs: Array.isArray(o.placedLibs) ? o.placedLibs.filter((x) => typeof x === 'string') : [] };
}
const isRef = (r: unknown): r is TabRef => !!r && typeof (r as TabRef).lib === 'string' && typeof (r as TabRef).family === 'string';

let seq = 0;
export const newTabId = (): string => `T${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export interface TabEntry {
  lib: BiblioLibrary;
  family: BiblioFamily;
  key: string;
  /** Ajouté à la main (sinon : venu d'un métier suivi). */
  manual: boolean;
}

/** Symboles d'un onglet : ajoutés à la main d'abord (dans leur ordre), puis ceux des métiers suivis. */
export function tabEntries(tab: BiblioTab, libs: BiblioLibrary[], cfg: Pick<TabsConfig, 'placedLibs'>): TabEntry[] {
  const out: TabEntry[] = [];
  const seen = new Set<string>();
  for (const r of tab.items) {
    const lib = libs.find((l) => l.id === r.lib);
    const family = lib?.families.find((f) => f.id === r.family);
    const key = refKey(r);
    if (!lib || !family || seen.has(key)) continue;
    seen.add(key);
    out.push({ lib, family, key, manual: true });
  }
  if (tab.trades.length)
    for (const lib of libs) {
      if (cfg.placedLibs.includes(lib.id)) continue;
      for (const family of lib.families) {
        const key = `${lib.id}::${family.id}`;
        if (seen.has(key) || !tab.trades.includes(family.trade)) continue;
        if (tab.hidden.some((h) => h.lib === lib.id && h.family === family.id)) continue;
        seen.add(key);
        out.push({ lib, family, key, manual: false });
      }
    }
  return out;
}

/** Onglets où un symbole apparaît. */
export function tabsOf(cfg: TabsConfig, libs: BiblioLibrary[], r: TabRef): BiblioTab[] {
  return cfg.tabs.filter((t) => tabEntries(t, libs, cfg).some((e) => e.lib.id === r.lib && e.family.id === r.family));
}

// ---------------------------------------------------------------------------
// Modifications (chaque fonction renvoie une nouvelle configuration)
// ---------------------------------------------------------------------------

const mapTab = (cfg: TabsConfig, id: string, f: (t: BiblioTab) => BiblioTab): TabsConfig => ({ ...cfg, tabs: cfg.tabs.map((t) => (t.id === id ? f(t) : t)) });

export function addTab(cfg: TabsConfig, name: string, opts: { trades?: TradeId[]; at?: number; id?: string } = {}): { cfg: TabsConfig; tab: BiblioTab } {
  const tab: BiblioTab = { id: opts.id ?? newTabId(), name: uniqueTabName(cfg, name), trades: opts.trades ?? [], items: [], hidden: [] };
  const tabs = [...cfg.tabs];
  tabs.splice(opts.at ?? tabs.length, 0, tab);
  return { cfg: { ...cfg, tabs }, tab };
}

/** Nom libre : « Prises », « Prises (2) »… */
export function uniqueTabName(cfg: TabsConfig, name: string, except?: string): string {
  const base = name.trim() || 'Nouvel onglet';
  const taken = (n: string) => cfg.tabs.some((t) => t.id !== except && fold(t.name) === fold(n));
  if (!taken(base)) return base;
  let i = 2;
  while (taken(`${base} (${i})`)) i++;
  return `${base} (${i})`;
}

export const renameTab = (cfg: TabsConfig, id: string, name: string): TabsConfig => mapTab(cfg, id, (t) => ({ ...t, name: uniqueTabName(cfg, name, id) }));

export const setTabLayer = (cfg: TabsConfig, id: string, layer: string): TabsConfig =>
  mapTab(cfg, id, (t) => {
    const { layer: _old, ...rest } = t;
    return layer.trim() ? { ...rest, layer: layer.trim() } : rest;
  });

export const setTabTrades = (cfg: TabsConfig, id: string, trades: TradeId[]): TabsConfig => mapTab(cfg, id, (t) => ({ ...t, trades: [...trades] }));

/** Déplace un onglet d'un cran (−1 à gauche, +1 à droite) ou à une position. */
export function moveTab(cfg: TabsConfig, id: string, to: number | { by: number }): TabsConfig {
  const i = cfg.tabs.findIndex((t) => t.id === id);
  if (i < 0) return cfg;
  const tabs = [...cfg.tabs];
  const [t] = tabs.splice(i, 1);
  const at = typeof to === 'number' ? to : i + to.by;
  tabs.splice(Math.max(0, Math.min(tabs.length, at)), 0, t!);
  return { ...cfg, tabs };
}

export const removeTab = (cfg: TabsConfig, id: string): TabsConfig => ({ ...cfg, tabs: cfg.tabs.filter((t) => t.id !== id) });

/** Remet un onglet supprimé (corbeille) à sa place, sous un nom libre. */
export function restoreTab(cfg: TabsConfig, tab: BiblioTab, at?: number): TabsConfig {
  const id = cfg.tabs.some((t) => t.id === tab.id) ? newTabId() : tab.id;
  const tabs = [...cfg.tabs];
  tabs.splice(Math.max(0, Math.min(tabs.length, at ?? tabs.length)), 0, { ...tab, id, name: uniqueTabName(cfg, tab.name) });
  return { ...cfg, tabs };
}

/** Ajoute un symbole à un onglet (avant `before`, sinon à la fin des ajouts) ; le fait réapparaître s'il en avait été retiré. */
export function addToTab(cfg: TabsConfig, id: string, r: TabRef, before?: TabRef | null): TabsConfig {
  return mapTab(cfg, id, (t) => {
    const items = t.items.filter((x) => !same(x, r));
    const at = before ? items.findIndex((x) => same(x, before)) : -1;
    items.splice(at < 0 ? items.length : at, 0, { lib: r.lib, family: r.family });
    return { ...t, items, hidden: t.hidden.filter((x) => !same(x, r)) };
  });
}

/** Retire un symbole d'un onglet (sans le supprimer de sa bibliothèque). */
export function removeFromTab(cfg: TabsConfig, id: string, r: TabRef): TabsConfig {
  return mapTab(cfg, id, (t) => {
    const items = t.items.filter((x) => !same(x, r));
    const followed = t.trades.length > 0;
    return { ...t, items, hidden: followed && !t.hidden.some((x) => same(x, r)) ? [...t.hidden, { lib: r.lib, family: r.family }] : t.hidden };
  });
}

/** Déplace un symbole d'un onglet vers un autre. */
export const moveToTab = (cfg: TabsConfig, from: string, to: string, r: TabRef, before?: TabRef | null): TabsConfig =>
  from === to ? addToTab(cfg, to, r, before) : addToTab(removeFromTab(cfg, from, r), to, r, before);

/** Bibliothèque rangée dans un onglet choisi : ses symboles y sont ajoutés et ne vont plus dans les onglets par métier. */
export function placeLibrary(cfg: TabsConfig, tabId: string, lib: BiblioLibrary): TabsConfig {
  let out: TabsConfig = { ...cfg, placedLibs: [...new Set([...cfg.placedLibs, lib.id])] };
  for (const f of lib.families) out = addToTab(out, tabId, { lib: lib.id, family: f.id });
  return out;
}

/** Oublie les références à des symboles disparus (bibliothèque supprimée, symbole effacé). */
export function pruneTabs(cfg: TabsConfig, libs: BiblioLibrary[]): TabsConfig {
  const exists = (r: TabRef) => libs.some((l) => l.id === r.lib && l.families.some((f) => f.id === r.family));
  return { ...cfg, tabs: cfg.tabs.map((t) => ({ ...t, items: t.items.filter(exists), hidden: t.hidden.filter(exists) })), placedLibs: cfg.placedLibs.filter((id) => libs.some((l) => l.id === id)) };
}

// ---------------------------------------------------------------------------
// Recherche dans tous les onglets (noms, types, variantes, mots-clés)
// ---------------------------------------------------------------------------

/** Texte de recherche d'un symbole : nom, type, métier, variantes, mots-clés. */
export function searchText(f: BiblioFamily): string {
  return fold(`${f.name} ${f.type} ${tradeLabel(f.trade)} ${(f.tags ?? []).join(' ')} ${f.symbols.map((s) => Object.values(s.variant).join(' ')).join(' ')}`);
}

/** Symboles de toutes les bibliothèques dont le texte contient chacun des mots cherchés. */
export function searchFamilies(libs: BiblioLibrary[], query: string): { lib: BiblioLibrary; family: BiblioFamily; key: string }[] {
  const words = fold(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  const out: { lib: BiblioLibrary; family: BiblioFamily; key: string }[] = [];
  for (const lib of libs)
    for (const family of lib.families) {
      const t = searchText(family);
      if (words.every((w) => t.includes(w))) out.push({ lib, family, key: `${lib.id}::${family.id}` });
    }
  return out;
}

/** Mots-clés saisis « prise, salle de bain ; étanche » → ['prise', 'salle de bain', 'étanche']. */
export function parseTags(s: string): string[] {
  return [...new Set(s.split(/[,;]+/).map((x) => x.trim()).filter(Boolean))];
}
