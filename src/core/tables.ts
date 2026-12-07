/**
 * Tableaux (TABLEAU) : une grille de cellules dessinée en lignes et textes, gardée dans un
 * groupe nommé qui mémorise les données pour la modifier (MODIFTABLEAU) ou l'exporter en CSV.
 * Formules simples : « =SOMME » (ou =SUM) additionne les nombres au-dessus dans la colonne,
 * « =NB » les compte, « =MOYENNE » en fait la moyenne.
 */
import type { Vec3 } from './commands/types';
import type { NewEntity } from './document/Document';

export interface TableData {
  /** Cellules, ligne par ligne (la première est l'en-tête si `header`). */
  cells: string[][];
  colWidths: number[];
  /** Hauteur de ligne (mm du dessin). */
  rowHeight: number;
  textHeight: number;
  /** Titre fusionné sur toute la largeur, au-dessus. */
  title?: string;
  header: boolean;
  /** Alignement par colonne (défaut : nombres à droite, texte à gauche). */
  align?: ('left' | 'center' | 'right')[];
}

export interface TableRef {
  data: TableData;
  /** Coin haut gauche. */
  origin: Vec3;
}

/** Nombre écrit à la française ou non (« 1 250,5 » ou « 1250.5 »), sinon null. */
export function parseNum(s: string): number | null {
  const t = s.replace(/[\s  ]/g, '').replace(',', '.');
  if (!/^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(t)) return null;
  return Number(t);
}

const fmtNum = (v: number) => (Math.round(v * 1000) / 1000).toString().replace('.', ',');

/** Valeur affichée d'une cellule (formules calculées). */
export function cellValue(d: TableData, r: number, c: number): string {
  const raw = d.cells[r]?.[c] ?? '';
  const m = /^=\s*(SOMME|SUM|NB|COUNT|MOYENNE|AVERAGE)\s*(\(\s*\))?$/i.exec(raw.trim());
  if (!m) return raw;
  const nums: number[] = [];
  for (let i = d.header ? 1 : 0; i < r; i++) {
    const v = parseNum(cellValue(d, i, c));
    if (v !== null) nums.push(v);
  }
  const f = m[1]!.toUpperCase();
  if (f === 'NB' || f === 'COUNT') return String(nums.length);
  const sum = nums.reduce((a, b) => a + b, 0);
  return fmtNum(f === 'SOMME' || f === 'SUM' ? sum : nums.length ? sum / nums.length : 0);
}

/** Tableau vide de `rows` × `cols`. */
export function emptyTable(rows: number, cols: number, textHeight = 2.5, colWidth = 30): TableData {
  return { cells: Array.from({ length: rows }, () => Array.from({ length: cols }, () => '')), colWidths: Array(cols).fill(colWidth), rowHeight: textHeight * 2.4, textHeight, header: true };
}

/** Largeurs de colonnes adaptées au texte (0,8 × hauteur par caractère, + marges). */
export function fitColumns(d: TableData, min = 0): number[] {
  return d.colWidths.map((w, c) => {
    let n = 0;
    for (let r = 0; r < d.cells.length; r++) n = Math.max(n, cellValue(d, r, c).length);
    return Math.max(min || 0, Math.ceil((n * 0.8 * d.textHeight + 2 * d.textHeight) / d.textHeight) * d.textHeight, d.textHeight * 4);
  });
}

/** Lignes et textes du tableau, coin haut gauche en `o`. */
export function tableEntities(d: TableData, o: Vec3, layer?: string): NewEntity[] {
  const out: NewEntity[] = [];
  const W = d.colWidths.reduce((a, b) => a + b, 0);
  const h = d.rowHeight;
  const P = (x: number, y: number): Vec3 => ({ x: o.x + x, y: o.y - y, z: o.z });
  const L = (a: Vec3, b: Vec3) => out.push({ type: 'LINE', start: a, end: b, ...(layer ? { layer } : {}) } as NewEntity);
  const T = (p: Vec3, text: string, align: 'left' | 'center' | 'right', bold = false) => {
    if (text) out.push({ type: 'TEXT', position: p, height: d.textHeight, text, rotation: 0, align, valign: 'middle', ...(bold ? { bold: true } : {}), ...(layer ? { layer } : {}) } as NewEntity);
  };
  let y = 0;
  const nRows = d.cells.length + (d.title ? 1 : 0);
  const H = nRows * h;
  // cadre
  L(P(0, 0), P(W, 0));
  L(P(W, 0), P(W, H));
  L(P(W, H), P(0, H));
  L(P(0, H), P(0, 0));
  if (d.title) {
    T(P(W / 2, h / 2), d.title, 'center', true);
    y = h;
    L(P(0, y), P(W, y));
  }
  // séparateurs de colonnes (sous le titre)
  let x = 0;
  for (let c = 0; c < d.colWidths.length - 1; c++) {
    x += d.colWidths[c]!;
    L(P(x, y), P(x, H));
  }
  const pad = d.textHeight * 0.6;
  for (let r = 0; r < d.cells.length; r++) {
    if (r > 0) L(P(0, y), P(W, y));
    let cx = 0;
    for (let c = 0; c < d.colWidths.length; c++) {
      const w = d.colWidths[c]!;
      const v = cellValue(d, r, c);
      const head = d.header && r === 0;
      const al = head ? 'center' : (d.align?.[c] ?? (parseNum(v) !== null ? 'right' : 'left'));
      const tx = al === 'left' ? cx + pad : al === 'right' ? cx + w - pad : cx + w / 2;
      T(P(tx, y + h / 2), v, al, head);
      cx += w;
    }
    y += h;
  }
  return out;
}

/** Cellule (ligne, colonne) sous un point, ou null. La ligne de titre vaut -1. */
export function cellAt(t: TableRef, p: Vec3): { row: number; col: number } | null {
  const dx = p.x - t.origin.x, dy = t.origin.y - p.y;
  const W = t.data.colWidths.reduce((a, b) => a + b, 0);
  if (dx < 0 || dx > W || dy < 0) return null;
  let row = Math.floor(dy / t.data.rowHeight) - (t.data.title ? 1 : 0);
  if (row >= t.data.cells.length) return null;
  let col = 0, x = 0;
  while (col < t.data.colWidths.length - 1 && dx > x + t.data.colWidths[col]!) x += t.data.colWidths[col++]!;
  return { row, col };
}

/** Lecture d'un CSV (« ; », « , » ou tabulation, guillemets). */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, '');
  const first = s.split(/\r?\n/, 1)[0] ?? '';
  const sep = (first.match(/;/g)?.length ?? 0) >= (first.match(/,/g)?.length ?? 0) ? (first.includes('\t') && !first.includes(';') ? '\t' : ';') : ',';
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (q) {
      if (ch === '"' && s[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) row.push(cell), (cell = '');
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell), rows.push(row), (row = []), (cell = '');
    } else cell += ch;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  const n = Math.max(0, ...rows.map((r) => r.length));
  return rows.filter((r) => r.some((c) => c.trim())).map((r) => [...r, ...Array(n - r.length).fill('')]);
}

/** Tableau → CSV (« ; », valeurs calculées). */
export function tableToCsv(d: TableData): string {
  const cell = (v: string) => (/[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = d.cells.map((r, i) => r.map((_, c) => cell(cellValue(d, i, c))).join(';'));
  return '﻿' + (d.title ? [cell(d.title), ...rows] : rows).join('\r\n') + '\r\n';
}
