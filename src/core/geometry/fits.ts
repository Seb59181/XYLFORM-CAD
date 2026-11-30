/**
 * Ajustements ISO 286 (système de l'alésage normal) : tolérances des alésages (H7, G7…) et des
 * arbres (g6, h6, p6…) pour les Ø de 1 à 500 mm, jeu ou serrage d'un ajustement « H7/g6 ».
 * Toutes les valeurs des tableaux sont en micromètres.
 */

/** Bornes supérieures des paliers de dimensions (mm). */
const RANGES = [3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500];

/** Intervalles de tolérance fondamentaux IT (µm) par palier. */
const IT: Record<number, number[]> = {
  5: [4, 5, 6, 8, 9, 11, 13, 15, 18, 20, 23, 25, 27],
  6: [6, 8, 9, 11, 13, 16, 19, 22, 25, 29, 32, 36, 40],
  7: [10, 12, 15, 18, 21, 25, 30, 35, 40, 46, 52, 57, 63],
  8: [14, 18, 22, 27, 33, 39, 46, 54, 63, 72, 81, 89, 97],
  9: [25, 30, 36, 43, 52, 62, 74, 87, 100, 115, 130, 140, 155],
  11: [60, 75, 90, 110, 130, 160, 190, 220, 250, 290, 320, 360, 400],
};

/** Écarts fondamentaux des arbres (µm) : es pour d à h, ei pour k à p. */
const SHAFT_DEV: Record<string, { kind: 'es' | 'ei'; v: number[] }> = {
  d: { kind: 'es', v: [-20, -30, -40, -50, -65, -80, -100, -120, -145, -170, -190, -210, -230] },
  e: { kind: 'es', v: [-14, -20, -25, -32, -40, -50, -60, -72, -85, -100, -110, -125, -135] },
  f: { kind: 'es', v: [-6, -10, -13, -16, -20, -25, -30, -36, -43, -50, -56, -62, -68] },
  g: { kind: 'es', v: [-2, -4, -5, -6, -7, -9, -10, -12, -14, -15, -17, -18, -20] },
  h: { kind: 'es', v: Array(13).fill(0) as number[] },
  k: { kind: 'ei', v: [0, 1, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 5] },
  m: { kind: 'ei', v: [2, 4, 6, 7, 8, 9, 11, 13, 15, 17, 20, 21, 23] },
  n: { kind: 'ei', v: [4, 8, 10, 12, 15, 17, 20, 23, 27, 31, 34, 37, 40] },
  p: { kind: 'ei', v: [6, 12, 15, 18, 22, 26, 32, 37, 43, 50, 56, 62, 68] },
};

/** Alésages et arbres proposés. */
export const HOLE_FITS = ['H6', 'H7', 'H8', 'H9', 'H11', 'G7', 'F8', 'E9', 'JS7'];
export const SHAFT_FITS = ['d9', 'e8', 'f7', 'g6', 'h6', 'h7', 'h9', 'h11', 'js6', 'k6', 'm6', 'n6', 'p6'];

export const FIT_HELP: Record<string, string> = {
  H6: 'Alésage précis',
  H7: 'Alésage courant (roulements, axes)',
  H8: 'Alésage moyen',
  H9: 'Alésage large',
  H11: 'Alésage grossier',
  G7: 'Alésage glissant précis',
  F8: 'Alésage tournant',
  E9: 'Alésage à grand jeu',
  JS7: 'Alésage centré (±)',
};

/** Ajustements usuels (alésage/arbre) avec leur usage. */
export const COMMON_FITS: { fit: string; use: string }[] = [
  { fit: 'H9/d9', use: 'Rotation libre, grand jeu' },
  { fit: 'H8/f7', use: 'Tournant (paliers lisses)' },
  { fit: 'H7/g6', use: 'Glissant précis, sans jeu sensible' },
  { fit: 'H7/h6', use: 'Glissant juste (centrage démontable)' },
  { fit: 'H7/k6', use: 'Incertain (centrage, montage au maillet)' },
  { fit: 'H7/n6', use: 'Serré léger (montage à la presse)' },
  { fit: 'H7/p6', use: 'Serré (pièces fixes)' },
];

export interface Tolerance {
  /** Désignation (« H7 », « g6 »). */
  code: string;
  nominal: number;
  /** Écarts supérieur et inférieur (µm). */
  upper: number;
  lower: number;
  /** Cotes limites (mm). */
  max: number;
  min: number;
}

const rangeIndex = (d: number) => (d > 0 && d <= 500 ? RANGES.findIndex((r) => d <= r) : -1);

/** Tolérance ISO d'un alésage (majuscules) ou d'un arbre (minuscules) au Ø nominal `d` (mm). */
export function isoTolerance(code: string, d: number): Tolerance | null {
  const m = /^([A-Za-z]{1,2})(\d{1,2})$/.exec(code.trim());
  if (!m) return null;
  const letters = m[1]!, grade = Number(m[2]);
  const i = rangeIndex(d);
  const it = IT[grade]?.[i];
  if (i < 0 || it === undefined) return null;
  const hole = letters[0] === letters[0]!.toUpperCase();
  const l = letters.toLowerCase();
  let upper: number, lower: number;
  if (l === 'js') {
    upper = it / 2;
    lower = -it / 2;
  } else {
    const dev = SHAFT_DEV[l];
    if (!dev) return null;
    const v = dev.v[i]!;
    if (!hole) {
      if (dev.kind === 'es') (upper = v), (lower = v - it);
      else (lower = v), (upper = v + it);
    } else {
      // alésages A à H : EI = −es de l'arbre de même lettre
      if (dev.kind !== 'es') return null;
      lower = -v || 0; // pas de « -0 »
      upper = lower + it;
    }
  }
  const r = (x: number) => Math.round(x * 1e4) / 1e4;
  return { code, nominal: d, upper, lower, max: r(d + upper / 1000), min: r(d + lower / 1000) };
}

export interface FitResult {
  hole: Tolerance;
  shaft: Tolerance;
  /** Jeu maximal et minimal (µm) ; négatif = serrage. */
  maxClearance: number;
  minClearance: number;
  kind: 'jeu' | 'incertain' | 'serrage';
}

/** Ajustement « H7/g6 » au Ø nominal `d`. */
export function isoFit(fit: string, d: number): FitResult | null {
  const [h, s] = fit.split('/');
  if (!h || !s) return null;
  const hole = isoTolerance(h, d), shaft = isoTolerance(s, d);
  if (!hole || !shaft) return null;
  const maxClearance = hole.upper - shaft.lower, minClearance = hole.lower - shaft.upper;
  return { hole, shaft, maxClearance, minClearance, kind: minClearance >= 0 ? 'jeu' : maxClearance <= 0 ? 'serrage' : 'incertain' };
}

const sign = (v: number) => (v > 0 ? `+${v}` : v === 0 ? '0' : `${v}`);

/** « +25 / 0 µm (Ø10,000 à Ø10,025) ». */
export function fmtTol(t: Tolerance): string {
  const f = (x: number) => x.toFixed(3).replace('.', ',');
  return `${sign(t.upper)} / ${sign(t.lower)} µm (Ø${f(t.min)} à Ø${f(t.max)})`;
}
