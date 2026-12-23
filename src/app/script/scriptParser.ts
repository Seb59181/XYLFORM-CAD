/**
 * Lecture des scripts de commandes (.xscr, .scr, .txt) : une commande par ligne, suivie de ses
 * réponses séparées par des espaces, exactement comme on les taperait dans la ligne de commande.
 *
 *   ; commentaire (ou // commentaire)
 *   plaque = BOITE 0,0,0 100,60,8          ← « nom = » nomme les objets créés par la commande
 *   trou = CYLINDRE 20,30,-1 4 10
 *   SOUSTRACTION $plaque $trou             ← « $nom » désigne des objets nommés
 *   TEXTE 0,0 5 0 "Deux mots"              ← guillemets : réponse qui contient des espaces
 *   LIGNE 0,0 50,0 50,30 ""                ← "" = touche Entrée
 *
 * Une ligne qui finit par « \ » continue sur la suivante.
 *
 * Calculs et boucles (développés avant l'exécution) :
 *
 *   SOIT L = 120                           ← variable (VAR marche aussi)
 *   SOIT n = L / 20 + 1
 *   BOITE 0,0,0 {L},40,{L/10}               ← {expression} remplacée par sa valeur
 *   POUR i DE 0 A n-1 [PAS 1]               ← boucle (FIN la termine)
 *     trou{i} = CYLINDRE {10+i*20},20,-1 3 10
 *   FIN
 *   REPETER 3 … FIN                         ← boucle simple (compteur REP de 1 à 3)
 *   SI L > 100 … SINON … FIN                ← condition
 */
import { evalExpr, fmtNum, substitute, type Vars } from './scriptExpr';

export interface ScriptLine {
  /** Numéro de la première ligne dans le fichier (à partir de 1). */
  line: number;
  /** Texte d'origine (sans commentaire). */
  text: string;
  /** Nom donné aux objets créés (`nom = COMMANDE …`). */
  name?: string;
  /** Commande (premier mot). */
  command: string;
  /** Réponses aux invites, dans l'ordre. "" = Entrée. */
  args: string[];
  /**
   * Valeurs nommées `clé=valeur` (ou `clé="valeur avec espaces"`) : réponses des fenêtres ouvertes
   * par la commande (nom d'un symbole, onglet…), `fichier=` / `dossier=` pour les boîtes Ouvrir.
   */
  fields?: Record<string, string>;
  /**
   * Réponses qui ont la forme d'une valeur nommée : position dans `args` → clé. Prises par une
   * fenêtre ou une boîte « Ouvrir » si la commande en ouvre une ; sinon données à l'invite de texte
   * où elles tombent (`PARAMETRES L=100`).
   */
  fieldArgs?: Record<number, string>;
}

/** Valeur nommée d'une ligne de script : `clé=valeur`, la clé sans guillemets ni espace. */
export const FIELD_RE = /^([A-Za-z_À-ÿ][\wÀ-ÿ]*)=([\s\S]*)$/;

export interface ScriptParseError {
  line: number;
  text: string;
  message: string;
}

export interface ParsedScript {
  lines: ScriptLine[];
  errors: ScriptParseError[];
}

/** Nom d'objet de script : lettre ou _, puis lettres, chiffres, _ (accents permis). */
export const NAME_RE = /^[A-Za-z_À-ÿ][\wÀ-ÿ]*$/;

/** Retire un commentaire (`;` ou `//`) qui n'est pas entre guillemets. */
function stripComment(s: string): string {
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === ';' || (c === '/' && s[i + 1] === '/'))) return s.slice(0, i);
  }
  return s;
}

/**
 * Découpe une ligne en mots ; les guillemets gardent les espaces (`""` = Entrée, `\"` = guillemet).
 * `clé="texte avec espaces"` donne un seul mot `clé=texte avec espaces`. `quoted[i]` : le mot i
 * commençait par un guillemet (texte, jamais une valeur nommée).
 */
