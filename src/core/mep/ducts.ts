/**
 * Gaines de ventilation : réseaux aérauliques (couleurs, calques), séries de sections rondes et
 * rectangulaires, diamètre équivalent, et raccords trouvés automatiquement (coudes, tés,
 * réductions, transitions rond / rectangulaire) aux sommets et aux jonctions des gaines.
 */
import type { Vec3 } from '../commands/types';
import { detectFittings, elbowAngle, type FittingType } from './pipes';
import type { DuctInfo, DuctNetwork } from './types';

export const DUCT_NETWORKS: Record<DuctNetwork, { label: string; color: string }> = {
  SOU: { label: 'Soufflage', color: '#2d9cdb' },
  REP: { label: 'Reprise', color: '#9b51e0' },
  EXT: { label: 'Extraction', color: '#f2994a' },
  AN: { label: 'Air neuf', color: '#27ae60' },
  REJ: { label: 'Rejet', color: '#8d6e63' },
};
export const DUCT_NETWORK_IDS = Object.keys(DUCT_NETWORKS) as DuctNetwork[];

/** Diamètres normalisés des conduits circulaires (mm, NF EN 1506). */
export const ROUND_SIZES = [80, 100, 125, 160, 200, 250, 315, 355, 400, 450, 500, 560, 630];
/** Côtés usuels des gaines rectangulaires (mm, NF EN 1505). */
export const RECT_SIDES = [100, 150, 200, 250, 300, 400, 500, 600, 800, 1000];

export const ductLayer = (n: DuctNetwork) => `Ventilation-${n}`;

/** Libellé de section : « Ø160 » ou « 400×200 ». */
export function sectionLabel(d: Pick<DuctInfo, 'shape' | 'w' | 'h'>): string {
  const f = (x: number) => String(Math.round(x * 10) / 10).replace('.', ',');
  return d.shape === 'round' ? `Ø${f(d.w)}` : `${f(d.w)}×${f(d.h)}`;
}

/** Section de passage (m²) d'une gaine (dimensions en mm). */
export function ductArea(d: Pick<DuctInfo, 'shape' | 'w' | 'h'>): number {
  return d.shape === 'round' ? (Math.PI * (d.w / 1000) ** 2) / 4 : (d.w / 1000) * (d.h / 1000);
}

/** Diamètre hydraulique (mm) : 4·S/P. */
export function hydraulicDiameter(d: Pick<DuctInfo, 'shape' | 'w' | 'h'>): number {
  return d.shape === 'round' ? d.w : (2 * d.w * d.h) / (d.w + d.h);
}

/** Diamètre équivalent en pertes de charge d'une gaine rectangulaire (Huebscher), mm. */
export function equivalentDiameter(d: Pick<DuctInfo, 'shape' | 'w' | 'h'>): number {
  return d.shape === 'round' ? d.w : (1.3 * (d.w * d.h) ** 0.625) / (d.w + d.h) ** 0.25;
}

/** Plus grande demi-dimension (rayon d'encombrement) en mm. */
export const ductRadius = (d: Pick<DuctInfo, 'shape' | 'w' | 'h'>) => (d.shape === 'round' ? d.w / 2 : Math.hypot(d.w, d.h) / 2);

export interface DuctInput {
  handle: string;
  points: Vec3[];
  info: DuctInfo;
}

export interface DuctFitting {
  type: FittingType | 'transition';
  at: Vec3;
  angle?: number;
  /** Sections raccordées, de la plus grande à la plus petite. */
  sections: Pick<DuctInfo, 'shape' | 'w' | 'h'>[];
  network: DuctNetwork;
  ducts: string[];
}

const sizeKey = (d: Pick<DuctInfo, 'shape' | 'w' | 'h'>) => (d.shape === 'round' ? 1 : 2) * 1e8 + Math.round(d.w) * 1e4 + Math.round(d.h);

/** Libellé d'un raccord de gaine : « Coude 90° Ø160 », « Té 400×200/Ø160 », « Transition 400×200/Ø250 »… */
export function ductFittingLabel(f: Pick<DuctFitting, 'type' | 'angle' | 'sections'>): string {
  const seen = new Set<number>();
  const secs = f.sections.filter((s) => (seen.has(sizeKey(s)) ? false : (seen.add(sizeKey(s)), true)));
  const dia = secs.map(sectionLabel).join('/');
  if (f.type === 'coude') return `Coude ${String(f.angle).replace('.', ',')}° ${dia}`;
  if (f.type === 'te') return `Té${secs.length > 1 ? ' réduit' : ''} ${dia}`;
  if (f.type === 'croix') return `Croix ${dia}`;
  if (f.type === 'reduction') return `Réduction ${dia}`;
  if (f.type === 'transition') return `Transition ${dia}`;
  return `Manchon ${dia}`;
}

/**
 * Raccords d'un réseau de gaines : mêmes règles que les tuyaux (coudes aux sommets, jonctions
 * bout à bout, piquages) ; une jonction entre une gaine ronde et une rectangulaire est une transition.
 */
export function detectDuctFittings(ducts: DuctInput[], tol: number): DuctFitting[] {
  const byHandle = new Map(ducts.map((d) => [d.handle, d]));
  const raw = detectFittings(
    ducts.map((d) => ({ handle: d.handle, points: d.points, info: { kind: 'pipe', network: 'EF', material: '', de: sizeKey(d.info), ep: 0, slope: 0 } })),
    tol,
  );
  return raw.map((f) => {
    const list = f.pipes.map((h) => byHandle.get(h)!).filter(Boolean);
    const sections = list.map((d) => ({ shape: d.info.shape, w: d.info.w, h: d.info.h })).sort((a, b) => ductArea(b) - ductArea(a));
    const shapes = new Set(sections.map((s) => s.shape));
    const type = f.type === 'reduction' && shapes.size > 1 ? 'transition' : f.type === 'manchon' && shapes.size > 1 ? 'transition' : f.type;
    return { type, at: f.at, ...(f.angle !== undefined ? { angle: f.angle } : {}), sections, network: list[0]?.info.network ?? 'SOU', ducts: f.pipes };
  });
}

/** Regroupe des raccords identiques (libellé → nombre). */
export function countDuctFittings(list: DuctFitting[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const f of list) {
    const k = `${DUCT_NETWORKS[f.network].label} — ${ductFittingLabel(f)}`;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

export { elbowAngle };
