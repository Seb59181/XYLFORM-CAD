/**
 * Présentations : mises en page d'impression. Une présentation est une feuille (A4 à A0,
 * paysage ou portrait) avec cadre et cartouche, portant une ou plusieurs fenêtres ; chaque
 * fenêtre montre le dessin à sa propre échelle, en plan (vue de dessus : objets 2D et solides)
 * ou en vue 3D projetée (face, côtés, dessus, isométrique) avec lignes cachées.
 *
 * Tout est calculé en millimètres papier et produit des éléments PDF : la même page sert à
 * l'aperçu (SVG), à l'impression et à l'export PDF, en respectant l'ordre de tracé.
 */
import type { Vec3 } from '../core/commands/types';
import type { DrawingDocument, Entity, LayoutViewport, PaperFormat, PrintLayout, UnderlayDef } from '../core/document/Document';
import { chainResolvers, expandFields, fieldKey, fieldResolver, hasFields, type FieldResolver } from '../core/fields';
import { attrDefs, underlayEntities } from '../core/entities/underlay';
import { entityBBox } from '../core/entities/geometry';
import type { HlrCurve } from '../kernel/protocol';
import { MM_PER_UNIT } from '../io/exporters/PrintPreparation';
import type { PdfItem, PdfPage } from '../io/pdf';
import { pdfTextWidth } from '../io/pdf';
import type { AppHost } from './AppHost';
import { pdfItems } from './commands/drawing';
import { computeView, paperShort, paperSize, VIEWS, type ViewGeometry, type ViewKind } from './drawing';
import { HlrCancelled } from './meshHlr';
import { drawingUnit } from './printCheck';

type P2 = [number, number];
type Solid3D = Extract<Entity, { type: '3DSOLID' }>;

export const LAYOUT_MARGIN = 10;
export const LAYOUT_TITLE_H = 30;
export const LAYOUT_TITLE_W = 180;

/** Échelles proposées (mm de papier pour mm réels : 1:50 → 50). */
export const LAYOUT_SCALES: { r: number; label: string }[] = [
  { r: 0.1, label: '10:1' },
  { r: 0.2, label: '5:1' },
  { r: 0.5, label: '2:1' },
  { r: 1, label: '1:1' },
  { r: 2, label: '1:2' },
  { r: 5, label: '1:5' },
  { r: 10, label: '1:10' },
  { r: 20, label: '1:20' },
  { r: 25, label: '1:25' },
  { r: 50, label: '1:50' },
  { r: 75, label: '1:75' },
  { r: 100, label: '1:100' },
  { r: 125, label: '1:125' },
  { r: 200, label: '1:200' },
  { r: 250, label: '1:250' },
  { r: 500, label: '1:500' },
  { r: 1000, label: '1:1000' },
  { r: 2000, label: '1:2000' },
  { r: 5000, label: '1:5000' },
];

export const VIEW_LABEL: Record<LayoutViewport['view'], string> = {
  plan: 'Plan (dessus)',
  front: 'Face',
  back: 'Arrière',
  left: 'Gauche',
  right: 'Droite',
  top: 'Dessus (3D)',
  bottom: 'Dessous',
  iso: 'Isométrique',
};

/** mm réels par unité du dessin ($INSUNITS). */
export function mmPerUnit(app: Pick<AppHost, 'sysvars'>): number {
  return MM_PER_UNIT[drawingUnit(app.sysvars.INSUNITS)] ?? 1;
}

/** Rapport papier (1:r) d'une échelle k (unités du dessin par mm papier). */
export const ratioOf = (k: number, mpu: number) => k * mpu;

export function ratioLabel(r: number): string {
  const s = LAYOUT_SCALES.find((x) => Math.abs(x.r - r) < 1e-9 * Math.max(1, r));
  if (s) return s.label;
  return r >= 1 ? `1:${+r.toFixed(2)}` : `${+(1 / r).toFixed(2)}:1`;
}

