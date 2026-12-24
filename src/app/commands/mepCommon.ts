/**
 * Module métier : outils communs aux commandes (unités, calques, lecture des objets métier du
 * dessin, raccordement des murs en onglet, étiquettes).
 */
import type { Vec3 } from '../../core/commands';
import type { CommandDefinition } from '../../core/commands';
import type { Entity, NewEntity } from '../../core/document/Document';
import { centroid, inside, openingSpan, roomLabel, signedArea, wallAt, wallGeometry, wallOutline } from '../../core/mep/building';
import type { DeviceInput } from '../../core/mep/elec';
import type { OpeningInput, RoomInput, WallInput } from '../../core/mep/heatloss';
import type { DuctInput } from '../../core/mep/ducts';
import type { PipeInput } from '../../core/mep/pipes';
import { trayAxis, type TrayRun } from '../../core/mep/trays';
import { interiorPoint } from '../../core/mep/planDetect';
import { MEP_MODULE, type DeviceInfo, type MepInfo, type OpeningInfo, type RoomInfo, type TrayInfo, type WallInfo } from '../../core/mep/types';
import { MM_PER_UNIT, type LengthUnit } from '../../io/exporters/PrintPreparation';
import type { AppHost } from '../AppHost';
import { drawingUnit } from '../printCheck';
import { cmd } from './helpers';

export type Poly = Extract<Entity, { type: 'POLYLINE' }>;
type Text = Extract<Entity, { type: 'TEXT' }>;
/** Copie de bloc (symbole de bibliothèque posé). */
export type Insert = Extract<Entity, { type: 'UNDERLAY' }>;

/** Commande du module métier (masquée tant que le module est désactivé). */
export const mepCmd = (...args: Parameters<typeof cmd>): CommandDefinition => ({ ...cmd(...args), module: MEP_MODULE });

/** Millimètres par unité du dessin. */
export const mmPerUnit = (app: AppHost): number => MM_PER_UNIT[drawingUnit(app.sysvars.INSUNITS) as LengthUnit] ?? 1;
/** Unité du dessin → mètres. */
export const toM = (app: AppHost): number => mmPerUnit(app) / 1000;
/** Millimètres → unités du dessin. */
export const fromMm = (app: AppHost, mm: number): number => mm / mmPerUnit(app);
/** Unités du dessin → millimètres (arrondi au dixième). */
export const toMm = (app: AppHost, v: number): number => Math.round(v * mmPerUnit(app) * 10) / 10;

export const LAYERS = {
  walls: ['Métier-Murs', '#9aa4b1'],
  openings: ['Métier-Ouvertures', '#56ccf2'],
  rooms: ['Métier-Pièces', '#c678dd'],
  labels: ['Métier-Étiquettes', '#d0d7de'],
  fittings: ['Plomberie-Raccords', '#f2c94c'],
  elec: ['Électricité', '#f2c94c'],
  trays: ['Électricité-Chemins', '#e2a847'],
  schema: ['Électricité-Schémas', '#d0d7de'],
  model: ['Métier-3D', '#8fa3b8'],
  ductFittings: ['Ventilation-Raccords', '#56ccf2'],
  clashes: ['Métier-Conflits', '#ff5252'],
  reservations: ['Métier-Réservations', '#ffb74d'],
  diagrams: ['Métier-Schémas', '#d0d7de'],
} as const;

/** Calque créé au besoin (nom, couleur). */
export function layer(app: AppHost, def: readonly [string, string]): string {
  return app.doc.addLayer(def[0], def[1]);
}

export const mepOf = <K extends MepInfo['kind']>(e: Entity | undefined, kind: K): Extract<MepInfo, { kind: K }> | undefined =>
  e?.mep?.kind === kind ? (e.mep as Extract<MepInfo, { kind: K }>) : undefined;

