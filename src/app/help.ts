/**
 * Aide par questions (1.13.0) : l'utilisateur tape une question en français, la réponse la plus
 * proche s'affiche, avec les commandes à lancer et où les trouver. Tout est local et hors ligne :
 * index plein texte (src/core/help/textSearch.ts) des questions fréquentes, des commandes, du
 * guide (README.md), des notes de version (CHANGELOG.md) et des raccourcis.
 */
import readme from '../../README.md?raw';
import changelog from '../../CHANGELOG.md?raw';
import notice from '../../docs/NOTICE.md?raw';
import type { CommandRegistry } from '../core/commands';
import { FAQ } from '../core/help/faq';
import { TUTORIALS } from './tutorials';
import { fold, TextIndex, type SearchFields, type SearchHit } from '../core/help/textSearch';

export const SHORTCUTS: [string, string][] = [
  ['F1', 'Aide'],
  ['F2', 'Historique de la ligne de commande'],
  ['F3', 'Accrochage aux objets'],
  ['F7', 'Grille'],
  ['F8', 'Ortho'],
  ['F9', 'Résolution (accrochage à la grille)'],
  ['F10', 'Repérage polaire'],
  ['F12', 'Saisie dynamique'],
  ['Entrée / Espace', 'Valider, ou répéter la dernière commande'],
  ['Échap', 'Annuler la commande, puis vider la sélection'],
  ['Suppr', 'Effacer la sélection'],
  ['Ctrl+Z / Ctrl+Y', 'Annuler / Rétablir'],
  ['Ctrl+N / Ctrl+O', 'Nouveau / Ouvrir'],
  ['Ctrl+S / Ctrl+Maj+S', 'Enregistrer / Enregistrer sous'],
  ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copier / Couper / Coller'],
  ['Ctrl+A', 'Tout sélectionner'],
  ['Ctrl+1', 'Palette Propriétés'],
  ['Molette', 'Zoom centré sur le curseur'],
  ['Clic milieu (glisser)', 'Panoramique'],
  ['Maj + clic milieu', 'Orbite (espace 3D)'],
  ['Double-clic milieu', 'Zoom étendu'],
  ['Clic droit court', 'Entrée (valider, terminer, répéter la commande)'],
  ['Clic droit maintenu ≥ 0,5 s', 'Menu contextuel (durée réglable : CLICDROIT)'],
  ['Cube de vue (3D)', 'Clic : face, arête ou coin ; glisser : orbite ; maison : vue d’accueil'],
];

export const SYNTAX: [string, string][] = [
  ['10,20', 'Point absolu (X,Y)'],
  ['10,20,5', 'Point absolu (X,Y,Z)'],
  ['@30,0', 'Relatif au dernier point'],
  ['@50<30', 'Polaire relatif : distance < angle'],
  ['50', 'Distance dans la direction du curseur'],
  ['largeur/2+5', 'Expression (paramètres utilisateur acceptés)'],
  ['_LINE', 'Nom de commande international'],
  ["'ZOOM", 'Commande transparente pendant une autre'],
];

export type HelpKind = 'faq' | 'command' | 'guide' | 'news' | 'key';

/** Une réponse possible. */
export interface HelpAnswer {
  kind: HelpKind;
  title: string;
  /** Texte de la réponse (accepte **gras** et `COMMANDE`). */
  text: string;
  /** Commandes proposées (noms locaux existants), la plus utile d'abord. */
  cmds: string[];
  /** Origine affichée : « Questions fréquentes », « Commande », « Guide », « Version 1.10.0 »… */
  source: string;
  /** Guide pas à pas à ouvrir (bouton « Ouvrir le guide »). */
  tutorial?: string;
}

export interface HelpResult {
  question: string;
  /** Réponses classées (la première est la meilleure). */
  answers: (HelpAnswer & { score: number })[];
  /** La première réponse est-elle franchement pertinente ? */
  confident: boolean;
}

/** Où trouver une commande dans l'interface (menus, ruban), fourni par l'interface. */
export type HelpLocator = (cmd: string) => string | undefined;

let defaultLocator: HelpLocator | undefined;
/** Branche le repérage des commandes dans les menus et le ruban (appelé par l'interface). */
export function setHelpLocator(fn: HelpLocator | undefined): void {
  defaultLocator = fn;
}

