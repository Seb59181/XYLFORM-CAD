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
import type { DrawingDocument, Entity, LayoutViewport, PaperFormat, PrintLayout, SheetImage, UnderlayDef } from '../core/document/Document';
import { chainResolvers, expandFields, fieldKey, fieldResolver, hasFields, type FieldResolver } from '../core/fields';
import { attrDefs, underlayEntities } from '../core/entities/underlay';
import { findPlotStyle, type PlotStyle } from '../core/plotStyles';
import { curvePoints, entityBBox } from '../core/entities/geometry';
import type { HlrCurve } from '../kernel/protocol';
import { MM_PER_UNIT } from '../io/exporters/PrintPreparation';
import type { PdfItem, PdfPage } from '../io/pdf';
import { pdfTextWidth } from '../io/pdf';
import type { AppHost } from './AppHost';
import { pdfItems } from './commands/drawing';
import { rescaleAnnotative } from '../core/annotative';
import { withAnnotationScale } from '../core/entities/geometry';
import { computeView, paperShort, paperSize, VIEWS, type ViewGeometry, type ViewKind } from './drawing';
import { HlrCancelled } from './meshHlr';
import { drawingUnit } from './printCheck';
import { applyPageSetup } from './pageSetup';
import { prepareImages } from './imageDecode';
import { moveSheetObject, sheetEntities, TITLE_PREFIX } from './sheetObjects';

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
  custom: 'Vue de l’écran',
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

/** Direction (vers l'observateur) et axe horizontal d'une fenêtre. */
export function dirOf(vp: Pick<LayoutViewport, 'view' | 'dir' | 'xDir'>): { dir: Vec3; xDir: Vec3 } {
  if (vp.view === 'custom' && vp.dir && vp.xDir) return { dir: vp.dir, xDir: vp.xDir };
  return VIEWS[(vp.view === 'plan' || vp.view === 'custom' ? 'top' : vp.view) as ViewKind];
}

/** Lignes cachées calculées pour cette fenêtre (jamais en plan ni en isométrique). */
const wantsHidden = (vp: LayoutViewport) => vp.view !== 'plan' && vp.view !== 'iso' && !!vp.hidden;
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

/** Objets 2D tracés en vue 3D : courbes projetées sur le plan de la vue (textes et cotes exclus). */
const PROJECTED = new Set<Entity['type']>(['LINE', 'CIRCLE', 'ARC', 'POLYLINE', 'ELLIPSE', 'SPLINE', 'HELIX']);

/**
 * Objets 2D d'une fenêtre en vue 3D (isométrique, façade, vue de l'écran), projetés en
 * polylignes dans le repère de la vue (u, v) : ils gardent calque, couleur et type de ligne.
 */
export function projectedFlat(flat: Entity[], vp: Pick<LayoutViewport, 'view' | 'dir' | 'xDir'>): Entity[] {
  const { dir, xDir } = dirOf(vp);
  const yDir = cross(dir, xDir);
  const out: Entity[] = [];
  for (const e of flat) {
    if (!PROJECTED.has(e.type)) continue;
    for (const pts of curvePoints(e)) {
      if (pts.length < 2) continue;
      const { type: _t, handle, ...style } = e as Entity & Record<string, unknown>;
      const keep = Object.fromEntries(Object.entries(style).filter(([k]) => ['layer', 'color', 'linetype', 'linetypeScale', 'lineweight', 'order'].includes(k)));
      out.push({ ...keep, type: 'POLYLINE', handle, points: pts.map((p) => ({ x: dot(p, xDir), y: dot(p, yDir), z: 0 })), closed: false } as unknown as Entity);
    }
  }
  return out;
}

