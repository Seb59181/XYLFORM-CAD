/**
 * Échelles d'annotation : les textes annotatifs gardent une hauteur papier constante. Leur
 * hauteur dans le dessin vaut hauteur papier × échelle ; changer d'échelle (ECHELLEANNOT) ou
 * imprimer une fenêtre à une autre échelle les met à la bonne taille. Les cotes annotatives
 * prennent directement l'échelle comme facteur de taille (voir dimScaleOf).
 */
import type { Entity } from './document/Document';

/** Échelles proposées (unités du dessin par mm papier, dessin en mm). */
export const ANNO_SCALES: [string, number][] = [
  ['1:1', 1], ['1:2', 2], ['1:5', 5], ['1:10', 10], ['1:20', 20], ['1:25', 25], ['1:50', 50],
  ['1:100', 100], ['1:200', 200], ['1:250', 250], ['1:500', 500], ['1:1000', 1000], ['2:1', 0.5], ['5:1', 0.2], ['10:1', 0.1],
];

export const isAnnotative = (e: Entity) => (e.type === 'TEXT' || e.type === 'DIMENSION') && !!e.annotative;

/** Libellé « 1:50 » d'une échelle (mm/unité du dessin = 1). */
export function annoScaleLabel(k: number): string {
  const hit = ANNO_SCALES.find(([, v]) => Math.abs(v - k) < 1e-9);
  if (hit) return hit[0];
  return k >= 1 ? `1:${+k.toFixed(4)}` : `${+(1 / k).toFixed(4)}:1`;
}

/** Lecture de « 1:50 », « 50 », « 2:1 ». */
export function parseAnnoScale(s: string): number | null {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*(?:[:/]\s*(\d+(?:[.,]\d+)?))?\s*$/.exec(s);
  if (!m) return null;
  const a = Number(m[1]!.replace(',', '.')), b = m[2] ? Number(m[2].replace(',', '.')) : null;
  const k = b === null ? a : b / a;
  return Number.isFinite(k) && k > 0 ? k : null;
}

/** Texte annotatif passé de l'échelle `from` à `to` (les autres objets sont rendus tels quels). */
export function rescaleAnnotative<E extends Entity>(e: E, from: number, to: number): E {
  if (e.type !== 'TEXT' || !e.annotative || !(from > 0) || !(to > 0) || Math.abs(from - to) < 1e-12) return e;
  const f = to / from;
  return { ...e, height: e.height * f, ...(e.boxWidth ? { boxWidth: e.boxWidth * f } : {}) };
}
