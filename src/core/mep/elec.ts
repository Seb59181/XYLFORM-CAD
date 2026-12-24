/**
 * Électricité (logement, NF C 15-100) : appareils et leurs symboles en plan, circuits (section,
 * protection, nombre de points), répartition sous dispositifs différentiels 30 mA, chute de
 * tension, contrôles par pièce et schéma unifilaire. Règles usuelles résumées : vérifier avec le
 * texte de la norme en vigueur pour une installation réelle.
 */
import type { Vec3 } from '../commands/types';
import type { NewEntity } from '../document/Document';
import { inside, signedArea } from './building';
import type { DeviceInfo, DeviceType, RoomInfo } from './types';

export const DEVICES: Record<DeviceType, { label: string; short: string; power: number; circuit: CircuitKind | null }> = {
  socket: { label: 'Prise de courant 16 A', short: 'PC', power: 0, circuit: 'prises' },
  socket20: { label: 'Prise spécialisée 20 A', short: 'PS', power: 2500, circuit: 'specialise' },
  socket32: { label: 'Sortie cuisson 32 A', short: '32A', power: 7000, circuit: 'cuisson' },
  light: { label: 'Point lumineux (DCL)', short: 'PL', power: 75, circuit: 'eclairage' },
  switch: { label: 'Interrupteur', short: 'I', power: 0, circuit: 'eclairage' },
  twoWay: { label: 'Va-et-vient', short: 'VV', power: 0, circuit: 'eclairage' },
  panel: { label: 'Tableau de répartition', short: 'TGBT', power: 0, circuit: null },
  waterHeater: { label: 'Chauffe-eau', short: 'CE', power: 2400, circuit: 'specialise' },
  heater: { label: 'Radiateur électrique', short: 'RAD', power: 1500, circuit: 'chauffage' },
  vmc: { label: 'VMC', short: 'VMC', power: 50, circuit: 'vmc' },
  rj45: { label: 'Prise RJ45', short: 'RJ45', power: 0, circuit: null },
  tv: { label: 'Prise TV', short: 'TV', power: 0, circuit: null },
};

export const DEVICE_TYPES = Object.keys(DEVICES) as DeviceType[];

export type CircuitKind = 'eclairage' | 'prises' | 'specialise' | 'cuisson' | 'chauffage' | 'vmc';

export const CIRCUIT_LABELS: Record<CircuitKind, string> = { eclairage: 'Éclairage', prises: 'Prises', specialise: 'Prise spécialisée', cuisson: 'Cuisson', chauffage: 'Chauffage', vmc: 'VMC' };

/** Symbole en plan (une polyligne) d'un appareil, centré en `c`, de demi-taille `r`. */
export function deviceSymbol(t: DeviceType, c: Vec3, r: number): { points: Vec3[]; bulges: number[]; closed: boolean } {
  const P = (x: number, y: number): Vec3 => ({ x: c.x + x * r, y: c.y + y * r, z: c.z });
  const q = Math.tan(Math.PI / 8);
  const a = Math.SQRT1_2;
  switch (t) {
    case 'socket':
    case 'socket20':
    case 'socket32':
      // demi-cercle sur un trait, pied vers le mur
      return { points: [P(0, -1.2), P(0, 0), P(1, 0), P(-1, 0), P(0, 0)], bulges: [0, 0, 1, 0, 0], closed: false };
    case 'light':
      // cercle barré d'une croix
      return { points: [P(a, a), P(-a, -a), P(-a, a), P(a, -a), P(a, a), P(-a, a), P(-a, -a), P(a, -a)], bulges: [0, -q, 0, q, q, q, q, 0], closed: false };
    case 'switch':
    case 'twoWay': {
      const pts = [P(0.5 * a, 0.5 * a), P(-0.5 * a, -0.5 * a), P(0.5 * a, 0.5 * a), P(1.4, 1.4), P(1.4 + (t === 'twoWay' ? 0.5 : 0.4), 1.4 - 0.4)];
      if (t === 'twoWay') pts.push(P(1.4, 1.4), P(1.0, 1.8));
      return { points: pts, bulges: pts.map((_, i) => (i < 2 ? 1 : 0)), closed: false };
    }
    case 'panel':
      return { points: [P(-1.5, -0.6), P(1.5, -0.6), P(1.5, 0.6), P(-1.5, 0.6), P(-1.5, -0.6), P(1.5, 0.6)], bulges: [0, 0, 0, 0, 0, 0], closed: false };
    case 'heater':
      return { points: [P(-1.5, -0.4), P(1.5, -0.4), P(1.5, 0.4), P(-1.5, 0.4), P(-1.5, -0.4), P(-0.75, 0.4), P(0, -0.4), P(0.75, 0.4), P(1.5, -0.4)], bulges: Array(9).fill(0), closed: false };
    case 'waterHeater':
      return { points: [P(1, 0), P(-1, 0), P(1, 0), P(0, 1), P(0, -1)], bulges: [1, 1, 0, 0, 0], closed: false };
    case 'vmc':
      return { points: [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), P(-1, -1), P(1, 1)], bulges: Array(6).fill(0), closed: false };
    default:
      // triangle (courants faibles)
      return { points: [P(-1, -0.8), P(1, -0.8), P(0, 0.9)], bulges: [0, 0, 0], closed: true };
  }
}

