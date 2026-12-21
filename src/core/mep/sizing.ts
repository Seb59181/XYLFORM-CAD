/**
 * Dimensionnement des tuyaux et des gaines : vitesse, pertes de charge linéaires (Darcy-Weisbach,
 * coefficient de frottement de Swamee-Jain) et singulières (Σζ·ρv²/2), choix du plus petit
 * diamètre de la série qui respecte les critères usuels, capacité des évacuations gravitaires
 * (Manning-Strickler, remplissage 50 %), débits d'eau sanitaire par la simultanéité et débits de
 * chauffage d'après la puissance.
 *
 * Valeurs usuelles résumées : elles ne remplacent pas les DTU et normes pour un dossier réel.
 */
import { ductArea, equivalentDiameter, RECT_SIDES, ROUND_SIZES } from './ducts';
import { NETWORKS, PIPE_SERIES } from './pipes';
import type { DuctInfo, DuctNetwork, Network, PipeInfo } from './types';

/** Rugosité absolue (mm) par matériau. */
export const ROUGHNESS: Record<string, number> = { cuivre: 0.0015, per: 0.007, multicouche: 0.007, pvc: 0.0015, acier: 0.045, galva: 0.15, spirale: 0.09 };

/** Température de calcul de l'eau (°C) par réseau. */
const WATER_T: Partial<Record<Network, number>> = { EF: 10, ECS: 55, BECS: 50, CHA: 70, CHR: 60 };

/** Viscosité cinématique de l'eau (m²/s) à T °C (formule de Poiseuille). */
export const waterNu = (T: number) => 1.792e-6 / (1 + 0.0337 * T + 0.000221 * T * T);
/** Masse volumique de l'eau (kg/m³) à T °C (approchée). */
export const waterRho = (T: number) => 1000 - 0.0178 * Math.abs(T - 4) ** 1.7;
const AIR = { rho: 1.2, nu: 1.5e-5 };

/** Coefficient de frottement de Darcy : laminaire 64/Re, sinon Swamee-Jain. */
export function frictionFactor(re: number, eps: number, D: number): number {
  if (re <= 0) return 0;
  if (re < 2300) return 64 / re;
  const l = Math.log10(eps / (3.7 * D) + 5.74 / re ** 0.9);
  return 0.25 / (l * l);
}

export interface FlowState {
  /** Vitesse (m/s). */
  v: number;
  /** Perte de charge linéaire (Pa/m). */
  R: number;
  /** Nombre de Reynolds. */
  re: number;
  /** Pression dynamique ρv²/2 (Pa). */
  pd: number;
}

/** Écoulement dans un conduit : débit (m³/s), diamètre hydraulique (m), section (m²), rugosité (m). */
export function flowState(q: number, Dh: number, area: number, eps: number, rho: number, nu: number): FlowState {
  if (q <= 0 || Dh <= 0 || area <= 0) return { v: 0, R: 0, re: 0, pd: 0 };
  const v = q / area;
  const re = (v * Dh) / nu;
  const f = frictionFactor(re, eps, Dh);
  const pd = (rho * v * v) / 2;
  return { v, R: (f / Dh) * pd, re, pd };
}

/** Coefficients de pertes singulières ζ usuels par raccord. */
export const ZETA_WATER: Record<string, number> = { coude: 0.5, te: 1.5, croix: 2, reduction: 0.3, manchon: 0.1, transition: 0.3 };
export const ZETA_AIR: Record<string, number> = { coude: 0.3, te: 1, croix: 1.5, reduction: 0.2, manchon: 0.05, transition: 0.25 };

/** Critères de choix par réseau : vitesse maximale (m/s), perte linéaire maximale (Pa/m). */
export const PIPE_LIMITS: Partial<Record<Network, { vMax: number; rMax: number }>> = {
  EF: { vMax: 2, rMax: 1000 },
  ECS: { vMax: 2, rMax: 1000 },
  BECS: { vMax: 1, rMax: 200 },
  CHA: { vMax: 1, rMax: 150 },
  CHR: { vMax: 1, rMax: 150 },
};
export const DUCT_LIMITS: Record<DuctNetwork, { vMax: number; rMax: number }> = {
  SOU: { vMax: 4, rMax: 1 },
  REP: { vMax: 4, rMax: 1 },
  EXT: { vMax: 4, rMax: 1 },
  AN: { vMax: 5, rMax: 1.5 },
  REJ: { vMax: 5, rMax: 1.5 },
};

