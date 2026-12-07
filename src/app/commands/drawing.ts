/**
 * MISEENPLAN : vues 2D cotables générées depuis la 3D (face, dessus, côtés, isométrique) avec
 * lignes cachées, axes, cadre et cartouche ; MAJVUES : régénère les vues après modification du
 * modèle ; EXPORTPDF : impression vectorielle à l'échelle (feuille ou étendue du dessin).
 */
import { drawSorted } from '../../core/drawOrder';
import { HlrCancelled } from '../meshHlr';
import type { CommandDefinition, Vec3 } from '../../core/commands';
import type { DrawingSheet, DrawingView, Entity, NewEntity, PaperFormat } from '../../core/document/Document';
import { bomEntities, bomRows, computeSection, detailEntities, sectionEntities, type SectionGeometry } from '../drawingExtra';
import { assocRefs, curvePoints, dimensionGeometry, dimensionLabel, entityBBox, hatchSegments, textLayout } from '../../core/entities/geometry';
import { patternOf } from '../../core/linetypes';
import { findPlotStyle, plotAppearance, plotStyleNames, screened, type PlotStyle } from '../../core/plotStyles';
import { underlayEntities } from '../../core/entities/underlay';
import { writePdf, type PdfItem } from '../../io/pdf';
import { saveFile } from '../../io/fileAccess';
import type { AppHost } from '../AppHost';
import {
  autoScale,
  computeView,
  pickMethod,
  withAxes,
  type ProjectionMethod,
  ensureDrawingLayers,
  frameEntities,
  LAYERS,
  laidExtent,
  layoutViews,
  materialLabel,
  newViewRecord,
  paperOptions,
  paperSize,
  SCALES,
  scaleLabel,
  usableArea,
  viewEntities,
  VIEWS,
  type LaidView,
  type ViewKind,
} from '../drawing';
import { cmd, fmt, getKeyword, getPointOrKeyword, kw, selectObjects } from './helpers';

type Solid3D = Extract<Entity, { type: '3DSOLID' }>;

const GAP = 18; // écart entre vues, mm papier
const AXIS_EXT = 3; // dépassement des axes, mm papier

function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, '') || 'Dessin';
}

const today = () => new Date().toLocaleDateString('fr-FR');

/** Rectangle (contour d'aperçu). */
const box = (x0: number, y0: number, x1: number, y1: number, z = 0): Vec3[] => [
  { x: x0, y: y0, z },
  { x: x1, y: y0, z },
  { x: x1, y: y1, z },
  { x: x0, y: y1, z },
  { x: x0, y: y0, z },
];

function viewBoxes(vs: LaidView[], dx: number, dy: number): Vec3[][] {
  return vs.map((v) => {
    const e = v.geom.extent!;
    return box(v.at.x + e.min[0] + dx, v.at.y + e.min[1] + dy, v.at.x + e.max[0] + dx, v.at.y + e.max[1] + dy);
  });
}

