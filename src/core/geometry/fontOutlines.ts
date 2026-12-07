/**
 * Contours de lettres depuis n'importe quelle police : polices Droid intégrées (format typeface
 * de Three.js) ou fichier de police du système (TrueType / OpenType, collections .ttc comprises)
 * lu avec opentype.js. Chaque caractère donne ses régions (contour + trous) posées sur la ligne
 * de base (y = 0), à partir de x = 0, et son avance — de quoi aligner les lettres une à une.
 */
import type { Font as ThreeFont } from 'three/examples/jsm/loaders/FontLoader.js';
import type { Pt2, Region2D } from './text3d';

export interface GlyphShape {
  regions: Region2D[];
  advance: number;
}

/** Source de lettres : police intégrée ou police du système déjà lue. */
export type GlyphSource = { kind: 'three'; font: ThreeFont } | { kind: 'opentype'; font: import('opentype.js').Font };

const DROID_CAP = 1462 / 2048;

function signedArea(p: Pt2[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1] = p[i]!, [x2, y2] = p[(i + 1) % p.length]!;
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

function inside(pt: Pt2, poly: Pt2[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a[1] > pt[1] !== b[1] > pt[1] && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

function cleanLoop(pts: Pt2[], tol: number): Pt2[] | null {
  const out: Pt2[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > tol) out.push(p);
  }
  while (out.length > 2 && Math.hypot(out[0]![0] - out[out.length - 1]![0], out[0]![1] - out[out.length - 1]![1]) <= tol) out.pop();
  if (out.length < 3 || Math.abs(signedArea(out)) < tol * tol) return null;
  return out;
}

/**
 * Contours fermés → régions : un contour contenu dans un nombre pair d'autres est extérieur,
 * impair est un trou de l'extérieur le plus proche (indépendant du sens des contours de la police).
 */
export function loopsToRegions(loops: Pt2[][], tol: number): Region2D[] {
  const ls = loops.map((l) => cleanLoop(l, tol)).filter((l): l is Pt2[] => !!l);
  const area = ls.map((l) => Math.abs(signedArea(l)));
  const parents = ls.map((l, i) => ls.map((_, j) => j).filter((j) => j !== i && area[j]! > area[i]! && inside(l[0]!, ls[j]!)));
  const depth = parents.map((p) => p.length);
  const regions: { outer: Pt2[]; holes: Pt2[][]; idx: number }[] = [];
  ls.forEach((l, i) => {
    if (depth[i]! % 2) return;
    const outer = signedArea(l) > 0 ? l : [...l].reverse();
    regions.push({ outer, holes: [], idx: i });
  });
  ls.forEach((l, i) => {
    if (!(depth[i]! % 2)) return;
    // parent direct : celui des contenants de profondeur juste inférieure
    const p = parents[i]!.find((j) => depth[j] === depth[i]! - 1);
    const r = regions.find((x) => x.idx === p);
    if (r) r.holes.push(signedArea(l) < 0 ? l : [...l].reverse());
  });
  return regions.map(({ outer, holes }) => ({ outer, holes }));
}

/** Lettre `ch` de hauteur de majuscules `cap`. */
export function glyphShape(src: GlyphSource, ch: string, cap: number, segments = 6): GlyphShape {
  const tol = cap * 1e-4;
  if (src.kind === 'three') {
    const size = cap / DROID_CAP;
    const g = (src.font.data as { glyphs: Record<string, { ha: number }>; resolution: number }).glyphs[ch];
    const advance = g ? (g.ha * size) / (src.font.data as { resolution: number }).resolution : size * 0.5;
    const loops: Pt2[][] = [];
    for (const sh of src.font.generateShapes(ch, size)) {
      const { shape, holes } = sh.extractPoints(segments);
      loops.push(shape.map((p) => [p.x, p.y]), ...holes.map((h) => h.map((p): Pt2 => [p.x, p.y])));
    }
    return { regions: loopsToRegions(loops, tol), advance };
  }
  const f = src.font;
  // hauteur des majuscules : table OS/2 si présente, sinon hauteur du « H »
  const os2 = (f.tables as { os2?: { sCapHeight?: number } }).os2;
  let capUnits = os2?.sCapHeight ?? 0;
  if (!capUnits) {
    const bb = f.charToGlyph('H').getBoundingBox();
    capUnits = bb.y2 - bb.y1 || f.unitsPerEm * 0.7;
  }
  const size = (cap * f.unitsPerEm) / capUnits;
  const glyph = f.charToGlyph(ch);
  const path = glyph.getPath(0, 0, size);
  const loops: Pt2[][] = [];
  let cur: Pt2[] = [];
  let last: Pt2 = [0, 0];
  const P = (x: number, y: number): Pt2 => [x, -y]; // opentype : y vers le bas
  for (const c of path.commands) {
    if (c.type === 'M') {
      if (cur.length > 2) loops.push(cur);
      cur = [(last = P(c.x, c.y))];
    } else if (c.type === 'L') cur.push((last = P(c.x, c.y)));
    else if (c.type === 'Q') {
      const c1 = P(c.x1, c.y1), e = P(c.x, c.y);
      for (let k = 1; k <= segments; k++) {
        const t = k / segments, u = 1 - t;
        cur.push([u * u * last[0] + 2 * u * t * c1[0] + t * t * e[0], u * u * last[1] + 2 * u * t * c1[1] + t * t * e[1]]);
      }
      last = e;
    } else if (c.type === 'C') {
      const c1 = P(c.x1, c.y1), c2 = P(c.x2, c.y2), e = P(c.x, c.y);
      for (let k = 1; k <= segments; k++) {
        const t = k / segments, u = 1 - t;
        cur.push([
          u * u * u * last[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * e[0],
          u * u * u * last[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * e[1],
        ]);
      }
      last = e;
    } else if (c.type === 'Z') {
      if (cur.length > 2) loops.push(cur);
      cur = [];
    }
  }
  if (cur.length > 2) loops.push(cur);
  return { regions: loopsToRegions(loops, tol), advance: ((glyph.advanceWidth ?? f.unitsPerEm * 0.5) * size) / f.unitsPerEm };
}

/**
 * Police d'une collection (.ttc / .otc) : extrait la police n° `index` en fichier autonome
 * (tables recopiées, décalages refaits) pour opentype.js qui ne lit pas les collections.
 */
export function fontFromCollection(buf: ArrayBuffer, index = 0): ArrayBuffer {
  const dv = new DataView(buf);
  if (dv.getUint32(0) !== 0x74746366) return buf; // « ttcf »
  const n = dv.getUint32(8);
  const off = dv.getUint32(12 + 4 * Math.min(index, n - 1));
  const numTables = dv.getUint16(off + 4);
  const tables: { tag: number; sum: number; offset: number; length: number }[] = [];
  for (let i = 0; i < numTables; i++) {
    const r = off + 12 + i * 16;
    tables.push({ tag: dv.getUint32(r), sum: dv.getUint32(r + 4), offset: dv.getUint32(r + 8), length: dv.getUint32(r + 12) });
  }
  const head = 12 + numTables * 16;
  let size = head;
  for (const t of tables) size += (t.length + 3) & ~3;
  const out = new ArrayBuffer(size);
  const o = new DataView(out);
  const src = new Uint8Array(buf), dst = new Uint8Array(out);
  dst.set(src.subarray(off, off + 12), 0);
  let pos = head;
  tables.forEach((t, i) => {
    const r = 12 + i * 16;
    o.setUint32(r, t.tag);
    o.setUint32(r + 4, t.sum);
    o.setUint32(r + 8, pos);
    o.setUint32(r + 12, t.length);
    dst.set(src.subarray(t.offset, t.offset + t.length), pos);
    pos += (t.length + 3) & ~3;
  });
  return out;
}

/** Lit un fichier de police (TrueType, OpenType, collection). */
export async function parseFontFile(data: Uint8Array): Promise<GlyphSource> {
  const opentype = await import('opentype.js');
  const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  const font = opentype.parse(fontFromCollection(buf));
  return { kind: 'opentype', font };
}