export function layoutScaleLabel(app: Pick<AppHost, 'sysvars'>, k: number): string {
  return ratioLabel(ratioOf(k, mmPerUnit(app)));
}

/** Zone utile de la feuille (mm) : dans le cadre, au-dessus du cartouche s'il y en a un. */
export function layoutArea(l: Pick<PrintLayout, 'format' | 'landscape' | 'frame'>): { x0: number; y0: number; x1: number; y1: number } {
  const [W, H] = paperSize(l.format, l.landscape);
  if (!l.frame) return { x0: LAYOUT_MARGIN, y0: LAYOUT_MARGIN, x1: W - LAYOUT_MARGIN, y1: H - LAYOUT_MARGIN };
  return { x0: LAYOUT_MARGIN + 6, y0: LAYOUT_MARGIN + LAYOUT_TITLE_H + 8, x1: W - LAYOUT_MARGIN - 6, y1: H - LAYOUT_MARGIN - 6 };
}

// ---------------------------------------------------------------------------------------------
// Contenu d'une fenêtre
// ---------------------------------------------------------------------------------------------

const dirOf = (v: LayoutViewport['view']) => VIEWS[(v === 'plan' ? 'top' : v) as ViewKind];
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });

/** Objets visibles dans une fenêtre (calques gelés dans la fenêtre exclus). */
export function viewportEntities(doc: DrawingDocument, vp: LayoutViewport): { flat: Entity[]; solids: Solid3D[] } {
  const off = new Set(vp.layersOff ?? []);
  const flat: Entity[] = [];
  const solids: Solid3D[] = [];
  for (const e of doc.all()) {
    if (!doc.isVisible(e) || off.has(e.layer)) continue;
    if (e.type === '3DSOLID') solids.push(e);
    else if (e.type !== 'UNDERLAY' && !(e.type === 'LINE' && e.guide)) flat.push(e);
  }
  return { flat, solids };
}

/** Emprise du contenu d'une fenêtre dans le repère de sa vue (pour le cadrage). */
export function contentExtent(doc: DrawingDocument, vp: LayoutViewport): { x0: number; y0: number; x1: number; y1: number } | null {
  const { flat, solids } = viewportEntities(doc, vp);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (u: number, v: number) => ((x0 = Math.min(x0, u)), (y0 = Math.min(y0, v)), (x1 = Math.max(x1, u)), (y1 = Math.max(y1, v)));
  const { dir, xDir } = dirOf(vp.view);
  const yDir = cross(dir, xDir);
  if (vp.view === 'plan')
    for (const e of flat) {
      const b = entityBBox(e);
      if (b) add(b.min.x, b.min.y), add(b.max.x, b.max.y);
    }
  if (vp.view !== 'plan' || vp.solids !== false)
    for (const s of solids) {
      const b = s.display.bbox;
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) add(dot({ x, y, z }, xDir), dot({ x, y, z }, yDir));
    }
  return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
}

/** Plus grande échelle normalisée pour que le contenu tienne dans la fenêtre (marge 4 %). */
export function fitScale(app: Pick<AppHost, 'sysvars'>, ext: { x0: number; y0: number; x1: number; y1: number }, w: number, h: number): number {
  const mpu = mmPerUnit(app);
  const cw = (ext.x1 - ext.x0) * mpu, ch = (ext.y1 - ext.y0) * mpu;
  for (const s of LAYOUT_SCALES) if (cw / s.r <= w * 0.96 && ch / s.r <= h * 0.96) return s.r / mpu;
  // plus petit que 1:5000 : échelle libre arrondie
  const r = Math.max(cw / (w * 0.96), ch / (h * 0.96));
  return Math.ceil(r / 100) * 100 / mpu;
}