const drawing = cmd('DRAWING', 'MISEENPLAN', ['MEP', 'VUESBASE', 'VIEWBASE', 'PLAN2D'], 'Mise en plan : vues 2D (face, dessus, côtés, iso) cotables générées depuis la 3D, cadre et cartouche', async (ctx, app) => {
  let hs = await selectObjects(ctx, 'Choisissez les solides à mettre en plan (Entrée = tous)', (e) => e.type === '3DSOLID', true);
  if (!hs.length) hs = app.doc.all().filter((e) => e.type === '3DSOLID' && app.doc.isVisible(e)).map((e) => e.handle);
  const solids = hs.map((h) => app.doc.get(h)).filter((e): e is Solid3D => e?.type === '3DSOLID');
  const src = solids;
  if (!src.length) return ctx.print('Aucun solide à mettre en plan.');
  const auto = pickMethod(src, 'auto');
  const meshed = src.some((s) => s.display.meshTriangles);
  const title = src.length === 1 && src[0]!.name ? src[0]!.name : baseName(app.doc.fileName);
  const v = await app.ui.form({
    title: 'Mise en plan',
    intro: `${src.length} solide(s). Les vues sont tracées en vraie grandeur (les cotes donnent les vraies dimensions) ; le cadre est agrandi selon l’échelle.`,
    fields: [
      { key: 'front', label: 'Vue de face', type: 'checkbox', value: true },
      { key: 'top', label: 'Vue de dessus', type: 'checkbox', value: true },
      { key: 'left', label: 'Vue de gauche', type: 'checkbox', value: true },
      { key: 'right', label: 'Vue de droite', type: 'checkbox', value: false },
      { key: 'bottom', label: 'Vue de dessous', type: 'checkbox', value: false },
      { key: 'back', label: 'Vue arrière', type: 'checkbox', value: false },
      { key: 'iso', label: 'Vue isométrique', type: 'checkbox', value: true },
      {
        key: 'proj',
        label: 'Disposition',
        type: 'select',
        value: 'eu',
        options: [
          { value: 'eu', label: 'Européenne (ISO, dessus sous la face)' },
          { value: 'us', label: 'Américaine (dessus au-dessus de la face)' },
        ],
      },
      {
        key: 'format',
        label: 'Cadre',
        type: 'select',
        value: 'A3',
        options: [
          ...paperOptions(),
          { value: 'none', label: 'Sans cadre (vues seules)' },
        ],
      },
      {
        key: 'orient',
        label: 'Orientation',
        type: 'select',
        value: 'landscape',
        options: [
          { value: 'landscape', label: 'Paysage' },
          { value: 'portrait', label: 'Portrait' },
        ],
      },
      { key: 'scale', label: 'Échelle', type: 'select', value: 'auto', options: [{ value: 'auto', label: 'Automatique (la plus grande qui tient)' }, ...SCALES.map((s) => ({ value: String(s.k), label: s.label }))] },
      { key: 'title', label: 'Titre du cartouche', type: 'text', value: title },
      { key: 'hidden', label: 'Lignes cachées (tirets)', type: 'checkbox', value: true },
      { key: 'axes', label: 'Axes et centres des perçages', type: 'checkbox', value: true },
      { key: 'smooth', label: 'Arêtes tangentes (raccords)', type: 'checkbox', value: false },
      {
        key: 'method',
        label: 'Projection',
        type: 'select',
        value: 'auto',
        options: [
          { value: 'auto', label: `Automatique (ici : ${auto === 'fast' ? 'rapide' : 'exacte'})` },
          ...(meshed ? [] : [{ value: 'exact', label: 'Exacte (noyau 3D : arcs vrais, axes ; lente sur un gros modèle)' }]),
          { value: 'fast', label: 'Rapide (maillages : maison, gros assemblage, corps maillés)' },
        ],
      },
    ],
    ok: 'Projeter',
  });
  if (!v) return;
  const kinds = (Object.keys(VIEWS) as ViewKind[]).filter((k) => v[k]);
  if (!kinds.length) return ctx.print('Aucune vue choisie.');
  const european = v.proj !== 'us';
  const format = v.format === 'none' ? null : (String(v.format) as PaperFormat);
  const landscape = v.orient !== 'portrait';
  const opts = { hidden: !!v.hidden, smooth: !!v.smooth, axes: !!v.axes };
  const method = (v.method as ProjectionMethod | undefined) ?? 'auto';
  const sources = src.map((s) => s.handle);
  if (pickMethod(src, method) === 'exact') await app.ensureKernel(ctx);
  // projection de chaque vue : avancement et bouton Annuler (aussi dans la barre d'état)
  const ac = new AbortController();
  const task = app.beginTask('Mise en plan : projection…', () => {
    ac.abort();
    if (app.kernelBusy) void app.interruptKernel(true);
  });
  const geoms: { kind: ViewKind; geom: ViewGeom }[] = [];
  try {
    for (const [i, k] of kinds.entries()) {
      const label = `Projection : vue ${VIEWS[k].name.toLowerCase()} (${i + 1}/${kinds.length})…`;
      ctx.print(label);
      task.progress(i / kinds.length, label);
      const t = performance.now();
      const geom = await computeView(app, sources, VIEWS[k].dir, VIEWS[k].xDir, {
        ...opts,
        hidden: k !== 'iso' && opts.hidden,
        axes: k !== 'iso' && opts.axes,
        ext: AXIS_EXT,
        method,
        signal: ac.signal,
        progress: (f) => task.progress((i + f) / kinds.length),
        note: (m) => ctx.print(m),
      });
      if (ac.signal.aborted) throw new HlrCancelled();
      geoms.push({ kind: k, geom });
      const dt = performance.now() - t;
      if (dt > 4000) ctx.print(`(vue ${VIEWS[k].name.toLowerCase()} : ${fmt(dt / 1000, 1)} s${geom.method === 'fast' ? ', projection rapide' : ''})`);
    }
  } catch (e) {
    if (e instanceof HlrCancelled || ac.signal.aborted) {
      task('cancel');
      ctx.print('Mise en plan annulée.');
      return;
    }
    task('error');
    throw e;
  }
  task('ok', `${geoms.length} vue(s) projetée(s)`);
  if (geoms.some((g) => g.geom.method === 'fast')) ctx.print('Projection rapide (maillages) : traits exacts, limite visible / caché à quelques millièmes de la taille du modèle près ; pas d’axes de perçage.');
  const unit = layoutViews(geoms, european, 0, [0, 0]);
  const raw = laidExtent(unit);
  let k = v.scale === 'auto' ? 1 : Number(v.scale);
  if (format && v.scale === 'auto') {
    // écarts entre vues (mm papier) : au plus deux entre trois colonnes / rangées
    const cols = new Set(unit.map((x) => Math.round(x.at.x * 1e3))).size, rows = new Set(unit.map((x) => Math.round(x.at.y * 1e3))).size;
    k = autoScale(raw.w, raw.h, [GAP * Math.max(0, cols - 1), GAP * Math.max(0, rows - 1)], usableArea(format, landscape));
  }
  // les axes dépassent de 3 mm papier : recalculés à l'échelle choisie (sans reprojeter)
  if (opts.axes && Math.abs(k - 1) > 1e-9) for (const g of geoms) if (g.kind !== 'iso') g.geom = withAxes(g.geom, VIEWS[g.kind].dir, VIEWS[g.kind].xDir, AXIS_EXT * k);
  const laid = layoutViews(geoms, european, GAP * k, [0, 0]);
  const ext = laidExtent(laid);
  // aperçu et placement
  const bb = src.reduce(
    (m, s) => ({ minX: Math.min(m.minX, s.display.bbox.min.x), minY: Math.min(m.minY, s.display.bbox.min.y), maxX: Math.max(m.maxX, s.display.bbox.max.x) }),
    { minX: Infinity, minY: Infinity, maxX: -Infinity },
  );
  let origin: Vec3;
  let centerOf: (o: Vec3) => [number, number];
  let outline: (o: Vec3) => Vec3[][];
  if (format) {
    const [W, H] = paperSize(format, landscape);
    const area = usableArea(format, landscape);
    centerOf = (o) => [o.x + ((area.x0 + area.x1) / 2) * k, o.y + ((area.y0 + area.y1) / 2) * k];
    outline = (o) => [box(o.x, o.y, o.x + W * k, o.y + H * k), box(o.x + (W - 10 - 180) * k, o.y + 10 * k, o.x + (W - 10) * k, o.y + 42 * k)];
    origin = { x: bb.maxX + 30 * k, y: bb.minY, z: 0 };
    ctx.print(`Feuille ${format} ${landscape ? 'paysage' : 'portrait'} à l’échelle ${scaleLabel(k)} (${fmt(W * k)} × ${fmt(H * k)} dans le dessin).`);
    if (ext.w > (area.x1 - area.x0) * k || ext.h > (area.y1 - area.y0) * k) ctx.print('Attention : les vues dépassent du cadre à cette échelle.');
  } else {
    centerOf = (o) => [o.x, o.y];
    outline = () => [];
    origin = { x: bb.maxX + 30 + ext.w / 2, y: bb.minY + ext.h / 2, z: 0 };
  }
  const preview = (p: Vec3) => {
    const [cx, cy] = centerOf(p);
    return [...outline(p), ...viewBoxes(laid, cx, cy)];
  };
  const r = await getPointOrKeyword(ctx, format ? 'Coin inférieur gauche de la feuille (Entrée = à droite du modèle)' : 'Centre des vues (Entrée = à droite du modèle)', { allowNone: true, noRubberBand: true, preview });
  if (r.point) origin = { ...r.point, z: 0 };
  const [cx, cy] = centerOf(origin);
  const id = app.doc.nextSheetId();
  ensureDrawingLayers(app);
  const sheet: DrawingSheet = { id, name: `Mise en plan ${id}`, format, landscape, k, origin, title: String(v.title ?? ''), frame: [], views: [] };
  app.doc.transaction('Mise en plan', () => {
    for (const lv of laid) {
      const at = { x: lv.at.x + cx, y: lv.at.y + cy, z: 0 };
      const handles = viewEntities(lv.geom, at).map((e) => app.doc.addEntity(e));
      sheet.views.push(newViewRecord(`${id}.${lv.kind}`, lv.kind, sources, at, opts, handles));
    }
    sheet.frame = frameEntities(sheet, { material: materialLabel(app, sources), date: today(), sheetId: id, european }).map((e) => app.doc.addEntity(e));
    app.doc.putSheet(sheet);
  });
  // échelle des annotations : tirets, cotes et textes lisibles une fois imprimés
  if (format) {
    Object.assign(app.sysvars, { LTSCALE: k, DIMTXT: 3.5 * k, DIMASZ: 3 * k, TEXTSIZE: 3.5 * k });
  }
  app.viewport?.rebuild();
  if (app.doc.layer(LAYERS.dims.name)) app.doc.setCurrentLayer(LAYERS.dims.name);
  const n = sheet.views.reduce((s, x) => s + x.handles.length, 0);
  ctx.print(`${sheet.name} : ${laid.length} vue(s), ${n} trait(s)${format ? `, cadre ${format} au ${scaleLabel(k)}` : ''}. Calque courant : ${LAYERS.dims.name}.`);
  ctx.print('Cotez avec COTLIN, COTALI, COTDIA, COTRAYON (accrochées aux extrémités et centres, elles suivent MAJVUES) ; VUECOUPE, VUEDETAIL, NOMENCLATURE, BULLE, RAPPELTROU ; EXPORTPDF pour imprimer.');
  if (app.settings.workspace !== '2d') {
    app.set('workspace', '2d');
    await new Promise((r) => setTimeout(r, 700)); // fin de l'animation vers la vue de dessus
  }
  const corner = format ? paperSize(format, landscape) : null;
  if (corner) app.viewport?.zoomWindow(origin, { x: origin.x + corner[0] * k, y: origin.y + corner[1] * k, z: 0 });
  else app.viewport?.zoomWindow({ x: cx - ext.w * 0.6, y: cy - ext.h * 0.6, z: 0 }, { x: cx + ext.w * 0.6, y: cy + ext.h * 0.6, z: 0 });
});

