/**
 * Outil MCP « bibliothèque » : ce qu'un assistant IA doit savoir pour se servir des bibliothèques
 * de symboles (onglets, symboles, variantes, pièces 3D) avant de les poser par script
 * (INSERERSYMBOLE « Bibliothèque › Nom » point…). Lecture seule.
 */
import type { BiblioFamily, BiblioLibrary, BiblioSymbol } from '../../core/biblio/library';
import { tradeLabel } from '../../core/biblio/classify';
import { tabEntries } from '../../core/biblio/tabs';
import { boundsOf } from '../../core/entities/underlay';
import { findSymbol, loadBackups, loadLibraries, readFavorites, readTabs } from '../biblio';
import { variantText } from '../commands/biblio';
import { slug } from '../script/scriptForms';

const UNITS: Record<number, string> = { 0: 'sans unité', 1: 'pouces', 2: 'pieds', 4: 'mm', 5: 'cm', 6: 'm' };
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Taille d'un symbole (unités de sa bibliothèque) : dessin 2D et pièces 3D. */
function sizeOf(sym: BiblioSymbol): string {
  const parts: string[] = [];
  if (sym.entities.length) {
    const b = boundsOf(sym.entities);
    if (Number.isFinite(b.min.x)) parts.push(`2D ${r1(b.max.x - b.min.x)} × ${r1(b.max.y - b.min.y)}`);
  }
  if (sym.solids?.length) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (const s of sym.solids) {
      x0 = Math.min(x0, s.bbox.min.x), y0 = Math.min(y0, s.bbox.min.y), z0 = Math.min(z0, s.bbox.min.z);
      x1 = Math.max(x1, s.bbox.max.x), y1 = Math.max(y1, s.bbox.max.y), z1 = Math.max(z1, s.bbox.max.z);
    }
    parts.push(`3D ${r1(x1 - x0)} × ${r1(y1 - y0)} × ${r1(z1 - z0)} (${sym.solids.length} solide${sym.solids.length > 1 ? 's' : ''})`);
  }
  return parts.join(', ') || 'vide';
}

const kind = (f: BiblioFamily) => {
  const d2 = f.symbols.some((s) => s.entities.length), d3 = f.symbols.some((s) => s.solids?.length);
  return d2 && d3 ? '2D + 3D' : d3 ? '3D' : '2D';
};

/** Une ligne par symbole : nom complet à donner aux commandes, type, variantes, 2D/3D, hauteur. */
function line(lib: BiblioLibrary, f: BiblioFamily): string {
  const v = f.symbols.length > 1 ? `, ${f.symbols.length} variantes (${f.symbols.slice(0, 4).map((s) => variantText(f, s)).join(' ; ')}${f.symbols.length > 4 ? ' ; …' : ''})` : '';
  return `- « ${lib.name} › ${f.name} » — ${f.type || tradeLabel(f.trade)}, ${kind(f)}${v}${f.heightMm ? `, Z ${f.heightMm} mm` : ''}${f.tags?.length ? `, mots-clés : ${f.tags.join(', ')}` : ''}`;
}

/** Fiche détaillée d'un symbole. */
function details(lib: BiblioLibrary, f: BiblioFamily): string {
  const cfg = readTabs();
  const libs = [lib];
  const tabs = cfg.tabs.filter((t) => tabEntries(t, libs, cfg).some((e) => e.family.id === f.id)).map((t) => t.name);
  const out = [
    `Symbole « ${lib.name} › ${f.name} »`,
    `- Bibliothèque : ${lib.name} (${UNITS[lib.units] ?? `unités ${lib.units}`}, source ${lib.source || '—'})`,
    `- Type : ${f.type || '—'} ; métier : ${tradeLabel(f.trade)}${tabs.length ? ` ; onglet(s) : ${tabs.join(', ')}` : ''}`,
    `- Contenu : ${kind(f)}${f.heightMm ? ` ; hauteur Z de pose proposée : ${f.heightMm} mm` : ''}${f.device ? ` ; appareil électrique (${f.device})` : ''}`,
    ...(f.tags?.length ? [`- Mots-clés : ${f.tags.join(', ')}`] : []),
    `- Variantes (${f.symbols.length}) :`,
    ...f.symbols.map((s) => `  - ${variantText(f, s)}${variantText(f, s) !== s.block ? ` — bloc « ${s.block} »` : ''} : ${sizeOf(s)}, calque ${s.layer}`),
    '',
    'Pose par script (point d’insertion = point de base du symbole) :',
    `  INSERERSYMBOLE "${lib.name} › ${f.name}" R 90 H ${f.heightMm || 0} 1000,500 2000,500 ""`,
    ...(f.symbols.length > 1 ? [`  INSERERSYMBOLE "${lib.name} › ${f.name}" V "${variantText(f, f.symbols[f.symbols.length - 1]!)}" 1000,500 ""`] : []),
  ];
  return out.join('\n');
}

/**
 * Recherche par mots entiers : un mot cherché doit commencer un mot du texte (« pac » trouve
 * « PAC » ou « pacs », pas « compact »). Il peut couvrir plusieurs mots qui se suivent
 * (« 230v » trouve « 230 V », « rj45 » trouve « RJ 45 »). Accents et casse ignorés.
 */
