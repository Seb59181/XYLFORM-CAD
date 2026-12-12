/**
 * Masques de lettres pour le digraphe ±45° : les contours d'une lettre (police intégrée, police
 * installée ou fichier .ttf, via glyphShape) ou d'un symbole dessiné (♥ ★ ∞ ♦ +) sont remplis en
 * pixels, sans navigateur ni canvas : mêmes résultats partout, testable hors interface.
 */
import { glyphShape, type GlyphSource } from '../geometry/fontOutlines';
import type { Pt2 } from '../geometry/text3d';
import { CAP_PX, GRID_H, GRID_W, type MaskSource } from './engine';

/** Symboles dessinés par le logiciel (les autres caractères viennent de la police). */
export const SYMBOLS = ['♥', '❤', '★', '∞', '♦', '+'] as const;
export const isSymbol = (ch: string) => (SYMBOLS as readonly string[]).includes(ch);

/** Largeur maximale d'une lettre dans le masque : au-delà elle est comprimée. */
const MAX_W = GRID_W - 12;

type Loop = Pt2[];

/** Remplissage pair-impair de contours fermés (centres de pixels). */
function fill(mask: Uint8Array, loops: Loop[]): void {
  for (let y = 0; y < GRID_H; y++) {
    const yc = y + 0.5;
    const xs: number[] = [];
    for (const l of loops) {
      for (let i = 0; i < l.length; i++) {
        const [x0, y0] = l[i]!, [x1, y1] = l[(i + 1) % l.length]!;
        if (y0 > yc !== y1 > yc) xs.push(x0 + ((yc - y0) / (y1 - y0)) * (x1 - x0));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k]! - 0.5)), to = Math.min(GRID_W - 1, Math.ceil(xs[k + 1]! - 0.5) - 1);
      for (let x = from; x <= to; x++) mask[y * GRID_W + x] = 1;
    }
  }
}

function disk(mask: Uint8Array, cx: number, cy: number, r: number): void {
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(GRID_H - 1, Math.ceil(cy + r)); y++)
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(GRID_W - 1, Math.ceil(cx + r)); x++)
      if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) mask[y * GRID_W + x] = 1;
}

/** Courbe de Bézier cubique aplatie (sans le point de départ). */
function bezier(p0: Pt2, p1: Pt2, p2: Pt2, p3: Pt2, n = 24): Pt2[] {
  const out: Pt2[] = [];
  for (let k = 1; k <= n; k++) {
    const t = k / n, u = 1 - t;
    out.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
  return out;
}

/** Symboles : y vers le haut, le bas du symbole à y = 0, hauteur CAP_PX, centrés en x = GRID_W / 2. */
function symbolMask(ch: string): Uint8Array {
  const mask = new Uint8Array(GRID_W * GRID_H);
  const W = GRID_W, h = CAP_PX, cx = W / 2, cy = h / 2;
  // l'original est dessiné de haut en bas : yc = distance depuis le haut du symbole
  const Y = (fromTop: number): number => h - fromTop;
  if (ch === '♥' || ch === '❤') {
    const hw = (W * 0.86) / 2;
    const tip: Pt2 = [cx, 0];
    const left: Pt2 = [cx - hw, Y(h * 0.28)];
    const dip: Pt2 = [cx, Y(h * 0.27)];
    const right: Pt2 = [cx + hw, Y(h * 0.28)];
    const peak = Y(-h * 0.02);
    const loop: Loop = [tip];
    loop.push(...bezier(tip, [cx - hw * 0.25, Y(h * 0.78)], [cx - hw, Y(h * 0.56)], left));
    loop.push(...bezier(left, [cx - hw, peak], [cx - hw * 0.12, peak], dip));
    loop.push(...bezier(dip, [cx + hw * 0.12, peak], [cx + hw, peak], right));
    loop.push(...bezier(right, [cx + hw, Y(h * 0.56)], [cx + hw * 0.25, Y(h * 0.78)], tip));
    fill(mask, [loop]);
  } else if (ch === '★') {
    const outer = Math.min(W * 0.45, h * 0.54), inner = outer * 0.48;
    const starCy = outer * Math.cos(Math.PI / 5);
    const loop: Loop = [];
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? outer : inner, a = (i * Math.PI) / 5 + Math.PI / 2;
      loop.push([cx + Math.cos(a) * r, starCy + Math.sin(a) * r]);
    }
    fill(mask, [loop]);
  } else if (ch === '♦') {
    const hw = W * 0.41;
    fill(mask, [[[cx, h], [cx + hw, cy], [cx, 0], [cx - hw, cy]]]);
  } else if (ch === '+') {
    const bar = W * 0.26, arm = W * 0.8, armH = h * 0.24;
    fill(mask, [
      [[cx - bar / 2, 0], [cx + bar / 2, 0], [cx + bar / 2, h * 0.92], [cx - bar / 2, h * 0.92]],
      [[cx - arm / 2, cy - armH / 2], [cx + arm / 2, cy - armH / 2], [cx + arm / 2, cy + armH / 2], [cx - arm / 2, cy + armH / 2]],
    ]);
  } else if (ch === '∞') {
    // lemniscate épaissie, posée sur un pied qui la relie au socle
    const infCy = cy - h * 0.04, ry = h * 0.24, thick = Math.max(9, W * 0.13);
    for (let i = 0; i <= 160; i++) {
      const t = (i / 160) * Math.PI * 2, den = 1 + Math.sin(t) ** 2;
      disk(mask, cx + (W * 0.41 * Math.cos(t)) / den, infCy + (h * 0.34 * Math.sin(t) * Math.cos(t)) / den, thick / 2);
    }
    const foot = infCy - ry * 0.65;
    fill(mask, [[[cx - W * 0.29, 0], [cx + W * 0.29, 0], [cx + W * 0.29, foot], [cx - W * 0.29, foot]]]);
  }
  return mask;
}

/** Facteur qui ramène la hauteur de la lettre « H » de la police à CAP_PX (polices de tailles d'em différentes). */
const capFactor = new WeakMap<object, number>();
function factorFor(src: GlyphSource): number {
  const key = src.font as object;
  let k = capFactor.get(key);
  if (k === undefined) {
    let y0 = Infinity, y1 = -Infinity;
    for (const r of glyphShape(src, 'H', CAP_PX).regions) for (const [, y] of r.outer) (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
    k = y1 > y0 ? CAP_PX / (y1 - y0) : 1;
    capFactor.set(key, k);
  }
  return k;
}

/**
 * Masque d'un caractère : contours de la police à la hauteur CAP_PX, centrés, comprimés en
 * largeur s'ils sont trop larges, et posés sur la ligne 0 (le bas de l'encre touche le bas).
 */
export function glyphMask(src: GlyphSource, ch: string): Uint8Array {
  if (isSymbol(ch)) return symbolMask(ch);
  const { regions } = glyphShape(src, ch, CAP_PX * factorFor(src));
  const loops: Loop[] = regions.flatMap((r) => [r.outer, ...r.holes]);
  const mask = new Uint8Array(GRID_W * GRID_H);
  if (!loops.length) return mask;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity;
  for (const l of loops) for (const [x, y] of l) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y));
  const sx = x1 - x0 > MAX_W ? MAX_W / (x1 - x0) : 1;
  const mid = (x0 + x1) / 2;
  fill(mask, loops.map((l) => l.map(([x, y]): Pt2 => [GRID_W / 2 + (x - mid) * sx, y - y0])));
  return mask;
}

/** Source de masques pour le moteur : une police donnée. */
export const maskSource = (src: GlyphSource): MaskSource => (ch) => glyphMask(src, ch);