type ViewGeom = Awaited<ReturnType<typeof computeView>>;

/** Nouvelle projection d'une vue d'après le modèle actuel (mêmes position et options). */
async function regenerate(app: AppHost, sheet: DrawingSheet, view: DrawingView): Promise<{ id: string; sources: string[]; geom: ViewGeom; section?: SectionGeometry } | null> {
  const sources = view.sources.filter((h) => app.doc.get(h)?.type === '3DSOLID');
  if (!sources.length) return null;
  if (view.detail) return { id: view.id, sources, geom: { visible: [], hidden: [], smooth: [], axes: [], extent: null } };
  if (view.section) {
    const section = await computeSection(app, sources, view.section, view.dir, view.xDir, { smooth: view.smooth, axes: view.axes, ext: AXIS_EXT * sheet.k });
    return { id: view.id, sources, geom: section, section };
  }
  const geom = await computeView(app, sources, view.dir, view.xDir, { hidden: view.hidden, smooth: view.smooth, axes: view.axes, ext: AXIS_EXT * sheet.k });
  return { id: view.id, sources, geom };
}

type Dim = Extract<Entity, { type: 'DIMENSION' }>;

/**
 * Cotes associées aux traits d'une vue régénérée : chaque point accroché est rattaché au point
 * nommé du même genre (extrémité, centre…) le plus proche parmi les nouveaux traits de la vue.
 */
