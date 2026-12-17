/**
 * Mises en page d'impression (Gestionnaire de mise en page) : papier, orientation, zone imprimée,
 * échelle ou ajustement au papier, centrage, épaisseurs de ligne. Une mise en page transforme la
 * page d'une présentation (feuille en mm) en page imprimée sur le papier choisi : c'est la même
 * transformation pour le PDF et pour l'imprimante.
 */
import { DEFAULT_PAGE_SETUP, type PageSetup, type PaperFormat, type PrintLayout } from '../core/document/Document';
import { PAPER, paperLabel } from './drawing';
import type { PdfItem, PdfPage } from '../io/pdf';

/** Épaisseur des traits quand les épaisseurs de ligne ne sont pas imprimées (mm). */
export const THIN_LINE = 0.18;
export const MM_PER_INCH = 25.4;

/** Réglages complets d'une présentation (valeurs par défaut pour ceux qui manquent). */
export function pageSetupOf(l: Pick<PrintLayout, 'setup'>): PageSetup {
  return { ...DEFAULT_PAGE_SETUP, ...(l.setup ?? {}) };
}

/** Réglages nettoyés (valeurs hors domaine ramenées aux valeurs par défaut). */
export function sanitizePageSetup(p: Partial<PageSetup> | undefined | null): PageSetup {
  const d = DEFAULT_PAGE_SETUP;
  const s = p ?? {};
  const num = (v: unknown, def: number) => (typeof v === 'number' && Number.isFinite(v) ? v : def);
  return {
    ...(typeof s.name === 'string' && s.name.trim() ? { name: s.name.trim() } : {}),
    device: s.device === 'printer' ? 'printer' : 'pdf',
    paper: s.paper && (s.paper === 'sheet' || s.paper in PAPER) ? s.paper : d.paper,
    orientation: s.orientation === 'portrait' || s.orientation === 'landscape' ? s.orientation : 'sheet',
    units: s.units === 'in' ? 'in' : 'mm',
    area: s.area === 'extents' ? 'extents' : 'layout',
    fit: !!s.fit,
    scale: num(s.scale, 1) > 0 ? num(s.scale, 1) : 1,
    center: s.center !== false,
    ...(num(s.offsetX, 0) ? { offsetX: num(s.offsetX, 0) } : {}),
    ...(num(s.offsetY, 0) ? { offsetY: num(s.offsetY, 0) } : {}),
    lineweights: s.lineweights !== false,
    ...(s.scaleLineweights ? { scaleLineweights: true } : {}),
  };
}

/** Format et taille (mm, largeur × hauteur) du papier d'impression. */
export function setupPaper(l: Pick<PrintLayout, 'format' | 'landscape' | 'setup'>): { format: PaperFormat; landscape: boolean; w: number; h: number } {
  const s = pageSetupOf(l);
  const format = s.paper === 'sheet' ? l.format : s.paper;
  const landscape = s.orientation === 'sheet' ? l.landscape : s.orientation === 'landscape';
  const [a, b] = PAPER[format];
  const long = Math.max(a, b), short = Math.min(a, b);
  return landscape ? { format, landscape, w: long, h: short } : { format, landscape, w: short, h: long };
}

/** Libellé du papier : « A4 (297 × 210) paysage » ou en pouces. */
export function setupPaperLabel(l: Pick<PrintLayout, 'format' | 'landscape' | 'setup'>): string {
  const p = setupPaper(l);
  return `${paperLabel(p.format).replace(/\s*\(.*\)$/, '')} — ${dimLabel(p.w, p.h, pageSetupOf(l).units)} ${p.landscape ? 'paysage' : 'portrait'}`;
}

/** « 297,0 × 210,0 mm » ou « 11,69 × 8,27 in ». */
export function dimLabel(w: number, h: number, units: PageSetup['units']): string {
  const f = (v: number) => (units === 'in' ? (v / MM_PER_INCH).toFixed(2) : v.toFixed(1)).replace('.', ',');
  return `${f(w)} × ${f(h)} ${units === 'in' ? 'in' : 'mm'}`;
}

type Box = { x0: number; y0: number; x1: number; y1: number };

/** Étendue des éléments d'une page (les fenêtres comptent pour leur rectangle). */
export function itemsBounds(items: PdfItem[]): Box | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  };
  for (const it of items) {
    if (it.kind === 'path') for (const [x, y] of it.pts) add(x, y);
    else if (it.kind === 'image') {
      add(it.x, it.y);
      add(it.x + it.w, it.y + it.h);
    } else if (it.kind === 'clip') {
      if (!it.items.length) continue;
      add(it.rect[0], it.rect[1]);
      add(it.rect[2], it.rect[3]);
    } else {
      // texte : boîte approchée (hauteur, largeur ≈ 0,6 × hauteur par caractère)
      const w = it.size * 0.6 * it.text.length * (it.widthFactor ?? 1);
      const dx = it.align === 'right' ? -w : it.align === 'center' ? -w / 2 : 0;
      add(it.x + dx, it.y);
      add(it.x + dx + w, it.y + it.size);
    }
  }
  return x0 <= x1 && y0 <= y1 ? { x0, y0, x1, y1 } : null;
}

