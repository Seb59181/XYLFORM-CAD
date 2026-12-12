/**
 * Digraphe ±45° (TEXTEFLIP, mode « diagonale ») : deux mots lisibles chacun depuis un coin du
 * volume, à −45° et +45°. Chaque lettre est l'intersection de deux lettres (une par mot)
 * extrudées à 90° l'une de l'autre dans le repère tourné de 45° : le volume est construit en
 * voxels, sa surface est maillée puis lissée (Taubin) ; un socle optionnel relie les lettres.
 *
 * Ce module est pur (aucune dépendance au navigateur ni à Three.js) : les lettres arrivent sous
 * forme de masques binaires (voir raster.ts). Repère interne : Y vers le haut, X = sens de lecture
 * du digraphe, Z = profondeur ; `partsToMesh` le convertit au repère Z vers le haut de Xylform.
 *
 * Le moteur découpe aussi le modèle pour un plateau d'impression donné (coupes placées entre les
 * lettres quand c'est possible) ou lettre par lettre, avec rebouchage étanche des sections.
 */
import type { IndexedMesh } from '../mesh/IndexedMesh';

/** Résolution des masques de lettres (pixels). */
export const GRID_W = 104;
export const GRID_H = 124;
/** Hauteur des majuscules dans le masque (pixels) ; la hauteur d'une lettre vaut GRID_H - 12 pixels. */
export const CAP_PX = GRID_H - 18;
const INV_SQRT2 = 1 / Math.SQRT2;
/** Enfoncement des lettres dans le socle (mm) : fusion propre au tranchage. */
export const BASE_EMBED = 0.2;

export type BaseType = 'rounded' | 'rect' | 'bar' | 'none';
export type BaseBevel = 'round' | 'chamfer' | 'none';

export interface DigraphParams {
  word1: string;
  word2: string;
  /** Hauteur des lettres (mm). */
  letterHeight: number;
  /** Entraxe des lettres (mm). */
  letterSpacing: number;
  /** Renfort des traits : 0 à 3. */
  boldness: number;
  /** Arrondi des coins 2D : 0 à 4. */
  round2D: number;
  /** Lissage de surface 3D : 0 à 4. */
  smooth3D: number;
  baseType: BaseType;
  baseThickness: number;
  baseMargin: number;
  baseBevel: BaseBevel;
}

export const DEFAULT_PARAMS: DigraphParams = {
  word1: '',
  word2: '',
  letterHeight: 35,
  letterSpacing: 26,
  boldness: 1,
  round2D: 2,
  smooth3D: 3,
  baseType: 'rounded',
  baseThickness: 2.4,
  baseMargin: 4,
  baseBevel: 'round',
};

/** Maillage indexé en simple précision, repère interne (Y haut). */
export interface Part {
  positions: Float32Array;
  indices: Uint32Array;
}

export interface Slot {
  /** Rang de la case dans les mots (1 = première lettre). */
  order: number;
  char1: string;
  char2: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  maxY: number;
  positions: Float32Array;
  indices: Uint32Array;
  /** Cases de voxels ajoutées pour rendre la surface étanche (arêtes ou sommets partagés). */
  filledVoxels: number;
}

export interface Build {
  slots: Slot[];
  base: Part | null;
  /** Altitude du bas des lettres (au-dessus du socle moins l'enfoncement). */
  letterY0: number;
  spacing: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number; maxY: number };
  dimensions: { width: number; depth: number; height: number };
  triangleCount: number;
}

// ---------------------------------------------------------------------------
// Masques de lettres
// ---------------------------------------------------------------------------

/** Masque brut d'un caractère : GRID_W × GRID_H, ligne 0 = bas de la lettre, 1 = encre. */
export type MaskSource = (ch: string) => Uint8Array;

function dilateMask(mask: Uint8Array, radius: number): Uint8Array {
  if (radius <= 0) return mask;
  const rPx = radius * 1.15;
  const rCeil = Math.ceil(rPx);
  const rSq = rPx * rPx;
  const offsets: [number, number][] = [];
  for (let dy = -rCeil; dy <= rCeil; dy++) for (let dx = -rCeil; dx <= rCeil; dx++) if (dx * dx + dy * dy <= rSq) offsets.push([dx, dy]);
  const out = new Uint8Array(GRID_W * GRID_H);
  for (let y = 0; y < GRID_H; y++) {
    for (let x = 0; x < GRID_W; x++) {
      if (!mask[y * GRID_W + x]) continue;
      for (const [ox, oy] of offsets) {
        const nx = x + ox, ny = y + oy;
        if (nx >= 0 && nx < GRID_W && ny >= 0 && ny < GRID_H) out[ny * GRID_W + nx] = 1;
      }
    }
  }
  return out;
}

const SIGMA = [0, 0.95, 1.45, 1.95, 2.45];

/** Arrondit les coins : flou gaussien séparable puis seuil. */
function roundMask(mask: Uint8Array, level: number): Uint8Array {
  if (level <= 0) return mask;
  const sigma = SIGMA[Math.min(4, level)] ?? 1.45;
  const radius = Math.max(1, Math.ceil(sigma * 2.2));
  const kernel = new Float32Array(radius * 2 + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const w = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + radius] = w;
    sum += w;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i]! /= sum;
  const temp = new Float32Array(GRID_W * GRID_H);
  const blurred = new Float32Array(GRID_W * GRID_H);
  for (let y = 0; y < GRID_H; y++) {
    const off = y * GRID_W;
    for (let x = 0; x < GRID_W; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sx = x + k;
        if (sx >= 0 && sx < GRID_W) acc += mask[off + sx]! * kernel[k + radius]!;
      }
      temp[off + x] = acc;
    }
  }
  for (let y = 0; y < GRID_H; y++) {
    for (let x = 0; x < GRID_W; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sy = Math.max(0, y + k); // le bas est prolongé : la lettre reste posée à plat
        acc += (sy < GRID_H ? temp[sy * GRID_W + x]! : 0) * kernel[k + radius]!;
      }
      blurred[y * GRID_W + x] = acc;
    }
  }
  const out = new Uint8Array(GRID_W * GRID_H);
  for (let i = 0; i < out.length; i++) out[i] = blurred[i]! >= 0.49 ? 1 : 0;
  return out;
}

interface MaskInfo {
  xMin: number;
  xMax: number;
  rows: Uint8Array;
  empty: boolean;
}