/** Cadre la fenêtre sur tout son contenu (échelle normalisée et centre). */
export function fitViewport(app: AppHost, vp: LayoutViewport): LayoutViewport {
  const ext = contentExtent(app.doc, vp);
  if (!ext) return vp;
  return { ...vp, k: fitScale(app, ext, vp.w, vp.h), cx: (ext.x0 + ext.x1) / 2, cy: (ext.y0 + ext.y1) / 2 };
}

// --- projections des solides, gardées en mémoire tant que le modèle ne change pas -------------

const cache = new WeakMap<DrawingDocument, Map<string, ViewGeometry>>();

function projectionKey(vp: LayoutViewport, solids: Solid3D[]): string {
  return `${vp.view}|${vp.view === 'plan' ? 'v' : vp.hidden ? 'h' : 'v'}|${solids.map((s) => `${s.handle}:${s.shapeId}:${s.display.positions.length}`).join(',')}`;
}

function needsProjection(vp: LayoutViewport, solids: Solid3D[]): boolean {
  return solids.length > 0 && (vp.view !== 'plan' || vp.solids !== false);
}

/** Projection déjà calculée pour cette fenêtre (sinon null). */
export function cachedProjection(doc: DrawingDocument, vp: LayoutViewport): ViewGeometry | null | undefined {
  const { solids } = viewportEntities(doc, vp);
  if (!needsProjection(vp, solids)) return null;
  return cache.get(doc)?.get(projectionKey(vp, solids));
}

/**
 * Calcule les projections manquantes des fenêtres données (méthode rapide sur les gros
 * modèles), avec avancement et annulation.
 */
export async function ensureProjections(app: AppHost, vps: LayoutViewport[], opts: { signal?: AbortSignal; progress?: (f: number, msg?: string) => void } = {}): Promise<void> {
  const doc = app.doc;
  let map = cache.get(doc);
  if (!map) cache.set(doc, (map = new Map()));
  const todo = vps
    .map((vp) => ({ vp, solids: viewportEntities(doc, vp).solids }))
    .filter(({ vp, solids }) => needsProjection(vp, solids) && !map!.has(projectionKey(vp, solids)));
  // une seule projection par vue identique
  const unique = [...new Map(todo.map((t) => [projectionKey(t.vp, t.solids), t])).values()];
  for (const [i, { vp, solids }] of unique.entries()) {
    if (opts.signal?.aborted) throw new HlrCancelled();
    const { dir, xDir } = dirOf(vp.view);
    const msg = `Présentation : vue ${VIEW_LABEL[vp.view].toLowerCase()} (${i + 1}/${unique.length})…`;
    opts.progress?.(i / unique.length, msg);
    const g = await computeView(
      app,
      solids.map((s) => s.handle),
      dir,
      xDir,
      { hidden: vp.view !== 'plan' && vp.view !== 'iso' && !!vp.hidden, smooth: false, axes: false, ext: 0, signal: opts.signal, progress: (f) => opts.progress?.((i + f) / unique.length) },
    );
    map.set(projectionKey(vp, solids), g);
  }
  // nettoyage : projections d'un modèle qui a changé
  if (map.size > 40) for (const k of [...map.keys()].slice(0, map.size - 40)) map.delete(k);
  opts.progress?.(1);
}

/** Fenêtres dont la projection reste à calculer. */
export function missingProjections(app: AppHost, layout: PrintLayout): LayoutViewport[] {
  return layout.viewports.filter((vp) => cachedProjection(app.doc, vp) === undefined);
}

// ---------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------

const BLACK = '#000000';

function curvePts(c: HlrCurve): P2[] {
  if (c.k === 'line') return [c.a, c.b];
  if (c.k === 'poly') return c.pts;
  let a1 = c.a1;
  if (c.full) a1 = c.a0 + 2 * Math.PI;
  else while (a1 <= c.a0 + 1e-12) a1 += 2 * Math.PI;
  const n = Math.max(8, Math.ceil(((a1 - c.a0) / (2 * Math.PI)) * 64));
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = c.a0 + ((a1 - c.a0) * i) / n;
    return [c.c[0] + c.r * Math.cos(a), c.c[1] + c.r * Math.sin(a)] as P2;
  });
}

