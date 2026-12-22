/**
 * Choix des émetteurs de chauffage d'après les déperditions des pièces :
 *   - radiateurs à panneaux (types 11, 21, 22, 33 ; hauteurs 300 à 900 mm) : puissance catalogue
 *     à Δθ 50 K corrigée par (Δθ / 50)^n, n = 1,3 ;
 *   - plancher chauffant à eau : densité de flux q = Φ / surface émettrice, limite de température
 *     de surface (q = 8,92·(θs − θi)^1,1), pas de pose, longueur de tube et nombre de boucles.
 *
 * Puissances indicatives (moyennes de catalogues) : vérifier sur le catalogue du fabricant retenu.
 */

export type RadiatorType = '11' | '21' | '22' | '33';
export const RADIATOR_TYPES: RadiatorType[] = ['11', '21', '22', '33'];
export const RADIATOR_HEIGHTS = [300, 450, 600, 900];

/** Puissance (W par mètre de longueur) à Δθ 50 K, par type et hauteur. */
const W_PER_M: Record<RadiatorType, Record<number, number>> = {
  '11': { 300: 520, 450: 740, 600: 950, 900: 1340 },
  '21': { 300: 720, 450: 1010, 600: 1300, 900: 1830 },
  '22': { 300: 940, 450: 1300, 600: 1700, 900: 2350 },
  '33': { 300: 1330, 450: 1850, 600: 2400, 900: 3300 },
};
/** Longueurs disponibles (mm). */
export const RADIATOR_LENGTHS = Array.from({ length: 27 }, (_, i) => 400 + i * 100);

export interface Regime {
  key: string;
  label: string;
  tFlow: number;
  tReturn: number;
}
export const REGIMES: Regime[] = [
  { key: '75/65', label: 'Haute température 75/65 °C', tFlow: 75, tReturn: 65 },
  { key: '70/55', label: 'Chaudière 70/55 °C', tFlow: 70, tReturn: 55 },
  { key: '55/45', label: 'Basse température 55/45 °C (PAC)', tFlow: 55, tReturn: 45 },
  { key: '45/35', label: 'Très basse température 45/35 °C', tFlow: 45, tReturn: 35 },
];
export const regimeOf = (key: string) => REGIMES.find((r) => r.key === key) ?? REGIMES[0]!;

/** Facteur de correction de puissance pour l'écart moyen eau / air (K). */
export const powerFactor = (dT: number, n = 1.3) => (dT <= 0 ? 0 : (dT / 50) ** n);

/** Puissance d'un radiateur (W). */
export function radiatorPower(type: RadiatorType, height: number, length: number, regime: Regime, tInt: number): number {
  const wpm = W_PER_M[type][height] ?? W_PER_M[type][600]!;
  const dT = (regime.tFlow + regime.tReturn) / 2 - tInt;
  return (wpm * length) / 1000 * powerFactor(dT);
}

export interface RadiatorChoice {
  type: RadiatorType;
  height: number;
  length: number;
  count: number;
  /** Puissance totale installée (W). */
  power: number;
  /** Débit d'eau (l/h). */
  flow: number;
  ok: boolean;
}

/**
 * Radiateur(s) le(s) plus court(s) couvrant le besoin (W) : un seul si possible, sinon le même
 * modèle répété (2, 3… radiateurs identiques).
 */
export function chooseRadiator(need: number, tInt: number, regime: Regime, type: RadiatorType = '22', height = 600): RadiatorChoice {
  const flowOf = (p: number) => p / (1.163 * Math.max(1, regime.tFlow - regime.tReturn));
  for (let count = 1; count <= 6; count++) {
    for (const L of RADIATOR_LENGTHS) {
      const p = radiatorPower(type, height, L, regime, tInt) * count;
      if (p >= need) return { type, height, length: L, count, power: Math.round(p), flow: Math.round(flowOf(p)), ok: true };
    }
  }
  const L = RADIATOR_LENGTHS[RADIATOR_LENGTHS.length - 1]!;
  const p = radiatorPower(type, height, L, regime, tInt) * 6;
  return { type, height, length: L, count: 6, power: Math.round(p), flow: Math.round(flowOf(p)), ok: false };
}

/** Densité de flux d'un plancher (W/m²) pour un écart surface / ambiance (K). */
export const floorFlux = (dTs: number) => (dTs <= 0 ? 0 : 8.92 * dTs ** 1.1);
/** Écart surface / ambiance (K) pour une densité de flux (W/m²). */
export const floorSurfaceDelta = (q: number) => (q <= 0 ? 0 : (q / 8.92) ** (1 / 1.1));

/** Coefficient d'émission K (W/m².K, eau → ambiance) selon le pas de pose (chape 5 cm, carrelage). */
export const FLOOR_PITCH: { pitch: number; K: number }[] = [
  { pitch: 100, K: 6.7 },
  { pitch: 150, K: 5.9 },
  { pitch: 200, K: 5.1 },
  { pitch: 300, K: 4.0 },
];

export interface FloorChoice {
  /** Surface émettrice (m²) : aire de la pièce moins une bande périphérique. */
  area: number;
  /** Densité de flux demandée (W/m²). */
  q: number;
  /** Température de surface (°C). */
  tSurface: number;
  /** Limite de température de surface (°C). */
  tMax: number;
  /** Pas de pose (mm), le plus large possible. */
  pitch: number;
  /** Longueur de tube (m), boucles (≤ 100 m chacune), débit (l/h). */
  tube: number;
  loops: number;
  flow: number;
  ok: boolean;
  why?: string;
}

/**
 * Plancher chauffant : `need` W pour `roomArea` m² ; régime d'eau (aller / retour), distance au
 * collecteur (m, aller et retour comptés), limite de surface 28 °C (29 °C en zone de rive non
 * comptée), 33 °C pour une salle d'eau.
 */
export function chooseFloor(need: number, roomArea: number, tInt: number, regime: Regime, opts: { distance?: number; wet?: boolean; edge?: number } = {}): FloorChoice {
  const area = Math.max(0, roomArea * (1 - (opts.edge ?? 0.1)));
  const q = area > 0 ? need / area : Infinity;
  const tMax = opts.wet ? 33 : 28;
  const tSurface = tInt + floorSurfaceDelta(q);
  const tm = (regime.tFlow + regime.tReturn) / 2;
  const flow = need / (1.163 * Math.max(1, regime.tFlow - regime.tReturn));
  let pitch = 0;
  for (const p of [...FLOOR_PITCH].reverse()) {
    if (p.K * (tm - tInt) >= q) {
      pitch = p.pitch;
      break;
    }
  }
  const pitchUsed = pitch || FLOOR_PITCH[0]!.pitch;
  const tube = area / (pitchUsed / 1000) + 2 * (opts.distance ?? 5);
  const loops = Math.max(1, Math.ceil(tube / 100));
  const why = tSurface > tMax + 1e-9 ? `surface ${Math.round(tSurface * 10) / 10} °C > ${tMax} °C : complément nécessaire` : !pitch ? 'eau trop froide pour ce besoin : régime plus chaud ou complément' : undefined;
  return { area, q, tSurface, tMax, pitch: pitchUsed, tube, loops, flow, ok: !why, ...(why ? { why } : {}) };
}