/** Masques finis (renforcés, arrondis) et leurs boîtes, mis en cache pour un jeu de réglages. */
export class MaskCache {
  private readonly masks = new Map<string, Uint8Array>();
  private readonly infos = new WeakMap<Uint8Array, MaskInfo>();

  constructor(private readonly source: MaskSource) {}

  get(ch: string, boldness: number, round2D: number): Uint8Array {
    const key = `${ch}|${boldness}|${round2D}`;
    let m = this.masks.get(key);
    if (m) return m;
    if (!ch.trim()) m = new Uint8Array(GRID_W * GRID_H);
    else {
      m = roundMask(dilateMask(this.source(ch), boldness), round2D);
      // la ligne du bas reprend la suivante : la lettre repose à plat sur le socle
      for (let x = 0; x < GRID_W; x++) if (m[GRID_W + x]) m[x] = 1;
    }
    this.masks.set(key, m);
    return m;
  }

  info(mask: Uint8Array): MaskInfo {
    let info = this.infos.get(mask);
    if (info) return info;
    let xMin = GRID_W, xMax = -1;
    const rows = new Uint8Array(GRID_H);
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        if (mask[y * GRID_W + x]) {
          rows[y] = 1;
          if (x < xMin) xMin = x;
          if (x > xMax) xMax = x;
        }
      }
    }
    info = { xMin, xMax, rows, empty: xMax < 0 };
    this.infos.set(mask, info);
    return info;
  }
}

// ---------------------------------------------------------------------------
// Volume : surface étanche des voxels
// ---------------------------------------------------------------------------

/**
 * Deux cases qui ne se touchent que par une arête (ou un sommet) donnent une surface non
 * étanche (arête partagée par 4 faces). On comble une case voisine, au plus quelques itérations.
 * Renvoie le nombre de cases ajoutées.
 */
function sealVoxels(vol: Uint8Array, dimU: number, dimY: number, dimV: number): number {
  const sU = dimY * dimV, sY = dimV;
  const at = (u: number, y: number, v: number) => u * sU + y * sY + v;
  let added = 0;
  for (let pass = 0; pass < 6; pass++) {
    let changed = 0;
    // arêtes : motif en damier dans chacun des trois plans
    const square = (i0: number, i1: number, i2: number, i3: number) => {
      const a = vol[i0]!, b = vol[i1]!, c = vol[i2]!, d = vol[i3]!;
      if (a && b && !c && !d) (vol[i2] = 1), changed++;
      else if (!a && !b && c && d) (vol[i0] = 1), changed++;
    };
    for (let u = 0; u < dimU; u++) {
      for (let y = 0; y < dimY; y++) {
        for (let v = 0; v < dimV; v++) {
          if (u + 1 < dimU && y + 1 < dimY) square(at(u, y, v), at(u + 1, y + 1, v), at(u + 1, y, v), at(u, y + 1, v));
          if (u + 1 < dimU && v + 1 < dimV) square(at(u, y, v), at(u + 1, y, v + 1), at(u + 1, y, v), at(u, y, v + 1));
          if (y + 1 < dimY && v + 1 < dimV) square(at(u, y, v), at(u, y + 1, v + 1), at(u, y + 1, v), at(u, y, v + 1));
        }
      }
    }
    // sommets : deux cases opposées seules (ou deux vides opposés) dans un bloc 2×2×2
    const cell = (u: number, y: number, v: number, k: number) => at(u + (k & 1), y + ((k >> 1) & 1), v + ((k >> 2) & 1));
    for (let u = 0; u + 1 < dimU; u++) {
      for (let y = 0; y + 1 < dimY; y++) {
        for (let v = 0; v + 1 < dimV; v++) {
          let n = 0;
          for (let k = 0; k < 8; k++) n += vol[cell(u, y, v, k)]!;
          if (n !== 2 && n !== 6) continue;
          const want = n === 2 ? 1 : 0; // état des deux cases à relier
          const first = [0, 1, 2, 3].find((k) => vol[cell(u, y, v, k)] === want && vol[cell(u, y, v, k ^ 7)] === want);
          if (first === undefined) continue;
          // n = 2 : on remplit une voisine d'une case pleine ; n = 6 : on comble l'une des deux vides
          vol[n === 2 ? cell(u, y, v, first ^ 1) : cell(u, y, v, first)] = 1;
          changed++;
        }
      }
    }
    added += changed;
    if (!changed) break;
  }
  return added;
}

/** Lissage de Taubin (λ|μ) : adoucit la surface sans la rétrécir ; le dessous reste plat. */
function taubin(vx: Float32Array, vy: Float32Array, vz: Float32Array, isBottom: Uint8Array, vertCount: number, quads: Int32Array, quadCount: number, iterations: number): void {
  if (iterations <= 0 || vertCount === 0) return;
  const MAX_DEG = 8;
  const adj = new Int32Array(vertCount * MAX_DEG);
  const deg = new Uint8Array(vertCount);
  const link = (a: number, b: number) => {
    const base = a * MAX_DEG;
    const d = deg[a]!;
    for (let k = 0; k < d; k++) if (adj[base + k] === b) return;
    if (d < MAX_DEG) {
      adj[base + d] = b;
      deg[a] = d + 1;
    }
  };
  for (let q = 0; q < quadCount; q++) {
    const o = q * 4;
    const v0 = quads[o]!, v1 = quads[o + 1]!, v2 = quads[o + 2]!, v3 = quads[o + 3]!;
    link(v0, v1), link(v1, v0), link(v1, v2), link(v2, v1), link(v2, v3), link(v3, v2), link(v3, v0), link(v0, v3);
  }
  const nx = new Float32Array(vertCount), ny = new Float32Array(vertCount), nz = new Float32Array(vertCount);
  const pass = (factor: number) => {
    for (let i = 0; i < vertCount; i++) {
      const d = deg[i]!;
      if (d === 0) {
        nx[i] = vx[i]!, ny[i] = vy[i]!, nz[i] = vz[i]!;
        continue;
      }
      const base = i * MAX_DEG;
      let sx = 0, sy = 0, sz = 0;
      for (let k = 0; k < d; k++) {
        const nb = adj[base + k]!;
        sx += vx[nb]!, sy += vy[nb]!, sz += vz[nb]!;
      }
      const inv = 1 / d;
      nx[i] = vx[i]! + factor * (sx * inv - vx[i]!);
      ny[i] = isBottom[i] ? vy[i]! : vy[i]! + factor * (sy * inv - vy[i]!);
      nz[i] = vz[i]! + factor * (sz * inv - vz[i]!);
    }
    vx.set(nx), vy.set(ny), vz.set(nz);
  };
  for (let it = 0; it < iterations; it++) {
    pass(0.5);
    pass(-0.53);
  }
}