export interface DeviceInput {
  handle: string;
  at: Vec3;
  info: DeviceInfo;
}

export interface Circuit {
  name: string;
  kind: CircuitKind | 'mixte';
  devices: DeviceInput[];
  /** Section (mm²) et calibre (A). */
  section: number;
  rating: number;
  points: number;
  power: number;
  /** Longueur de câble estimée (m), chute de tension (%). */
  length: number;
  dU: number;
  /** Différentiel (numéro, à partir de 1). */
  rcd: number;
  issues: string[];
}

/** Section et calibre d'un circuit, nombre maximal de points, selon son type. */
export function circuitRule(kind: CircuitKind, points: number, power: number): { section: number; rating: number; max: number } {
  switch (kind) {
    case 'eclairage':
      return { section: 1.5, rating: 16, max: 8 };
    case 'prises':
      return points > 8 ? { section: 2.5, rating: 20, max: 12 } : { section: 2.5, rating: 20, max: 12 };
    case 'specialise':
      return { section: 2.5, rating: 20, max: 1 };
    case 'cuisson':
      return { section: 6, rating: 32, max: 1 };
    case 'chauffage':
      return power <= 2250 ? { section: 1.5, rating: 10, max: 99 } : power <= 3500 ? { section: 1.5, rating: 16, max: 99 } : { section: 2.5, rating: 20, max: 99 };
    case 'vmc':
      return { section: 1.5, rating: 2, max: 1 };
  }
}

const manhattan = (a: Vec3, b: Vec3) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/**
 * Circuits du tableau : appareils regroupés par nom de circuit, type, section, calibre,
 * longueur estimée (cheminement en équerre depuis le tableau, de proche en proche, + 2 m de
 * descente par point), chute de tension (ρ = 0,023 Ω.mm²/m, monophasé 230 V) et contrôles.
 */
export function buildCircuits(devices: DeviceInput[], panel: Vec3 | null, toM: number, areaM2: number): { circuits: Circuit[]; rcds: { n: number; rating: number; circuits: string[] }[]; issues: string[] } {
  const byName = new Map<string, DeviceInput[]>();
  for (const d of devices) {
    if (!d.info.circuit || DEVICES[d.info.device].circuit === null) continue;
    const l = byName.get(d.info.circuit) ?? [];
    l.push(d);
    byName.set(d.info.circuit, l);
  }
  const circuits: Circuit[] = [];
  for (const [name, list] of [...byName.entries()].sort((a, b) => a[0].localeCompare(b[0], 'fr', { numeric: true }))) {
    const kinds = new Set(list.map((d) => DEVICES[d.info.device].circuit!));
    const issues: string[] = [];
    let kind: CircuitKind | 'mixte' = [...kinds][0]!;
    if (kinds.size > 1) {
      kind = 'mixte';
      issues.push(`mélange ${[...kinds].map((k) => CIRCUIT_LABELS[k].toLowerCase()).join(' + ')} sur le même circuit`);
    }
    const counted = list.filter((d) => d.info.device !== 'switch' && d.info.device !== 'twoWay');
    const points = counted.length;
    const power = list.reduce((s, d) => s + (d.info.power || 0), 0);
    const rule = circuitRule(kind === 'mixte' ? 'prises' : kind, points, power);
    if (points > rule.max) issues.push(`${points} points pour ${rule.max} au plus`);
    // longueur : de proche en proche depuis le tableau
    let L = 0;
    if (panel) {
      let at = panel;
      const left = [...list];
      while (left.length) {
        let bi = 0;
        for (let i = 1; i < left.length; i++) if (manhattan(at, left[i]!.at) < manhattan(at, left[bi]!.at)) bi = i;
        L += manhattan(at, left[bi]!.at) * toM + 2;
        at = left.splice(bi, 1)[0]!.at;
      }
    }
    const I = power > 0 ? Math.min(rule.rating, power / 230) : rule.rating;
    const dU = L > 0 ? (100 * 2 * 0.023 * L * I) / (rule.section * 230) : 0;
    const limit = kind === 'eclairage' ? 3 : 5;
    if (dU > limit) issues.push(`chute de tension ${dU.toFixed(1).replace('.', ',')} % > ${limit} %`);
    circuits.push({ name, kind, devices: list, section: rule.section, rating: rule.rating, points, power, length: Math.round(L * 10) / 10, dU: Math.round(dU * 100) / 100, rcd: 0, issues });
  }
  // différentiels 30 mA type A : au moins 1 (≤ 35 m²), 2 (≤ 100 m²) ou 3, 8 circuits au plus chacun
  const minRcd = areaM2 <= 35 ? 1 : areaM2 <= 100 ? 2 : 3;
  const nRcd = Math.max(minRcd, Math.ceil(circuits.length / 8));
  // circuits spécialisés répartis d'abord, puis éclairage et prises en alternance
  const order = [...circuits].sort((a, b) => rank(a.kind) - rank(b.kind));
  order.forEach((c, i) => (c.rcd = (i % nRcd) + 1));
  const rcds = Array.from({ length: nRcd }, (_, i) => {
    const cs = circuits.filter((c) => c.rcd === i + 1);
    const heavy = cs.some((c) => c.kind === 'chauffage' || c.kind === 'cuisson');
    return { n: i + 1, rating: areaM2 <= 35 && nRcd === 1 && !heavy ? 25 : heavy ? 63 : 40, circuits: cs.map((c) => c.name) };
  });
  const issues: string[] = [];
  if (!panel && circuits.length) issues.push('Pas de tableau dans le dessin : longueurs et chutes de tension non calculées.');
  const unassigned = devices.filter((d) => !d.info.circuit && DEVICES[d.info.device].circuit !== null).length;
  if (unassigned) issues.push(`${unassigned} appareil(s) sans circuit (CIRCUIT ou option Auto).`);
  return { circuits, rcds, issues };
}