/** Noir et blanc : traits et textes noirs, remplissages en gris selon leur clarté. */
function toMono(it: PdfItem): PdfItem {
  if (it.kind === 'text') return { ...it, color: BLACK };
  if (it.kind === 'clip') return { ...it, items: it.items.map(toMono) };
  const out = { ...it };
  if (out.stroke !== undefined) out.stroke = BLACK;
  if (out.fill !== undefined) {
    const v = parseInt((out.fill.replace('#', '') + '000000').slice(0, 6), 16);
    const lum = (0.299 * ((v >> 16) & 255) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) / 255;
    const g = Math.round(255 * (0.55 + 0.4 * lum));
    out.fill = `#${g.toString(16).padStart(2, '0').repeat(3)}`;
  }
  return out;
}

/** Éléments d'une fenêtre (découpés à son rectangle), en mm papier. */
export function viewportItems(app: AppHost, layout: PrintLayout, vp: LayoutViewport, opts: { editor?: boolean } = {}): PdfItem[] {
  const { flat } = viewportEntities(app.doc, vp);
  const k = Math.max(vp.k, 1e-12);
  const pcx = vp.x + vp.w / 2, pcy = vp.y + vp.h / 2;
  const toPaper = (u: number, v: number): P2 => [pcx + (u - vp.cx) / k, pcy + (v - vp.cy) / k];
  const inner: PdfItem[] = [];
  const proj = cachedProjection(app.doc, vp);
  const mono = layout.mono;
  if (proj) {
    // solides projetés : sous les objets 2D en plan, seuls en vue 3D
    const push = (cs: HlrCurve[], width: number, dash?: number[]) => {
      for (const c of cs) inner.push({ kind: 'path', pts: curvePts(c).map(([u, v]) => toPaper(u, v)), stroke: BLACK, width, dash });
    };
    push(proj.hidden, 0.18, [2, 1]);
    push(proj.visible, vp.view === 'plan' ? 0.25 : 0.35);
  }
  if (vp.view === 'plan' && flat.length) {
    // objets 2D : seuls ceux qui touchent la fenêtre (gros plans)
    const x0 = vp.cx - (vp.w / 2) * k, x1 = vp.cx + (vp.w / 2) * k, y0 = vp.cy - (vp.h / 2) * k, y1 = vp.cy + (vp.h / 2) * k;
    const shown = flat.filter((e) => {
      const b = entityBBox(e);
      return !b || (b.max.x >= x0 && b.min.x <= x1 && b.max.y >= y0 && b.min.y <= y1);
    });
    const o = { x: vp.cx - pcx * k, y: vp.cy - pcy * k, z: 0 };
    const items = pdfItems(app, shown, o, k, false);
    inner.push(...(mono ? items.map(toMono) : items));
  }
  const rect: [number, number, number, number] = [vp.x, vp.y, vp.x + vp.w, vp.y + vp.h];
  const out: PdfItem[] = [{ kind: 'clip', rect, items: inner }];
  if (vp.border || opts.editor) out.push({ kind: 'path', pts: [[rect[0], rect[1]], [rect[2], rect[1]], [rect[2], rect[3]], [rect[0], rect[3]]], closed: true, stroke: opts.editor && !vp.border ? '#7a8699' : BLACK, width: opts.editor && !vp.border ? 0.12 : 0.25, dash: opts.editor && !vp.border ? [1.5, 1] : undefined });
  if (vp.title !== null) {
    const t = `${vp.title || VIEW_LABEL[vp.view]} — ${layoutScaleLabel(app, vp.k)}`;
    out.push({ kind: 'text', x: vp.x, y: vp.y - 5, size: 3.2, text: t, color: BLACK });
    out.push({ kind: 'path', pts: [[vp.x, vp.y - 6], [vp.x + Math.min(vp.w, pdfTextWidth(t, 3.2) + 1), vp.y - 6]], stroke: BLACK, width: 0.25 });
  }
  return out;
}