// ---------------------------------------------------------------------------
// Socle
// ---------------------------------------------------------------------------

function beveledBase(x0: number, x1: number, z0: number, z1: number, height: number, radius: number, bevel: BaseBevel): Part {
  const positions: number[] = [];
  const indices: number[] = [];
  const segs = radius > 0.05 ? 12 : 1;
  const rBase = radius > 0.05 ? radius : 0.02;
  const ring = (inset: number): [number, number][] => {
    const ix0 = x0 + inset, ix1 = x1 - inset, iz0 = z0 + inset, iz1 = z1 - inset;
    const r = Math.max(0.02, Math.min(rBase - inset, (ix1 - ix0) * 0.45, (iz1 - iz0) * 0.45));
    const corners = [
      { cx: ix1 - r, cz: iz1 - r, a0: -Math.PI * 0.5, a1: 0 },
      { cx: ix1 - r, cz: iz0 + r, a0: 0, a1: Math.PI * 0.5 },
      { cx: ix0 + r, cz: iz0 + r, a0: Math.PI * 0.5, a1: Math.PI },
      { cx: ix0 + r, cz: iz1 - r, a0: Math.PI, a1: Math.PI * 1.5 },
    ];
    const pts: [number, number][] = [];
    for (const c of corners) {
      for (let s = 0; s <= segs; s++) {
        const a = c.a0 + (s / segs) * (c.a1 - c.a0);
        pts.push([c.cx + Math.cos(a) * r, c.cz - Math.sin(a) * r]);
      }
    }
    return pts;
  };
  const maxBevel = Math.min(height * 0.42, (x1 - x0) * 0.12, (z1 - z0) * 0.12, 1.1);
  const levels: { y: number; inset: number }[] = [{ y: 0, inset: 0 }];
  if (bevel === 'round' && maxBevel > 0.12) {
    const yStart = height - maxBevel;
    levels.push({ y: yStart, inset: 0 });
    for (let k = 1; k <= 4; k++) {
      const th = (k / 4) * (Math.PI * 0.5);
      levels.push({ y: yStart + maxBevel * Math.sin(th), inset: maxBevel * (1 - Math.cos(th)) });
    }
  } else if (bevel === 'chamfer' && maxBevel > 0.12) {
    levels.push({ y: height - maxBevel, inset: 0 }, { y: height, inset: maxBevel });
  } else levels.push({ y: height, inset: 0 });

  const rings = levels.map((lv) => ({ y: lv.y, pts: ring(lv.inset) }));
  const n = rings[0]!.pts.length;
  for (const r of rings) for (const p of r.pts) positions.push(p[0], r.y, p[1]);
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const bottomC = positions.length / 3;
  positions.push(cx, 0, cz);
  const topC = positions.length / 3;
  positions.push(cx, height, cz);
  for (let i = 0; i < n; i++) indices.push(bottomC, (i + 1) % n, i);
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = r * n + i, b = r * n + j, c = (r + 1) * n + j, d = (r + 1) * n + i;
      indices.push(a, b, c, a, c, d);
    }
  }
  const top = (rings.length - 1) * n;
  for (let i = 0; i < n; i++) indices.push(topC, top + i, top + ((i + 1) % n));
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