export function tokenize(s: string): { tokens: string[]; quoted: boolean[]; error?: string } {
  const tokens: string[] = [];
  const quoted: boolean[] = [];
  let i = 0;
  /** Texte entre guillemets à partir de s[i] = '"' : contenu et position après le guillemet fermant. */
  // `path` : valeur nommée (chemin Windows) — `\"` suivi d'un espace ou de la fin ferme les guillemets
  const readQuoted = (from: number, path = false): { out: string; next: number } | null => {
    let j = from + 1;
    let out = '';
    while (j < s.length && s[j] !== '"') {
      if (s[j] === '\\' && s[j + 1] === '"' && !(path && (j + 2 >= s.length || /\s/.test(s[j + 2]!)))) {
        out += '"';
        j += 2;
      } else out += s[j++];
    }
    return j >= s.length ? null : { out, next: j + 1 };
  };
  while (i < s.length) {
    const c = s[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '"') {
      const q = readQuoted(i);
      if (!q) return { tokens, quoted, error: 'Guillemet non refermé.' };
      tokens.push(q.out);
      quoted.push(true);
      i = q.next;
      continue;
    }
    let j = i;
    let word = '';
    while (j < s.length && !/\s/.test(s[j]!)) {
      // clé="valeur" : guillemets juste après le signe égal d'une valeur nommée
      if (s[j] === '"' && word.endsWith('=') && FIELD_RE.test(word)) {
        const q = readQuoted(j, true);
        if (!q) return { tokens, quoted, error: 'Guillemet non refermé.' };
        word += q.out;
        j = q.next;
        continue;
      }
      word += s[j++];
    }
    tokens.push(word);
    quoted.push(false);
    i = j;
  }
  return { tokens, quoted };
}

/** Nombre maximal de lignes produites par les boucles (garde-fou). */
export const MAX_EXPANDED_LINES = 20000;

interface RawLine {
  line: number;
  text: string;
}

const KW = (t: string) => t.split(/\s+/)[0]!.toUpperCase();
const BLOCK_END = ['FIN', 'FINPOUR', 'FINSI', 'FINREPETER'];

/**
 * Développe les calculs et les boucles : SOIT/VAR, POUR … FIN, REPETER … FIN, SI … SINON … FIN
 * et les `{expression}` ; renvoie les lignes de commandes à exécuter (numéros d'origine).
 */
export function expandScript(raw: RawLine[], errors: ScriptParseError[], vars: Vars = {}): RawLine[] {
  const out: RawLine[] = [];
  /** Fin du bloc commençant à `i` : index du FIN correspondant et du SINON éventuel. */
  const blockEnd = (i: number): { end: number; els: number } => {
    let depth = 0, els = -1;
    for (let j = i + 1; j < raw.length; j++) {
      const k = KW(raw[j]!.text);
      if (k === 'POUR' || k === 'REPETER' || k === 'SI') depth++;
      else if (BLOCK_END.includes(k)) {
        if (depth === 0) return { end: j, els };
        depth--;
      } else if (k === 'SINON' && depth === 0) els = j;
    }
    return { end: -1, els };
  };
  let stop = false;
  const run = (from: number, to: number): void => {
    for (let i = from; i < to && !stop; i++) {
      const { line, text } = raw[i]!;
      const k = KW(text);
      try {
        if (k === 'SOIT' || k === 'VAR') {
          const m = /^\S+\s+([A-Za-z_À-ÿ][\wÀ-ÿ]*)\s*=\s*(.+)$/.exec(text);
          if (!m) throw new Error(`Écrivez « ${k} nom = valeur ».`);
          vars[m[1]!] = evalExpr(m[2]!, vars);
          continue;
        }
        if (k === 'POUR' || k === 'REPETER' || k === 'SI') {
          const { end, els } = blockEnd(i);
          if (end < 0) {
            stop = true;
            throw new Error(`${k} sans FIN.`);
          }
          if (k === 'SI') {
            const ok = evalExpr(text.slice(2).trim(), vars) !== 0;
            if (ok) run(i + 1, els >= 0 ? els : end);
            else if (els >= 0) run(els + 1, end);
          } else if (k === 'REPETER') {
            const n = Math.round(evalExpr(text.slice(7).trim(), vars));
            if (n < 0 || n > MAX_EXPANDED_LINES) throw new Error(`Nombre de répétitions incorrect : ${n}.`);
            const saved = vars.REP;
            for (let r = 1; r <= n && !stop; r++) {
              vars.REP = r;
              run(i + 1, end);
            }
            if (saved === undefined) delete vars.REP;
            else vars.REP = saved;
          } else {
            const m = /^POUR\s+([A-Za-z_À-ÿ][\wÀ-ÿ]*)\s+DE\s+(.+?)\s+(?:A|À|JUSQUA)\s+(.+?)(?:\s+PAS\s+(.+))?$/i.exec(text);
            if (!m) throw new Error('Écrivez « POUR i DE début A fin » (ou « … PAS pas »).');
            const a = evalExpr(m[2]!, vars), b = evalExpr(m[3]!, vars);
            const step = m[4] ? evalExpr(m[4], vars) : a <= b ? 1 : -1;
            if (step === 0 || (b - a) / step < -1e-9) throw new Error('Pas de boucle incorrect (nul ou dans le mauvais sens).');
            const count = Math.floor((b - a) / step + 1e-9) + 1;
            if (count > MAX_EXPANDED_LINES) throw new Error(`Boucle trop longue (${count} tours).`);
            for (let c = 0; c < count && !stop; c++) {
              vars[m[1]!] = a + c * step;
              run(i + 1, end);
            }
          }
          i = end;
          continue;
        }
        if (BLOCK_END.includes(k) || k === 'SINON') throw new Error(`${k} sans POUR, REPETER ni SI.`);
        out.push({ line, text: text.includes('{') ? substitute(text, vars) : text });
        if (out.length > MAX_EXPANDED_LINES) {
          stop = true;
          throw new Error(`Plus de ${MAX_EXPANDED_LINES} lignes produites par les boucles : script arrêté.`);
        }
      } catch (e) {
        errors.push({ line, text, message: e instanceof Error ? e.message : String(e) });
        if (k === 'POUR' || k === 'REPETER' || k === 'SI') {
          const { end } = blockEnd(i);
          if (end < 0) return;
          i = end;
        }
      }
    }
  };
  run(0, raw.length);
  return out;
}