export interface SizingResult {
  /** Section ou diamètre libellé. */
  label: string;
  /** Diamètre intérieur ou équivalent (mm). */
  di: number;
  state: FlowState;
  /** Pertes linéaires (Pa) sur la longueur, singulières (Pa), totales (Pa). */
  dpLin: number;
  dpSing: number;
  dpTotal: number;
  ok: boolean;
  /** Raison du refus (vitesse, perte linéaire). */
  why?: string;
}

const fr = (x: number, d = 2) => (Math.round(x * 10 ** d) / 10 ** d).toString().replace('.', ',');

function verdict(s: FlowState, lim: { vMax: number; rMax: number }): string | undefined {
  if (s.v > lim.vMax + 1e-9) return `vitesse ${fr(s.v)} m/s > ${fr(lim.vMax)}`;
  if (s.R > lim.rMax + 1e-9) return `perte ${fr(s.R, s.R < 10 ? 2 : 0)} Pa/m > ${fr(lim.rMax, lim.rMax < 10 ? 2 : 0)}`;
  return undefined;
}

/** Tuyau en charge : débit en l/h, longueur en m, Σζ des raccords. */
export function pipeResult(network: Network, material: string, de: number, ep: number, flowLh: number, length: number, zeta: number): SizingResult {
  const T = WATER_T[network] ?? 15;
  const di = Math.max(1, de - 2 * ep);
  const D = di / 1000;
  const s = flowState(flowLh / 3.6e6, D, (Math.PI * D * D) / 4, (ROUGHNESS[material] ?? 0.01) / 1000, waterRho(T), waterNu(T));
  const dpLin = s.R * length, dpSing = zeta * s.pd;
  const lim = PIPE_LIMITS[network] ?? { vMax: 2, rMax: 400 };
  const why = verdict(s, lim);
  return { label: `${String(de).replace('.', ',')}×${String(ep).replace('.', ',')}`, di, state: s, dpLin, dpSing, dpTotal: dpLin + dpSing, ok: !why, ...(why ? { why } : {}) };
}

/**
 * Plus petit diamètre de la série du matériau qui respecte les critères du réseau ; `null` si
 * même le plus gros ne suffit pas.
 */
export function sizePipe(info: Pick<PipeInfo, 'network' | 'material'>, flowLh: number, length: number, zeta: number): { de: number; ep: number; result: SizingResult } | null {
  for (const [de, ep] of PIPE_SERIES[info.material]?.sizes ?? []) {
    const r = pipeResult(info.network, info.material, de, ep, flowLh, length, zeta);
    if (r.ok) return { de, ep, result: r };
  }
  return null;
}

/**
 * Capacité (l/s) d'une évacuation gravitaire PVC : Manning-Strickler, K = 100, remplissage à
 * mi-hauteur (rayon hydraulique D/4, demi-section).
 */
export function gravityCapacity(di: number, slopePct: number, K = 100): number {
  if (di <= 0 || slopePct <= 0) return 0;
  const D = di / 1000;
  const A = (Math.PI * D * D) / 8;
  return K * A * (D / 4) ** (2 / 3) * Math.sqrt(slopePct / 100) * 1000;
}

/** Plus petit diamètre PVC dont la capacité à mi-hauteur couvre le débit (l/s). */
export function sizeGravity(flowLs: number, slopePct: number, minDe = 0): { de: number; ep: number; capacity: number } | null {
  for (const [de, ep] of PIPE_SERIES.pvc!.sizes) {
    if (de < minDe) continue;
    const c = gravityCapacity(de - 2 * ep, slopePct);
    if (c >= flowLs) return { de, ep, capacity: c };
  }
  return null;
}

/** Débit de chauffage (l/h) pour une puissance (W) et un écart aller/retour (K) : Q = P / (1,163·Δθ). */
export const heatingFlow = (powerW: number, dT: number) => (dT > 0 ? powerW / (1.163 * dT) : 0);