/** Champs d'une feuille : ceux de la présentation, puis les propriétés du dessin. */
export function layoutResolver(app: AppHost, l: PrintLayout, pageNo = '1/1'): FieldResolver {
  const doc = fieldResolver(app.doc.props, app.doc.fileName);
  const own: FieldResolver = (key) => {
    const k = fieldKey(key);
    const custom = Object.entries(l.fields ?? {}).find(([t]) => fieldKey(t) === k);
    if (custom && custom[1] !== '') return custom[1];
    switch (k) {
      case 'TITRE':
        return l.title || undefined;
      case 'PROJET':
        return l.project || undefined;
      case 'AUTEUR':
        return l.author || undefined;
      case 'DATE':
        return l.date || undefined;
      case 'FEUILLE':
        return l.sheetNo || pageNo.split('/')[0];
      case 'NBFEUILLES':
        return pageNo.split('/')[1] ?? String(app.doc.layouts.length || 1);
      case 'ECHELLE': {
        const scales = [...new Set(l.viewports.map((v) => layoutScaleLabel(app, v.k)))];
        return scales.length ? scales.join(', ') : '—';
      }
      case 'FORMAT':
        return paperShort(l.format);
      case 'PRESENTATION':
        return l.name;
    }
    return undefined;
  };
  return chainResolvers(own, doc);
}

/** Cartouche choisi (bloc du dessin) s'il existe encore. */
export function titleBlockDef(app: AppHost, l: PrintLayout): UnderlayDef | undefined {
  const def = l.titleBlock ? app.doc.underlays[l.titleBlock] : undefined;
  return def && def.kind === 'block' && def.entities ? def : undefined;
}

/** Objets du cartouche-bloc d'une feuille, en mm papier, attributs et champs remplis. */
export function titleBlockEntities(app: AppHost, l: PrintLayout, def: UnderlayDef, pageNo = '1/1'): Entity[] {
  const [W] = paperSize(l.format, l.landscape);
  const resolve = layoutResolver(app, l, pageNo);
  const attrs: Record<string, string> = {};
  for (const a of attrDefs(def)) {
    if (a.constant) continue;
    const own = l.fields?.[a.tag];
    if (own !== undefined && own !== '') attrs[a.tag] = own;
    else {
      const v = resolve(a.tag);
      if (v !== undefined && v !== '') attrs[a.tag] = v;
    }
  }
  const ins = { type: 'UNDERLAY', handle: 'CARTOUCHE', layer: '0', ref: def.id, position: { x: W - LAYOUT_MARGIN, y: LAYOUT_MARGIN, z: 0 }, scale: 1, rotation: 0, bounds: def.bounds, attrs } as Extract<Entity, { type: 'UNDERLAY' }>;
  return underlayEntities(ins, def).map((e) => (e.type === 'TEXT' && hasFields(e.text) ? { ...e, text: expandFields(e.text, resolve) } : e));
}

/**
 * Fenêtres remontées au-dessus du cartouche-bloc (avec 6 mm pour leur titre) quand elles le
 * chevauchent ; la présentation est rendue telle quelle sinon.
 */
export function clearTitleBlock(app: AppHost, l: PrintLayout): PrintLayout {
  const def = titleBlockDef(app, l);
  if (!def || !l.frame) return l;
  const [W] = paperSize(l.format, l.landscape);
  const left = W - LAYOUT_MARGIN + def.bounds.min.x, top = LAYOUT_MARGIN + def.bounds.max.y + 8;
  let changed = false;
  const viewports = l.viewports.map((v) => {
    if (v.y >= top || v.x + v.w <= left) return v;
    const y1 = v.y + v.h;
    if (y1 - top < 20) return v;
    changed = true;
    return { ...v, y: top, h: y1 - top };
  });
  return changed ? { ...l, viewports } : l;
}