export function buildDigraphe(p: DigraphParams, masks: MaskCache): Build {
  const chars1 = Array.from(p.word1.toUpperCase());
  const chars2 = Array.from(p.word2.toUpperCase());
  const slotCount = Math.max(chars1.length, chars2.length);
  const taubinPasses = [0, 3, 6, 10, 15][Math.min(4, Math.max(0, p.smooth3D))] ?? 0;
  const dy = p.letterHeight / (GRID_H - 12);
  const hasBase = p.baseType !== 'none';
  const baseH = hasBase ? p.baseThickness : 0;
  const letterY0 = hasBase ? Math.max(0, baseH - BASE_EMBED) : 0;
  const spacing = p.letterSpacing;
  const startX = -((slotCount > 0 ? slotCount - 1 : 0) * spacing) * 0.5;

  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, maxY = baseH;
  const slots: Slot[] = [];

  for (let i = 0; i < slotCount; i++) {
    const c1 = chars1[i] ?? ' ', c2 = chars2[i] ?? ' ';
    if (!c1.trim() || !c2.trim()) continue;
    const mask1 = masks.get(c1, p.boldness, p.round2D), mask2 = masks.get(c2, p.boldness, p.round2D);
    const info1 = masks.info(mask1), info2 = masks.info(mask2);
    if (info1.empty || info2.empty) continue;
    let yMaxActive = -1;
    for (let y = GRID_H - 1; y >= 0; y--) if (info1.rows[y] && info2.rows[y]) { yMaxActive = y; break; }
    if (yMaxActive < 0) continue;

    const vMin = info1.xMin, vMax = info1.xMax, uMin = info2.xMin, uMax = info2.xMax;
    const slotCenterX = startX + i * spacing;
    const dimU = uMax - uMin + 1, dimY = yMaxActive + 1, dimV = vMax - vMin + 1;
    const strideY = dimV, strideU = dimY * dimV;
    const vol = new Uint8Array(dimU * dimY * dimV);
    let any = false;
    for (let lu = 0; lu < dimU; lu++) {
      for (let ly = 0; ly < dimY; ly++) {
        if (!mask2[ly * GRID_W + uMin + lu]) continue;
        const b = lu * strideU + ly * strideY;
        for (let lv = 0; lv < dimV; lv++) if (mask1[ly * GRID_W + vMin + lv]) (vol[b + lv] = 1), (any = true);
      }
    }
    if (!any) continue;
    const filledVoxels = sealVoxels(vol, dimU, dimY, dimV);

    const numY = dimY + 1, numV = dimV + 1;
    const cornerToVertex = new Int32Array((dimU + 1) * numY * numV).fill(-1);
    let vertCap = 8192, vertCount = 0;
    let vx = new Float32Array(vertCap), vy = new Float32Array(vertCap), vz = new Float32Array(vertCap);
    let isBottom = new Uint8Array(vertCap);
    let quadCap = 8192, quadCount = 0;
    let quads = new Int32Array(quadCap * 4);
    const half = GRID_W * 0.5;
    const vert = (cu: number, cy: number, cv: number): number => {
      const ci = (cu * numY + cy) * numV + cv;
      let id = cornerToVertex[ci]!;
      if (id !== -1) return id;
      if (vertCount >= vertCap) {
        vertCap *= 2;
        const grow = <T extends Float32Array | Uint8Array>(a: T): T => {
          const t = new (a.constructor as new (n: number) => T)(vertCap);
          t.set(a);
          return t;
        };
        vx = grow(vx), vy = grow(vy), vz = grow(vz), isBottom = grow(isBottom);
      }
      id = vertCount++;
      cornerToVertex[ci] = id;
      const u = (uMin + cu - half) * dy, v = (vMin + cv - half) * dy;
      vx[id] = slotCenterX + (v + u) * INV_SQRT2;
      vy[id] = letterY0 + cy * dy;
      vz[id] = (v - u) * INV_SQRT2;
      isBottom[id] = cy === 0 ? 1 : 0;
      return id;
    };
    const quad = (a: number, b: number, c: number, d: number) => {
      if (quadCount >= quadCap) {
        quadCap *= 2;
        const t = new Int32Array(quadCap * 4);
        t.set(quads);
        quads = t;
      }
      const o = quadCount++ * 4;
      quads[o] = a, quads[o + 1] = b, quads[o + 2] = c, quads[o + 3] = d;
    };
    const filled = (lu: number, ly: number, lv: number) => (lu < 0 || lu >= dimU || ly < 0 || ly >= dimY || lv < 0 || lv >= dimV ? 0 : vol[lu * strideU + ly * strideY + lv]!);

    for (let lu = 0; lu < dimU; lu++) {
      for (let ly = 0; ly < dimY; ly++) {
        const row = lu * strideU + ly * strideY;
        for (let lv = 0; lv < dimV; lv++) {
          if (!vol[row + lv]) continue;
          if (!filled(lu - 1, ly, lv)) quad(vert(lu, ly, lv), vert(lu, ly, lv + 1), vert(lu, ly + 1, lv + 1), vert(lu, ly + 1, lv));
          if (!filled(lu + 1, ly, lv)) quad(vert(lu + 1, ly, lv), vert(lu + 1, ly + 1, lv), vert(lu + 1, ly + 1, lv + 1), vert(lu + 1, ly, lv + 1));
          if (!filled(lu, ly - 1, lv)) quad(vert(lu, ly, lv), vert(lu + 1, ly, lv), vert(lu + 1, ly, lv + 1), vert(lu, ly, lv + 1));
          if (!filled(lu, ly + 1, lv)) quad(vert(lu, ly + 1, lv), vert(lu, ly + 1, lv + 1), vert(lu + 1, ly + 1, lv + 1), vert(lu + 1, ly + 1, lv));
          if (!filled(lu, ly, lv - 1)) quad(vert(lu, ly, lv), vert(lu, ly + 1, lv), vert(lu + 1, ly + 1, lv), vert(lu + 1, ly, lv));
          if (!filled(lu, ly, lv + 1)) quad(vert(lu, ly, lv + 1), vert(lu + 1, ly, lv + 1), vert(lu + 1, ly + 1, lv + 1), vert(lu, ly + 1, lv + 1));
        }
      }
    }
    taubin(vx, vy, vz, isBottom, vertCount, quads, quadCount, taubinPasses);

    const positions = new Float32Array(vertCount * 3);
    let sMinX = Infinity, sMaxX = -Infinity, sMinZ = Infinity, sMaxZ = -Infinity, sMaxY = baseH;
    for (let v = 0; v < vertCount; v++) {
      const x = vx[v]!, y = vy[v]!, z = vz[v]!;
      positions[v * 3] = x, positions[v * 3 + 1] = y, positions[v * 3 + 2] = z;
      if (x < sMinX) sMinX = x;
      if (x > sMaxX) sMaxX = x;
      if (y > sMaxY) sMaxY = y;
      if (z < sMinZ) sMinZ = z;
      if (z > sMaxZ) sMaxZ = z;
    }
    const indices = new Uint32Array(quadCount * 6);
    for (let q = 0; q < quadCount; q++) {
      const o = q * 4, k = q * 6;
      indices[k] = quads[o]!, indices[k + 1] = quads[o + 1]!, indices[k + 2] = quads[o + 2]!;
      indices[k + 3] = quads[o]!, indices[k + 4] = quads[o + 2]!, indices[k + 5] = quads[o + 3]!;
    }
    minX = Math.min(minX, sMinX), maxX = Math.max(maxX, sMaxX);
    minZ = Math.min(minZ, sMinZ), maxZ = Math.max(maxZ, sMaxZ);
    maxY = Math.max(maxY, sMaxY);
    slots.push({ order: i + 1, char1: c1, char2: c2, minX: sMinX, maxX: sMaxX, minZ: sMinZ, maxZ: sMaxZ, maxY: sMaxY, positions, indices, filledVoxels });
  }

  if (!Number.isFinite(minX)) (minX = -20), (maxX = 20), (minZ = -12), (maxZ = 12);
  let fMinX = minX, fMaxX = maxX, fMinZ = minZ, fMaxZ = maxZ;
  let base: Part | null = null;
  if (hasBase && slots.length) {
    const margin = p.baseMargin;
    let bx0 = minX - margin, bx1 = maxX + margin, bz0 = minZ - margin, bz1 = maxZ + margin;
    if (p.baseType === 'bar') {
      const halfD = Math.max(3.5, (maxZ - minZ) * 0.28);
      bz0 = -halfD, bz1 = halfD;
      bx0 = minX - Math.min(margin, 2.5), bx1 = maxX + Math.min(margin, 2.5);
    }
    fMinX = Math.min(fMinX, bx0), fMaxX = Math.max(fMaxX, bx1);
    fMinZ = Math.min(fMinZ, bz0), fMaxZ = Math.max(fMaxZ, bz1);
    const bw = bx1 - bx0, bd = bz1 - bz0;
    const cornerR = p.baseType === 'rounded' ? Math.min(bw * 0.25, bd * 0.35, 7.5) : p.baseType === 'bar' ? Math.min(bd * 0.45, 3) : 0;
    base = beveledBase(bx0, bx1, bz0, bz1, baseH, cornerR, p.baseBevel);
  }
  const triangleCount = slots.reduce((s, k) => s + k.indices.length / 3, 0) + (base ? base.indices.length / 3 : 0);
  return {
    slots,
    base,
    letterY0,
    spacing,
    bounds: { minX: fMinX, maxX: fMaxX, minZ: fMinZ, maxZ: fMaxZ, maxY },
    dimensions: { width: Math.max(0, fMaxX - fMinX), depth: Math.max(0, fMaxZ - fMinZ), height: maxY },
    triangleCount,
  };
}

