/**
 * Mise en page de documents techniques en PDF (notes de calcul) : pages A4, en-tête (titre,
 * projet, date), pied de page numéroté, titres, paragraphes justifiés à la ligne, tableaux sur
 * plusieurs pages (en-tête répété, colonnes ajustées) et schémas vectoriels (éléments en mm).
 */
import { pdfTextWidth, writePdf, type PdfItem, type PdfPage } from './pdf';

export type ReportBlock =
  | { kind: 'h1' | 'h2'; text: string }
  | { kind: 'p'; text: string }
  | { kind: 'table'; rows: string[][]; title?: string; align?: ('left' | 'right' | 'center')[] }
  /** Schéma : éléments en mm, origine en bas à gauche du cadre `w` × `h` ; réduit pour tenir sur la largeur. */
  | { kind: 'figure'; items: PdfItem[]; w: number; h: number; caption?: string }
  | { kind: 'break' };

export interface ReportInfo {
  title: string;
  project?: string;
  author?: string;
  date?: string;
}

const W = 210, H = 297, ML = 18, MR = 18, MT = 22, MB = 18;
const BLACK = '#000000', GREY = '#666666', LIGHT = '#e6e6e6';

/** Caractères hors du jeu de la police PDF remplacés par un équivalent lisible. */
export function pdfSafe(s: string): string {
  return s
    .replace(/Φ/g, 'P')
    .replace(/[θϑ]/g, 't')
    .replace(/Δ/g, 'd')
    .replace(/[Σ∑]/g, 'S')
    .replace(/ζ/g, 'z')
    .replace(/η/g, 'n')
    .replace(/ρ/g, 'r')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/[→⇒]/g, '->')
    .replace(/⚠/g, '!')
    .replace(/[“”]/g, '"')
    .replace(/[^\u0000-\u00ff€‚„…‰Œ‘’•–—™œŸ⌀]/g, '?');
}

/** Coupe un texte en lignes de largeur `width` (mm) à la taille `size`. */
export function wrapText(text: string, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const t = line ? `${line} ${word}` : word;
      if (pdfTextWidth(t, size) <= width || !line) line = t;
      else (out.push(line), (line = word));
    }
    out.push(line);
  }
  return out;
}