const rank = (k: Circuit['kind']) => (k === 'cuisson' ? 0 : k === 'specialise' ? 1 : k === 'chauffage' ? 2 : k === 'vmc' ? 3 : k === 'eclairage' ? 4 : 5);

/**
 * Affectation automatique des appareils sans circuit : un circuit par appareil spécialisé,
 * éclairage par 8 points, prises par 12 (cuisine à part, 6 prises par circuit), chauffage par
 * 3 500 W. Les noms continuent la numérotation existante (C1, C2…).
 */
export function autoCircuits(devices: DeviceInput[], roomOf: (d: DeviceInput) => RoomInfo | undefined): Map<string, string> {
  const used = new Set(devices.map((d) => d.info.circuit).filter(Boolean));
  let n = 1;
  const next = () => {
    while (used.has(`C${n}`)) n++;
    used.add(`C${n}`);
    return `C${n}`;
  };
  const out = new Map<string, string>();
  const free = devices.filter((d) => !d.info.circuit && DEVICES[d.info.device].circuit !== null);
  // proches entre eux : tri par position
  free.sort((a, b) => a.at.x - b.at.x || a.at.y - b.at.y);
  const fill = (list: DeviceInput[], max: number, count: (d: DeviceInput) => number = () => 1) => {
    let name = '', used2 = 0;
    for (const d of list) {
      const c = count(d);
      if (!name || used2 + c > max) (name = next()), (used2 = 0);
      out.set(d.handle, name);
      used2 += c;
    }
  };
  for (const d of free.filter((d) => ['specialise', 'cuisson', 'vmc'].includes(DEVICES[d.info.device].circuit!))) out.set(d.handle, next());
  const lights = free.filter((d) => DEVICES[d.info.device].circuit === 'eclairage');
  fill(lights, 8, (d) => (d.info.device === 'light' ? 1 : 0));
  const sockets = free.filter((d) => DEVICES[d.info.device].circuit === 'prises');
  fill(sockets.filter((d) => roomOf(d)?.usage === 'cuisine'), 6);
  fill(sockets.filter((d) => roomOf(d)?.usage !== 'cuisine'), 12);
  fill(free.filter((d) => DEVICES[d.info.device].circuit === 'chauffage'), 3500, (d) => d.info.power || 1500);
  return out;
}