/** Plus petit entraxe laissant au moins `clearance` mm entre deux lettres voisines. */
export function recommendedSpacing(build: Build, clearance = 3): number {
  const sl = build.slots;
  if (sl.length < 2) return Math.round(build.spacing);
  let need = 14;
  for (let i = 0; i + 1 < sl.length; i++) {
    const k = sl[i + 1]!.order - sl[i]!.order;
    const gap = sl[i + 1]!.minX - sl[i]!.maxX;
    need = Math.max(need, build.spacing + (clearance - gap) / k);
  }
  return Math.min(120, Math.ceil(need));
}

/** Jeu minimal entre deux lettres voisines (mm) ; négatif si elles se chevauchent. */
export function minLetterGap(build: Build): number {
  let g = Infinity;
  for (let i = 0; i + 1 < build.slots.length; i++) g = Math.min(g, build.slots[i + 1]!.minX - build.slots[i]!.maxX);
  return g;
}

// ---------------------------------------------------------------------------
// Coupe par demi-espace et rebouchage étanche des sections
// ---------------------------------------------------------------------------

type V3 = [number, number, number];
type Tri = [V3, V3, V3];

function triangulateCap(segments: [V3, V3][], axis: 0 | 2, sign: 1 | -1, limit: number): Tri[] {
  if (segments.length < 3) return [];
  const to2D = (p: V3): [number, number] => (axis === 0 ? (sign === 1 ? [p[2], p[1]] : [p[1], p[2]]) : sign === 1 ? [p[1], p[0]] : [p[0], p[1]]);
  const to3D = (u: number, v: number): V3 => (axis === 0 ? (sign === 1 ? [limit, v, u] : [limit, u, v]) : sign === 1 ? [v, u, limit] : [u, v, limit]);
  const keyOf = (u: number, v: number) => `${Math.round(u * 10000)}_${Math.round(v * 10000)}`;
  const adj = new Map<string, string[]>();
  const pts = new Map<string, [number, number]>();
  for (const [a, b] of segments) {
    const [u0, v0] = to2D(a), [u1, v1] = to2D(b);
    const k0 = keyOf(u0, v0), k1 = keyOf(u1, v1);
    if (k0 === k1) continue;
    if (!pts.has(k0)) pts.set(k0, [u0, v0]);
    if (!pts.has(k1)) pts.set(k1, [u1, v1]);
    if (!adj.has(k0)) adj.set(k0, []);
    adj.get(k0)!.push(k1);
  }
  const loops: [number, number][][] = [];
  for (const [start, targets] of adj.entries()) {
    while (targets.length) {
      const loop: [number, number][] = [];
      let cur = start, guard = 0;
      while (guard++ < 10000) {
        loop.push(pts.get(cur)!);
        const list = adj.get(cur);
        if (!list || !list.length) break;
        const next = list.shift()!;
        if (next === start) break;
        cur = next;
      }
      if (loop.length >= 3) loops.push(loop);
    }
  }
  if (!loops.length) return [];

  const dedupe = (poly: [number, number][]) => poly.filter((c, i) => {
    const prev = poly[(i - 1 + poly.length) % poly.length]!;
    return Math.abs(c[0] - prev[0]) > 1e-9 || Math.abs(c[1] - prev[1]) > 1e-9;
  });
  const area = (poly: [number, number][]) => {
    let a = 0;
    for (let i = 0; i < poly.length; i++) {
      const [x0, y0] = poly[i]!, [x1, y1] = poly[(i + 1) % poly.length]!;
      a += x0 * y1 - x1 * y0;
    }
    return a / 2;
  };
  const inTri = (px: number, py: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number, strict: boolean) => {
    const c1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    const c2 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
    const c3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
    return strict ? c1 > 1e-9 && c2 > 1e-9 && c3 > 1e-9 : c1 >= -1e-7 && c2 >= -1e-7 && c3 >= -1e-7;
  };
  const inPoly = (px: number, py: number, poly: [number, number][]) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!;
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-15) + xi) inside = !inside;
    }
    return inside;
  };

  const outers: { poly: [number, number][]; area: number; holes: [number, number][][] }[] = [];
  const holes: [number, number][][] = [];
  for (const raw of loops) {
    const poly = dedupe(raw);
    if (poly.length < 3) continue;
    const a = area(poly);
    if (a > 1e-6) outers.push({ poly, area: a, holes: [] });
    else if (a < -1e-6) holes.push(poly);
  }
  outers.sort((a, b) => a.area - b.area);
  for (const h of holes) {
    const [hx, hy] = h[0]!;
    const o = outers.find((x) => inPoly(hx, hy, x.poly));
    if (o) o.holes.push(h);
  }

  const bridge = (outer: [number, number][], holeList: [number, number][][]) => {
    let poly = outer.slice();
    const sorted = holeList
      .map((h) => {
        let mi = 0;
        for (let i = 1; i < h.length; i++) if (h[i]![0] > h[mi]![0]) mi = i;
        return { h, mi, maxU: h[mi]![0] };
      })
      .sort((a, b) => b.maxU - a.maxU);
    for (const { h, mi } of sorted) {
      const M = h[mi]!;
      let bestT = Infinity, edge = -1;
      let hit: [number, number] | null = null;
      for (let i = 0; i < poly.length; i++) {
        const A = poly[i]!, B = poly[(i + 1) % poly.length]!;
        if ((A[1] <= M[1] && B[1] >= M[1]) || (B[1] <= M[1] && A[1] >= M[1])) {
          if (Math.abs(B[1] - A[1]) < 1e-9) continue;
          const s = (M[1] - A[1]) / (B[1] - A[1]);
          const uInt = A[0] + s * (B[0] - A[0]);
          const t = uInt - M[0];
          if (t >= -1e-7 && t < bestT) (bestT = t), (edge = i), (hit = [uInt, M[1]]);
        }
      }
      if (edge === -1 || !hit) continue;
      const A = poly[edge]!, B = poly[(edge + 1) % poly.length]!;
      let vis = A[0] >= B[0] ? edge : (edge + 1) % poly.length;
      const P = poly[vis]!;
      let bestReflex = -1, bestAngle = Infinity;
      for (let i = 0; i < poly.length; i++) {
        if (i === vis) continue;
        const R = poly[i]!;
        if (R[0] < M[0]) continue;
        if (inTri(R[0], R[1], M[0], M[1], hit[0], hit[1], P[0], P[1], false)) {
          const ang = Math.abs(Math.atan2(R[1] - M[1], R[0] - M[0]));
          if (ang < bestAngle) (bestAngle = ang), (bestReflex = i);
        }
      }
      if (bestReflex !== -1) vis = bestReflex;
      const merged: [number, number][] = [];
      for (let i = 0; i <= vis; i++) merged.push(poly[i]!);
      for (let k = 0; k <= h.length; k++) merged.push(h[(mi + k) % h.length]!);
      for (let i = vis; i < poly.length; i++) merged.push(poly[i]!);
      poly = merged;
    }
    return poly;
  };

  const earClip = (poly: [number, number][]): Tri[] => {
    const tris: Tri[] = [];
    const n = poly.length;
    if (n < 3) return tris;
    const idx = Array.from({ length: n }, (_, i) => i);
    let guard = 0;
    while (idx.length > 3 && guard++ < n * n + 10) {
      let found = false;
      const m = idx.length;
      for (let pass = 0; pass < 2 && !found; pass++) {
        for (let i = 0; i < m; i++) {
          const ip = idx[(i - 1 + m) % m]!, ic = idx[i]!, inx = idx[(i + 1) % m]!;
          const A = poly[ip]!, B = poly[ic]!, C = poly[inx]!;
          if ((B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]) <= 1e-8) continue;
          let blocked = false;
          for (let j = 0; j < m; j++) {
            const it = idx[j]!;
            if (it === ip || it === ic || it === inx) continue;
            const Q = poly[it]!;
            if (inTri(Q[0], Q[1], A[0], A[1], B[0], B[1], C[0], C[1], pass === 1)) {
              blocked = true;
              break;
            }
          }
          if (!blocked) {
            tris.push([to3D(A[0], A[1]), to3D(B[0], B[1]), to3D(C[0], C[1])]);
            idx.splice(i, 1);
            found = true;
            break;
          }
        }
      }
      if (!found) break;
    }
    if (idx.length === 3) {
      const A = poly[idx[0]!]!, B = poly[idx[1]!]!, C = poly[idx[2]!]!;
      tris.push([to3D(A[0], A[1]), to3D(B[0], B[1]), to3D(C[0], C[1])]);
    }
    return tris;
  };

  const out: Tri[] = [];
  for (const o of outers) out.push(...earClip(o.holes.length ? bridge(o.poly, o.holes) : o.poly));
  return out;
}