/** Document PDF multipage à partir de blocs. */
export function buildReport(info: ReportInfo, blocks: ReportBlock[]): PdfPage[] {
  const pages: PdfPage[] = [];
  let items: PdfItem[] = [];
  let y = 0;
  const text = (x: number, yy: number, size: number, t: string, opts: { align?: 'left' | 'center' | 'right'; color?: string } = {}) => items.push({ kind: 'text', x, y: yy, size, text: pdfSafe(t), align: opts.align ?? 'left', color: opts.color ?? BLACK });
  const line = (x0: number, y0: number, x1: number, y1: number, width = 0.2, stroke = BLACK) => items.push({ kind: 'path', pts: [[x0, y0], [x1, y1]], stroke, width });
  const newPage = () => {
    items = [];
    pages.push({ w: W, h: H, items });
    y = H - MT;
  };
  const need = (h: number) => {
    if (y - h < MB + 4) newPage();
  };
  newPage();
  const content = W - ML - MR;
  for (const b of blocks) {
    if (b.kind === 'break') {
      newPage();
      continue;
    }
    if (b.kind === 'h1' || b.kind === 'h2') {
      const size = b.kind === 'h1' ? 5.2 : 3.8;
      need(size * 3);
      y -= b.kind === 'h1' ? 4 : 2.5;
      text(ML, y - size, size, b.text);
      y -= size + 1.5;
      if (b.kind === 'h1') line(ML, y, W - MR, y, 0.35);
      y -= 2.5;
      continue;
    }
    if (b.kind === 'p') {
      const size = 3;
      for (const l of wrapText(pdfSafe(b.text), size, content)) {
        need(size * 1.5);
        text(ML, y - size, size, l);
        y -= size * 1.45;
      }
      y -= 1.5;
      continue;
    }
    if (b.kind === 'figure') {
      const k = Math.min(1, content / b.w, (H - MT - MB - 20) / b.h);
      const fh = b.h * k;
      need(fh + 8);
      const ox = ML + (content - b.w * k) / 2, oy = y - fh;
      const tr = (it: PdfItem): PdfItem => {
        if (it.kind === 'path') return { ...it, pts: it.pts.map(([px, py]) => [ox + px * k, oy + py * k] as [number, number]), ...(it.width ? { width: it.width * Math.max(k, 0.5) } : {}) };
        if (it.kind === 'text') return { ...it, x: ox + it.x * k, y: oy + it.y * k, size: Math.max(1.6, it.size * k), text: pdfSafe(it.text) };
        if (it.kind === 'image') return { ...it, x: ox + it.x * k, y: oy + it.y * k, w: it.w * k, h: it.h * k };
        return { ...it, rect: [ox + it.rect[0] * k, oy + it.rect[1] * k, ox + it.rect[2] * k, oy + it.rect[3] * k], items: it.items.map(tr) };
      };
      items.push(...b.items.map(tr));
      y = oy - 2;
      if (b.caption) {
        text(W / 2, y - 3, 2.6, b.caption, { align: 'center', color: GREY });
        y -= 5;
      }
      y -= 2;
      continue;
    }
    if (b.kind !== 'table') continue;
    const rows = b.rows.map((r) => r.map((c) => pdfSafe(c ?? '')));
    if (!rows.length) continue;
    const nCol = Math.max(...rows.map((r) => r.length));
    let size = 2.6;
    const natural = (s: number) => Array.from({ length: nCol }, (_, c) => Math.max(8, ...rows.map((r) => pdfTextWidth(r[c] ?? '', s) + 3)));
    let widths = natural(size);
    while (widths.reduce((a, x) => a + x, 0) > content && size > 1.8) widths = natural((size -= 0.1));
    let total = widths.reduce((a, x) => a + x, 0);
    if (total > content) {
      // la colonne la plus large (désignation) absorbe le manque ; ses textes sont coupés à la ligne
      const wide = widths.indexOf(Math.max(...widths));
      widths[wide] = Math.max(20, widths[wide]! - (total - content));
      total = widths.reduce((a, x) => a + x, 0);
    }
    const rowH = size * 1.9;
    const isNum = (s: string) => /^-?[\d\s]+([.,]\d+)?\s*(%|€)?$/.test(s.trim()) && s.trim() !== '';
    const drawRow = (r: string[], head: boolean) => {
      const wrapped = r.map((c, i) => wrapText(c, size, widths[i]! - 2));
      const lines = Math.max(1, ...wrapped.map((w) => w.length));
      const h = rowH + (lines - 1) * size * 1.25;
      need(h);
      if (head) items.push({ kind: 'path', pts: [[ML, y], [ML + total, y], [ML + total, y - h], [ML, y - h]], closed: true, fill: LIGHT });
      let x = ML;
      for (let c = 0; c < nCol; c++) {
        const w = widths[c]!;
        const al = head ? 'center' : (b.align?.[c] ?? (isNum(r[c] ?? '') ? 'right' : 'left'));
        wrapped[c]!.forEach((t, k) => text(al === 'left' ? x + 1 : al === 'right' ? x + w - 1 : x + w / 2, y - rowH / 2 - size * 0.35 - k * size * 1.25, size, t, { align: al }));
        line(x, y, x, y - h, 0.15);
        x += w;
      }
      line(ML + total, y, ML + total, y - h, 0.15);
      line(ML, y, ML + total, y, 0.15);
      y -= h;
      line(ML, y, ML + total, y, 0.15);
    };
    if (b.title) {
      need(rowH * 3);
      text(ML, y - 3, 3.2, b.title);
      y -= 5.5;
    }
    need(rowH * 2);
    drawRow(rows[0]!, true);
    for (let i = 1; i < rows.length; i++) {
      if (y - rowH < MB + 4) {
        newPage();
        drawRow(rows[0]!, true);
      }
      drawRow(rows[i]!, false);
    }
    y -= 4;
  }
  // en-têtes et pieds de page
  pages.forEach((pg, i) => {
    const it = pg.items;
    it.push({ kind: 'text', x: ML, y: H - 12, size: 3.2, text: pdfSafe(info.title), align: 'left', color: BLACK });
    if (info.project) it.push({ kind: 'text', x: W - MR, y: H - 12, size: 2.6, text: pdfSafe(info.project), align: 'right', color: GREY });
    it.push({ kind: 'path', pts: [[ML, H - 14.5], [W - MR, H - 14.5]], stroke: BLACK, width: 0.3 });
    it.push({ kind: 'path', pts: [[ML, MB - 4], [W - MR, MB - 4]], stroke: GREY, width: 0.15 });
    it.push({ kind: 'text', x: ML, y: MB - 8, size: 2.3, text: pdfSafe(`${info.author ? info.author + ' — ' : ''}${info.date ?? ''}`), align: 'left', color: GREY });
    it.push({ kind: 'text', x: W / 2, y: MB - 8, size: 2.3, text: 'Xylform CAD', align: 'center', color: GREY });
    it.push({ kind: 'text', x: W - MR, y: MB - 8, size: 2.3, text: `Page ${i + 1} / ${pages.length}`, align: 'right', color: GREY });
  });
  return pages;
}

/** Octets PDF du document. */
export const reportPdf = (info: ReportInfo, blocks: ReportBlock[]): Uint8Array => writePdf(buildReport(info, blocks), pdfSafe(info.title));