type ViewLink = { dim: string; field: 'p1' | 'p2' | 'center'; old: Vec3; ref: string; layer: string; dir: Vec3 | null };

/** Emprise des contours d'une vue (traits visibles et cachés, sans les axes qui dépassent). */
function outlineBox(app: AppHost, handles: string[]): { x0: number; y0: number; w: number; h: number } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const h of handles) {
    const e = app.doc.get(h);
    if (!e || (e.layer !== LAYERS.visible.name && e.layer !== LAYERS.hidden.name)) continue;
    for (const pl of curvePoints(e)) for (const p of pl) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
  }
  return Number.isFinite(x0) ? { x0, y0, w: Math.max(x1 - x0, 1e-6), h: Math.max(y1 - y0, 1e-6) } : null;
}

const lineDir = (e: Entity | undefined): Vec3 | null => {
  if (e?.type !== 'LINE') return null;
  const L = Math.hypot(e.end.x - e.start.x, e.end.y - e.start.y);
  return L > 1e-9 ? { x: (e.end.x - e.start.x) / L, y: (e.end.y - e.start.y) / L, z: 0 } : null;
};

/**
 * Cotes associées aux traits d'une vue régénérée : chaque point accroché est rattaché au point
 * du même genre (extrémité, centre…), sur un trait du même calque et de même direction, le plus
 * proche en position relative dans la vue (une pièce allongée garde ses coins « au bout »).
 */
