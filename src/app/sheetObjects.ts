/**
 * Objets dessinés directement sur la feuille d'une présentation (« espace papier ») : lignes,
 * polylignes, rectangles, cercles et textes, en millimètres papier (origine au coin bas gauche
 * de la feuille). Ils sont imprimés par-dessus les vues, avec le cadre.
 *
 * Le cartouche peut être converti en objets de la feuille : ses traits et ses textes deviennent
 * alors modifiables un par un (déplacer, étirer, supprimer, ajouter une case…). Les textes gardent
 * leurs champs (%<TITRE>%, %<ECHELLE>%…), remplis à chaque impression.
 */
import type { Vec3 } from '../core/commands/types';
import type { Entity, NewEntity, PrintLayout } from '../core/document/Document';
import { gripsOf } from '../core/entities/edit';
import { curvePoints, entityBBox, textBox, transformEntity } from '../core/entities/geometry';
import { underlayEntities } from '../core/entities/underlay';
import { FIELD_RE, fieldCode, hasFields } from '../core/fields';
import { translation } from '../core/math/affine';
import { paperSize } from './drawing';
import type { AppHost } from './AppHost';
import { LAYOUT_MARGIN, LAYOUT_TITLE_H, LAYOUT_TITLE_W, layoutResolver, titleBlockDef } from './layouts';

type P = { x: number; y: number };
const V = (x: number, y: number): Vec3 => ({ x, y, z: 0 });

/** Préfixe des objets issus du cartouche (les autres, dessinés à la main, commencent par « S »). */
export const TITLE_PREFIX = 'T';

/** Objets de la feuille (vide si aucun). */
export const sheetOf = (l: Pick<PrintLayout, 'sheet'>): Entity[] => l.sheet ?? [];

/** Handle libre pour un nouvel objet de la feuille (« S1 », « S2 »… ou « T1 »… pour le cartouche). */
export function nextSheetHandle(es: Entity[], prefix = 'S'): string {
  let n = 0;
  for (const e of es) if (e.handle.startsWith(prefix)) n = Math.max(n, Number(e.handle.slice(prefix.length)) || 0);
  return `${prefix}${n + 1}`;
}

/** Ajoute des objets à la feuille (handles attribués). */
export function addSheetObjects(l: PrintLayout, items: NewEntity[], prefix = 'S'): { layout: PrintLayout; handles: string[] } {
  const sheet = [...sheetOf(l)];
  const handles: string[] = [];
  for (const ne of items) {
    const handle = nextSheetHandle(sheet, prefix);
    sheet.push({ layer: '0', ...ne, handle } as Entity);
    handles.push(handle);
  }
  return { layout: { ...l, sheet }, handles };
}

/** Remplace (par handle) des objets de la feuille. */
export function updateSheetObjects(l: PrintLayout, changed: Entity[]): PrintLayout {
  const by = new Map(changed.map((e) => [e.handle, e]));
  return { ...l, sheet: sheetOf(l).map((e) => by.get(e.handle) ?? e) };
}

/** Retire des objets de la feuille. */
export function removeSheetObjects(l: PrintLayout, handles: Iterable<string>): PrintLayout {
  const del = new Set(handles);
  return { ...l, sheet: sheetOf(l).filter((e) => !del.has(e.handle)) };
}

/** Déplacement d'un objet de la feuille. */
export function moveSheetObject(e: Entity, dx: number, dy: number): Entity {
  return { ...e, ...transformEntity(e, translation(V(dx, dy))) } as Entity;
}

/** Poignées d'un objet de la feuille (extrémités, sommets, milieux, centre, quadrants…). */
export function sheetGrips(e: Entity): Vec3[] {
  return gripsOf(e).map((g) => g.point);
}

/** Objet modifié quand sa poignée n° `i` est amenée en `p`. */
export function dragSheetGrip(e: Entity, i: number, p: P): Entity {
  const g = gripsOf(e)[i];
  return g ? ({ ...e, ...g.apply(V(p.x, p.y)) } as Entity) : e;
}

/** Remplit les champs d'un texte de la feuille (champ inconnu ou vide = rien). */
export function fillSheetText(s: string, resolve: (k: string) => string | undefined): string {
  return hasFields(s) ? s.replace(FIELD_RE, (_m, name: string) => resolve(name) ?? '') : s;
}

/** Objets de la feuille tels qu'imprimés : champs des textes remplis. */
export function sheetEntities(app: AppHost, l: PrintLayout, pageNo = '1/1'): Entity[] {
  const es = sheetOf(l);
  if (!es.some((e) => e.type === 'TEXT' && hasFields(e.text))) return es;
  const resolve = layoutResolver(app, l, pageNo);
  return es.map((e) => (e.type === 'TEXT' && hasFields(e.text) ? { ...e, text: fillSheetText(e.text, resolve) } : e));
}

/** Distance (mm) d'un point à un objet de la feuille ; 0 à l'intérieur d'un texte. */
export function sheetDistance(e: Entity, p: P): number {
  if (e.type === 'TEXT') {
    const box = textBox(e);
    if (inPolygon(p, box)) return 0;
    return segDist(p, box, true);
  }
  let best = Infinity;
  for (const pl of curvePoints(e)) best = Math.min(best, segDist(p, pl, false));
  return best;
}

/** Objet de la feuille le plus proche de `p` à moins de `tol` mm (le dernier dessiné en cas d'égalité). */
export function sheetHit(es: Entity[], p: P, tol: number): string | null {
  let best: string | null = null, bd = tol;
  for (const e of es) {
    const d = sheetDistance(e, p);
    if (d <= bd) (best = e.handle), (bd = d);
  }
  return best;
}

