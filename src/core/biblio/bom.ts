/**
 * Nomenclature des symboles posés : comptage par symbole et variante, regroupé par onglet de la
 * palette ou par bibliothèque. Les blocs qui ne viennent d'aucune bibliothèque peuvent être
 * comptés à part (« Autres blocs »).
 */
import { tabEntries, type TabsConfig } from './tabs';
import type { BiblioLibrary } from './library';

export type BomGroup = 'none' | 'tab' | 'library';

export interface BomRow {
  group: string;
  name: string;
  variant: string;
  count: number;
}

export interface BomOptions {
  group: BomGroup;
  /** Compter aussi les blocs qui ne viennent d'aucune bibliothèque. */
  others: boolean;
}

export const OTHER_BLOCKS = 'Autres blocs';
export const NO_TAB = '(hors onglets)';

/**
 * Nomenclature de copies posées, données par le nom de leur bloc. Ordre : groupes dans l'ordre
 * des onglets (ou des bibliothèques), symboles par nom.
 */
export function buildBom(blockNames: string[], libs: BiblioLibrary[], cfg: TabsConfig, o: BomOptions): BomRow[] {
  // bloc → symbole d'une bibliothèque
  const index = new Map<string, { lib: BiblioLibrary; famId: string; name: string; variant: string }>();
  for (const lib of libs)
    for (const f of lib.families)
      for (const s of f.symbols) {
        const v = f.params.map((p) => s.variant[p.label]).filter((x) => x && x !== '—').join(', ');
        if (!index.has(s.block.toLowerCase())) index.set(s.block.toLowerCase(), { lib, famId: f.id, name: f.name, variant: v });
      }
  // symbole → premier onglet qui le montre
  const tabOf = new Map<string, string>();
  if (o.group === 'tab') for (const t of cfg.tabs) for (const e of tabEntries(t, libs, cfg)) if (!tabOf.has(e.key)) tabOf.set(e.key, t.name);
  const rows = new Map<string, BomRow>();
  for (const raw of blockNames) {
    const hit = index.get(raw.toLowerCase());
    if (!hit && !o.others) continue;
    const group = !hit ? (o.group === 'none' ? '' : OTHER_BLOCKS) : o.group === 'library' ? hit.lib.name : o.group === 'tab' ? (tabOf.get(`${hit.lib.id}::${hit.famId}`) ?? NO_TAB) : '';
    const name = hit ? hit.name : raw;
    const variant = hit ? hit.variant : '';
    const key = `${group}\u0000${hit ? `${hit.lib.id}::${hit.famId}` : `#${raw.toLowerCase()}`}\u0000${variant}`;
    const r = rows.get(key);
    if (r) r.count++;
    else rows.set(key, { group, name, variant, count: 1 });
  }
  const order = o.group === 'tab' ? [...cfg.tabs.map((t) => t.name), NO_TAB, OTHER_BLOCKS] : o.group === 'library' ? [...libs.map((l) => l.name), OTHER_BLOCKS] : [''];
  const rank = (g: string) => {
    const i = order.indexOf(g);
    return i < 0 ? order.length : i;
  };
  return [...rows.values()].sort((a, b) => rank(a.group) - rank(b.group) || a.group.localeCompare(b.group, 'fr') || a.name.localeCompare(b.name, 'fr', { numeric: true }) || a.variant.localeCompare(b.variant, 'fr'));
}

/** Cellules du tableau : en-tête, lignes, total (formule =SOMME sur la colonne Quantité). */
export function bomCells(rows: BomRow[], group: BomGroup): string[][] {
  const withGroup = group !== 'none';
  const withVariant = rows.some((r) => r.variant);
  const head = [...(withGroup ? [group === 'tab' ? 'Onglet' : 'Bibliothèque'] : []), 'Symbole', ...(withVariant ? ['Variante'] : []), 'Quantité'];
  const body = rows.map((r) => [...(withGroup ? [r.group] : []), r.name, ...(withVariant ? [r.variant] : []), String(r.count)]);
  const total = [...Array(head.length - 1).fill(''), '=SOMME'];
  total[0] = 'Total';
  return [head, ...body, total];
}