/** Objets métier visibles du dessin, par nature. */
export function mepObjects(app: AppHost, all = app.visible()) {
  const walls: (WallInput & { e: Poly })[] = [];
  const openings: { e: Poly; info: OpeningInfo }[] = [];
  const rooms: (RoomInput & { e: Poly })[] = [];
  const pipes: (PipeInput & { e: Poly })[] = [];
  const ducts: (DuctInput & { e: Poly })[] = [];
  const devices: (DeviceInput & { e: Poly | Insert })[] = [];
  const trays: { e: Poly; info: TrayInfo }[] = [];
  for (const e of all) {
    if (e.type === 'UNDERLAY' && e.mep?.kind === 'device') {
      devices.push({ handle: e.handle, at: e.position, info: e.mep, e });
      continue;
    }
    if (e.type !== 'POLYLINE' || !e.mep) continue;
    const m = e.mep;
    if (m.kind === 'wall') {
      const geom = wallGeometry(e.points);
      if (geom) walls.push({ handle: e.handle, geom, info: m, e });
    } else if (m.kind === 'opening') openings.push({ e, info: m });
    else if (m.kind === 'room') rooms.push({ handle: e.handle, points: e.points, info: m, e });
    else if (m.kind === 'pipe') pipes.push({ handle: e.handle, points: e.points, info: m, e });
    else if (m.kind === 'duct') ducts.push({ handle: e.handle, points: e.points, info: m, e });
    else if (m.kind === 'device') devices.push({ handle: e.handle, at: symbolCenter(e.points), info: m, e });
    else if (m.kind === 'tray') trays.push({ e, info: m });
  }
  return { walls, openings, rooms, pipes, ducts, devices, trays };
}

/** Chemins de câbles du dessin relus en axes (coudes, largeur), prêts pour les raccords. */
export function trayRuns(app: AppHost, trays = mepObjects(app).trays): (TrayRun & { e: Poly; info: TrayInfo })[] {
  const out: (TrayRun & { e: Poly; info: TrayInfo })[] = [];
  for (const t of trays) {
    const axis = trayAxis(t.e.points, t.e.bulges);
    if (!axis) continue;
    out.push({ handle: t.e.handle, family: t.info.family, axis, height: t.info.height, wMm: toMm(app, axis.width), hMm: toMm(app, t.info.height), e: t.e, info: t.info });
  }
  return out;
}

/** Centre de la boîte englobante d'un symbole. */
export function symbolCenter(pts: Vec3[]): Vec3 {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: pts[0]?.z ?? 0 };
}

/** Ouvertures rattachées à leur mur (le mur dont l'axe passe sous le centre du symbole). */
export function attachOpenings(walls: WallInput[], openings: { e: Poly; info: OpeningInfo }[]): (OpeningInput & { e: Poly })[] {
  const out: (OpeningInput & { e: Poly })[] = [];
  for (const o of openings) {
    // milieu du cadre : moyenne des 4 premiers sommets (dans l'épaisseur du mur)
    const frameMid = centroidOf(o.e.points.slice(0, o.info.type === 'door' ? 3 : 5));
    const w = wallAt(walls, frameMid);
    if (!w) continue;
    const span = openingSpan(w.geom, o.info.type === 'door' ? [o.e.points[0]!, o.e.points[1]!] : o.e.points.slice(1, 4));
    out.push({ wall: w.handle, at: span.at, width: span.width, info: o.info, e: o.e });
  }
  return out;
}

const centroidOf = (pts: Vec3[]): Vec3 => {
  const k = 1 / (pts.length || 1);
  return pts.reduce((c, p) => ({ x: c.x + p.x * k, y: c.y + p.y * k, z: c.z + p.z * k }), { x: 0, y: 0, z: 0 });
};

/**
 * Onglets des murs : chaque mur dont une extrémité d'axe touche celle d'un seul autre mur est
 * coupé selon la bissectrice de l'angle ; contours recalculés pour `handles` et leurs voisins.
 */