/** Équipement minimal d'une pièce (prises de courant 16 A, points lumineux) selon son usage. */
export function roomRequirements(usage: string, areaM2: number): { sockets: number; lights: number } {
  switch (usage) {
    case 'sejour':
      return { sockets: Math.min(7, Math.max(5, Math.ceil(areaM2 / 4))), lights: 1 };
    case 'sejourcuisine':
      return { sockets: Math.min(7, Math.max(5, Math.ceil(Math.max(0, areaM2 - 8) / 4))) + 6, lights: 2 };
    case 'chambre':
    case 'bureau':
      return { sockets: 3, lights: 1 };
    case 'cuisine':
      return { sockets: areaM2 > 4 ? 6 : 3, lights: 1 };
    case 'sdb':
      return { sockets: 1, lights: 1 };
    case 'circulation':
      return { sockets: areaM2 >= 4 ? 1 : 0, lights: 1 };
    case 'wc':
      return { sockets: 0, lights: 1 };
    default:
      return { sockets: 0, lights: 0 };
  }
}

/** Contrôle des pièces : prises et points lumineux présents dans chaque contour de pièce. */
export function checkRooms(rooms: { points: Vec3[]; info: RoomInfo }[], devices: DeviceInput[], toM: number): string[] {
  const out: string[] = [];
  for (const r of rooms) {
    const A = Math.abs(signedArea(r.points)) * toM * toM;
    const req = roomRequirements(r.info.usage, A);
    const inRoom = devices.filter((d) => inside(d.at, r.points));
    const s = inRoom.filter((d) => d.info.device === 'socket').length;
    const l = inRoom.filter((d) => d.info.device === 'light').length;
    const name = `${r.info.number ? r.info.number + ' ' : ''}${r.info.name}`;
    if (s < req.sockets) out.push(`${name} : ${s} prise(s) 16 A pour ${req.sockets} au minimum.`);
    if (l < req.lights) out.push(`${name} : pas de point lumineux.`);
  }
  const all = devices.map((d) => d.info.device);
  if (rooms.some((r) => r.info.usage === 'cuisine')) {
    if (!all.includes('socket32')) out.push('Logement : pas de sortie cuisson 32 A.');
    if (all.filter((d) => d === 'socket20').length < 3) out.push('Logement : moins de 3 prises spécialisées 20 A (lave-linge, lave-vaisselle, four…).');
  }
  return out;
}

const fmt = (x: number) => String(x).replace('.', ',');

/** Schéma unifilaire du tableau (traits et textes), coin haut gauche en `o`, hauteur de texte `h`. */
export function singleLine(circuits: Circuit[], rcds: { n: number; rating: number; circuits: string[] }[], o: Vec3, h: number): NewEntity[] {
  const out: NewEntity[] = [];
  const P = (x: number, y: number): Vec3 => ({ x: o.x + x * h, y: o.y + y * h, z: o.z });
  const line = (x0: number, y0: number, x1: number, y1: number) => out.push({ type: 'LINE', start: P(x0, y0), end: P(x1, y1) });
  const rect = (x0: number, y0: number, x1: number, y1: number) => out.push({ type: 'POLYLINE', points: [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)], closed: true });
  const text = (x: number, y: number, s: string, hh = h, rotation = 0, align: 'left' | 'center' = 'left') => out.push({ type: 'TEXT', position: P(x, y), height: hh, text: s, rotation, align, valign: 'middle' });
  const step = 6;
  const width = Math.max(1, circuits.length) * step + rcds.length * step;
  text(0, 2, 'Schéma unifilaire — tableau de répartition', h * 1.4);
  // arrivée et appareil général de coupure
  rect(0, -1, 4, -5);
  text(5, -3, 'AGCP 500 mA');
  line(2, -5, 2, -8);
  line(2, -8, 2 + width, -8);
  let x = 2;
  for (const r of rcds) {
    const cs = circuits.filter((c) => c.rcd === r.n);
    const x0 = x + step / 2;
    line(x0, -8, x0, -10);
    rect(x0 - 1.5, -10, x0 + 1.5, -14);
    text(x0, -15, `ID${r.n} ${r.rating} A 30 mA type A`, h * 0.8, 0, 'center');
    line(x0, -14, x0, -17);
    const span = Math.max(1, cs.length) * step;
    line(x0, -17, x0 + span - step, -17);
    cs.forEach((c, i) => {
      const cx = x0 + i * step;
      line(cx, -17, cx, -19);
      rect(cx - 1, -19, cx + 1, -22);
      line(cx, -22, cx, -26);
      const desc = `${c.name} ${c.kind === 'mixte' ? 'Mixte' : CIRCUIT_LABELS[c.kind]} — ${c.rating} A — ${fmt(c.section)} mm² — ${c.points} pt${c.points > 1 ? 's' : ''}${c.dU ? ` — ΔU ${fmt(c.dU)} %` : ''}`;
      text(cx, -27, desc, h * 0.8, -Math.PI / 2);
    });
    x += span + step;
  }
  return out;
}