export { fmtNum };

export function parseScript(source: string): ParsedScript {
  const rawLines = source.replace(/^﻿/, '').split(/\r?\n/);
  const lines: ScriptLine[] = [];
  const errors: ScriptParseError[] = [];
  const collected: RawLine[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const start = i + 1;
    let text = stripComment(rawLines[i]!).trim();
    // continuation « \ » en fin de ligne
    while (text.endsWith('\\') && i + 1 < rawLines.length) {
      text = `${text.slice(0, -1)} ${stripComment(rawLines[++i]!).trim()}`.trim();
    }
    if (text) collected.push({ line: start, text });
  }
  const hasLogic = collected.some((l) => l.text.includes('{') || ['SOIT', 'VAR', 'POUR', 'REPETER', 'SI', 'SINON', ...BLOCK_END].includes(KW(l.text)));
  const expanded = hasLogic ? expandScript(collected, errors) : collected;
  for (const { line: start, text: t0 } of expanded) {
    let text = t0;
    let name: string | undefined;

    const m = /^([^\s=]+)\s*=\s*(.*)$/.exec(text);
    if (m && !m[1]!.includes(',') && !m[1]!.startsWith('$')) {
      if (!NAME_RE.test(m[1]!)) {
        errors.push({ line: start, text, message: `Nom « ${m[1]} » incorrect : lettres, chiffres et _ seulement, sans espace.` });
        continue;
      }
      name = m[1]!;
      text = m[2]!.trim();
      if (!text) {
        errors.push({ line: start, text: t0, message: `Aucune commande après « ${name} = ».` });
        continue;
      }
    }
    const { tokens, quoted, error } = tokenize(text);
    if (error) {
      errors.push({ line: start, text, message: error });
      continue;
    }
    const [command, ...rest] = tokens;
    if (!command) continue;
    let fields: Record<string, string> | undefined;
    let fieldArgs: Record<number, string> | undefined;
    rest.forEach((tok, k) => {
      const f = quoted[k + 1] ? null : FIELD_RE.exec(tok);
      if (!f) return;
      (fields ??= {})[f[1]!] = f[2]!;
      (fieldArgs ??= {})[k] = f[1]!;
    });
    lines.push({ line: start, text, name, command, args: rest, ...(fields ? { fields, fieldArgs } : {}) });
  }
  return { lines, errors };
}
