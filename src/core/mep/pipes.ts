/**
 * Tuyauteries : réseaux (couleurs, calques, gravitaire ou sous pression), séries de diamètres par
 * matériau, pente des réseaux gravitaires, et détection automatique des raccords (coudes, tés,
 * réductions, manchons, croix) aux sommets et aux jonctions entre tuyaux.
 */
import type { Vec3 } from '../commands/types';
import type { Network, PipeInfo } from './types';

export const NETWORKS: Record<Network, { label: string; color: string; gravity: boolean; materials: string[] }> = {
  EF: { label: 'Eau froide', color: '#2f80ed', gravity: false, materials: ['multicouche', 'per', 'cuivre'] },
  ECS: { label: 'Eau chaude sanitaire', color: '#eb5757', gravity: false, materials: ['multicouche', 'per', 'cuivre'] },
  BECS: { label: 'Bouclage ECS', color: '#f78fb3', gravity: false, materials: ['multicouche', 'cuivre'] },
  CHA: { label: 'Chauffage aller', color: '#f2994a', gravity: false, materials: ['multicouche', 'cuivre', 'acier', 'per'] },
  CHR: { label: 'Chauffage retour', color: '#56ccf2', gravity: false, materials: ['multicouche', 'cuivre', 'acier', 'per'] },
  EU: { label: 'Eaux usées', color: '#a1887f', gravity: true, materials: ['pvc'] },
  EV: { label: 'Eaux vannes', color: '#795548', gravity: true, materials: ['pvc'] },
  EP: { label: 'Eaux pluviales', color: '#27ae60', gravity: true, materials: ['pvc'] },
  GAZ: { label: 'Gaz', color: '#f2c94c', gravity: false, materials: ['cuivre', 'acier'] },
};

export const NETWORK_IDS = Object.keys(NETWORKS) as Network[];

/** Séries (diamètre extérieur × épaisseur, mm). */
export const PIPE_SERIES: Record<string, { label: string; sizes: [number, number][] }> = {
  cuivre: { label: 'Cuivre', sizes: [[10, 1], [12, 1], [14, 1], [16, 1], [18, 1], [22, 1], [28, 1], [32, 1], [35, 1.2], [42, 1.2], [54, 1.5]] },
  per: { label: 'PER', sizes: [[12, 1.1], [16, 1.5], [20, 1.9], [25, 2.3], [32, 2.9]] },
  multicouche: { label: 'Multicouche', sizes: [[16, 2], [20, 2], [26, 3], [32, 3], [40, 3.5], [50, 4], [63, 4.5]] },
  pvc: { label: 'PVC évacuation', sizes: [[32, 3], [40, 3], [50, 3], [63, 3], [80, 3], [100, 3], [125, 3.2], [160, 3.2]] },
  acier: { label: 'Acier noir', sizes: [[17.2, 2.35], [21.3, 2.65], [26.9, 2.65], [33.7, 3.25], [42.4, 3.25], [48.3, 3.25], [60.3, 3.65]] },
};

export const sizeLabel = (de: number, ep: number) => `${String(de).replace('.', ',')}×${String(ep).replace('.', ',')}`;
export const pipeLayer = (n: Network) => `Plomberie-${n}`;

/** Pente par défaut des réseaux gravitaires (%) : 1 cm/m (eaux usées et vannes, DTU 60.11 : 1 à 3 %). */
export const DEFAULT_SLOPE = 1;

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (v: Vec3) => Math.hypot(v.x, v.y, v.z);
const hlen = (v: Vec3) => Math.hypot(v.x, v.y);

/**
 * Altitudes d'un tracé gravitaire : chaque tronçon horizontal descend de `slope` % de sa longueur
 * en plan dans le sens du tracé (sens de l'écoulement) ; les chutes verticales gardent leur hauteur.
 */
export function applySlope(points: Vec3[], slope: number, startZ = points[0]?.z ?? 0): Vec3[] {
  if (!points.length) return [];
  const out: Vec3[] = [{ ...points[0]!, z: startZ }];
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1]!, q = points[i]!;
    const h = hlen(sub(q, p));
    const z = h < 1e-9 ? out[i - 1]!.z + (q.z - p.z) : out[i - 1]!.z - (slope / 100) * h;
    out.push({ ...q, z });
  }
  return out;
}

/** Longueur développée d'un tracé (unités du dessin). */
export function pathLength(points: Vec3[]): number {
  let s = 0;
  for (let i = 1; i < points.length; i++) s += len(sub(points[i]!, points[i - 1]!));
  return s;
}

export interface PipeInput {
  handle: string;
  points: Vec3[];
  info: PipeInfo;
}

export type FittingType = 'coude' | 'te' | 'croix' | 'manchon' | 'reduction';

export interface Fitting {
  type: FittingType;
  at: Vec3;
  /** Angle du coude (°), arrondi à l'angle normalisé le plus proche. */
  angle?: number;
  /** Diamètres extérieurs raccordés (mm), du plus grand au plus petit. */
  de: number[];
  network: Network;
  material: string;
  pipes: string[];
}

export const FITTING_LABELS: Record<FittingType, string> = { coude: 'Coude', te: 'Té', croix: 'Croix', manchon: 'Manchon', reduction: 'Réduction' };