function relinkViewDims(app: AppHost, links: ViewLink[], fresh: string[], before: ReturnType<typeof outlineBox>): number {
  const after = outlineBox(app, fresh);
  const norm = (p: Vec3, b: typeof before) => (b ? { x: (p.x - b.x0) / b.w, y: (p.y - b.y0) / b.h } : { x: p.x, y: p.y });
  const kind = (ref: string) => (ref === 'center' ? 'c' : ref.startsWith('q') || ref.startsWith('a') ? 'q' : 'p');
  const cands = fresh.map((h) => app.doc.get(h)).filter((e): e is Entity => !!e).flatMap((e) => assocRefs(e).map((r) => ({ handle: e.handle, ...r, layer: e.layer, dir: lineDir(e) })));
  const byDim = new Map<string, typeof links>();
  for (const l of links) byDim.set(l.dim, [...(byDim.get(l.dim) ?? []), l]);
  let n = 0;
  for (const [h, ls] of byDim) {
    const d = app.doc.get(h) as Dim | undefined;
    if (!d) continue;
    const patch: Partial<Dim> = {};
    const assoc = [...(d.assoc ?? [])];
    const deltas: Vec3[] = [];
    for (const l of ls) {
      let best: (typeof cands)[number] | null = null, bd = 0.35;
      const o = norm(l.old, before);
      for (const c of cands) {
        if (kind(c.ref) !== kind(l.ref) || c.layer !== l.layer) continue;
        if (l.dir && (!c.dir || Math.abs(l.dir.x * c.dir.y - l.dir.y * c.dir.x) > 1e-3)) continue;
        const q = norm(c.point, after);
        const dd = Math.hypot(q.x - o.x, q.y - o.y);
        if (dd < bd) (bd = dd), (best = c);
      }
      if (!best) continue;
      patch[l.field] = best.point;
      deltas.push({ x: best.point.x - l.old.x, y: best.point.y - l.old.y, z: 0 });
      assoc.push({ field: l.field, handle: best.handle, ref: best.ref });
    }
    if (!deltas.length) continue;
    const t = deltas[0]!;
    if (ls.length === deltas.length && deltas.every((v) => Math.abs(v.x - t.x) + Math.abs(v.y - t.y) < 1e-9)) patch.offsetPoint = { x: d.offsetPoint.x + t.x, y: d.offsetPoint.y + t.y, z: d.offsetPoint.z };
    app.doc.replaceEntity(h, { ...patch, assoc } as Partial<NewEntity>);
    n++;
  }
  return n;
}