/** Garde la partie de `triangles` où sign·(coord[axis] − limit) ≥ 0 et rebouche la section. */
export function clipByHalfSpace(triangles: Tri[], axis: 0 | 2, sign: 1 | -1, limit: number): Tri[] {
  const EPS = 1e-5;
  const out: Tri[] = [];
  const cap: [V3, V3][] = [];
  for (const tri of triangles) {
    const verts: V3[] = [tri[0], tri[1], tri[2]];
    const d = [0, 0, 0];
    let pos = 0, neg = 0;
    for (let i = 0; i < 3; i++) {
      let di = sign * (verts[i]![axis] - limit);
      if (Math.abs(di) < EPS) {
        di = 0;
        if (verts[i]![axis] !== limit) {
          const s: V3 = [...verts[i]!];
          s[axis] = limit;
          verts[i] = s;
        }
      }
      d[i] = di;
      if (di > 0) pos++;
      else if (di < 0) neg++;
    }
    if (neg === 0) {
      if (pos > 0) out.push(verts as Tri);
      continue;
    }
    if (pos === 0) {
      if (neg === 1) {
        for (let i = 0; i < 3; i++) {
          const j = (i + 1) % 3;
          if (d[i] === 0 && d[j] === 0) cap.push([verts[i]!, verts[j]!]);
        }
      }
      continue;
    }
    const poly: V3[] = [];
    let enter: V3 | null = null, exit: V3 | null = null;
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3, k = (i + 2) % 3;
      const P0 = verts[i]!, P1 = verts[j]!;
      const d0 = d[i]!, d1 = d[j]!;
      if (d0 >= 0) poly.push(P0);
      if (d0 === 0) {
        if (d1 < 0) exit = P0;
        if (d[k]! < 0) enter = P0;
      }
      if ((d0 > 0 && d1 < 0) || (d0 < 0 && d1 > 0)) {
        const a = d0 / (d0 - d1);
        const I: V3 = [P0[0] + a * (P1[0] - P0[0]), P0[1] + a * (P1[1] - P0[1]), P0[2] + a * (P1[2] - P0[2])];
        I[axis] = limit;
        poly.push(I);
        if (d0 > 0) exit = I;
        else enter = I;
      }
    }
    if (poly.length >= 3) {
      out.push([poly[0]!, poly[1]!, poly[2]!]);
      if (poly.length === 4) out.push([poly[0]!, poly[2]!, poly[3]!]);
    }
    if (enter && exit) cap.push([enter, exit]);
  }
  if (cap.length >= 3) out.push(...triangulateCap(cap, axis, sign, limit));
  return out;
}

// ---------------------------------------------------------------------------
// Pièces à imprimer
// ---------------------------------------------------------------------------

function partToTriangles(part: Part): Tri[] {
  const p = part.positions, ix = part.indices;
  const tris: Tri[] = new Array(ix.length / 3);
  for (let t = 0, k = 0; k < ix.length; t++, k += 3) {
    const a = ix[k]! * 3, b = ix[k + 1]! * 3, c = ix[k + 2]! * 3;
    tris[t] = [[p[a]!, p[a + 1]!, p[a + 2]!], [p[b]!, p[b + 1]!, p[b + 2]!], [p[c]!, p[c + 1]!, p[c + 2]!]];
  }
  return tris;
}

