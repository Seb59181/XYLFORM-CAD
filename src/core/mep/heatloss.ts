/**
 * Déperditions de base par pièce, méthode NF EN 12831 (simplifiée) :
 *   Φ_HL = Φ_T (transmission) + Φ_V (renouvellement d'air) + Φ_RH (relance).
 * Φ_T = Σ A·(U + ΔU_pt)·b·(θint − θe) vers l'extérieur et les locaux non chauffés,
 *     + Σ A·U·(θint − θvoisin) vers les pièces chauffées voisines (valeur signée) ;
 * Φ_V = 0,34·q·(θint − θe)·(1 − η) ; Φ_RH = A_sol·f_RH.
 * Dimensions intérieures (contours des pièces le long des faces des murs).
 */
import type { Vec3 } from '../commands/types';
import { alongWall, frame, signedArea } from './building';
import type { CeilingType, FloorType, OpeningInfo, RoomInfo, WallGeometry, WallInfo } from './types';

export interface Climate {
  /** Température extérieure de base (°C). */
  te: number;
  /** Majoration des ponts thermiques ΔU (W/m².K) sur les parois donnant sur l'extérieur. */
  dUtb: number;
  /** Puissance de relance (W/m² de plancher), 0 sans intermittence. */
  fRH: number;
  /** Rendement de récupération de la ventilation (double flux), 0 en simple flux. */
  eta: number;
}

export const DEFAULT_CLIMATE: Climate = { te: -7, dUtb: 0.1, fRH: 0, eta: 0 };

/** Facteurs de réduction b indicatifs (planchers et plafonds). */
export const FLOOR_B: Record<FloorType, { label: string; b: number }> = {
  'terre-plein': { label: 'Sur terre-plein', b: 0.5 },
  'vide-sanitaire': { label: 'Sur vide sanitaire', b: 0.8 },
  lnc: { label: 'Sur local non chauffé', b: 0.6 },
  exterieur: { label: 'Sur extérieur (porche)', b: 1 },
  chauffe: { label: 'Sur local chauffé', b: 0 },
};
export const CEILING_B: Record<CeilingType, { label: string; b: number }> = {
  combles: { label: 'Combles perdus', b: 0.9 },
  toiture: { label: 'Toiture, terrasse', b: 1 },
  lnc: { label: 'Local non chauffé', b: 0.6 },
  chauffe: { label: 'Local chauffé', b: 0 },
};

export interface RoomInput {
  handle: string;
  points: Vec3[];
  info: RoomInfo;
}
export interface WallInput {
  handle: string;
  geom: WallGeometry;
  info: WallInfo;
}

/** Ouverture rattachée à son mur : position du bord le long de l'axe et largeur. */
export interface OpeningInput {
  wall: string;
  at: number;
  width: number;
  info: OpeningInfo;
}

export interface LossLine {
  label: string;
  /** Aire (m²). */
  area: number;
  U: number;
  /** Écart de température effectif (°C, b compris). */
  dT: number;
  /** W */
  phi: number;
}