const updateViews = cmd('VIEWUPDATE', 'MAJVUES', ['MAJMEP', 'ACTUALISERVUES', 'VIEWUPD'], 'Met à jour les vues des mises en plan d’après le modèle 3D modifié (les cotes associées suivent)', async (ctx, app) => {
  const sheets = app.doc.sheets;
  if (!sheets.length) return ctx.print('Aucune mise en plan dans ce dessin (MISEENPLAN).');
  await app.ensureKernel(ctx);
  ctx.print('Mise à jour des vues…');
  type Regen = NonNullable<Awaited<ReturnType<typeof regenerate>>>;
  const plans: { sheet: DrawingSheet; views: Regen[] }[] = [];
  for (const s of sheets) {
    const views: Regen[] = [];
    for (const v of s.views) {
      const r = await regenerate(app, s, v);
      if (r) views.push(r);
      else ctx.print(`${s.name} : vue ${v.name.toLowerCase()} sans modèle (solide supprimé), laissée telle quelle.`);
    }
    plans.push({ sheet: s, views });
  }
  let n = 0, dims = 0;
  app.doc.transaction('Mettre à jour les vues', () => {
    for (const { sheet, views } of plans) {
      const done = new Map<string, DrawingView>();
      const order = [...sheet.views].sort((a, b) => (a.detail ? 1 : 0) - (b.detail ? 1 : 0));
      for (const old of order) {
        const r = views.find((x) => x.id === old.id);
        if (!r) {
          done.set(old.id, old);
          continue;
        }
        // cotes accrochées aux anciens traits : point et genre retenus avant l'effacement
        const own = new Set(old.handles);
        const links: ViewLink[] = [];
        for (const d of app.doc.all())
          if (d.type === 'DIMENSION')
            for (const a of d.assoc ?? []) {
              const src = app.doc.get(a.handle);
              if (own.has(a.handle) && d[a.field] && src) links.push({ dim: d.handle, field: a.field, old: d[a.field]!, ref: a.ref, layer: src.layer, dir: lineDir(src) });
            }
        const before = outlineBox(app, old.handles);
        for (const h of old.handles) if (app.doc.get(h)) app.doc.removeEntity(h);
        let fresh: NewEntity[];
        if (old.detail) {
          const parent = done.get(old.detail.parent) ?? sheet.views.find((v) => v.id === old.detail!.parent);
          fresh = parent ? detailEntities(app, parent, old.detail, old.at, sheet.k) : [];
        } else if (r.section) fresh = sectionEntities(r.section, old.at, old.section!.label, sheet.k);
        else fresh = viewEntities(r.geom, old.at);
        const handles = fresh.map((e) => app.doc.addEntity(e));
        dims += relinkViewDims(app, links, handles, before);
        n++;
        done.set(old.id, { ...old, sources: r.sources, handles });
      }
      let next: DrawingSheet = { ...sheet, views: sheet.views.map((v) => done.get(v.id) ?? v) };
      if (sheet.bom) {
        for (const h of sheet.bom.handles) if (app.doc.get(h)) app.doc.removeEntity(h);
        next = { ...next, bom: { at: sheet.bom.at, handles: bomEntities(bomRows(app, next), sheet.bom.at, sheet.k).map((e) => app.doc.addEntity(e)) } };
      }
      app.doc.putSheet(next);
    }
  });
  ctx.print(`${n} vue(s) mise(s) à jour${dims ? `, ${dims} cote(s) recalée(s)` : ''}.`);
});

// ---------------------------------------------------------------------------------------------
// Export PDF
// ---------------------------------------------------------------------------------------------

/**
 * Éléments PDF des entités, dans le repère papier (mm) : p_papier = (p − o) / k. `style` : style
 * de tracé (couleurs, épaisseurs, tramage, calques non imprimés) ; `true` = noir et blanc,
 * `false` = couleurs. Les copies de blocs et les fonds de plan vectoriels sont imprimés.
 */