function trianglesToPart(tris: Tri[]): Part {
  const positions = new Float32Array(tris.length * 9);
  const indices = new Uint32Array(tris.length * 3);
  tris.forEach((tri, t) => {
    for (let v = 0; v < 3; v++) {
      const o = t * 9 + v * 3;
      positions[o] = tri[v]![0], positions[o + 1] = tri[v]![1], positions[o + 2] = tri[v]![2];
      indices[t * 3 + v] = t * 3 + v;
    }
  });
  return { positions, indices };
}

function shiftY(part: Part, dy: number): Part {
  const positions = new Float32Array(part.positions);
  for (let i = 1; i < positions.length; i += 3) positions[i] = Math.max(0, positions[i]! + dy);
  return { positions, indices: part.indices };
}

/**
 * Une pièce à imprimer. `parts` sont des enveloppes fermées distinctes (lettres, socle) qui se
 * chevauchent légèrement : l'import les fusionne en un seul solide, le trancheur les soude.
 */
export interface Piece {
  index: number;
  total: number;
  col: number;
  row: number;
  isSingleLetter: boolean;
  char1: string;
  char2: string;
  firstLetterOrder: number | null;
  lastLetterOrder: number | null;
  parts: Part[];
  width: number;
  depth: number;
  height: number;
  centerX: number;
  centerZ: number;
  triangleCount: number;
  isWhole: boolean;
}

type PieceMeta = Pick<Piece, 'col' | 'row' | 'isSingleLetter' | 'char1' | 'char2' | 'firstLetterOrder' | 'lastLetterOrder'>;

function makePiece(parts: Part[], meta: PieceMeta, isWhole = false): Piece {
  const keep = parts.filter((p) => p.indices.length > 0);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, maxY = 0, tc = 0;
  for (const part of keep) {
    const p = part.positions;
    tc += part.indices.length / 3;
    for (let i = 0; i < p.length; i += 3) {
      if (p[i]! < minX) minX = p[i]!;
      if (p[i]! > maxX) maxX = p[i]!;
      if (p[i + 1]! > maxY) maxY = p[i + 1]!;
      if (p[i + 2]! < minZ) minZ = p[i + 2]!;
      if (p[i + 2]! > maxZ) maxZ = p[i + 2]!;
    }
  }
  return {
    ...meta,
    index: 0,
    total: 0,
    parts: keep,
    width: Math.max(0, maxX - minX),
    depth: Math.max(0, maxZ - minZ),
    height: maxY,
    centerX: (minX + maxX) / 2,
    centerZ: (minZ + maxZ) / 2,
    triangleCount: tc,
    isWhole,
  };
}

export interface Layout {
  pieces: Piece[];
  /** Positions X des plans de coupe. */
  cutPlanesX: number[];
  /** Vrai si une coupe traverse une lettre. */
  anyLetterCut: boolean;
}

/** Une pièce par lettre, chacune avec sa portion de socle si demandé, posée à plat. */
export function individualLetters(build: Build, includeBase: boolean): Layout {
  const { slots, base, bounds } = build;
  const pieces: Piece[] = [], cutPlanesX: number[] = [];
  if (!slots.length) return { pieces, cutPlanesX, anyLetterCut: false };
  const withBase = !!base && includeBase;
  const drop = base && !withBase ? build.letterY0 : 0;
  const baseTris = withBase ? partToTriangles(base!) : null;
  slots.forEach((slot, i) => {
    const left = i === 0 ? bounds.minX : (slots[i - 1]!.maxX + slot.minX) / 2;
    const right = i === slots.length - 1 ? bounds.maxX + 0.1 : (slot.maxX + slots[i + 1]!.minX) / 2;
    if (i < slots.length - 1) cutPlanesX.push(right);
    const parts: Part[] = [drop > 0 ? shiftY(slot, -drop) : slot];
    if (baseTris) {
      let seg = baseTris;
      if (i > 0) seg = clipByHalfSpace(seg, 0, 1, left);
      if (i < slots.length - 1) seg = clipByHalfSpace(seg, 0, -1, right);
      parts.push(trianglesToPart(seg));
    }
    pieces.push(makePiece(parts, { col: i + 1, row: 1, isSingleLetter: true, char1: slot.char1, char2: slot.char2, firstLetterOrder: slot.order, lastLetterOrder: slot.order }));
  });
  pieces.forEach((p, i) => ((p.index = i + 1), (p.total = pieces.length)));
  return { pieces, cutPlanesX, anyLetterCut: false };
}

/**
 * Découpe pour un plateau `bedW × bedD` (marge de sécurité `margin`) : une seule pièce si tout
 * tient ; sinon des coupes verticales placées entre les lettres, et à travers les lettres
 * seulement si un groupe de lettres jointives dépasse la largeur utile.
 */