export interface RoomLoss {
  handle: string;
  name: string;
  number: string;
  tInt: number;
  /** m², m³ */
  area: number;
  volume: number;
  phiT: number;
  phiV: number;
  phiRH: number;
  total: number;
  lines: LossLine[];
  /** Remarques (mur intérieur sans pièce voisine…). */
  notes: string[];
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * Calcule les déperditions des pièces. `toM` convertit l'unité du dessin en mètres
 * (0,001 pour un dessin en millimètres).
 */
export function heatLoss(rooms: RoomInput[], walls: WallInput[], openings: OpeningInput[], c: Climate, toM: number): RoomLoss[] {
  const out: RoomLoss[] = [];
  for (const room of rooms) {
    const r = room.info;
    const H = r.height * toM;
    const area = Math.abs(signedArea(room.points)) * toM * toM;
    const volume = area * H;
    const dTe = r.tInt - c.te;
    const lines: LossLine[] = [];
    const notes: string[] = [];
    const push = (label: string, A: number, U: number, dT: number) => {
      if (A <= 1e-6 || U <= 0) return;
      lines.push({ label, area: A, U, dT, phi: A * U * dT });
    };
    for (const [wall, overlap, side] of faces(room, walls)) {
      const w = wall.info;
      const hWall = Math.min(H, w.height * toM);
      // ouvertures de ce mur dans la partie commune
      let aOpen = 0;
      const ops: { o: OpeningInfo; A: number }[] = [];
      for (const op of openings) {
        if (op.wall !== wall.handle) continue;
        const l = Math.max(0, Math.min(op.at + op.width, overlap[1]) - Math.max(op.at, overlap[0])) * toM;
        if (l <= 0) continue;
        const A = l * Math.min(op.info.height * toM, hWall);
        aOpen += A;
        ops.push({ o: op.info, A });
      }
      const aWall = Math.max(0, (overlap[1] - overlap[0]) * toM * hWall - aOpen);
      const wname = w.compo || 'Mur';
      if (w.side === 'ext') {
        push(`${wname} (extérieur)`, aWall, w.U + c.dUtb, dTe);
        for (const { o, A } of ops) push(o.type === 'door' ? 'Porte' : o.type === 'window' ? 'Fenêtre' : 'Porte-fenêtre', A, o.U + c.dUtb, dTe);
      } else {
        // pièce chauffée de l'autre côté ?
        const other = w.side === 'int' ? neighbour(room, wall, side, overlap, rooms) : undefined;
        const tAdj = other ? other.info.tInt : undefined;
        const dT = tAdj !== undefined ? r.tInt - tAdj : (w.bLnc ?? 0.5) * dTe;
        if (w.side === 'int' && !other) notes.push(`${wname} : pas de pièce de l’autre côté, compté vers un local non chauffé (b = ${w.bLnc ?? 0.5}).`);
        const to = other ? ` (vers ${other.info.name})` : ' (local non chauffé)';
        if (Math.abs(dT) > 1e-9) {
          push(`${wname}${to}`, aWall, w.U, dT);
          for (const { o, A } of ops) push(`${o.type === 'door' ? 'Porte' : 'Baie'}${to}`, A, o.U, dT);
        }
      }
    }
    const fb = FLOOR_B[r.floor]?.b ?? 0;
    if (fb > 0) push(`Plancher bas (${FLOOR_B[r.floor].label.toLowerCase()})`, area, r.Ufloor + (r.floor === 'exterieur' ? c.dUtb : 0), fb * dTe);
    const cb = CEILING_B[r.ceiling]?.b ?? 0;
    if (cb > 0) push(`Plafond (${CEILING_B[r.ceiling].label.toLowerCase()})`, area, r.Uceil + (r.ceiling === 'toiture' ? c.dUtb : 0), cb * dTe);
    const phiT = lines.reduce((s, l) => s + l.phi, 0);
    const q = r.flow > 0 ? r.flow : r.airChange * volume;
    const phiV = 0.34 * q * dTe * (1 - Math.max(0, Math.min(0.95, c.eta)));
    const phiRH = area * c.fRH;
    out.push({ handle: room.handle, name: r.name, number: r.number, tInt: r.tInt, area: Math.round(area * 100) / 100, volume: round1(volume), phiT: Math.round(phiT), phiV: Math.round(phiV), phiRH: Math.round(phiRH), total: Math.round(phiT + phiV + phiRH), lines, notes });
  }
  return out;
}

/**
 * Faces de murs bordant la pièce : pour chaque côté du contour posé sur une face d'un mur, le mur,
 * l'intervalle commun le long de son axe et le côté de la face (1 : gauche).
 */
export function faces(room: RoomInput, walls: WallInput[]): [WallInput, [number, number], 1 | -1][] {
  const out: [WallInput, [number, number], 1 | -1][] = [];
  const pts = room.points;
  for (const wall of walls) {
    const w = wall.geom;
    const { d, L } = frame(w.a, w.b);
    const tol = Math.max(w.thickness * 0.05, 1e-6 * (L + w.thickness));
    const spans: [number, number][] = [];
    let side: 1 | -1 = 1;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
      const e = { x: q.x - p.x, y: q.y - p.y };
      const le = Math.hypot(e.x, e.y);
      if (le < 1e-9 || Math.abs((e.x * d.y - e.y * d.x) / le) > 0.01) continue;
      const P = alongWall(w, p), Q = alongWall(w, q);
      if (Math.abs(Math.abs(P.v) - w.thickness / 2) > tol || Math.abs(Math.abs(Q.v) - w.thickness / 2) > tol || Math.sign(P.v) !== Math.sign(Q.v)) continue;
      const lo = Math.max(0, Math.min(P.u, Q.u)), hi = Math.min(L, Math.max(P.u, Q.u));
      if (hi - lo <= tol) continue;
      spans.push([lo, hi]);
      side = P.v > 0 ? 1 : -1;
    }
    for (const s of spans) out.push([wall, s, side]);
  }
  return out;
}

/** Pièce posée sur l'autre face du même mur, dans l'intervalle donné. */
function neighbour(room: RoomInput, wall: WallInput, side: 1 | -1, span: [number, number], rooms: RoomInput[]): RoomInput | undefined {
  let best: RoomInput | undefined;
  let bestLen = 0;
  for (const o of rooms) {
    if (o === room) continue;
    for (const [w, s, sd] of faces(o, [wall])) {
      if (w !== wall || sd === side) continue;
      const l = Math.min(s[1], span[1]) - Math.max(s[0], span[0]);
      if (l > bestLen) (bestLen = l), (best = o);
    }
  }
  return best;
}

/** Total des pièces et ratio. */
export function lossSummary(res: RoomLoss[]): { total: number; area: number; wPerM2: number } {
  const total = res.reduce((s, r) => s + r.total, 0);
  const area = res.reduce((s, r) => s + r.area, 0);
  return { total, area: round1(area), wPerM2: area > 0 ? Math.round(total / area) : 0 };
}