export function refreshWallJoins(app: AppHost, handles: string[]): void {
  const { walls } = mepObjects(app, app.doc.all());
  const near = (p: Vec3, q: Vec3, tol: number) => Math.hypot(p.x - q.x, p.y - q.y) <= tol;
  const set = new Set(handles);
  for (const w of walls) if (set.has(w.handle)) for (const o of walls) if (o !== w && [o.geom.a, o.geom.b].some((p) => [w.geom.a, w.geom.b].some((q) => near(p, q, w.geom.thickness)))) set.add(o.handle);
  const joinAt = (w: (typeof walls)[number], p: Vec3): Vec3 | undefined => {
    const tol = Math.max(1e-6, w.geom.thickness * 1e-3);
    const hits = walls.filter((o) => o !== w && (near(o.geom.a, p, tol) || near(o.geom.b, p, tol)));
    if (hits.length !== 1) return undefined;
    const o = hits[0]!;
    return near(o.geom.a, p, tol) ? o.geom.b : o.geom.a;
  };
  app.doc.transaction('Murs', () => {
    for (const w of walls) {
      if (!set.has(w.handle)) continue;
      const pts = wallOutline({ ...w.geom, prev: joinAt(w, w.geom.a), next: joinAt(w, w.geom.b) });
      app.doc.replaceEntity(w.handle, { points: pts } as Partial<NewEntity>);
    }
  });
}

/** Étiquette d'un objet (texte relié par `mep.of`). */
export function labelOf(app: AppHost, handle: string): Text | undefined {
  for (const e of app.doc.all()) if (e.type === 'TEXT' && e.mep?.kind === 'label' && e.mep.of === handle) return e;
  return undefined;
}

/** Hauteur des textes des étiquettes (≈ 2,5 mm au papier à l'échelle d'annotation, 100 mm sinon). */
export function labelHeight(app: AppHost): number {
  const k = Number(app.doc.sysvars.ANNOSCALE) || 1;
  return k > 1 ? 2.5 * k : fromMm(app, 100);
}

/** Crée ou met à jour l'étiquette d'une pièce (au centre du contour). */
export function updateRoomLabel(app: AppHost, room: { handle: string; points: Vec3[]; info: RoomInfo }, extra?: string): void {
  const area = Math.abs(signedArea(room.points)) * toM(app) ** 2;
  const prev = labelOf(app, room.handle);
  const text = roomLabel(room.info, area, extra);
  if (prev) {
    app.doc.replaceEntity(prev.handle, { text } as Partial<NewEntity>);
    return;
  }
  let at = centroid(room.points);
  if (!inside(at, room.points)) at = { ...interiorPoint(room.points), z: room.points[0]?.z ?? 0 };
  app.addEntity({ type: 'TEXT', position: at, height: labelHeight(app), text, rotation: 0, align: 'center', valign: 'middle', layer: layer(app, LAYERS.labels), mep: { kind: 'label', of: room.handle } });
}

/** Texte court de l'étiquette d'un appareil : usage et circuit. */
export const deviceLabelText = (d: DeviceInfo): string => [d.use, d.circuit].filter(Boolean).join(' ');

/** Crée, met à jour ou supprime l'étiquette d'un appareil (à côté du symbole). */
export function updateDeviceLabel(app: AppHost, e: Poly | Insert): void {
  const d = mepOf(e, 'device');
  if (!d) return;
  const text = deviceLabelText(d);
  const prev = labelOf(app, e.handle);
  if (prev && !text) return app.doc.removeEntity(prev.handle);
  if (prev) return app.doc.replaceEntity(prev.handle, { text } as Partial<NewEntity>);
  if (!text) return;
  const pts = e.type === 'POLYLINE' ? e.points : insertCorners(app, e);
  const c = e.type === 'POLYLINE' ? symbolCenter(pts) : e.position;
  let x1 = -Infinity;
  for (const p of pts) x1 = Math.max(x1, p.x);
  const h = labelHeight(app) * 0.8;
  app.addEntity({ type: 'TEXT', position: { x: x1 + h * 0.4, y: c.y, z: c.z }, height: h, text, rotation: 0, align: 'left', valign: 'middle', layer: e.layer, mep: { kind: 'label', of: e.handle } });
}

/** Coins (dans le dessin) de l'encombrement d'une copie de bloc. */
function insertCorners(app: AppHost, e: Insert): Vec3[] {
  const b = app.doc.underlays[e.ref]?.bounds ?? e.bounds;
  const k = e.scale || 1, c = Math.cos(e.rotation), s = Math.sin(e.rotation);
  return [[b.min.x, b.min.y], [b.max.x, b.min.y], [b.max.x, b.max.y], [b.min.x, b.max.y]].map(([x, y]) => ({ x: e.position.x + k * (x! * c - y! * s), y: e.position.y + k * (x! * s + y! * c), z: e.position.z }));
}

export type { WallInfo };