/** Angles normalisés des coudes (°). */
const ELBOW_ANGLES = [15, 22.5, 30, 45, 67.5, 87.5, 90];

export const elbowAngle = (deg: number) => ELBOW_ANGLES.reduce((b, a) => (Math.abs(a - deg) < Math.abs(b - deg) ? a : b), 90);

/** Libellé d'un raccord : « Coude 90° Ø22 », « Té réduit 26/20 »… */
export function fittingLabel(f: Pick<Fitting, 'type' | 'angle' | 'de'>): string {
  const ds = [...new Set(f.de)].sort((a, b) => b - a);
  const dia = ds.map((d) => String(d).replace('.', ',')).join('/');
  if (f.type === 'coude') return `Coude ${String(f.angle).replace('.', ',')}° Ø${dia}`;
  if (f.type === 'te') return `Té${ds.length > 1 ? ' réduit' : ''} Ø${dia}`;
  if (f.type === 'croix') return `Croix Ø${dia}`;
  if (f.type === 'reduction') return `Réduction Ø${dia}`;
  return `Manchon Ø${dia}`;
}

/** Angle de déviation (°) entre deux directions successives (0 : alignées). */
function deviation(u: Vec3, v: Vec3): number {
  const c = dot(u, v) / (len(u) * len(v) || 1);
  return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
}

/**
 * Raccords d'un ensemble de tuyaux : coudes aux sommets intérieurs, puis aux jonctions
 * (extrémités confondues : manchon / réduction / coude / té / croix ; extrémité posée sur un autre
 * tuyau : té de piquage). `tol` : distance de jonction (unités du dessin).
 */
export function detectFittings(pipes: PipeInput[], tol: number): Fitting[] {
  const out: Fitting[] = [];
  for (const p of pipes) {
    for (let i = 1; i < p.points.length - 1; i++) {
      const u = sub(p.points[i]!, p.points[i - 1]!), v = sub(p.points[i + 1]!, p.points[i]!);
      if (len(u) < 1e-9 || len(v) < 1e-9) continue;
      const a = deviation(u, v);
      if (a < 2) continue;
      out.push({ type: 'coude', at: p.points[i]!, angle: elbowAngle(a), de: [p.info.de], network: p.info.network, material: p.info.material, pipes: [p.handle] });
    }
  }
  // extrémités : direction sortante (vers l'intérieur du tuyau)
  type End = { pipe: PipeInput; at: Vec3; dir: Vec3; used: boolean };
  const ends: End[] = [];
  for (const p of pipes) {
    const n = p.points.length;
    if (n < 2) continue;
    ends.push({ pipe: p, at: p.points[0]!, dir: sub(p.points[1]!, p.points[0]!), used: false });
    ends.push({ pipe: p, at: p.points[n - 1]!, dir: sub(p.points[n - 2]!, p.points[n - 1]!), used: false });
  }
  for (let i = 0; i < ends.length; i++) {
    const e = ends[i]!;
    if (e.used) continue;
    const group = [e];
    for (let j = i + 1; j < ends.length; j++) {
      const f = ends[j]!;
      if (!f.used && f.pipe !== e.pipe && len(sub(f.at, e.at)) <= tol) group.push(f);
    }
    // extrémité posée sur un tuyau (piquage) : le tuyau traversant compte pour deux branches
    const through: PipeInput[] = [];
    for (const p of pipes) {
      if (group.some((g) => g.pipe === p)) continue;
      if (onPipe(p.points, e.at, tol)) through.push(p);
    }
    for (const g of group) g.used = true;
    const des = [...group.map((g) => g.pipe.info.de), ...through.flatMap((p) => [p.info.de, p.info.de])];
    const branches = group.length + 2 * through.length;
    if (branches < 2) continue;
    const base = { at: e.at, de: des.sort((a, b) => b - a), network: e.pipe.info.network, material: e.pipe.info.material, pipes: [...group.map((g) => g.pipe.handle), ...through.map((p) => p.handle)] };
    if (branches === 2) {
      const a = deviation({ x: -group[0]!.dir.x, y: -group[0]!.dir.y, z: -group[0]!.dir.z }, group[1]!.dir);
      if (a >= 2) out.push({ type: 'coude', angle: elbowAngle(a), ...base });
      else out.push({ type: des[0] !== des[1] ? 'reduction' : 'manchon', ...base });
    } else out.push({ type: branches === 3 ? 'te' : 'croix', ...base });
  }
  return out;
}

/** Point sur un tracé, hors de ses extrémités. */
function onPipe(points: Vec3[], p: Vec3, tol: number): boolean {
  const n = points.length;
  if (len(sub(points[0]!, p)) <= tol || len(sub(points[n - 1]!, p)) <= tol) return false;
  for (let i = 1; i < n; i++) {
    const a = points[i - 1]!, b = points[i]!;
    const ab = sub(b, a);
    const L2 = dot(ab, ab);
    if (L2 < 1e-18) continue;
    const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / L2));
    const q = { x: a.x + ab.x * t, y: a.y + ab.y * t, z: a.z + ab.z * t };
    if (len(sub(p, q)) <= tol) return true;
  }
  return false;
}

/** Regroupe des raccords identiques (libellé → nombre). */
export function countFittings(list: Fitting[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const f of list) {
    const k = `${NETWORKS[f.network].label} — ${fittingLabel(f)}`;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}