export function wordIndex(text: string): { has: (w: string) => boolean } {
  const words = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const joined = words.join('');
  const starts: number[] = [];
  let at = 0;
  for (const w of words) (starts.push(at), (at += w.length));
  // un nombre se cherche aussi au début d'un mot accolé (« 125 » dans « Ø125 », « 2p » dans « 2P+T »)
  return { has: (w: string) => !!w && starts.some((i) => joined.startsWith(w, i)) };
}

export interface BiblioQuery {
  recherche?: string;
  symbole?: string;
  onglet?: string;
  bibliotheque?: string;
  limite?: number;
}

/** Réponse de l'outil xylform_bibliotheque. */
export async function biblioInfo(q: BiblioQuery): Promise<{ text: string; isError?: boolean }> {
  const libs = await loadLibraries();
  const limit = Math.max(1, Math.min(500, Math.floor(Number(q.limite) || 60)));
  const more = (n: number) => (n > limit ? `\n… ${n - limit} de plus : précisez la recherche ou augmentez « limite ».` : '');
  if (!libs.length) return { text: 'Aucune bibliothèque installée. Pour en ajouter : BIBLIOIMPORT fichier="C:\\…\\biblio.dwg" (DWG, DXF ou .xlib), BIBLIODOSSIER dossier="C:\\…" (STEP, STL, 3MF, OBJ, DWG…) ou BIBLIOAJOUTER $objets point nom="…".' };

  if (q.symbole?.trim()) {
    const r = findSymbol(q.symbole);
    if ('error' in r) return { text: r.error, isError: true };
    return { text: details(r.lib, r.family) };
  }

  let pool = libs;
  if (q.bibliotheque?.trim()) {
    const k = slug(q.bibliotheque);
    pool = libs.filter((l) => slug(l.name) === k || l.id === q.bibliotheque) ;
    if (!pool.length) pool = libs.filter((l) => slug(l.name).includes(k));
    if (!pool.length) return { text: `Bibliothèque « ${q.bibliotheque} » inconnue : ${libs.map((l) => l.name).join(', ')}.`, isError: true };
  }

  if (q.onglet?.trim()) {
    const cfg = readTabs();
    const k = slug(q.onglet);
    const tab = cfg.tabs.find((t) => slug(t.name) === k) ?? cfg.tabs.find((t) => slug(t.name).includes(k));
    if (!tab) return { text: `Onglet « ${q.onglet} » inconnu : ${cfg.tabs.map((t) => t.name).join(', ')}.`, isError: true };
    const es = tabEntries(tab, pool, cfg);
    return { text: [`Onglet « ${tab.name} » : ${es.length} symbole(s)${tab.layer ? ` (posés sur le calque ${tab.layer})` : ''}.`, ...es.slice(0, limit).map((e) => line(e.lib, e.family))].join('\n') + more(es.length) };
  }

  if (q.recherche?.trim()) {
    const words = slug(q.recherche) ? q.recherche.split(/\s+/).map(slug).filter(Boolean) : [];
    const hits = pool.flatMap((lib) =>
      lib.families
        .filter((f) => {
          const hay = wordIndex(`${f.name} ${f.type} ${tradeLabel(f.trade)} ${(f.tags ?? []).join(' ')} ${f.symbols.map((s) => `${s.block} ${Object.values(s.variant).join(' ')}`).join(' ')}`);
          return words.every((w) => hay.has(w));
        })
        .map((f) => ({ lib, f })),
    );
    if (!hits.length) return { text: `Aucun symbole ne contient « ${q.recherche} ».` };
    return { text: [`${hits.length} symbole(s) pour « ${q.recherche} » :`, ...hits.slice(0, limit).map((h) => line(h.lib, h.f))].join('\n') + more(hits.length) };
  }

  if (q.bibliotheque?.trim()) {
    const all = pool.flatMap((lib) => lib.families.map((f) => ({ lib, f })));
    return { text: [`${all.length} symbole(s) :`, ...all.slice(0, limit).map((h) => line(h.lib, h.f))].join('\n') + more(all.length) };
  }

  // vue d'ensemble
  const cfg = readTabs();
  const favs = readFavorites();
  const backups = await loadBackups().catch(() => []);
  const out = [
    `${libs.length} bibliothèque(s) sur cet ordinateur :`,
    ...libs.map((l) => {
      const n3 = l.families.filter((f) => f.symbols.some((s) => s.solids?.length)).length;
      return `- « ${l.name} » : ${l.families.length} symbole(s), ${l.families.reduce((n, f) => n + f.symbols.length, 0)} variante(s)${n3 ? `, dont ${n3} avec pièces 3D` : ''} (${UNITS[l.units] ?? `unités ${l.units}`})`;
    }),
    '',
    `Onglets de la palette : ${cfg.tabs.map((t) => `${t.name} (${tabEntries(t, libs, cfg).length})`).join(', ')}`,
    ...(favs.length ? [`Favoris : ${favs.slice(0, 20).map((f) => f.label || f.family).join(', ')}`] : []),
    ...(backups.length ? [`Sauvegardes datées : ${backups.length} (BIBLIORESTAURER)`] : []),
    '',
    'Ensuite : recherche="mots" (noms, types, variantes, mots-clés), onglet="CVC", bibliotheque="…" pour lister, symbole="Bibliothèque › Nom" pour la fiche détaillée et l’exemple de pose.',
  ];
  return { text: out.join('\n') };
}