/** Cadre et cartouche de la feuille. */
export function frameItems(app: AppHost, l: PrintLayout, pageNo: string): PdfItem[] {
  const [W, H] = paperSize(l.format, l.landscape);
  const M = LAYOUT_MARGIN;
  const items: PdfItem[] = [];
  const rect = (x0: number, y0: number, x1: number, y1: number, width = 0.5): PdfItem => ({ kind: 'path', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], closed: true, stroke: BLACK, width });
  const line = (x0: number, y0: number, x1: number, y1: number, width = 0.25): PdfItem => ({ kind: 'path', pts: [[x0, y0], [x1, y1]], stroke: BLACK, width });
  const text = (x: number, y: number, size: number, t: string, align: 'left' | 'center' | 'right' = 'left'): PdfItem => ({ kind: 'text', x, y, size, text: t, align, color: BLACK });
  if (!l.frame) return items;
  items.push(rect(M, M, W - M, H - M, 0.7));
  // repères de centrage
  items.push(line(W / 2, 0, W / 2, M, 0.5), line(W / 2, H - M, W / 2, H, 0.5), line(0, H / 2, M, H / 2, 0.5), line(W - M, H / 2, W, H / 2, 0.5));
  // cartouche du dessin (bloc à attributs et champs)
  const def = titleBlockDef(app, l);
  if (def) {
    items.push(...pdfItems(app, titleBlockEntities(app, l, def, pageNo), { x: 0, y: 0, z: 0 }, 1, l.mono));
    return items;
  }
  // cartouche standard : titre / projet / dessiné par, date, échelle, format, feuille
  const f = layoutResolver(app, l, pageNo);
  const tw = Math.min(LAYOUT_TITLE_W, W - 2 * M);
  const x0 = W - M - tw, y0 = M, x1 = W - M, y1 = M + LAYOUT_TITLE_H;
  const c1 = x0 + tw * 0.6, c2 = x0 + tw * 0.8;
  items.push(rect(x0, y0, x1, y1, 0.5));
  items.push(line(x0, y0 + 10, x1, y0 + 10), line(c1, y0, c1, y1), line(c2, y0, c2, y0 + 10), line(c1, y0 + 20, x1, y0 + 20));
  const fit = (t: string, size: number, room: number) => {
    let s = size;
    while (s > 1.6 && pdfTextWidth(t, s) > room) s -= 0.2;
    return s;
  };
  const title = f('TITRE') || 'Sans titre';
  const project = f('PROJET');
  const scale = f('ECHELLE') ?? '—';
  items.push(text(x0 + 2, y1 - 3.2, 1.8, 'Titre'));
  items.push(text(x0 + 3, y0 + 13.5, fit(title, 5, c1 - x0 - 6), title));
  if (project) items.push(text(x0 + 3, y1 - 7.5, fit(project, 2.6, c1 - x0 - 6), project));
  items.push(text(x0 + 2, y0 + 3.5, 2.4, `Dessiné par : ${f('AUTEUR') || '—'}`));
  items.push(text(c1 + 2, y1 - 3.2, 1.8, 'Échelle'));
  items.push(text(c1 + 2, y1 - 8, fit(scale, 3, x1 - c1 - 4), scale));
  items.push(text(c1 + 2, y0 + 13.5, 2.4, `Date : ${f('DATE')}`));
  items.push(text(c1 + 2, y0 + 3.5, 2.4, `Format ${f('FORMAT')}`));
  const ind = f('INDICE');
  items.push(text(c2 + 2, y0 + 3.5, 2.4, `Feuille ${f('FEUILLE')}${ind ? ` — Ind. ${ind}` : ''}`));
  items.push(text(x1 - 2, y1 + 1.5, 1.8, 'Xylform CAD', 'right'));
  return items;
}