/** Placement de la zone imprimée sur le papier : échelle et décalage (papier = feuille × s + d). */
export interface PlotPlacement {
  paper: { format: PaperFormat; landscape: boolean; w: number; h: number };
  area: Box;
  s: number;
  dx: number;
  dy: number;
  /** La zone dépasse du papier (une partie ne sera pas imprimée). */
  clipped: boolean;
}

export function plotPlacement(l: Pick<PrintLayout, 'format' | 'landscape' | 'setup'>, page: PdfPage): PlotPlacement {
  const s = pageSetupOf(l);
  const paper = setupPaper(l);
  const area = (s.area === 'extents' && itemsBounds(page.items)) || { x0: 0, y0: 0, x1: page.w, y1: page.h };
  const aw = Math.max(area.x1 - area.x0, 1e-9), ah = Math.max(area.y1 - area.y0, 1e-9);
  const k = s.fit ? Math.min(paper.w / aw, paper.h / ah) : s.scale;
  let dx: number, dy: number;
  if (s.center) {
    dx = (paper.w - aw * k) / 2 - area.x0 * k;
    dy = (paper.h - ah * k) / 2 - area.y0 * k;
  } else {
    dx = (s.offsetX ?? 0) - area.x0 * k;
    dy = (s.offsetY ?? 0) - area.y0 * k;
  }
  const e = 1e-6;
  const clipped = area.x0 * k + dx < -e || area.y0 * k + dy < -e || area.x1 * k + dx > paper.w + e || area.y1 * k + dy > paper.h + e;
  return { paper, area, s: k, dx, dy, clipped };
}

/** Mise en page sans effet (feuille imprimée telle quelle, épaisseurs comprises) ? */
function isIdentity(l: Pick<PrintLayout, 'format' | 'landscape' | 'setup'>, p: PlotPlacement, page: PdfPage): boolean {
  const s = pageSetupOf(l);
  return s.lineweights && Math.abs(p.s - 1) < 1e-9 && Math.abs(p.dx) < 1e-9 && Math.abs(p.dy) < 1e-9 && Math.abs(p.paper.w - page.w) < 1e-6 && Math.abs(p.paper.h - page.h) < 1e-6;
}

/** Page imprimée : la page de la présentation placée sur le papier de sa mise en page. */
export function applyPageSetup(l: Pick<PrintLayout, 'format' | 'landscape' | 'setup'>, page: PdfPage): PdfPage {
  const p = plotPlacement(l, page);
  if (isIdentity(l, p, page)) return page;
  const s = pageSetupOf(l);
  const k = p.s;
  const X = (x: number) => x * k + p.dx;
  const Y = (y: number) => y * k + p.dy;
  const width = (w: number | undefined) => (!s.lineweights ? THIN_LINE : s.scaleLineweights ? (w ?? 0.25) * k : w);
  const map = (items: PdfItem[]): PdfItem[] =>
    items.map((it): PdfItem => {
      if (it.kind === 'path') {
        const w = width(it.width);
        return { ...it, pts: it.pts.map(([x, y]) => [X(x), Y(y)] as [number, number]), ...(w !== undefined ? { width: w } : {}), ...(it.dash ? { dash: it.dash.map((d) => d * k) } : {}) };
      }
      if (it.kind === 'text') return { ...it, x: X(it.x), y: Y(it.y), size: it.size * k };
      if (it.kind === 'image') return { ...it, x: X(it.x), y: Y(it.y), w: it.w * k, h: it.h * k };
      return { ...it, rect: [X(it.rect[0]), Y(it.rect[1]), X(it.rect[2]), Y(it.rect[3])], items: map(it.items) };
    });
  return { w: p.paper.w, h: p.paper.h, items: map(page.items) };
}

/** Échelle d'impression en texte : « 100 % », « 1:2 (50 %) », « ajustée (70,7 %) ». */
export function plotScaleLabel(p: PlotPlacement, fit: boolean): string {
  const pc = `${(p.s * 100).toFixed(p.s * 100 >= 10 ? 1 : 2).replace('.', ',').replace(/,0$/, '')} %`;
  return fit ? `ajustée au papier (${pc})` : pc;
}

/** Nom libre pour une nouvelle mise en page nommée (« Mise en page 1 »…). */
export function freeSetupName(list: Pick<PageSetup, 'name'>[], base = 'Mise en page'): string {
  for (let i = 1; ; i++) {
    const n = `${base} ${i}`;
    if (!list.some((p) => p.name === n)) return n;
  }
}