const SOURCE: Record<HelpKind, string> = { faq: 'Questions fréquentes', command: 'Commande', guide: 'Guide', news: 'Notes de version', key: 'Raccourcis et saisie' };

/** Markdown du dépôt → texte de réponse (liens réduits à leur texte, retours à la ligne repliés). */
function clean(md: string): string {
  return md
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<([^>\s]+)>/g, '$1')
    .replace(/^```[\s\S]*?^```/gm, '')
    .replace(/[ \t]*\n[ \t]+/g, '\n')
    .replace(/\n(?![-\d]|\n)/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Commandes citées entre accents graves qui existent (noms locaux), dans l'ordre. */
function citedCommands(text: string, registry: CommandRegistry): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/`([A-Z0-9_-]{2,})`/g)) {
    const def = registry.resolve(m[1]!)?.def;
    if (def && !out.includes(def.localName)) out.push(def.localName);
  }
  return out;
}

/** Sections du guide sans intérêt pour l'utilisateur (publication, développement). */
const SKIP_GUIDE = /publier|signature|générer l'exe|lancer dans le navigateur|^tests$|organisation du code|licences/i;

/** Fiches tirées du README : une par section, et une par ligne de la liste « Fonctions ». */
export function guideAnswers(text = readme): { title: string; text: string }[] {
  const out: { title: string; text: string }[] = [];
  const parts = text.split(/^(#{2,3} .*)$/m);
  for (let i = 1; i < parts.length; i += 2) {
    const title = parts[i]!.replace(/^#+\s*/, '').replace(/\s*\([\d.]+\)\s*$/, '').trim();
    const body = parts[i + 1] ?? '';
    if (SKIP_GUIDE.test(title)) continue;
    if (/^fonctions$/i.test(title)) {
      for (const b of body.split(/^- /m).slice(1)) {
        const m = /^\*\*(.+?)\*\*\s*(?:\([^)]*\))?\s*[:：]?\s*([\s\S]*)$/.exec(b.trim());
        if (m) out.push({ title: m[1]!.trim(), text: clean(m[2]!) });
      }
      continue;
    }
    const t = clean(body);
    if (t.length > 40) out.push({ title, text: t });
  }
  return out;
}

/** Fiches tirées des notes de version (avant l'historique d'avant distribution). */
export function newsAnswers(text = changelog): { title: string; text: string; version: string }[] {
  const out: { title: string; text: string; version: string }[] = [];
  const cut = text.search(/^#+ .*historique avant distribution/im);
  const recent = cut > 0 ? text.slice(0, cut) : text;
  const sections = recent.split(/^## (\d+\.\d+\.\d+).*$/m);
  for (let i = 1; i < sections.length; i += 2) {
    const version = sections[i]!;
    for (const b of (sections[i + 1] ?? '').split(/^- /m).slice(1)) {
      const m = /^\*\*(.+?)\*\*\s*[:：]?\s*([\s\S]*)$/.exec(b.replace(/\n(#+ |---)[\s\S]*$/, '').trim());
      if (m && m[2]!.trim().length > 20) out.push({ title: m[1]!.trim(), text: clean(m[2]!), version });
    }
  }
  return out;
}

interface Built {
  key: string;
  index: TextIndex<HelpAnswer>;
}
let cache: Built | null = null;

/** Index de l'aide pour les commandes actuellement disponibles (module métier compris s'il est actif). */
export function helpIndex(registry: CommandRegistry, locate: HelpLocator | undefined = defaultLocator): TextIndex<HelpAnswer> {
  const commands = [...registry.all()];
  const key = `${commands.length}:${commands.map((c) => c.name).join(',').length}:${locate ? 1 : 0}`;
  if (cache?.key === key) return cache.index;
  const entries: { item: HelpAnswer; fields: SearchFields }[] = [];
  const exists = (n: string) => registry.resolve(n)?.def.localName;

  for (const f of FAQ) {
    const cmds = f.cmds.map(exists).filter((c): c is string => !!c);
    entries.push({ item: { kind: 'faq', title: f.title, text: f.a, cmds, source: SOURCE.faq }, fields: { title: f.title, keys: f.q.join(' . '), body: f.a, boost: 1.3, phrases: f.q } });
  }
  for (const c of commands) {
    const where = locate?.(c.localName);
    const aliases = (c.aliases ?? []).filter((a) => /^[A-Z]/.test(a));
    const text = `${c.description ?? ''}${aliases.length ? `\nAlias : ${aliases.join(', ')}.` : ''}`;
    entries.push({
      item: { kind: 'command', title: `${c.localName} — ${c.description ?? ''}`, text, cmds: [c.localName], source: where ? `Commande · ${where}` : SOURCE.command },
      fields: { title: `${c.localName} ${c.description ?? ''}`, keys: `${c.name} ${aliases.join(' ')} ${where ?? ''}`, boost: 1, exact: [c.localName, c.name, ...aliases] },
    });
  }
  // guides pas à pas : une fiche par guide (ses étapes en liste)
  for (const t of TUTORIALS) {
    const text = `${t.summary}\n${t.steps.map((x, i) => `${i + 1}. ${x.title}`).join('\n')}`;
    const cmds = ['PASAPAS', ...new Set(t.steps.flatMap((x) => x.cmds))].map(exists).filter((c): c is string => !!c).slice(0, 5);
    const body = t.steps.map((x) => `${x.title}. ${x.text}`).join(' ');
    entries.push({ item: { kind: 'guide', title: `Guide pas à pas : ${t.title}`, text, cmds, source: 'Guide pas à pas', tutorial: t.id }, fields: { title: t.title, keys: 'guide pas a pas tutoriel etape par etape', body, boost: 1.1 } });
  }
  // guide (README) puis notice d'utilisation (sans son index des commandes, déjà indexées une par une)
  const seenGuide = new Set<string>();
  const cut = notice.indexOf('## Index des commandes');
  for (const g of [...guideAnswers(), ...guideAnswers(cut > 0 ? notice.slice(0, cut) : notice).map((x) => ({ ...x, title: x.title.replace(/^\d+(\.\d+)*\.?\s*/, '') }))]) {
    if (seenGuide.has(fold(g.title))) continue;
    seenGuide.add(fold(g.title));
    entries.push({ item: { kind: 'guide', title: g.title, text: g.text, cmds: citedCommands(g.text, registry), source: SOURCE.guide }, fields: { title: g.title, body: g.text, boost: 0.8 } });
  }
  for (const n of newsAnswers()) {
    entries.push({ item: { kind: 'news', title: n.title, text: n.text, cmds: citedCommands(n.text, registry), source: `Nouveauté de la version ${n.version}` }, fields: { title: n.title, body: n.text, boost: 0.55 } });
  }
  for (const [k, v] of [...SHORTCUTS, ...SYNTAX]) {
    entries.push({ item: { kind: 'key', title: `${k} : ${v}`, text: `${k} — ${v}.`, cmds: [], source: SOURCE.key }, fields: { title: v, keys: `${k} raccourci touche clavier saisie`, boost: 0.9 } });
  }
  const index = new TextIndex(entries);
  cache = { key, index };
  return index;
}

/** Score au-delà duquel la première réponse est jugée fiable. */
const CONFIDENT = 6;

/** Répond à une question : réponses classées, sans doublon de titre. */
export function askHelp(registry: CommandRegistry, question: string, locate: HelpLocator | undefined = defaultLocator, limit = 6): HelpResult {
  const hits: SearchHit<HelpAnswer>[] = helpIndex(registry, locate).search(question, limit * 3);
  const seen = new Set<string>();
  const answers: HelpResult['answers'] = [];
  for (const h of hits) {
    const k = fold(h.item.title);
    if (seen.has(k)) continue;
    seen.add(k);
    answers.push({ ...h.item, score: h.score });
    if (answers.length >= limit) break;
  }
  return { question, answers, confident: (answers[0]?.score ?? 0) >= CONFIDENT };
}

/** Commandes suggérées pour une saisie inconnue de la ligne de commande. */
export function suggestCommands(registry: CommandRegistry, text: string, max = 3): string[] {
  const out: string[] = [];
  for (const a of askHelp(registry, text, undefined, 8).answers) {
    for (const c of a.cmds) if (!out.includes(c)) out.push(c);
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}