/** Page complète d'une présentation (les projections doivent être calculées). */
export function layoutPage(app: AppHost, l: PrintLayout, opts: { editor?: boolean; pageNo?: string } = {}): PdfPage {
  const [w, h] = paperSize(l.format, l.landscape);
  const items: PdfItem[] = [];
  for (const vp of l.viewports) items.push(...viewportItems(app, l, vp, opts));
  items.push(...frameItems(app, l, opts.pageNo ?? '1/1'));
  return { w, h, items };
}

/** Pages de plusieurs présentations, projections calculées au besoin. */
export async function layoutPages(app: AppHost, layouts: PrintLayout[], opts: { signal?: AbortSignal; progress?: (f: number, msg?: string) => void } = {}): Promise<PdfPage[]> {
  await ensureProjections(
    app,
    layouts.flatMap((l) => l.viewports),
    opts,
  );
  return layouts.map((l, i) => layoutPage(app, l, { pageNo: `${i + 1}/${layouts.length}` }));
}

// ---------------------------------------------------------------------------------------------
// Création
// ---------------------------------------------------------------------------------------------

let vpCounter = 0;
export const newViewportId = () => `V${Date.now().toString(36)}${(vpCounter++).toString(36)}`;

/** Fenêtre neuve sur un rectangle de la feuille, cadrée sur tout le contenu de la vue. */
export function newViewport(app: AppHost, rect: { x: number; y: number; w: number; h: number }, view: LayoutViewport['view'] = 'plan'): LayoutViewport {
  const vp: LayoutViewport = { id: newViewportId(), ...rect, view, k: 1, cx: 0, cy: 0, hidden: view !== 'plan' && view !== 'iso', solids: true };
  return fitViewport(app, vp);
}

/** Présentation neuve : une fenêtre en plan sur toute la zone utile, ou plusieurs vues 3D. */
export function newLayout(app: AppHost, opts: { format?: PaperFormat; landscape?: boolean; views?: LayoutViewport['view'][]; title?: string } = {}): PrintLayout {
  const id = app.doc.nextLayoutId();
  const l: PrintLayout = {
    id,
    name: `Présentation ${id.slice(1)}`,
    format: opts.format ?? 'A3',
    landscape: opts.landscape ?? true,
    frame: true,
    title: opts.title ?? app.doc.fileName.replace(/\.[^.]+$/, ''),
    date: new Date().toLocaleDateString('fr-FR'),
    mono: true,
    viewports: [],
  };
  const a = layoutArea(l);
  const views = opts.views?.length ? opts.views : ['plan' as const];
  // grille : 1 vue = toute la zone, 2 = côte à côte, 3-4 = 2 × 2
  const cols = views.length === 1 ? 1 : 2, rows = Math.ceil(views.length / cols);
  const gap = 12;
  const cw = (a.x1 - a.x0 - gap * (cols - 1)) / cols, ch = (a.y1 - a.y0 - gap * (rows - 1)) / rows;
  views.forEach((v, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    l.viewports.push(newViewport(app, { x: a.x0 + c * (cw + gap), y: a.y1 - (r + 1) * ch - r * gap + 6, w: cw, h: ch - 6 }, v));
  });
  // vues projetées (face, côtés, dessus) à la même échelle, la plus petite qui convient à toutes
  const ortho = l.viewports.filter((v) => v.view !== 'plan' && v.view !== 'iso');
  if (ortho.length > 1) {
    const k = Math.max(...ortho.map((v) => v.k));
    for (const v of ortho) v.k = k;
  }
  return l;
}

// ---------------------------------------------------------------------------------------------
// Aperçu SVG et impression
// ---------------------------------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f3 = (v: number) => (Math.round(v * 1000) / 1000).toString();

/**
 * Page en SVG (unités = mm, y vers le bas) : traits de même style regroupés en un seul chemin
 * dans l'ordre de tracé, textes en Helvetica / Arial.
 */