export function pdfItems(app: AppHost, es: Entity[], o: Vec3, k: number, style: boolean | PlotStyle): PdfItem[] {
  const st: PlotStyle = typeof style === 'object' ? style : findPlotStyle(app.doc.plotStyles, style ? 'Noir et blanc' : 'Couleurs');
  // copies de blocs et fonds de plan vectoriels : leurs objets (images et PDF non imprimés ici)
  const flat: Entity[] = [];
  const fades = new Map<Entity, number>();
  for (const e of es) {
    if (e.type !== 'UNDERLAY') {
      flat.push(e);
      continue;
    }
    const def = app.doc.underlays[e.ref];
    if (!def?.entities || def.loaded === false) continue;
    for (const x of underlayEntities(e, def)) {
      if (x.type === 'UNDERLAY') continue;
      // calque de la copie pour les objets du calque 0 du bloc (comme à l'écran)
      const y = def.kind === 'block' && x.layer === '0' ? ({ ...x, layer: e.layer } as Entity) : x;
      flat.push(y);
      if (def.fade > 0) fades.set(y, 100 - def.fade);
    }
  }
  const items: PdfItem[] = [];
  // ordre de tracé (ORDRETRACE) : du plus éloigné au plus proche
  es = drawSorted(flat.filter((e) => !(e.type === 'LINE' && e.guide)));
  const P = (p: Vec3): [number, number] => [(p.x - o.x) / k, (p.y - o.y) / k];
  const ws = st.weightScale ?? 1;
  for (const e of es) {
    if (e.type === '3DSOLID' || e.type === 'UNDERLAY') continue;
    const layer = app.doc.layer(e.layer);
    const look = plotAppearance(st, e.layer, app.doc.colorOf(e), Math.max(0.1, layer?.lineweight ?? 0.25), !!layer?.noPlot);
    if (!look) continue;
    let color = look.color;
    const fade = fades.get(e);
    if (fade !== undefined) color = screened(color, fade);
    const width = look.width;
    const dash = layer?.linetype ? patternOf(layer.linetype, 1).map(Math.abs) : undefined;
    if (e.type === 'TEXT') {
      const L = textLayout(e);
      const ca = Math.cos(e.rotation), sa = Math.sin(e.rotation);
      L.lines.forEach((line, i) => {
        const y = L.base0 - i * L.pitch;
        const p = P({ x: e.position.x - sa * y, y: e.position.y + ca * y, z: 0 });
        items.push({ kind: 'text', x: p[0], y: p[1], size: e.height / 0.716 / k, text: line, angle: e.rotation, align: e.align ?? 'left', color, widthFactor: e.widthFactor });
      });
      continue;
    }
    if (e.type === 'DIMENSION') {
      const g = dimensionGeometry(e, app.sysvars.DIMASZ);
      const h = e.textHeight ?? app.sysvars.DIMTXT;
      const lab = dimensionLabel(e, h, app.sysvars.DIMASZ, app.sysvars.DIMDEC);
      for (const l of [...g.lines, ...lab.lines]) items.push({ kind: 'path', pts: l.map(P), stroke: color, width: 0.18 * ws });
      for (const t of g.fills) items.push({ kind: 'path', pts: [...t, t[0]!].map(P), fill: color, width: 0 });
      for (const t of lab.texts) {
        const at = P(t.at);
        items.push({ kind: 'text', x: at[0], y: at[1], size: t.height / 0.716 / k, text: t.text, angle: lab.angle, align: 'center', color });
      }
      continue;
    }
    if (e.type === 'HATCH') {
      if (e.pattern === 'SOLID' || e.pattern === 'GRADIENT') {
        for (const b of e.boundaries) items.push({ kind: 'path', pts: b.map(P), closed: true, fill: color });
      } else for (const s of hatchSegments(e.boundaries, e.pattern, e.scale, e.angle)) items.push({ kind: 'path', pts: s.map(P), stroke: color, width: 0.13 * ws });
      continue;
    }
    for (const pl of curvePoints(e)) items.push({ kind: 'path', pts: pl.map(P), stroke: color, width, dash: dash?.length ? dash : undefined });
  }
  return items;
}

function inWindow(e: Entity, x0: number, y0: number, x1: number, y1: number): boolean {
  const b = entityBBox(e);
  if (!b) return false;
  return b.max.x >= x0 && b.min.x <= x1 && b.max.y >= y0 && b.min.y <= y1;
}