/** Objets entièrement dans le rectangle (sélection par fenêtre). */
export function sheetInWindow(es: Entity[], a: P, b: P): string[] {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  return es
    .filter((e) => {
      const bb = e.type === 'TEXT' ? boxOf(textBox(e)) : entityBBox(e);
      return !!bb && bb.min.x >= x0 && bb.max.x <= x1 && bb.min.y >= y0 && bb.max.y <= y1;
    })
    .map((e) => e.handle);
}

const boxOf = (pts: Vec3[]) => ({ min: V(Math.min(...pts.map((q) => q.x)), Math.min(...pts.map((q) => q.y))), max: V(Math.max(...pts.map((q) => q.x)), Math.max(...pts.map((q) => q.y))) });

function segDist(p: P, pts: P[], closed: boolean): number {
  let best = Infinity;
  const n = pts.length;
  if (n === 1) return Math.hypot(p.x - pts[0]!.x, p.y - pts[0]!.y);
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = pts[i]!, b = pts[(i + 1) % n]!;
    const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
}

function inPolygon(p: P, poly: P[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

// ---------------------------------------------------------------------------------------------
// Cartouche → objets de la feuille
// ---------------------------------------------------------------------------------------------

/**
 * Objets équivalents au cartouche de la feuille (bloc choisi ou cartouche standard intégré), en mm
 * papier. Les attributs deviennent des textes : valeur propre à la feuille si elle existe, sinon
 * leur valeur par défaut (souvent un champ, qui reste à jour).
 */
export function titleBlockObjects(app: AppHost, l: PrintLayout): NewEntity[] {
  const [W] = paperSize(l.format, l.landscape);
  const M = LAYOUT_MARGIN;
  const def = titleBlockDef(app, l);
  if (def) {
    const attrs: Record<string, string> = {};
    for (const ne of def.entities ?? []) {
      if (ne.type !== 'TEXT' || !ne.attr || ne.attr.constant) continue;
      const own = l.fields?.[ne.attr.tag];
      attrs[ne.attr.tag] = own !== undefined && own !== '' ? own : (ne.attr.value ?? '');
    }
    const ins = { type: 'UNDERLAY', handle: 'C', layer: '0', ref: def.id, position: V(W - M, M), scale: 1, rotation: 0, bounds: def.bounds, attrs } as Extract<Entity, { type: 'UNDERLAY' }>;
    return underlayEntities(ins, def).map((e) => {
      const i = Number(e.handle.split(':')[1]);
      const own = def.entities?.[i]?.color;
      const { handle: _h, color: _c, ...rest } = e as Entity & { color?: string };
      return { ...rest, layer: '0', ...(own ? { color: own } : {}) } as NewEntity;
    });
  }
  // cartouche standard (même dessin que celui intégré)
  const tw = Math.min(LAYOUT_TITLE_W, W - 2 * M);
  const x0 = W - M - tw, y0 = M, x1 = W - M, y1 = M + LAYOUT_TITLE_H;
  const c1 = x0 + tw * 0.6, c2 = x0 + tw * 0.8;
  const line = (ax: number, ay: number, bx: number, by: number): NewEntity => ({ type: 'LINE', layer: '0', start: V(ax, ay), end: V(bx, by) }) as NewEntity;
  const text = (x: number, y: number, height: number, t: string, bold = false): NewEntity => ({ type: 'TEXT', layer: '0', position: V(x, y), height, text: t, rotation: 0, ...(bold && { bold: true }) }) as NewEntity;
  return [
    { type: 'POLYLINE', layer: '0', points: [V(x0, y0), V(x1, y0), V(x1, y1), V(x0, y1)], closed: true } as NewEntity,
    line(x0, y0 + 10, x1, y0 + 10),
    line(c1, y0, c1, y1),
    line(c2, y0, c2, y0 + 10),
    line(c1, y0 + 20, x1, y0 + 20),
    text(x0 + 2, y1 - 3.2, 1.8, 'Titre'),
    text(x0 + 3, y0 + 13.5, 5, fieldCode('TITRE'), true),
    text(x0 + 3, y1 - 7.5, 2.6, fieldCode('PROJET')),
    text(x0 + 2, y0 + 3.5, 2.4, `Dessiné par : ${fieldCode('AUTEUR')}`),
    text(c1 + 2, y1 - 3.2, 1.8, 'Échelle'),
    text(c1 + 2, y1 - 8, 3, fieldCode('ECHELLE')),
    text(c1 + 2, y0 + 13.5, 2.4, `Date : ${fieldCode('DATE')}`),
    text(c1 + 2, y0 + 3.5, 2.4, `Format ${fieldCode('FORMAT')}`),
    text(c2 + 2, y0 + 3.5, 2.4, `Feuille ${fieldCode('FEUILLE')}`),
  ];
}

/** Rend le cartouche modifiable : ses objets passent sur la feuille, le cartouche d'origine n'est plus tracé. */
export function unlockTitleBlock(app: AppHost, l: PrintLayout): PrintLayout {
  if (l.titleOnSheet) return l;
  const { layout } = addSheetObjects(l, titleBlockObjects(app, l), TITLE_PREFIX);
  return { ...layout, titleOnSheet: true, frame: true };
}

/** Revient au cartouche d'origine : les objets issus du cartouche sont retirés de la feuille. */
export function restoreTitleBlock(l: PrintLayout): PrintLayout {
  const { titleOnSheet: _t, ...rest } = l;
  return { ...rest, sheet: sheetOf(l).filter((e) => !e.handle.startsWith(TITLE_PREFIX)) };
}
