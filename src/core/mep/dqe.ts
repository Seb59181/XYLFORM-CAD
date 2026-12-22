/**
 * Devis quantitatif estimatif (DQE) : les lignes du métré (lot, désignation, quantité, unité)
 * numérotées par lot, multipliées par un bordereau de prix unitaires, avec sous-totaux par lot,
 * total HT, TVA et TTC. Sortie en tableau (dessin, CSV) ou en classeur .xlsx à formules.
 */
import type { XlsxCell, XlsxSheet } from '../../io/xlsx';

export interface DqeLine {
  /** N° (1.1, 1.2…). */
  no: string;
  lot: string;
  designation: string;
  unit: string;
  qty: number;
  /** Prix unitaire HT (0 = à chiffrer). */
  price: number;
}

export interface Dqe {
  lots: { name: string; lines: DqeLine[]; total: number }[];
  totalHT: number;
  vat: number;
  totalVAT: number;
  totalTTC: number;
}

/** Nombre écrit à la française (« 5,8 », « 1 250,5 »). */
export const parseFr = (s: string) => Number(String(s).replace(/\s/g, '').replace(',', '.')) || 0;

const round2 = (x: number) => Math.round(x * 100) / 100;

/** DQE à partir des lignes du métré (en-tête compris) et du bordereau de prix (désignation → prix HT). */
export function buildDqe(takeoffRows: string[][], prices: Record<string, number>, vatRate = 0.2): Dqe {
  const lots: Dqe['lots'] = [];
  for (const r of takeoffRows.slice(1)) {
    const [lot = 'Divers', designation = '', q = '0', unit = ''] = r;
    let L = lots.find((x) => x.name === lot);
    if (!L) lots.push((L = { name: lot, lines: [], total: 0 }));
    const qty = parseFr(q);
    const price = prices[designation] ?? 0;
    L.lines.push({ no: `${lots.indexOf(L) + 1}.${L.lines.length + 1}`, lot, designation, unit, qty, price });
  }
  for (const L of lots) L.total = round2(L.lines.reduce((s, l) => s + l.qty * l.price, 0));
  const totalHT = round2(lots.reduce((s, l) => s + l.total, 0));
  const totalVAT = round2(totalHT * vatRate);
  return { lots, totalHT, vat: vatRate, totalVAT, totalTTC: round2(totalHT + totalVAT) };
}

const money = (x: number) => (x ? x.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
const qtyFr = (x: number) => String(Math.round(x * 100) / 100).replace('.', ',');

/** Tableau texte du DQE (dessin, CSV). */
export function dqeRows(d: Dqe): string[][] {
  const rows = [['N°', 'Désignation', 'U', 'Quantité', 'PU HT (€)', 'Total HT (€)']];
  d.lots.forEach((L, i) => {
    rows.push([String(i + 1), L.name.toUpperCase(), '', '', '', '']);
    for (const l of L.lines) rows.push([l.no, l.designation, l.unit, qtyFr(l.qty), money(l.price), money(round2(l.qty * l.price))]);
    rows.push(['', `Sous-total ${L.name}`, '', '', '', money(L.total)]);
  });
  rows.push(['', 'Total HT', '', '', '', money(d.totalHT)]);
  rows.push(['', `TVA ${qtyFr(d.vat * 100)} %`, '', '', '', money(d.totalVAT)]);
  rows.push(['', 'Total TTC', '', '', '', money(d.totalTTC)]);
  return rows;
}

/**
 * Feuille de tableur du DQE : quantités et prix modifiables, totaux en formules (le tableur
 * recalcule tout quand on saisit un prix).
 */
export function dqeSheet(d: Dqe, title: string): XlsxSheet {
  const rows: (XlsxCell | string | number | null)[][] = [];
  rows.push([{ v: title, style: 'title' }]);
  rows.push([]);
  rows.push(['N°', 'Désignation', 'U', 'Quantité', 'PU HT', 'Total HT'].map((v) => ({ v, style: 'bold' as const })));
  const subtotalCells: string[] = [];
  d.lots.forEach((L, i) => {
    rows.push([{ v: String(i + 1), style: 'bold' }, { v: L.name.toUpperCase(), style: 'bold' }]);
    const first = rows.length + 1;
    for (const l of L.lines) {
      const r = rows.length + 1;
      rows.push([l.no, l.designation, l.unit, { v: round2(l.qty), style: 'number' }, { v: l.price, style: 'money' }, { f: `D${r}*E${r}`, v: round2(l.qty * l.price), style: 'money' }]);
    }
    const last = rows.length;
    const r = rows.length + 1;
    rows.push([null, { v: `Sous-total ${L.name}`, style: 'bold' }, null, null, null, { f: last >= first ? `SUM(F${first}:F${last})` : '0', v: L.total, style: 'boldMoney' }]);
    subtotalCells.push(`F${r}`);
    rows.push([]);
  });
  const rHT = rows.length + 1;
  rows.push([null, { v: 'Total HT', style: 'bold' }, null, null, null, { f: subtotalCells.length ? subtotalCells.join('+') : '0', v: d.totalHT, style: 'boldMoney' }]);
  const rRate = rows.length + 1;
  rows.push([null, 'Taux de TVA', null, null, { v: d.vat, style: 'percent' }, null]);
  const rVat = rows.length + 1;
  rows.push([null, { v: 'TVA', style: 'bold' }, null, null, null, { f: `F${rHT}*E${rRate}`, v: d.totalVAT, style: 'boldMoney' }]);
  rows.push([null, { v: 'Total TTC', style: 'bold' }, null, null, null, { f: `F${rHT}+F${rVat}`, v: d.totalTTC, style: 'boldMoney' }]);
  return { name: 'DQE', rows, widths: [7, 60, 6, 11, 13, 15], freeze: 3 };
}

/** Feuille du métré brut (lot, désignation, quantité, unité). */
export function takeoffSheet(rows: string[][]): XlsxSheet {
  return {
    name: 'Métré',
    rows: rows.map((r, i) => (i === 0 ? r.map((v) => ({ v, style: 'bold' as const })) : [r[0] ?? '', r[1] ?? '', { v: parseFr(r[2] ?? '0'), style: 'number' }, r[3] ?? ''])),
    widths: [22, 60, 11, 7],
    freeze: 1,
  };
}