/** Emprise du contenu d'une fenêtre dans le repère de sa vue (pour le cadrage). */
export function contentExtent(doc: DrawingDocument, vp: LayoutViewport): { x0: number; y0: number; x1: number; y1: number } | null {
  const { flat, solids } = viewportEntities(doc, vp);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (u: number, v: number) => ((x0 = Math.min(x0, u)), (y0 = Math.min(y0, v)), (x1 = Math.max(x1, u)), (y1 = Math.max(y1, v)));
  const { dir, xDir } = dirOf(vp);
  const yDir = cross(dir, xDir);
  for (const e of vp.view === 'plan' ? flat : projectedFlat(flat, vp)) {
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
  const d = vp.view === 'custom' ? dirOf(vp) : null;
  const dk = d ? `${[d.dir.x, d.dir.y, d.dir.z, d.xDir.x, d.xDir.y, d.xDir.z].map((v) => v.toFixed(6)).join(',')}` : '';
  return `${vp.view}${dk}|${wantsHidden(vp) ? 'h' : 'v'}|${solids.map((s) => `${s.handle}:${s.shapeId}:${s.display.positions.length}`).join(',')}`;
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
    const { dir, xDir } = dirOf(vp);
    const msg = `Présentation : vue ${VIEW_LABEL[vp.view].toLowerCase()} (${i + 1}/${unique.length})…`;
    opts.progress?.(i / unique.length, msg);
    const g = await computeView(
      app,
      solids.map((s) => s.handle),
      dir,
      xDir,
      { hidden: wantsHidden(vp), smooth: false, axes: false, ext: 0, signal: opts.signal, progress: (f) => opts.progress?.((i + f) / unique.length) },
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

/** Éléments d'une fenêtre (découpés à son rectangle), en mm papier. */
export function viewportItems(app: AppHost, layout: PrintLayout, vp: LayoutViewport, opts: { editor?: boolean } = {}): PdfItem[] {
  const { flat } = viewportEntities(app.doc, vp);
  const k = Math.max(vp.k, 1e-12);
  const pcx = vp.x + vp.w / 2, pcy = vp.y + vp.h / 2;
  const toPaper = (u: number, v: number): P2 => [pcx + (u - vp.cx) / k, pcy + (v - vp.cy) / k];
  const inner: PdfItem[] = [];
  const proj = cachedProjection(app.doc, vp);
  if (proj) {
    // solides projetés : sous les objets 2D en plan, seuls en vue 3D
    const push = (cs: HlrCurve[], width: number, dash?: number[]) => {
      for (const c of cs) inner.push({ kind: 'path', pts: curvePts(c).map(([u, v]) => toPaper(u, v)), stroke: BLACK, width, dash });
    };
    push(proj.hidden, 0.18, [2, 1]);
    push(proj.visible, vp.view === 'plan' ? 0.25 : 0.35);
  }
  const flat2d = vp.view === 'plan' ? flat : projectedFlat(flat, vp);
  if (flat2d.length) {
    // objets 2D : seuls ceux qui touchent la fenêtre (gros plans)
    const x0 = vp.cx - (vp.w / 2) * k, x1 = vp.cx + (vp.w / 2) * k, y0 = vp.cy - (vp.h / 2) * k, y1 = vp.cy + (vp.h / 2) * k;
    const shown = flat2d.filter((e) => {
      const b = entityBBox(e);
      return !b || (b.max.x >= x0 && b.min.x <= x1 && b.max.y >= y0 && b.min.y <= y1);
    });
    const o = { x: vp.cx - pcx * k, y: vp.cy - pcy * k, z: 0 };
    // annotations à l'échelle de la fenêtre (textes et cotes annotatifs)
    const ak = k;
    const from = app.doc.sysvars.ANNOSCALE || 1;
    const scaled = shown.map((e) => rescaleAnnotative(e, from, ak));
    inner.push(...withAnnotationScale(ak, () => pdfItems(app, scaled, o, k, layoutPlotStyle(app, layout))));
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

/** Style de tracé d'une présentation (ancien réglage « noir et blanc » repris par défaut). */
export function layoutPlotStyle(app: AppHost, l: PrintLayout): PlotStyle {
  return findPlotStyle(app.doc.plotStyles, l.plotStyle ?? (l.mono ? 'Noir et blanc' : 'Couleurs'));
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
      case 'INDICE':
        return l.revisions?.length ? l.revisions[l.revisions.length - 1]!.index : undefined;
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
  if ((!def && !l.revisions?.length) || !l.frame) return l;
  const box = titleBox(app, l);
  const left = box.x0, top = box.y1 + revisionTableHeight(l) + 8;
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

/** Emprise du cartouche sur la feuille (mm papier) : bloc choisi ou cartouche standard. */
export function titleBox(app: AppHost, l: PrintLayout): { x0: number; y0: number; x1: number; y1: number } {
  const [W] = paperSize(l.format, l.landscape);
  const M = LAYOUT_MARGIN;
  const def = titleBlockDef(app, l);
  if (def) return { x0: W - M + def.bounds.min.x, y0: M, x1: W - M, y1: M + def.bounds.max.y };
  const tw = Math.min(LAYOUT_TITLE_W, W - 2 * M);
  return { x0: W - M - tw, y0: M, x1: W - M, y1: M + LAYOUT_TITLE_H };
}

/** Nombre de lignes d'indices affichées (les plus récentes) et hauteur d'une ligne (mm). */
export const REVISION_ROWS = 8;
export const REVISION_ROW_H = 5;

/** Hauteur du tableau des indices (en-tête compris), 0 sans indice. */
export const revisionTableHeight = (l: Pick<PrintLayout, 'revisions'>) => (l.revisions?.length ? (Math.min(REVISION_ROWS, l.revisions.length) + 1) * REVISION_ROW_H : 0);

/** Tableau des indices de révision, posé sur le cartouche : en-tête en bas, indice le plus récent en haut. */
export function revisionItems(app: AppHost, l: PrintLayout): PdfItem[] {
  const revs = (l.revisions ?? []).slice(-REVISION_ROWS);
  if (!revs.length || !l.frame) return [];
  const b = titleBox(app, l);
  const items: PdfItem[] = [];
  const x0 = b.x0, x1 = b.x1, w = x1 - x0;
  const cols = [x0, x0 + Math.min(12, w * 0.08), x0 + Math.min(34, w * 0.22), x1 - Math.min(26, w * 0.18), x1];
  const rh = REVISION_ROW_H;
  const H = (revs.length + 1) * rh;
  const y0 = b.y1, y1 = b.y1 + H;
  const stroke = (pts: [number, number][], width = 0.25, closed = false): PdfItem => ({ kind: 'path', pts, stroke: BLACK, width, closed });
  items.push(stroke([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], 0.5, true));
  for (let i = 1; i <= revs.length; i++) items.push(stroke([[x0, y0 + i * rh], [x1, y0 + i * rh]], i === 1 ? 0.35 : 0.18));
  for (const x of cols.slice(1, -1)) items.push(stroke([[x, y0], [x, y1]]));
  const fit = (t: string, size: number, room: number) => {
    let s = size;
    while (s > 1.4 && pdfTextWidth(t, s) > room) s -= 0.1;
    return s;
  };
  const row = (y: number, cells: string[], size: number) =>
    cells.forEach((t, i) => {
      const room = cols[i + 1]! - cols[i]! - 2;
      items.push({ kind: 'text', x: i === 2 ? cols[i]! + 1.2 : (cols[i]! + cols[i + 1]!) / 2, y: y + rh / 2 - size * 0.35, size: fit(t, size, room), text: t, align: i === 2 ? 'left' : 'center', color: BLACK });
    });
  row(y0, ['Ind.', 'Date', 'Modification', 'Par'], 2);
  revs.forEach((r, i) => row(y0 + (revs.length - i) * rh, [r.index, r.date, r.description, r.author ?? ''], 2.2));
  return items;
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
  // tableau des indices de révision, au-dessus du cartouche
  items.push(...revisionItems(app, l));
  // cartouche converti en objets de la feuille : tracé avec eux (layoutPage)
  if (l.titleOnSheet) return items;
  // cartouche du dessin (bloc à attributs et champs)
  const def = titleBlockDef(app, l);
  if (def) {
    items.push(...pdfItems(app, titleBlockEntities(app, l, def, pageNo), { x: 0, y: 0, z: 0 }, 1, layoutPlotStyle(app, l)));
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
  // images (logo…) : sous le cadre et le cartouche, dont les traits restent visibles par-dessus
  for (const im of l.images ?? []) items.push({ kind: 'image', src: im.src, x: im.x, y: im.y, w: im.w, h: im.h });
  items.push(...frameItems(app, l, opts.pageNo ?? '1/1'));
  // objets dessinés sur la feuille (et cartouche modifiable), par-dessus les vues
  const sheet = sheetEntities(app, l, opts.pageNo ?? '1/1');
  if (sheet.length) items.push(...pdfItems(app, sheet, { x: 0, y: 0, z: 0 }, 1, layoutPlotStyle(app, l)));
  return { w, h, items };
}

/** Pages de plusieurs présentations, projections calculées au besoin. */
export async function layoutPages(app: AppHost, layouts: PrintLayout[], opts: { signal?: AbortSignal; progress?: (f: number, msg?: string) => void } = {}): Promise<PdfPage[]> {
  await ensureProjections(
    app,
    layouts.flatMap((l) => l.viewports),
    opts,
  );
  await prepareImages(layouts.flatMap((l) => (l.images ?? []).map((im) => im.src)));
  // chaque feuille est placée sur le papier de sa mise en page (échelle, zone, centrage)
  return layouts.map((l, i) => applyPageSetup(l, layoutPage(app, l, { pageNo: `${i + 1}/${layouts.length}` })));
}


// ---------------------------------------------------------------------------------------------
// Images de la feuille (logo du cartouche) : placement et logo mémorisé sur ce poste
// ---------------------------------------------------------------------------------------------

const LOGO_KEY = 'xylform.layout.logo';
let imgCounter = 0;
export const newImageId = () => `I${Date.now().toString(36)}${(imgCounter++).toString(36)}`;

/**
 * Rectangle d'un logo : centré dans la case de gauche du cartouche (45 × 40 mm, marge de 3 mm,
 * proportions gardées), ou dans le coin bas gauche de la zone utile si la feuille n'a pas de cadre.
 */
export function logoSlot(l: Pick<PrintLayout, 'format' | 'landscape' | 'frame'>, ratio: number): { x: number; y: number; w: number; h: number } {
  const [W] = paperSize(l.format, l.landscape);
  const cellW = 45, cellH = 40, pad = 3;
  const boxW = cellW - 2 * pad, boxH = cellH - 2 * pad;
  const w = Math.min(boxW, boxH * ratio), h = w / ratio;
  const x0 = l.frame ? W - LAYOUT_MARGIN - LAYOUT_TITLE_W : LAYOUT_MARGIN;
  return { x: x0 + (cellW - w) / 2, y: LAYOUT_MARGIN + (cellH - h) / 2, w, h };
}

/** Logo mémorisé sur ce poste (repris par chaque nouvelle feuille), ou null. */
export function defaultLogo(): { src: string; ratio: number } | null {
  try {
    const v = JSON.parse(localStorage.getItem(LOGO_KEY) ?? 'null');
    return v && typeof v.src === 'string' && v.ratio > 0 ? v : null;
  } catch {
    return null;
  }
}
export function setDefaultLogo(logo: { src: string; ratio: number } | null): void {
  try {
    if (logo) localStorage.setItem(LOGO_KEY, JSON.stringify(logo));
    else localStorage.removeItem(LOGO_KEY);
  } catch {
    /* stockage plein ou refusé : le logo reste simplement sur la feuille */
  }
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
  const logo = typeof localStorage === 'undefined' ? null : defaultLogo();
  if (logo) l.images = [{ id: newImageId(), src: logo.src, ...logoSlot(l, logo.ratio) } as SheetImage];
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
// Création depuis une zone du dessin : vue de l'écran, fenêtre désignée ou tout le dessin
// ---------------------------------------------------------------------------------------------

/** Zone du dessin à mettre en page : direction de vue, centre et taille dans le repère de la vue. */
export interface LayoutRegion {
  view: LayoutViewport['view'];
  dir?: Vec3;
  xDir?: Vec3;
  cx: number;
  cy: number;
  /** Largeur et hauteur en unités du dessin (dans le repère de la vue). */
  w: number;
  h: number;
}

const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
};

/**
 * Direction de vue rangée sur une vue normalisée quand elle y correspond (dessus = plan) ;
 * sinon vue 'custom' (orbite libre).
 */
export function classifyView(dir: Vec3, xDir: Vec3): Pick<LayoutRegion, 'view' | 'dir' | 'xDir'> {
  for (const [k, v] of Object.entries(VIEWS) as [ViewKind, (typeof VIEWS)[ViewKind]][]) {
    if (dot(dir, v.dir) > 0.99995 && dot(xDir, v.xDir) > 0.99995) return { view: k === 'top' ? 'plan' : k };
  }
  return { view: 'custom', dir, xDir };
}

/** Repère (direction, axe horizontal) d'une caméra : position, cible et haut. */
export function cameraAxes(position: Vec3, target: Vec3, up: Vec3): { dir: Vec3; xDir: Vec3 } {
  const dir = norm({ x: position.x - target.x, y: position.y - target.y, z: position.z - target.z });
  let xDir = cross(up, dir);
  if (Math.hypot(xDir.x, xDir.y, xDir.z) < 1e-9) xDir = Math.abs(dir.z) > 0.9 ? { x: 1, y: 0, z: 0 } : cross({ x: 0, y: 0, z: 1 }, dir);
  return { dir, xDir: norm(xDir) };
}

/** Ce que montre l'écran (vue principale) : direction, centre et taille visibles. */
export function screenRegion(app: Pick<AppHost, 'viewport'>): LayoutRegion | null {
  const vpt = app.viewport;
  if (!vpt) return null;
  const s = vpt.getViewState();
  const { dir, xDir } = cameraAxes(s.position, s.target, s.up);
  const yDir = cross(dir, xDir);
  const el = vpt.container;
  const aspect = el && el.clientWidth > 0 && el.clientHeight > 0 ? el.clientWidth / el.clientHeight : 1.5;
  const h = 2 * s.halfHeight;
  return { ...classifyView(dir, xDir), cx: dot(s.target, xDir), cy: dot(s.target, yDir), w: h * aspect, h };
}

/** Rectangle désigné par deux coins (projetés dans le repère de la vue donnée). */
export function windowRegion(base: Pick<LayoutRegion, 'view' | 'dir' | 'xDir'>, a: Vec3, b: Vec3): LayoutRegion {
  const { dir, xDir } = dirOf(base);
  const yDir = cross(dir, xDir);
  const u0 = dot(a, xDir), u1 = dot(b, xDir), v0 = dot(a, yDir), v1 = dot(b, yDir);
  return { view: base.view, dir: base.dir, xDir: base.xDir, cx: (u0 + u1) / 2, cy: (v0 + v1) / 2, w: Math.abs(u1 - u0), h: Math.abs(v1 - v0) };
}

/** Tout le contenu visible d'une vue (étendue). */
export function extentRegion(doc: DrawingDocument, base: Pick<LayoutRegion, 'view' | 'dir' | 'xDir'>): LayoutRegion | null {
  const ext = contentExtent(doc, { id: '', x: 0, y: 0, w: 1, h: 1, k: 1, cx: 0, cy: 0, solids: true, ...base });
  if (!ext) return null;
  return { ...base, cx: (ext.x0 + ext.x1) / 2, cy: (ext.y0 + ext.y1) / 2, w: ext.x1 - ext.x0, h: ext.y1 - ext.y0 };
}

/** Formats essayés dans l'ordre en mode « format automatique ». */
export const AUTO_FORMATS: PaperFormat[] = ['A4', 'A3', 'A2', 'A1', 'A0', 'A0x2', 'A0x3'];

/** Zone d'une feuille où poser une fenêtre (6 mm sous la fenêtre pour son titre). */
function viewportArea(l: Pick<PrintLayout, 'format' | 'landscape' | 'frame'>, withTitle: boolean): { x0: number; y0: number; x1: number; y1: number } {
  const a = layoutArea(l);
  return withTitle ? { ...a, y0: a.y0 + 6 } : a;
}

export interface RegionLayoutOptions {
  /** Format, ou 'auto' : le plus petit format où la zone tient à l'échelle demandée. */
  format?: PaperFormat | 'auto';
  /** Orientation, ou 'auto' : celle de la zone. */
  landscape?: boolean | 'auto';
  /** Échelle 1:r (mm réels par mm papier), ou null : la plus grande échelle normalisée qui tient. */
  ratio?: number | null;
  /** 'page' : la fenêtre occupe toute la feuille ; 'content' : juste la zone demandée. */
  fill?: 'page' | 'content';
  title?: string;
  name?: string;
  frame?: boolean;
}

/**
 * Présentation d'une zone du dessin (vue de l'écran, fenêtre, étendue) sur une feuille, à une
 * échelle donnée ou ajustée à la page. `warning` : la zone ne tient pas, elle est rognée.
 */
export function layoutFromRegion(app: AppHost, region: LayoutRegion, opts: RegionLayoutOptions = {}): { layout: PrintLayout; warning?: string } {
  const mpu = mmPerUnit(app);
  const frame = opts.frame ?? true;
  const fill = opts.fill ?? 'page';
  const ratio = opts.ratio ?? null;
  const w = Math.max(region.w, 1e-9), h = Math.max(region.h, 1e-9);
  const orient = opts.landscape ?? 'auto';
  const landscape = orient === 'auto' ? w >= h : orient;
  const auto = (opts.format ?? 'auto') === 'auto';
  const formats: PaperFormat[] = auto ? (ratio === null ? ['A3'] : AUTO_FORMATS) : [opts.format as PaperFormat];
  const ext = { x0: region.cx - w / 2, x1: region.cx + w / 2, y0: region.cy - h / 2, y1: region.cy + h / 2 };
  let pick: { format: PaperFormat; k: number; a: ReturnType<typeof viewportArea> } | null = null;
  for (const format of formats) {
    const a = viewportArea({ format, landscape, frame }, true);
    const aw = a.x1 - a.x0, ah = a.y1 - a.y0;
    const k = ratio === null ? fitScale(app, ext, aw, ah) : ratio / mpu;
    pick = { format, k, a };
    if (w / k <= aw + 1e-6 && h / k <= ah + 1e-6) break;
  }
  const { format, k, a } = pick!;
  const aw = a.x1 - a.x0, ah = a.y1 - a.y0;
  const vw = fill === 'page' ? aw : Math.min(aw, Math.max(10, w / k)), vh = fill === 'page' ? ah : Math.min(ah, Math.max(10, h / k));
  const id = app.doc.nextLayoutId();
  const vp: LayoutViewport = {
    id: newViewportId(),
    x: a.x0 + (aw - vw) / 2,
    y: a.y0 + (ah - vh) / 2,
    w: vw,
    h: vh,
    view: region.view,
    ...(region.view === 'custom' ? { dir: region.dir, xDir: region.xDir } : {}),
    k,
    cx: region.cx,
    cy: region.cy,
    hidden: false,
    solids: true,
  };
  const layout: PrintLayout = {
    id,
    name: opts.name || `Présentation ${id.slice(1)}`,
    format,
    landscape,
    frame,
    title: opts.title ?? app.doc.fileName.replace(/\.[^.]+$/, ''),
    date: new Date().toLocaleDateString('fr-FR'),
    mono: true,
    viewports: [vp],
  };
  const cut = w / k > aw + 1e-6 || h / k > ah + 1e-6;
  const warning = cut
    ? `À l’échelle ${ratioLabel(ratioOf(k, mpu))}, la zone (${Math.round((w * mpu) / ratioOf(k, mpu))} × ${Math.round((h * mpu) / ratioOf(k, mpu))} mm de papier) dépasse la feuille ${paperShort(format)} : elle est rognée. Choisissez un format plus grand, « Automatique » ou une échelle plus petite.`
    : undefined;
  return { layout, warning };
}

/** Recadre une fenêtre existante sur une zone (direction, centre et échelle qui la fait tenir). */
export function frameRegion(app: AppHost, vp: LayoutViewport, region: LayoutRegion, ratio: number | null = null): LayoutViewport {
  const ext = { x0: region.cx - region.w / 2, x1: region.cx + region.w / 2, y0: region.cy - region.h / 2, y1: region.cy + region.h / 2 };
  const k = ratio === null ? fitScale(app, ext, vp.w, vp.h) : ratio / mmPerUnit(app);
  const { dir: _d, xDir: _x, ...rest } = vp;
  return { ...rest, view: region.view, ...(region.view === 'custom' ? { dir: region.dir, xDir: region.xDir } : {}), k, cx: region.cx, cy: region.cy };
}

/** Fenêtre étendue à toute la zone utile de la feuille (même centre de dessin et même échelle). */
export function fillPage(l: PrintLayout, vp: LayoutViewport): LayoutViewport {
  const a = viewportArea(l, vp.title !== null);
  return { ...vp, x: a.x0, y: a.y0, w: a.x1 - a.x0, h: a.y1 - a.y0 };
}

/** Changement de format ou d'orientation de la feuille : les vues gardent leur place relative dans la zone utile. */
export function reformatLayout(l: PrintLayout, format: PaperFormat, landscape: boolean): Pick<PrintLayout, 'format' | 'landscape' | 'viewports' | 'sheet'> {
  const a0 = layoutArea(l), a1 = layoutArea({ ...l, format, landscape });
  const sx = (a1.x1 - a1.x0) / (a0.x1 - a0.x0), sy = (a1.y1 - a1.y0) / (a0.y1 - a0.y0);
  const out: Pick<PrintLayout, 'format' | 'landscape' | 'viewports' | 'sheet'> = { format, landscape, viewports: l.viewports.map((v) => ({ ...v, x: a1.x0 + (v.x - a0.x0) * sx, y: a1.y0 + (v.y - a0.y0) * sy, w: v.w * sx, h: v.h * sy })) };
  if (l.sheet?.length) {
    // objets de la feuille : le cartouche suit le coin bas droit, les autres gardent leur place relative (sans changer de taille)
    const dxTitle = paperSize(format, landscape)[0] - paperSize(l.format, l.landscape)[0];
    out.sheet = l.sheet.map((e) => {
      if (e.handle.startsWith(TITLE_PREFIX)) return moveSheetObject(e, dxTitle, 0);
      const b = entityBBox(e);
      if (!b) return e;
      const cx = (b.min.x + b.max.x) / 2, cy = (b.min.y + b.max.y) / 2;
      return moveSheetObject(e, a1.x0 + (cx - a0.x0) * sx - cx, a1.y0 + (cy - a0.y0) * sy - cy);
    });
  }
  return out;
}

/** Copie d'une présentation (nouvel identifiant, fenêtres comprises). */
export function duplicateLayout(doc: DrawingDocument, l: PrintLayout): PrintLayout {
  const id = doc.nextLayoutId();
  let name = `${l.name} (copie)`;
  for (let i = 2; doc.layouts.some((x) => x.name === name); i++) name = `${l.name} (copie ${i})`;
  return { ...structuredClone(l), id, name, viewports: l.viewports.map((v) => ({ ...structuredClone(v), id: newViewportId() })) };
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
      if (it.kind === 'image') {
        flush();
        parts.push(`<image href="${esc(it.src)}" x="${f3(it.x)}" y="${f3(Y(it.y + it.h))}" width="${f3(it.w)}" height="${f3(it.h)}" preserveAspectRatio="none"/>`);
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
  // un format de page par taille de papier (mises en page différentes d'une feuille à l'autre)
  const sizes = [...new Set(pages.map((p) => `${f3(p.w)}mm ${f3(p.h)}mm`))];
  const named = sizes.map((sz, i) => `@page p${i}{size:${sz};margin:0}.p${i}{page:p${i}}`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:${f3(w)}mm ${f3(h)}mm;margin:0}${named}html,body{margin:0;padding:0}svg{display:block;page-break-after:always;break-after:page}</style></head><body>${pages.map((p) => `<div class="p${sizes.indexOf(`${f3(p.w)}mm ${f3(p.h)}mm`)}">${pageSvg(p)}</div>`).join('')}</body></html>`;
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