const exportPdf = cmd('EXPORTPDF', 'EXPORTPDF', ['PDF', 'PDFOUT', 'TRACER', 'PLOT', 'IMPRIMER'], 'Exporte une mise en plan (ou le dessin 2D) en PDF vectoriel à l’échelle', async (ctx, app) => {
  const framed = app.doc.sheets.filter((s) => s.format);
  let o: Vec3, k: number, W: number, H: number, name: string;
  let pool: Entity[] = app.visible().filter((e) => e.type !== '3DSOLID' && e.type !== 'UNDERLAY' && !(e.type === 'LINE' && e.guide));
  let plot: PlotStyle | boolean = true;
  const layouts = app.doc.layouts;
  if (framed.length || layouts.length) {
    const opts = [
      ...layouts.map((l) => ({ value: `L:${l.id}`, label: `Présentation « ${l.name} » : ${l.format} ${l.landscape ? 'paysage' : 'portrait'}, ${l.viewports.length} vue(s)` })),
      ...(layouts.length > 1 ? [{ value: 'L:*', label: `Toutes les présentations (${layouts.length} pages)` }] : []),
      ...framed.map((s) => ({ value: s.id, label: `${s.name} : ${s.format} ${s.landscape ? 'paysage' : 'portrait'}, ${scaleLabel(s.k)}${s.title ? ` (${s.title})` : ''}` })),
      { value: 'ext', label: 'Étendue du dessin 2D (ajustée au papier)' },
    ];
    const first = app.layoutOpen ? `L:${app.layoutOpen}` : framed.length ? framed[framed.length - 1]!.id : `L:${layouts[layouts.length - 1]!.id}`;
    const v = await app.ui.form({
      title: 'Export PDF',
      fields: [
        { key: 'sheet', label: 'Feuille', type: 'select', value: first, options: opts },
        { key: 'paper', label: 'Papier (étendue seulement)', type: 'select', value: 'A3', options: paperOptions() },
        { key: 'style', label: 'Style de tracé', type: 'select', value: app.doc.layouts.find((l) => l.id === app.layoutOpen)?.plotStyle ?? 'Noir et blanc', options: plotStyleNames(app.doc.plotStyles).map((n) => ({ value: n, label: n })) },
      ],
      ok: 'Exporter',
    });
    if (!v) return;
    const chosen = findPlotStyle(app.doc.plotStyles, String(v.style));
    plot = chosen;
    if (String(v.sheet).startsWith('L:')) {
      // présentation : mise en page complète (vues à l'échelle, cadre, cartouche)
      const id = String(v.sheet).slice(2);
      const sel = id === '*' ? layouts : layouts.filter((l) => l.id === id).map((l) => ({ ...l, plotStyle: chosen.name }));
      const { exportLayoutsPdf } = await import('./layouts');
      const n = await exportLayoutsPdf(app, sel);
      if (n) ctx.print(`PDF de ${sel.length} page(s) enregistré : ${n}.`);
      return;
    }
    const s = framed.find((x) => x.id === v.sheet);
    if (s) {
      [W, H] = paperSize(s.format!, s.landscape);
      k = s.k;
      o = s.origin;
      name = `${baseName(app.doc.fileName)}-${s.id}${s.title ? `-${s.title}` : ''}`;
      pool = pool.filter((e) => inWindow(e, o.x, o.y, o.x + W * k, o.y + H * k));
    } else ({ o, k, W, H, name } = fitExtents(app, pool, String(v.paper) as PaperFormat));
  } else {
    const r = await getKeyword(ctx, 'Format du papier', (['A5', 'A4', 'A3', 'A2', 'A1', 'A0'] as const).map((f) => kw(f, f, f)), 'A4');
    const pre = app.takePreselection().map((h) => app.doc.get(h)).filter((e): e is Entity => !!e && e.type !== '3DSOLID' && e.type !== 'UNDERLAY');
    if (pre.length) pool = pre;
    ({ o, k, W, H, name } = fitExtents(app, pool, r as PaperFormat));
  }
  if (!pool.length) return ctx.print('Rien à imprimer (les solides 3D ne sont pas imprimés : utilisez MISEENPLAN).');
  const items = pdfItems(app, pool, o!, k!, plot);
  const data = writePdf([{ w: W!, h: H!, items }], name!);
  const t = await saveFile(data, { name: `${name!.replace(/[\\/:*?"<>|]/g, '_')}.pdf`, mime: 'application/pdf', description: 'Document PDF', extensions: ['.pdf'] });
  if (t) ctx.print(`PDF ${fmt(W!)} × ${fmt(H!)} mm à l’échelle ${scaleLabel(k!)} : ${pool.length} objet(s), ${t.name}.`);
});

/** Étendue des objets 2D centrée sur le papier, à la plus grande échelle normalisée. */
function fitExtents(app: AppHost, es: Entity[], format: PaperFormat): { o: Vec3; k: number; W: number; H: number; name: string } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const e of es) {
    const b = entityBBox(e);
    if (!b) continue;
    (minX = Math.min(minX, b.min.x)), (minY = Math.min(minY, b.min.y)), (maxX = Math.max(maxX, b.max.x)), (maxY = Math.max(maxY, b.max.y));
  }
  if (!Number.isFinite(minX)) (minX = minY = 0), (maxX = maxY = 100);
  const w = maxX - minX, h = maxY - minY;
  const [W, H] = paperSize(format, w >= h);
  const area = { x0: 10, y0: 10, x1: W - 10, y1: H - 10 };
  const k = autoScale(w, h, [0, 0], area);
  const o = { x: (minX + maxX) / 2 - (W / 2) * k, y: (minY + maxY) / 2 - (H / 2) * k, z: 0 };
  return { o, k, W, H, name: baseName(app.doc.fileName) };
}


export const drawingCommands: CommandDefinition[] = [drawing, updateViews, exportPdf];