export function pageSvg(page: PdfPage, opts: { background?: string } = {}): string {
  const { w, h } = page;
  const parts: string[] = [];
  let clipN = 0;
  const Y = (y: number) => h - y;
  const emit = (items: PdfItem[]) => {
    let cur: { key: string; d: string[]; attrs: string } | null = null;
    const flush = () => {
      if (cur && cur.d.length) parts.push(`<path d="${cur.d.join('')}" ${cur.attrs}/>`);
      cur = null;
    };
    for (const it of items) {
      if (it.kind === 'clip') {
        flush();
        const [x0, y0, x1, y1] = it.rect;
        const id = `c${clipN++}`;
        parts.push(`<clipPath id="${id}"><rect x="${f3(x0)}" y="${f3(Y(y1))}" width="${f3(x1 - x0)}" height="${f3(y1 - y0)}"/></clipPath><g clip-path="url(#${id})">`);
        emit(it.items);
        parts.push('</g>');
        continue;
      }
      if (it.kind === 'text') {
        flush();
        const anchor = it.align === 'center' ? 'middle' : it.align === 'right' ? 'end' : 'start';
        const deg = (-(it.angle ?? 0) * 180) / Math.PI;
        const wf = it.widthFactor ?? 1;
        parts.push(
          `<text transform="translate(${f3(it.x)} ${f3(Y(it.y))})${deg ? ` rotate(${f3(deg)})` : ''}${wf !== 1 ? ` scale(${f3(wf)} 1)` : ''}" font-size="${f3(it.size)}" text-anchor="${anchor}" fill="${it.color ?? '#000'}">${esc(it.text)}</text>`,
        );
        continue;
      }
      if (it.pts.length < 2) continue;
      const fill = it.fill !== undefined ? it.fill : 'none';
      const stroke = it.stroke !== undefined ? it.stroke : 'none';
      const attrs = `fill="${fill}"${it.fill !== undefined ? ' fill-rule="evenodd"' : ''} stroke="${stroke}"${it.stroke !== undefined ? ` stroke-width="${f3(Math.max(it.width ?? 0.25, 0.05))}"` : ''}${it.dash?.length ? ` stroke-dasharray="${it.dash.map((x) => f3(Math.max(Math.abs(x), 0.05))).join(' ')}"` : ''}`;
      // les remplissages restent séparés (chacun couvre ce qui est dessous)
      const key = it.fill !== undefined ? `f${parts.length}` : attrs;
      const d = it.pts.map(([x, y], i) => `${i ? 'L' : 'M'}${f3(x)} ${f3(Y(y))}`).join('') + (it.closed || it.fill !== undefined ? 'Z' : '');
      if (!cur || cur.key !== key) {
        flush();
        cur = { key, d: [], attrs };
      }
      cur.d.push(d);
    }
    flush();
  };
  emit(page.items);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${f3(w)}mm" height="${f3(h)}mm" viewBox="0 0 ${f3(w)} ${f3(h)}" font-family="Helvetica, Arial, sans-serif" stroke-linecap="round" stroke-linejoin="round"><rect width="${f3(w)}" height="${f3(h)}" fill="${opts.background ?? '#ffffff'}"/>${parts.join('')}</svg>`;
}

/** Imprime des pages (boîte d'impression du système) par un cadre caché. */
export function printPages(pages: PdfPage[], title: string): void {
  if (!pages.length) return;
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(iframe);
  const w = pages[0]!.w, h = pages[0]!.h;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:${f3(w)}mm ${f3(h)}mm;margin:0}html,body{margin:0;padding:0}svg{display:block;page-break-after:always;break-after:page}</style></head><body>${pages.map((p) => pageSvg(p)).join('')}</body></html>`;
  const doc = iframe.contentDocument!;
  doc.open();
  doc.write(html);
  doc.close();
  const go = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => iframe.remove(), 60000);
    }
  };
  window.setTimeout(go, 250);
}

export { HlrCancelled };