/** Points de puisage (débits de base en l/s, valeurs usuelles du DTU 60.11). */
export const DRAW_OFF: { key: string; label: string; ls: number }[] = [
  { key: 'evier', label: 'Évier', ls: 0.2 },
  { key: 'lavabo', label: 'Lavabo', ls: 0.2 },
  { key: 'douche', label: 'Douche', ls: 0.2 },
  { key: 'baignoire', label: 'Baignoire', ls: 0.33 },
  { key: 'wc', label: 'WC (réservoir)', ls: 0.12 },
  { key: 'lavelinge', label: 'Lave-linge', ls: 0.2 },
  { key: 'lavevaisselle', label: 'Lave-vaisselle', ls: 0.1 },
  { key: 'robinet', label: 'Robinet de service', ls: 0.33 },
];

/** Coefficient de simultanéité y = 0,8 / √(x − 1) (x points de puisage, au moins 0,2). */
export const simultaneity = (n: number) => (n <= 1 ? 1 : Math.max(0.2, 0.8 / Math.sqrt(n - 1)));

/** Débit probable (l/s) d'un ensemble de points de puisage (nombre par type). */
export function probableFlow(counts: Record<string, number>): number {
  let n = 0, sum = 0;
  for (const d of DRAW_OFF) {
    const k = Math.max(0, Math.round(counts[d.key] ?? 0));
    n += k;
    sum += k * d.ls;
  }
  return n ? sum * simultaneity(n) : 0;
}

/** Gaine : débit en m³/h, longueur en m, Σζ. */
export function ductResult(network: DuctNetwork, d: Pick<DuctInfo, 'shape' | 'w' | 'h'>, flowM3h: number, length: number, zeta: number): SizingResult {
  const De = equivalentDiameter(d) / 1000;
  const area = ductArea(d);
  const Dh = d.shape === 'round' ? d.w / 1000 : (2 * d.w * d.h) / (d.w + d.h) / 1000;
  const eps = (d.shape === 'round' ? ROUGHNESS.spirale! : ROUGHNESS.galva!) / 1000;
  // vitesse réelle dans la section, frottement sur le diamètre équivalent
  const s0 = flowState(flowM3h / 3600, De, (Math.PI * De * De) / 4, eps, AIR.rho, AIR.nu);
  const v = flowM3h / 3600 / area;
  const s: FlowState = { v, R: s0.R, re: (v * Dh) / AIR.nu, pd: (AIR.rho * v * v) / 2 };
  const dpLin = s.R * length, dpSing = zeta * s.pd;
  const why = verdict(s, DUCT_LIMITS[network]);
  const label = d.shape === 'round' ? `Ø${d.w}` : `${d.w}×${d.h}`;
  return { label, di: De * 1000, state: s, dpLin, dpSing, dpTotal: dpLin + dpSing, ok: !why, ...(why ? { why } : {}) };
}

/**
 * Section de gaine la plus petite qui respecte les critères : série ronde, ou rectangulaire à
 * hauteur imposée (`hMax`, la hauteur disponible en faux plafond) et rapport largeur / hauteur ≤ 4.
 */
export function sizeDuct(network: DuctNetwork, shape: 'round' | 'rect', flowM3h: number, length: number, zeta: number, hMax = 0): { w: number; h: number; result: SizingResult } | null {
  if (shape === 'round') {
    for (const D of ROUND_SIZES) {
      const r = ductResult(network, { shape, w: D, h: D }, flowM3h, length, zeta);
      if (r.ok) return { w: D, h: D, result: r };
    }
    return null;
  }
  const cands: { w: number; h: number }[] = [];
  for (const h of RECT_SIDES) for (const w of RECT_SIDES) if (w >= h && w / h <= 4 && (!hMax || h <= hMax)) cands.push({ w, h });
  cands.sort((a, b) => a.w * a.h - b.w * b.h || b.h - a.h);
  for (const c of cands) {
    const r = ductResult(network, { shape, ...c }, flowM3h, length, zeta);
    if (r.ok) return { ...c, result: r };
  }
  return null;
}

export const isGravity = (n: Network) => NETWORKS[n].gravity;