export function sliceForBed(build: Build, bedW: number, bedD: number, margin: number): Layout {
  const { bounds, slots, base } = build;
  const totalW = bounds.maxX - bounds.minX, totalD = bounds.maxZ - bounds.minZ;
  const usableW = Math.max(30, bedW - margin * 2), usableD = Math.max(30, bedD - margin * 2);
  const single = slots.length === 1 ? slots[0]! : null;
  const orders = slots.map((s) => s.order);

  if (totalW <= usableW + 0.05 && totalD <= usableD + 0.05) {
    const piece = makePiece(base ? [...slots, base] : slots, {
      col: 1, row: 1, isSingleLetter: !!single, char1: single?.char1 ?? '', char2: single?.char2 ?? '',
      firstLetterOrder: orders.length ? orders[0]! : 1, lastLetterOrder: orders.length ? orders[orders.length - 1]! : 1,
    }, true);
    piece.index = 1, piece.total = 1;
    return { pieces: [piece], cutPlanesX: [], anyLetterCut: false };
  }

  // lettres qui se touchent : elles restent ensemble
  const clusters: { slots: Slot[]; minX: number; maxX: number }[] = [];
  for (const slot of slots) {
    const prev = clusters[clusters.length - 1];
    if (!prev || slot.minX > prev.maxX + 0.15) clusters.push({ slots: [slot], minX: slot.minX, maxX: slot.maxX });
    else (prev.slots.push(slot), (prev.maxX = Math.max(prev.maxX, slot.maxX)));
  }

  interface Interval { x0: number; x1: number; cutLeft: boolean; cutRight: boolean }
  const intervals: Interval[] = [];
  let anyLetterCut = false;
  if (!clusters.length) {
    const nx = Math.max(1, Math.ceil((totalW - 0.05) / usableW));
    const step = totalW / nx;
    for (let ix = 0; ix < nx; ix++) intervals.push({ x0: bounds.minX + ix * step, x1: ix === nx - 1 ? bounds.maxX + 0.1 : bounds.minX + (ix + 1) * step, cutLeft: ix > 0, cutRight: ix < nx - 1 });
  } else {
    let startX = bounds.minX, cutLeft = false, c = 0;
    const rightLimit = (k: number) => (k === clusters.length - 1 ? bounds.maxX : (clusters[k]!.maxX + clusters[k + 1]!.minX) / 2);
    while (c < clusters.length) {
      const limit = rightLimit(c);
      if (limit - startX > usableW + 0.05) {
        anyLetterCut = true;
        const n = Math.max(2, Math.ceil((limit - startX) / usableW));
        const step = (limit - startX) / n;
        for (let s = 0; s < n; s++) {
          const isLast = c === clusters.length - 1 && s === n - 1;
          const x1 = s === n - 1 ? limit : startX + (s + 1) * step;
          intervals.push({ x0: startX + s * step, x1: isLast ? x1 + 0.1 : x1, cutLeft: cutLeft || s > 0, cutRight: !isLast });
        }
        startX = limit;
        cutLeft = c < clusters.length - 1;
        c++;
        continue;
      }
      let last = c, endX = limit;
      for (let n = c + 1; n < clusters.length; n++) {
        const cand = rightLimit(n);
        if (cand - startX <= usableW + 0.05) (last = n), (endX = cand);
        else break;
      }
      const isFinal = last === clusters.length - 1;
      intervals.push({ x0: startX, x1: isFinal ? endX + 0.1 : endX, cutLeft, cutRight: !isFinal });
      startX = endX;
      cutLeft = !isFinal;
      c = last + 1;
    }
  }

  const cutPlanesX = intervals.slice(0, -1).map((iv) => iv.x1);
  const nz = Math.max(1, Math.ceil((totalD - 0.05) / usableD));
  const stepZ = totalD / nz;
  const pieces: Piece[] = [];
  const baseTris = base ? partToTriangles(base) : null;

  intervals.forEach((seg, ix) => {
    let parts: Part[] = [];
    const included: Slot[] = [];
    for (const slot of slots) {
      if (slot.minX >= seg.x0 - 1e-4 && slot.maxX <= seg.x1 + 1e-4) (parts.push(slot), included.push(slot));
      else if (slot.maxX > seg.x0 + 1e-4 && slot.minX < seg.x1 - 1e-4) {
        let t = partToTriangles(slot);
        if (seg.cutLeft && slot.minX < seg.x0) t = clipByHalfSpace(t, 0, 1, seg.x0);
        if (seg.cutRight && slot.maxX > seg.x1) t = clipByHalfSpace(t, 0, -1, seg.x1);
        parts.push(trianglesToPart(t));
        included.push(slot);
      }
    }
    if (base && baseTris) {
      if (seg.cutLeft || seg.cutRight) {
        let t = baseTris;
        if (seg.cutLeft) t = clipByHalfSpace(t, 0, 1, seg.x0);
        if (seg.cutRight) t = clipByHalfSpace(t, 0, -1, seg.x1);
        parts.push(trianglesToPart(t));
      } else parts.push(base);
    }
    const ord = included.map((s) => s.order);
    const one = included.length === 1 ? included[0]! : null;
    const meta = (iz: number): PieceMeta => ({
      col: ix + 1, row: iz + 1, isSingleLetter: !!one && nz === 1, char1: one?.char1 ?? '', char2: one?.char2 ?? '',
      firstLetterOrder: ord.length ? Math.min(...ord) : null, lastLetterOrder: ord.length ? Math.max(...ord) : null,
    });
    if (nz === 1) {
      if (parts.length) pieces.push(makePiece(parts, meta(0)));
      return;
    }
    // coupe en profondeur : chaque enveloppe est coupée à part, puis les cellules sont reformées
    for (let iz = 0; iz < nz; iz++) {
      const z0 = bounds.minZ + iz * stepZ;
      const z1 = iz === nz - 1 ? bounds.maxZ + 0.1 : bounds.minZ + (iz + 1) * stepZ;
      const cell: Part[] = [];
      for (const part of parts) {
        let t = partToTriangles(part);
        if (iz > 0) t = clipByHalfSpace(t, 2, 1, z0);
        if (iz < nz - 1) t = clipByHalfSpace(t, 2, -1, z1);
        if (t.length) cell.push(trianglesToPart(t));
      }
      if (cell.length) pieces.push(makePiece(cell, meta(iz)));
    }
    parts = [];
  });
  pieces.forEach((p, i) => ((p.index = i + 1), (p.total = pieces.length)));
  return { pieces, cutPlanesX, anyLetterCut };
}

// ---------------------------------------------------------------------------
// Sortie vers Xylform (Z vers le haut)
// ---------------------------------------------------------------------------

/**
 * Enveloppes d'une pièce au repère de Xylform : (x, y, z) → (x − offX, −(z − offZ) + shiftY, y).
 * C'est une rotation : les normales restent sortantes.
 */
export function partsToMeshes(parts: Part[], offX: number, offZ: number, shiftYOut = 0): IndexedMesh[] {
  return parts.map((part) => {
    const p = part.positions;
    const out = new Float64Array(p.length);
    for (let i = 0; i < p.length; i += 3) {
      out[i] = p[i]! - offX;
      out[i + 1] = -(p[i + 2]! - offZ) + shiftYOut;
      out[i + 2] = p[i + 1]!;
    }
    return { positions: out, indices: part.indices };
  });
}

/** Volume (mm³) d'une enveloppe ; positif si les normales sont sortantes. */
export function partVolume(part: Part): number {
  const p = part.positions, ix = part.indices;
  let v = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t]! * 3, b = ix[t + 1]! * 3, c = ix[t + 2]! * 3;
    v += p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) - p[a + 1]! * (p[b]! * p[c + 2]! - p[b + 2]! * p[c]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!);
  }
  return v / 6;
}
