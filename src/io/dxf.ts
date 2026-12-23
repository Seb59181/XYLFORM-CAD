/**
 * DXF : lecture (R12 à 2018 : LINE, CIRCLE, ARC, LWPOLYLINE, POLYLINE, POINT, TEXT, MTEXT,
 * ELLIPSE, SPLINE, HATCH, SOLID, 3DFACE, INSERT/blocs, DIMENSION via leur bloc, calques et couleurs)
 * et écriture au format R12 (AC1009), lu par tous les logiciels de CAO.
 *
 * Les solides 3D sont écrits en 3DFACE (maillage) : le B-rep exact s'échange en STEP.
 */
import { LINETYPE_IDS, LINETYPES, linetypeFromDxf } from '../core/linetypes';
import type { Vec3 } from '../core/commands/types';
import type { Entity, HatchPattern, LayerDef, NewEntity, TextAlign, TextVAlign } from '../core/document/Document';
import { curvePoints, dimensionGeometry, dimensionLabel, ellipsePoints, hatchSegments, splineBezier, splineFit, splinePoints, textLayout, textWidth, transformEntity } from '../core/entities/geometry';
import { polylineSamples } from '../core/entities/bulge';
import { apply, determinant, multiply, rotationZ, scaling, translation, type Affine } from '../core/math/affine';
import type { SabMesh } from './dwg3d/sab';
import { acisText, satToMesh } from './dwg3d/sat';
import { aciToHex, hexToAci, trueColorToHex } from './aci';

// ===========================================================================
// Lecture
// ===========================================================================

interface Pair {
  code: number;
  value: string;
}

export interface DxfImport {
  entities: NewEntity[];
  layers: LayerDef[];
  skipped: Record<string, number>;
  insunits: number;
}

function pairsOf(text: string): Pair[] {
  // parcours direct du texte (sans découper les millions de lignes d'un grand plan en tableau)
  const out: Pair[] = [];
  const n = text.length;
  let pos = 0;
  let nextCr = -1; // position du prochain \r (n s'il n'y en a plus)
  const next = (): string | null => {
    if (pos >= n) return null;
    const start = pos;
    let end = text.indexOf('\n', pos);
    if (end < 0) end = n;
    pos = end + 1;
    // fin de ligne \r\n, ou \r seul (anciens fichiers) : la ligne s'arrête au premier \r
    if (nextCr < start) {
      const k = text.indexOf('\r', start);
      nextCr = k < 0 ? n : k;
    }
    const cr = nextCr;
    if (cr < end) {
      if (cr < end - 1) pos = cr + 1;
      return text.slice(start, cr);
    }
    return text.slice(start, end);
  };
  for (;;) {
    const a = next();
    if (a === null) break;
    const code = parseInt(a.trim(), 10);
    if (Number.isNaN(code)) continue; // ligne parasite : on se resynchronise
    const b = next();
    if (b === null) break;
    const v = b.trim();
    // caractères hors ASCII des DXF 2000 (\U+XXXX), aussi dans les noms de calques et de blocs
    out.push({ code, value: v.includes('\\U+') ? v.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))) : v });
  }
  return out;
}

/**
 * Spline écrite par Xylform CAD (courbes de Bézier cubiques raccordées, voir `splineBezier`) :
 * ses points de lissage sont les jonctions des courbes ; null si la spline vient d'ailleurs.
 */
function ownSpline(ctrl: Vec3[], knots: number[], degree: number, closed: boolean): Vec3[] | null {
  if (degree !== 3 || ctrl.length < 4 || (ctrl.length - 1) % 3) return null;
  const n = (ctrl.length - 1) / 3;
  if (knots.length !== ctrl.length + 4) return null;
  for (let i = 0; i < knots.length; i++) if (Math.abs(knots[i]! - Math.min(n, Math.max(0, Math.floor((i - 1) / 3)))) > 1e-9) return null;
  const fit = ctrl.filter((_, i) => i % 3 === 0);
  if (closed) fit.pop();
  const again = splineBezier(fit, closed);
  if (again.length !== ctrl.length) return null;
  const size = Math.max(1e-9, ...ctrl.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z))));
  return again.every((p, i) => Math.hypot(p.x - ctrl[i]!.x, p.y - ctrl[i]!.y, p.z - ctrl[i]!.z) <= size * 1e-6) ? fit : null;
}

/** Groupe d'une entité : paires jusqu'au prochain code 0. */
interface Raw {
  type: string;
  pairs: Pair[];
}

function f(r: Raw, code: number, dflt = 0): number {
  const p = r.pairs.find((q) => q.code === code);
  return p ? parseFloat(p.value) : dflt;
}

function s(r: Raw, code: number, dflt = ''): string {
  return r.pairs.find((q) => q.code === code)?.value ?? dflt;
}

function all(r: Raw, code: number): number[] {
  return r.pairs.filter((q) => q.code === code).map((q) => parseFloat(q.value));
}

const P = (x: number, y: number, z = 0): Vec3 => ({ x, y, z });

function colorOf(r: Raw): string | undefined {
  const tc = r.pairs.find((q) => q.code === 420);
  if (tc) return trueColorToHex(parseInt(tc.value, 10));
  const aci = r.pairs.find((q) => q.code === 62);
  if (!aci) return undefined;
  const v = parseInt(aci.value, 10);
  if (v === 256 || v === 0) return undefined; // DuCalque / DuBloc
  return aciToHex(v);
}

function splitEntities(pairs: Pair[], start: number, end: number): Raw[] {
  const out: Raw[] = [];
  let cur: Raw | null = null;
  for (let i = start; i < end; i++) {
    const p = pairs[i]!;
    if (p.code === 0) {
      cur = { type: p.value, pairs: [] };
      out.push(cur);
    } else cur?.pairs.push(p);
  }
  return out;
}

/** Évaluation d'une B-spline (de Boor), rationnelle si des poids sont fournis. */
function bspline(ctrl: Vec3[], knots: number[], degree: number, weights: number[] | null, samples: number): Vec3[] {
  const n = ctrl.length;
  if (n < 2 || knots.length < n + degree + 1) return ctrl;
  const lo = knots[degree]!, hi = knots[n]!;
  const out: Vec3[] = [];
  for (let k = 0; k <= samples; k++) {
    const u = lo + ((hi - lo) * k) / samples;
    let span = degree;
    while (span < n - 1 && u >= knots[span + 1]!) span++;
    const d: { x: number; y: number; z: number; w: number }[] = [];
    for (let j = 0; j <= degree; j++) {
      const c = ctrl[span - degree + j]!;
      const w = weights?.[span - degree + j] ?? 1;
      d.push({ x: c.x * w, y: c.y * w, z: c.z * w, w });
    }
    for (let r = 1; r <= degree; r++)
      for (let j = degree; j >= r; j--) {
        const i = span - degree + j;
        const den = knots[i + degree - r + 1]! - knots[i]!;
        const a = den === 0 ? 0 : (u - knots[i]!) / den;
        const A = d[j - 1]!, B = d[j]!;
        d[j] = { x: (1 - a) * A.x + a * B.x, y: (1 - a) * A.y + a * B.y, z: (1 - a) * A.z + a * B.z, w: (1 - a) * A.w + a * B.w };
      }
    const q = d[degree]!;
    out.push({ x: q.x / q.w, y: q.y / q.w, z: q.z / q.w });
  }
  return out;
}

function hatchFromRaw(r: Raw, layer: string, color?: string): NewEntity | null {
  const pairs = r.pairs;
  let i = pairs.findIndex((p) => p.code === 91);
  if (i < 0) return null;
  const nPaths = parseInt(pairs[i]!.value, 10);
  i++;
  const loops: Vec3[][] = [];
  const num = () => parseFloat(pairs[i++]!.value);
  const expect = (code: number) => {
    while (i < pairs.length && pairs[i]!.code !== code) i++;
  };
  const z = f(r, 30);
  for (let pIdx = 0; pIdx < nPaths && i < pairs.length; pIdx++) {
    expect(92);
    const flags = parseInt(pairs[i++]!.value, 10);
    const pts: Vec3[] = [];
    if (flags & 2) {
      // polyligne
      expect(72);
      const hasBulge = parseInt(pairs[i++]!.value, 10) !== 0;
      expect(73);
      i++;
      expect(93);
      const n = parseInt(pairs[i++]!.value, 10);
      const verts: Vec3[] = [];
      const bulges: number[] = [];
      for (let k = 0; k < n; k++) {
        expect(10);
        const x = num();
        const y = num();
        verts.push(P(x, y, z));
        if (hasBulge && pairs[i]?.code === 42) bulges.push(num());
        else bulges.push(0);
      }
      pts.push(...polylineSamples(verts, true, bulges).pts.slice(0, -1));
    } else {
      expect(93);
      const nEdges = parseInt(pairs[i++]!.value, 10);
      for (let k = 0; k < nEdges; k++) {
        expect(72);
        const type = parseInt(pairs[i++]!.value, 10);
        if (type === 1) {
          expect(10);
          const x1 = num(), y1 = num();
          expect(11);
          const x2 = num(), y2 = num();
          pts.push(P(x1, y1, z), P(x2, y2, z));
        } else if (type === 2) {
          expect(10);
          const cx = num(), cy = num();
          expect(40);
          const rad = num();
          const a0 = num(), a1 = num();
          const ccw = pairs[i]?.code === 73 ? num() !== 0 : true;
          let sweep = ((a1 - a0) * Math.PI) / 180;
          if (sweep <= 0) sweep += Math.PI * 2;
          const n = Math.max(8, Math.ceil((sweep / (2 * Math.PI)) * 64));
          for (let q = 0; q <= n; q++) {
            const a = ((ccw ? a0 : -a0) * Math.PI) / 180 + ((ccw ? 1 : -1) * sweep * q) / n;
            pts.push(P(cx + rad * Math.cos(a), cy + rad * Math.sin(a), z));
          }
        } else if (type === 3) {
          expect(10);
          const cx = num(), cy = num();
          expect(11);
          const mx = num(), my = num();
          expect(40);
          const ratio = num();
          const t0 = (num() * Math.PI) / 180, t1 = (num() * Math.PI) / 180;
          pts.push(...ellipsePoints(P(cx, cy, z), P(mx, my), ratio, 48, t0, t1 <= t0 ? t1 + 2 * Math.PI : t1));
        } else if (type === 4) {
          // spline : on lit les points de contrôle
          expect(94);
          const degree = parseInt(pairs[i++]!.value, 10);
          expect(95);
          const nk = parseInt(pairs[i++]!.value, 10);
          const nc = parseInt(pairs[i++]!.value, 10);
          const knots: number[] = [];
          for (let q = 0; q < nk; q++) expect(40), knots.push(num());
          const ctrl: Vec3[] = [];
          for (let q = 0; q < nc; q++) {
            expect(10);
            ctrl.push(P(num(), num(), z));
          }
          pts.push(...bspline(ctrl, knots, degree, null, Math.max(16, nc * 8)));
        }
      }
    }
    const clean = pts.filter((p, k) => k === 0 || Math.hypot(p.x - pts[k - 1]!.x, p.y - pts[k - 1]!.y) > 1e-9);
    if (clean.length >= 3) loops.push(clean);
  }
  if (!loops.length) return null;
  const name = s(r, 2, 'SOLID').toUpperCase();
  const solid = f(r, 70) === 1;
  const gradient = r.pairs.some((p) => p.code === 450 && p.value.trim() === '1');
  const pattern: HatchPattern = gradient ? 'GRADIENT' : solid || name === 'SOLID' ? 'SOLID' : name === 'ANSI37' ? 'ANSI37' : name === 'NET' ? 'NET' : 'ANSI31';
  return {
    type: 'HATCH',
    boundaries: loops,
    pattern,
    scale: f(r, 41, 1) || 1,
    angle: (f(r, 52) * Math.PI) / 180,
    layer,
    color,
    color2: gradient ? '#1d3557' : undefined,
  };
}

/** Entités dont les coordonnées sont dans le système de l'objet (OCS, codes 210-230). */
const OCS_TYPES = new Set(['CIRCLE', 'ARC', 'LWPOLYLINE', 'TEXT', 'ATTRIB', 'SOLID', 'TRACE', 'INSERT', 'HATCH']);

/** Miroir X (vue de dessus d'un objet d'extrusion −Z). */
const MIRROR_X: Affine = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** Applique une transformation à une entité importée (texte : position et sens de lecture). */
function transformNew(e: NewEntity, m: Affine): NewEntity {
  if (e.type === '3DSOLID' && !e.shapeId) {
    // volume pas encore créé dans le noyau : on transforme son maillage
    const src = e.display.positions;
    const out = new Float32Array(src.length);
    for (let k = 0; k < src.length; k += 3) {
      const q = apply(m, { x: src[k]!, y: src[k + 1]!, z: src[k + 2]! });
      out[k] = q.x;
      out[k + 1] = q.y;
      out[k + 2] = q.z;
    }
    let indices = e.display.indices;
    if (determinant(m) < 0) {
      indices = indices.slice();
      for (let k = 0; k < indices.length; k += 3) [indices[k + 1], indices[k + 2]] = [indices[k + 2]!, indices[k + 1]!];
    }
    return { ...e, display: { ...e.display, positions: out, indices } };
  }
  if (e.type === 'TEXT' && m === MIRROR_X) return { ...e, position: { ...e.position, x: -e.position.x }, rotation: Math.PI - e.rotation };
  return { ...e, ...transformEntity({ ...e, handle: '' } as Entity, m) } as NewEntity;
}

/**
 * Entité invisible (code 60) ou d'une couche d'extrusion −Z : la plupart des plans dessinés en
 * miroir ont des cercles, arcs et polylignes « vus de dessous » ; on les remet dans le repère
 * général (sinon ils apparaissent ailleurs, symétriques par rapport à l'axe Y).
 */
function convert(r: Raw, blocks: Map<string, { base: Vec3; raws: Raw[] }>, depth: number, skipped: Record<string, number>): NewEntity[] {
  if (f(r, 60) === 1) return [];
  const out = convertOcs(r, blocks, depth, skipped);
  if (!OCS_TYPES.has(r.type)) return out;
  const nz = f(r, 230, 1), nx = f(r, 210), ny = f(r, 220);
  if (nz > -0.5 || Math.abs(nx) > 0.1 || Math.abs(ny) > 0.1) return out;
  return out.map((e) => transformNew(e, MIRROR_X));
}

function convertOcs(r: Raw, blocks: Map<string, { base: Vec3; raws: Raw[] }>, depth: number, skipped: Record<string, number>): NewEntity[] {
  const layer = s(r, 8, '0');
  const color = colorOf(r);
  const base = { layer, color };
  const z = f(r, 30);
  switch (r.type) {
    case 'LINE':
      return [{ ...base, type: 'LINE', start: P(f(r, 10), f(r, 20), f(r, 30)), end: P(f(r, 11), f(r, 21), f(r, 31)) }];
    case 'CIRCLE':
      return [{ ...base, type: 'CIRCLE', center: P(f(r, 10), f(r, 20), z), radius: f(r, 40) }];
    case 'ARC':
      return [{ ...base, type: 'ARC', center: P(f(r, 10), f(r, 20), z), radius: f(r, 40), startAngle: (f(r, 50) * Math.PI) / 180, endAngle: (f(r, 51) * Math.PI) / 180 }];
    case 'POINT':
      return [{ ...base, type: 'POINT', position: P(f(r, 10), f(r, 20), z) }];
    case 'SOLID':
    case 'TRACE': {
      // remplissage 2D : sommets dans l'ordre 1, 2, 4, 3
      const q = [P(f(r, 10), f(r, 20), z), P(f(r, 11), f(r, 21), z), P(f(r, 13, f(r, 12)), f(r, 23, f(r, 22)), z), P(f(r, 12), f(r, 22), z)];
      const loop = q.filter((p, i) => i === 0 || Math.hypot(p.x - q[i - 1]!.x, p.y - q[i - 1]!.y) > 1e-12);
      return loop.length >= 3 ? [{ ...base, type: 'HATCH', boundaries: [loop], pattern: 'SOLID', scale: 1, angle: 0 }] : [];
    }
    case '3DFACE': {
      const q = [P(f(r, 10), f(r, 20), f(r, 30)), P(f(r, 11), f(r, 21), f(r, 31)), P(f(r, 12), f(r, 22), f(r, 32)), P(f(r, 13), f(r, 23), f(r, 33))];
      const pts = q.filter((p, i) => i === 0 || Math.hypot(p.x - q[i - 1]!.x, p.y - q[i - 1]!.y, p.z - q[i - 1]!.z) > 1e-12);
      return pts.length >= 3 ? [{ ...base, type: 'POLYLINE', points: pts, closed: true }] : [];
    }
    case 'LWPOLYLINE': {
      const pts: Vec3[] = [];
      const bulges: number[] = [];
      const elev = f(r, 38);
      for (const p of r.pairs) {
        if (p.code === 10) pts.push(P(parseFloat(p.value), 0, elev)), bulges.push(0);
        else if (p.code === 20 && pts.length) pts[pts.length - 1]!.y = parseFloat(p.value);
        else if (p.code === 42 && pts.length) bulges[pts.length - 1] = parseFloat(p.value);
      }
      if (pts.length < 2) return [];
      return [{ ...base, type: 'POLYLINE', points: pts, closed: (f(r, 70) & 1) === 1, bulges: bulges.some((b) => b !== 0) ? bulges : undefined }];
    }
    case 'TEXT':
    case 'ATTRIB': {
      if (r.type === 'ATTRIB' && f(r, 70) & 1) return []; // attribut invisible
      return [{ ...base, ...textFromRaw(r, z) }];
    }
    case 'MTEXT':
      return [{ ...base, ...mtextFromRaw(r, z) }];
    case 'MULTILEADER':
    case 'MLEADER':
      return multileader(r, base);
    case 'IMAGE': {
      // image raster externe : seul son cadre est repris (ATTACHER pour la recharger en fond de plan)
      const o = P(f(r, 10), f(r, 20), z), u = P(f(r, 11), f(r, 21)), v = P(f(r, 12), f(r, 22));
      const w = f(r, 13), h = f(r, 23);
      if (!(w > 0 && h > 0)) return [];
      const at = (a: number, b: number) => P(o.x + u.x * a + v.x * b, o.y + u.y * a + v.y * b, z);
      skipped['IMAGE (cadre seul)'] = (skipped['IMAGE (cadre seul)'] ?? 0) + 1;
      return [{ ...base, type: 'POLYLINE', points: [at(0, 0), at(w, 0), at(w, h), at(0, h)], closed: true }];
    }
    case 'ELLIPSE': {
      const c = P(f(r, 10), f(r, 20), z);
      const major = P(f(r, 11), f(r, 21), 0);
      const ratio = f(r, 40, 1);
      const t0 = f(r, 41, 0), t1 = f(r, 42, Math.PI * 2);
      if (Math.abs(t1 - t0 - Math.PI * 2) < 1e-6 || Math.abs(t1 - t0) < 1e-9) return [{ ...base, type: 'ELLIPSE', center: c, majorAxis: major, ratio }];
      return [{ ...base, type: 'POLYLINE', points: ellipsePoints(c, major, ratio, 64, t0, t1 < t0 ? t1 + Math.PI * 2 : t1), closed: false }];
    }
    case 'SPLINE': {
      const closed = (f(r, 70) & 1) === 1;
      const fit: Vec3[] = [];
      const ctrl: Vec3[] = [];
      let curFit: Vec3 | null = null, curCtrl: Vec3 | null = null;
      for (const p of r.pairs) {
        const v = parseFloat(p.value);
        if (p.code === 10) ctrl.push((curCtrl = P(v, 0, 0)));
        else if (p.code === 20 && curCtrl) curCtrl.y = v;
        else if (p.code === 30 && curCtrl) curCtrl.z = v;
        else if (p.code === 11) fit.push((curFit = P(v, 0, 0)));
        else if (p.code === 21 && curFit) curFit.y = v;
        else if (p.code === 31 && curFit) curFit.z = v;
      }
      if (fit.length >= 2) return [{ ...base, type: 'SPLINE', fitPoints: fit, closed }];
      const knots = all(r, 40);
      const own = ownSpline(ctrl, knots, f(r, 71, 3), closed);
      if (own) return [{ ...base, type: 'SPLINE', fitPoints: own, closed }];
      const w = all(r, 41);
      const pts = bspline(ctrl, knots, f(r, 71, 3), w.length === ctrl.length ? w : null, Math.max(32, ctrl.length * 10));
      return pts.length >= 2 ? [{ ...base, type: 'POLYLINE', points: closed ? pts.slice(0, -1) : pts, closed }] : [];
    }
    case 'HATCH': {
      const h = hatchFromRaw(r, layer, color);
      return h ? [h] : [];
    }
    case 'INSERT':
    case 'ACAD_TABLE':
    case 'DIMENSION':
    case 'ARC_DIMENSION':
    case 'LARGE_RADIAL_DIMENSION': {
      if (depth > 12) return [];
      const name = s(r, 2);
      const blk = blocks.get(name) ?? blocks.get(name.toUpperCase());
      const isDim = r.type !== 'INSERT' && r.type !== 'ACAD_TABLE';
      if (!blk) {
        // cote sans bloc d'affichage (fichier converti) : refaite à partir de ses points
        if (isDim) {
          const d = dimensionFromRaw(r, base);
          if (d) return [d];
        }
        skipped[r.type] = (skipped[r.type] ?? 0) + 1;
        return [];
      }
      const content = parseEntities(blk.raws, blocks, skipped, depth + 1);
      if (isDim) {
        const out: NewEntity[] = [];
        for (const e of content) {
          // les points de définition des cotes (calque DEFPOINTS) ne sont pas des objets visibles
          if (e.type === 'POINT') continue;
          out.push({ ...e, layer: e.layer === '0' ? layer : e.layer, color: e.color ?? color } as NewEntity);
        }
        return out;
      }
      const ins = P(f(r, 10), f(r, 20), f(r, 30));
      const sx = f(r, 41, 1) || 1, sy = f(r, 42, sx) || 1, sz = f(r, 43, sx) || 1, rot = (f(r, 50) * Math.PI) / 180;
      // réseau (MINSERT) : colonnes et rangées dans le repère tourné du bloc
      const cols = Math.max(1, Math.min(500, f(r, 70, 1) || 1)), rows = Math.max(1, Math.min(500, f(r, 71, 1) || 1));
      const dc = f(r, 44), dr = f(r, 45);
      const c = Math.cos(rot), sn = Math.sin(rot);
      const uniform = Math.abs(Math.abs(sx) - Math.abs(sy)) <= 1e-6 * Math.max(Math.abs(sx), Math.abs(sy));
      const b = blk.base;
      const out: NewEntity[] = [];
      for (let ci = 0; ci < cols; ci++)
        for (let ri = 0; ri < rows; ri++) {
          const ox = ins.x + c * ci * dc - sn * ri * dr, oy = ins.y + sn * ci * dc + c * ri * dr;
          // M = T(ins) · R(rot) · S(sx, sy, sz) · T(−base)
          const m: Affine = [c * sx, -sn * sy, 0, ox - (c * sx * b.x - sn * sy * b.y), sn * sx, c * sy, 0, oy - (sn * sx * b.x + c * sy * b.y), 0, 0, sz, ins.z - sz * b.z];
          for (const e of content) {
            // calque 0 dans un bloc = calque de l'insertion (règle DXF) ; couleur DuBloc = celle de l'insertion
            let ent = { ...e, layer: e.layer === '0' ? layer : e.layer, color: e.color ?? color } as NewEntity;
            // échelle non uniforme : les courbes deviennent des polylignes déformées exactement
            if (!uniform && (ent.type === 'CIRCLE' || ent.type === 'ARC' || ent.type === 'ELLIPSE' || (ent.type === 'POLYLINE' && ent.bulges?.some((x) => x !== 0)))) {
              const pls = curvePoints({ ...ent, handle: '' } as Entity);
              for (const pl of pls) if (pl.length >= 2) out.push(transformNew({ type: 'POLYLINE', points: pl, closed: false, layer: ent.layer, color: ent.color } as NewEntity, m));
              continue;
            }
            ent = transformNew(ent, m);
            out.push(ent);
          }
        }
      return out;
    }
    case 'LEADER': {
      const pts: Vec3[] = [];
      for (let i = 0; i < r.pairs.length; i++) if (r.pairs[i]!.code === 10) pts.push(P(parseFloat(r.pairs[i]!.value), parseFloat(r.pairs[i + 1]?.code === 20 ? r.pairs[i + 1]!.value : '0'), z));
      if (pts.length < 2) return [];
      const out: NewEntity[] = [{ ...base, type: 'POLYLINE', points: pts, closed: false }];
      if (f(r, 71, 1) !== 0) {
        const a = pts[0]!, q = pts[1]!, L = Math.hypot(q.x - a.x, q.y - a.y);
        if (L > 1e-9) {
          const ux = (q.x - a.x) / L, uy = (q.y - a.y) / L, sz = Math.min(L / 3, 2.5);
          const t = P(a.x + ux * sz, a.y + uy * sz, a.z);
          out.push({ ...base, type: 'HATCH', pattern: 'SOLID', scale: 1, angle: 0, boundaries: [[a, P(t.x - uy * sz * 0.18, t.y + ux * sz * 0.18, a.z), P(t.x + uy * sz * 0.18, t.y - ux * sz * 0.18, a.z)]] });
        }
      }
      return out;
    }
    case 'MLINE':
      return mlineFromRaw(r, base);
    case 'XLINE':
    case 'RAY': {
      // droite de construction : un long segment (10 fois l'étendue courante n'est pas connue ici)
      const o = P(f(r, 10), f(r, 20), f(r, 30)), d = P(f(r, 11), f(r, 21), f(r, 31));
      const L = 1e5;
      const a = r.type === 'RAY' ? o : P(o.x - d.x * L, o.y - d.y * L, o.z - d.z * L);
      return [{ ...base, type: 'LINE', start: a, end: P(o.x + d.x * L, o.y + d.y * L, o.z + d.z * L), guide: true }];
    }
    case 'POLYLINE':
      return []; // traité avec ses VERTEX dans parseEntities
    case '3DSOLID':
    case 'REGION':
    case 'BODY':
    case 'SURFACE':
    case 'PLANESURFACE':
    case 'EXTRUDEDSURFACE':
    case 'REVOLVEDSURFACE':
    case 'LOFTEDSURFACE':
    case 'SWEPTSURFACE': {
      // volumes et surfaces des DWG 2013+ : géométrie relue à part (magasin de données du fichier)
      // DWG 2013+ : magasin de données ; DXF et DWG plus anciens : modèle SAT dans l'entité
      const m = solidMeshes?.get(s(r, 5).toUpperCase()) ?? satMesh(r);
      if (!m) {
        skipped[r.type] = (skipped[r.type] ?? 0) + 1;
        return [];
      }
      return [pendingSolid(m, r.type === '3DSOLID' ? 'Volume' : r.type === 'REGION' ? 'Région' : 'Surface', base.layer, base.color ?? m.color)];
    }
    case 'ATTDEF':
    case 'VIEWPORT':
    case 'SEQEND':
    case 'VERTEX':
      return []; // définitions d'attributs, fenêtres de présentation : rien à dessiner
    default:
      skipped[r.type] = (skipped[r.type] ?? 0) + 1;
      return [];
  }
}

/** Cote refaite à partir de ses points de définition (bloc d'affichage absent). */
function dimensionFromRaw(r: Raw, base: { layer: string; color?: string }): NewEntity | null {
  const kind = f(r, 70) & 7;
  const p10 = P(f(r, 10), f(r, 20), f(r, 30));
  const p13 = P(f(r, 13), f(r, 23), f(r, 33)), p14 = P(f(r, 14), f(r, 24), f(r, 34));
  const p15 = P(f(r, 15), f(r, 25), f(r, 35));
  const text = s(r, 1);
  const override = text && text !== '<>' ? { textOverride: decodeMText(text) } : {};
  if (kind === 0 || kind === 1) {
    if (Math.hypot(p14.x - p13.x, p14.y - p13.y) < 1e-12) return null;
    const rot = (f(r, 50) * Math.PI) / 180;
    return { ...base, type: 'DIMENSION', dimType: kind === 0 ? 'linear' : 'aligned', p1: p13, p2: p14, offsetPoint: p10, ...(kind === 0 && rot ? { rotation: rot } : {}), ...override } as NewEntity;
  }
  if (kind === 3 || kind === 4) {
    // diamètre : 10 et 15 opposés ; rayon : 10 = centre, 15 = point de l'arc
    const c = kind === 3 ? P((p10.x + p15.x) / 2, (p10.y + p15.y) / 2, p10.z) : p10;
    return { ...base, type: 'DIMENSION', dimType: kind === 3 ? 'diameter' : 'radius', p1: c, p2: p15, offsetPoint: p15, ...override } as NewEntity;
  }
  return null;
}

/**
 * Multiligne (murs dessinés en MLINE) : une polyligne par élément, décalée le long des
 * directions d'onglet de chaque sommet.
 */
function mlineFromRaw(r: Raw, base: { layer: string; color?: string }): NewEntity[] {
  const ps = r.pairs;
  const n = f(r, 73, 2) || 2;
  const closed = (f(r, 71) & 2) === 2;
  const lines: Vec3[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < ps.length; i++) {
    if (ps[i]!.code !== 11) continue;
    const v = P(parseFloat(ps[i]!.value), parseFloat(ps[i + 1]?.value ?? '0'), parseFloat(ps[i + 2]?.code === 31 ? ps[i + 2]!.value : '0'));
    let j = i + 1;
    while (j < ps.length && ps[j]!.code !== 13) j++;
    if (j >= ps.length) break;
    const miter = P(parseFloat(ps[j]!.value), parseFloat(ps[j + 1]?.value ?? '0'));
    j++;
    for (let e = 0; e < n; e++) {
      while (j < ps.length && ps[j]!.code !== 74 && ps[j]!.code !== 11) j++;
      if (j >= ps.length || ps[j]!.code !== 74) break;
      const cnt = parseInt(ps[j]!.value, 10);
      j++;
      const params: number[] = [];
      for (let k = 0; k < cnt && j < ps.length; j++) if (ps[j]!.code === 41) params.push(parseFloat(ps[j]!.value)), k++;
      const off = params[0] ?? 0;
      lines[e]!.push(P(v.x + miter.x * off, v.y + miter.y * off, v.z));
    }
    i = j - 1;
  }
  return lines.filter((l) => l.length >= 2).map((points) => ({ ...base, type: 'POLYLINE', points, closed }) as NewEntity);
}

/** Styles de texte du fichier (table STYLE) : facteur de largeur. */
let textStyles = new Map<string, { widthFactor: number; height: number }>();
/** Maillages des volumes du DWG en cours de lecture, par handle. */
let solidMeshes: Map<string, SabMesh> | null = null;

/**
 * Volume importé d'un DWG, en attente de création dans le noyau (`shapeId` vide) : l'appelant
 * le remplace par un corps maillé (voir `isPendingSolid`).
 */
function pendingSolid(m: SabMesh, name: string, layer: string, color?: string): NewEntity {
  const z = { x: 0, y: 0, z: 0 };
  return {
    type: '3DSOLID',
    name,
    layer,
    ...(color ? { color } : {}),
    shapeId: '',
    display: { positions: m.positions, indices: m.indices, faceIds: new Uint32Array(0), edgePoints: new Float32Array(0), edgeOffsets: new Uint32Array(0), volume: 0, area: 0, bbox: { min: z, max: z }, faceCount: m.faces, edgeCount: 0, solidCount: 1 },
  } as NewEntity;
}

/** Volume écrit en SAT texte dans l'entité (codes 1 et 3), maillé ; null s'il n'y en a pas. */
function satMesh(r: Raw): SabMesh | null {
  if (!r.pairs.some((p) => p.code === 1)) return null;
  try {
    return satToMesh(acisText(r.pairs));
  } catch {
    return null;
  }
}

/** Volume lu dans un DWG mais pas encore créé dans le noyau. */
export function isPendingSolid(e: NewEntity): e is Extract<NewEntity, { type: '3DSOLID' }> {
  return e.type === '3DSOLID' && !e.shapeId;
}

const H_ALIGN: TextAlign[] = ['left', 'center', 'right'];

/** TEXT / ATTRIB : justification (codes 72, 73 et second point 11), facteur de largeur. */
function textFromRaw(r: Raw, z: number) {
  const style = textStyles.get(s(r, 7, 'Standard').toUpperCase());
  const text = decodeText(s(r, 1));
  let height = f(r, 40, 0) || style?.height || 2.5;
  let rotation = (f(r, 50) * Math.PI) / 180;
  let widthFactor = f(r, 41, 0) || style?.widthFactor || 1;
  const hj = f(r, 72), vj = f(r, r.type === 'ATTRIB' ? 74 : 73);
  const p10 = P(f(r, 10), f(r, 20), z);
  const has11 = r.pairs.some((q) => q.code === 11);
  const p11 = has11 ? P(f(r, 11), f(r, 21), z) : p10;
  let position = p10, align: TextAlign = 'left', valign: TextVAlign = 'baseline';
  if (hj === 3 || hj === 5) {
    // aligné / ajusté : le texte remplit l'intervalle entre les deux points
    const L = Math.hypot(p11.x - p10.x, p11.y - p10.y);
    if (L > 1e-9) {
      rotation = Math.atan2(p11.y - p10.y, p11.x - p10.x);
      const natural = textWidth(text, height, widthFactor);
      if (hj === 3) height *= L / natural;
      else widthFactor *= L / natural;
    }
  } else if (hj || vj) {
    position = p11;
    if (hj === 4) {
      align = 'center';
      valign = 'middle';
    } else {
      align = H_ALIGN[hj] ?? 'left';
      valign = (['baseline', 'bottom', 'middle', 'top'] as const)[vj] ?? 'baseline';
    }
  }
  return {
    type: 'TEXT' as const,
    position,
    height,
    text,
    rotation,
    ...(align !== 'left' && { align }),
    ...(valign !== 'baseline' && { valign }),
    ...(Math.abs(widthFactor - 1) > 1e-6 && { widthFactor }),
  };
}

/**
 * MTEXT : point d'attache (71 : 1-9 = haut/milieu/bas × gauche/centre/droite), retour à la ligne
 * automatique sur la largeur du cadre (41), interligne (44), hauteur et largeur imposées en ligne.
 */
function mtextFromRaw(r: Raw, z: number) {
  // la partie « Embedded Object » (codes 101 et suivants) répète des codes avec un autre sens
  const cut = r.pairs.findIndex((q) => q.code === 101);
  const own: Raw = cut >= 0 ? { type: r.type, pairs: r.pairs.slice(0, cut) } : r;
  const style = textStyles.get(s(own, 7, 'Standard').toUpperCase());
  const raw = own.pairs.filter((p) => p.code === 3).map((p) => p.value).join('') + s(own, 1);
  let height = f(own, 40, 0) || style?.height || 2.5;
  let widthFactor = style?.widthFactor || 1;
  // hauteur / largeur imposées en tête de texte (\H2.5; \W0.8;), les plus courantes
  const hm = /\\H([0-9.]+)(x?);/.exec(raw);
  if (hm) height = hm[2] ? height * parseFloat(hm[1]!) : parseFloat(hm[1]!) || height;
  const wm = /\\W([0-9.]+);/.exec(raw);
  if (wm) widthFactor = parseFloat(wm[1]!) || widthFactor;
  const has11 = own.pairs.some((p) => p.code === 11);
  const rotation = has11 ? Math.atan2(f(own, 21), f(own, 11, 1)) : f(own, 50); // 50 : radians pour MTEXT
  const attach = Math.min(9, Math.max(1, f(own, 71, 1)));
  const align = H_ALIGN[(attach - 1) % 3]!;
  const valign = (['top', 'middle', 'bottom'] as const)[Math.floor((attach - 1) / 3)]!;
  const box = f(own, 41);
  const lines = decodeMText(raw).split('\n');
  const lineSpacing = f(own, 44, 1) || 1;
  // gras, italique, souligné appliqués au texte (codes \fPolice|b1|i1; et \L)
  const bold = /\\f[^;|]*\|b1/i.test(raw), italic = /\\f[^;|]*\|[^;]*i1/i.test(raw), underline = /\\L/.test(raw);
  return {
    type: 'TEXT' as const,
    position: P(f(own, 10), f(own, 20), z),
    height,
    text: lines.join('\n'),
    rotation,
    ...(align !== 'left' && { align }),
    valign,
    ...(Math.abs(widthFactor - 1) > 1e-6 && { widthFactor }),
    ...(Math.abs(lineSpacing - 1) > 1e-6 && { lineSpacing }),
    ...(box > 0 && lines.some((l) => textWidth(l, height, widthFactor) > box * 1.02) && { boxWidth: box }),
    ...(bold && { bold }),
    ...(italic && { italic }),
    ...(underline && { underline }),
  };
}

/** Multiligne de repère : texte (contenu MTEXT), lignes de repère, palier et flèche. */
function multileader(r: Raw, base: { layer: string; color?: string }): NewEntity[] {
  const out: NewEntity[] = [];
  const ps = r.pairs;
  const start = ps.findIndex((q) => q.code === 300 && q.value.startsWith('CONTEXT_DATA'));
  if (start < 0) return out;
  const num = (i: number) => parseFloat(ps[i]!.value);
  let scale = 1, arrow = 2.5, textH = 2.5;
  let text: string | null = null, at: Vec3 | null = null, dir = P(1, 0), attach = 1;
  let landing: Vec3 | null = null, dogDir = P(1, 0), dogLen = 0;
  let line: Vec3[] | null = null;
  let depth = 0;
  for (let i = start + 1; i < ps.length; i++) {
    const { code, value } = ps[i]!;
    if (code === 302 && value.startsWith('LEADER{')) (depth = 1), (landing = null), (dogLen = 0);
    else if (code === 304 && value.startsWith('LEADER_LINE{')) (depth = 2), (line = []);
    else if (code === 305 && depth === 2) {
      depth = 1;
      if (line && line.length && landing) {
        const pts = [...line, landing];
        out.push({ ...base, type: 'POLYLINE', points: pts, closed: false });
        // flèche pleine au premier sommet
        const a = pts[0]!, b = pts[1]!;
        const L = Math.hypot(b.x - a.x, b.y - a.y);
        if (L > 1e-9) {
          const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L, s = arrow * scale;
          const q = P(a.x + ux * s, a.y + uy * s, a.z);
          out.push({ ...base, type: 'HATCH', pattern: 'SOLID', scale: 1, angle: 0, boundaries: [[a, P(q.x - uy * s * 0.18, q.y + ux * s * 0.18, a.z), P(q.x + uy * s * 0.18, q.y - ux * s * 0.18, a.z)]] });
        }
      }
      line = null;
    } else if (code === 303 && depth === 1) {
      depth = 0;
      if (landing && dogLen > 0) out.push({ ...base, type: 'LINE', start: landing, end: P(landing.x + dogDir.x * dogLen, landing.y + dogDir.y * dogLen, landing.z) });
    } else if (code === 301 && depth === 0) break;
    else if (depth === 2 && code === 10) line?.push(P(num(i), num(i + 1), ps[i + 2]?.code === 30 ? num(i + 2) : 0));
    else if (depth === 1 && code === 10) landing = P(num(i), num(i + 1), ps[i + 2]?.code === 30 ? num(i + 2) : 0);
    else if (depth === 1 && code === 11) dogDir = P(num(i), num(i + 1));
    else if (depth === 1 && code === 40) dogLen = num(i);
    else if (depth === 0) {
      if (code === 40) scale = num(i) || 1;
      else if (code === 140) arrow = num(i) || arrow;
      else if (code === 41) textH = num(i) || textH;
      else if (code === 304) text = value;
      else if (code === 12) at = P(num(i), num(i + 1), ps[i + 2]?.code === 32 ? num(i + 2) : 0);
      else if (code === 13) dir = P(num(i), num(i + 1));
      else if (code === 171) attach = parseInt(value, 10) || 1;
    }
  }
  if (text && at) {
    attach = Math.min(9, Math.max(1, attach));
    out.push({
      ...base,
      type: 'TEXT',
      position: at,
      height: textH,
      text: decodeMText(text),
      rotation: Math.atan2(dir.y, dir.x),
      ...(attach % 3 !== 1 && { align: H_ALIGN[(attach - 1) % 3] }),
      valign: (['top', 'middle', 'bottom'] as const)[Math.floor((attach - 1) / 3)]!,
    });
  }
  return out;
}

function decodeText(t: string): string {
  return t.replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function decodeMText(t: string): string {
  return decodeText(t)
    .replace(/\\\\/g, '\u0001')
    .replace(/\\\{/g, '\u0002')
    .replace(/\\\}/g, '\u0003')
    .replace(/\\[PNX]/g, '\n')
    .replace(/\\[ACcFfHhQTWp][^;]*;/g, '')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/\\S([^;^#/]*)[\^#/]([^;]*);/g, (_, a: string, b: string) => (a.trim() && b.trim() ? `${a.trim()}/${b.trim()}` : a.trim() || b.trim()))
    .replace(/[{}]/g, '')
    .replace(/\\~/g, ' ')
    .replace(/\u0001/g, '\\')
    .replace(/\u0002/g, '{')
    .replace(/\u0003/g, '}');
}

/** Regroupe POLYLINE/VERTEX/SEQEND puis convertit. */
function parseEntities(raws: Raw[], blocks: Map<string, { base: Vec3; raws: Raw[] }>, skipped: Record<string, number>, depth = 0): NewEntity[] {
  const out: NewEntity[] = [];
  for (let i = 0; i < raws.length; i++) {
    const r = raws[i]!;
    if (r.type === 'POLYLINE') {
      const flags = f(r, 70);
      const verts: Vec3[] = [];
      const bulges: number[] = [];
      let j = i + 1;
      for (; j < raws.length && raws[j]!.type === 'VERTEX'; j++) {
        const v = raws[j]!;
        if (f(v, 70) & 16) continue; // points de contrôle de lissage
        verts.push(P(f(v, 10), f(v, 20), f(v, 30)));
        bulges.push(f(v, 42));
      }
      i = j; // saute SEQEND
      if (flags & (16 | 64)) {
        skipped['MAILLAGE'] = (skipped['MAILLAGE'] ?? 0) + 1;
        continue;
      }
      if (verts.length >= 2 && f(r, 60) !== 1) {
        let pl: NewEntity = { type: 'POLYLINE', points: verts, closed: (flags & 1) === 1, bulges: bulges.some((b) => b !== 0) ? bulges : undefined, layer: s(r, 8, '0'), color: colorOf(r) };
        // polyligne 2D d'extrusion −Z (OCS) : remise dans le repère général
        if (!(flags & 8) && f(r, 230, 1) < -0.5) pl = transformNew(pl, MIRROR_X);
        out.push(pl);
      }
      continue;
    }
    if (r.type === 'VERTEX' || r.type === 'SEQEND') continue;
    // un bloc éclaté peut compter des centaines de milliers d’objets : pas d’étalement
    for (const x of convert(r, blocks, depth, skipped)) out.push(x);
  }
  return out;
}

export function readDxf(text: string, solids?: Map<string, SabMesh>): DxfImport {
  solidMeshes = solids ?? null;
  const sc = scanDxf(text);
  const skipped: Record<string, number> = {};
  const hasModel = sc.model.some((r) => !['VIEWPORT', 'SEQEND', 'VERTEX', 'ATTRIB'].includes(r.type));
  const entities = sc.found ? parseEntities(hasModel ? sc.model : sc.all.filter((r) => r.type !== 'VIEWPORT'), sc.blocks, skipped) : [];
  if (sc.found && !hasModel && sc.all.length) skipped['(dessin pris dans l’espace papier)'] = 1;
  return { entities, layers: sc.layers, skipped, insunits: sc.insunits };
}

/** Bloc d'une bibliothèque : contenu ramené au point de base, et ses poses dans l'espace objet. */
export interface DxfLibraryBlock {
  name: string;
  /** Objets du bloc (repère du bloc, point de base à l'origine ; blocs imbriqués éclatés). */
  entities: NewEntity[];
  /** Calque le plus fréquent des insertions de ce bloc dans l'espace objet. */
  layer: string;
  /** Nombre d'insertions dans l'espace objet. */
  uses: number;
  /** Position de la première insertion (légende voisine : nom lisible du symbole). */
  insertAt: Vec3;
}

export interface DxfLibrary {
  blocks: DxfLibraryBlock[];
  layers: LayerDef[];
  /** Textes de l'espace objet (pour retrouver la légende d'un symbole). */
  texts: { text: string; at: Vec3; layer: string }[];
  insunits: number;
  skipped: Record<string, number>;
}

/**
 * Lecture d'un DWG/DXF « bibliothèque de blocs » : chaque bloc posé dans l'espace objet devient
 * un symbole (son contenu, dans le repère du bloc), avec le calque de ses insertions.
 */
export function readDxfLibrary(text: string, solids?: Map<string, SabMesh>): DxfLibrary {
  // volumes des DWG 2013+ (relus à part) : gardés dans les blocs, en attente de conversion
  solidMeshes = solids ?? null;
  const sc = scanDxf(text);
  const skipped: Record<string, number> = {};
  const uses = new Map<string, { layers: Map<string, number>; n: number; at: Vec3 }>();
  const texts: DxfLibrary['texts'] = [];
  for (const r of sc.model) {
    if (r.type === 'INSERT') {
      const name = s(r, 2);
      if (!name || name.startsWith('*')) continue;
      const u = uses.get(name) ?? { layers: new Map(), n: 0, at: P(f(r, 10), f(r, 20), f(r, 30)) };
      const l = s(r, 8, '0');
      u.layers.set(l, (u.layers.get(l) ?? 0) + 1);
      u.n++;
      uses.set(name, u);
    } else if (r.type === 'TEXT' || r.type === 'MTEXT') {
      const t = String((r.type === 'MTEXT' ? mtextFromRaw(r, 0) : textFromRaw(r, 0)).text ?? '').replace(/\s+/g, ' ').trim();
      if (t) texts.push({ text: t, at: P(f(r, 10), f(r, 20), f(r, 30)), layer: s(r, 8, '0') });
    }
  }
  const blocks: DxfLibraryBlock[] = [];
  for (const [name, u] of uses) {
    const blk = sc.blocks.get(name) ?? sc.blocks.get(name.toUpperCase());
    if (!blk) continue;
    const b = blk.base;
    const m: Affine = [1, 0, 0, -b.x, 0, 1, 0, -b.y, 0, 0, 1, -b.z];
    const entities = parseEntities(blk.raws, sc.blocks, skipped, 1).map((e) => transformNew(e, m));
    // calque dominant des poses (le calque 0 en dernier recours)
    const layer = [...u.layers].sort((a, c) => (a[0] === '0' ? 1 : 0) - (c[0] === '0' ? 1 : 0) || c[1] - a[1])[0]![0];
    blocks.push({ name, entities, layer, uses: u.n, insertAt: u.at });
  }
  solidMeshes = null;
  return { blocks, layers: sc.layers, texts, insunits: sc.insunits, skipped };
}

/** Sections d'un DXF : en-tête (unités), calques, blocs, entités. */
function scanDxf(text: string) {
  const pairs = pairsOf(text);
  const layers: LayerDef[] = [];
  const blocks = new Map<string, { base: Vec3; raws: Raw[] }>();
  let insunits = 4;
  let all: Raw[] = [];
  let model: Raw[] = [];
  let found = false;
  textStyles = new Map();
  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i]!;
    if (p.code !== 0 || p.value !== 'SECTION') continue;
    const name = pairs[i + 1]?.value;
    let end = i + 2;
    while (end < pairs.length && !(pairs[end]!.code === 0 && pairs[end]!.value === 'ENDSEC')) end++;
    if (name === 'HEADER') {
      for (let k = i; k < end; k++) if (pairs[k]!.code === 9 && pairs[k]!.value === '$INSUNITS') insunits = parseInt(pairs[k + 1]!.value, 10) || 4;
    } else if (name === 'TABLES') {
      for (const r of splitEntities(pairs, i + 2, end)) {
        if (r.type === 'STYLE') textStyles.set(s(r, 2).toUpperCase(), { widthFactor: f(r, 41, 1) || 1, height: f(r, 40) });
        if (r.type !== 'LAYER') continue;
        const lname = s(r, 2);
        if (!lname) continue;
        const aci = parseInt(s(r, 62, '7'), 10);
        const tc = r.pairs.find((q) => q.code === 420);
        const lw = f(r, 370, -3);
        const flags = f(r, 70);
        layers.push({
          name: lname,
          color: tc ? trueColorToHex(parseInt(tc.value, 10)) : aciToHex(Math.abs(aci) || 7),
          lineweight: lw > 0 ? lw / 100 : 0.25,
          ...(linetypeFromDxf(s(r, 6)) ? { linetype: linetypeFromDxf(s(r, 6)) } : {}),
          ...(r.pairs.some((q) => q.code === 290 && q.value.trim() === '0') ? { noPlot: true } : {}),
          visible: aci >= 0,
          frozen: (flags & 1) === 1,
          locked: (flags & 4) === 4,
        });
      }
    } else if (name === 'BLOCKS') {
      const raws = splitEntities(pairs, i + 2, end);
      let cur: { name: string; base: Vec3; raws: Raw[] } | null = null;
      for (const r of raws) {
        if (r.type === 'BLOCK') cur = { name: s(r, 2), base: P(f(r, 10), f(r, 20), f(r, 30)), raws: [] };
        else if (r.type === 'ENDBLK') {
          if (cur) blocks.set(cur.name, { base: cur.base, raws: cur.raws });
          cur = null;
        } else cur?.raws.push(r);
      }
    } else if (name === 'ENTITIES') {
      all = splitEntities(pairs, i + 2, end);
      // espace objet ; si le dessin n'est que dans l'espace papier (présentation), on prend celui-ci
      model = all.filter((r) => !s(r, 67) || s(r, 67) === '0');
      found = true;
    }
    i = end;
  }
  return { layers, blocks, all, model, found, insunits };
}

// ===========================================================================
// Écriture R12
// ===========================================================================

class Writer {
  private readonly out: string[] = [];
  pair(code: number, value: string | number): void {
    this.out.push(String(code), typeof value === 'number' ? fmt(value) : value);
  }
  text(): string {
    return this.out.join('\r\n') + '\r\n';
  }
}

function fmt(v: number): string {
  if (!Number.isFinite(v)) return '0';
  const r = Math.abs(v) < 1e-12 ? 0 : v;
  return Number.isInteger(r) ? r.toFixed(1) : r.toPrecision(15).replace(/0+$/, '').replace(/\.$/, '.0');
}

export function writeDxf(entities: Entity[], layers: LayerDef[], insunits = 4, ltscale = 1): string {
  const w = new Writer();
  w.pair(0, 'SECTION');
  w.pair(2, 'HEADER');
  w.pair(9, '$ACADVER');
  w.pair(1, 'AC1009');
  w.pair(9, '$INSUNITS');
  w.pair(70, String(insunits));
  w.pair(9, '$LTSCALE');
  w.pair(40, ltscale);
  w.pair(0, 'ENDSEC');

  w.pair(0, 'SECTION');
  w.pair(2, 'TABLES');
  w.pair(0, 'TABLE');
  w.pair(2, 'LTYPE');
  w.pair(70, String(LINETYPE_IDS.length));
  for (const id of LINETYPE_IDS) {
    const lt = LINETYPES[id];
    w.pair(0, 'LTYPE');
    w.pair(2, lt.dxf);
    w.pair(70, '0');
    w.pair(3, lt.description);
    w.pair(72, '65');
    w.pair(73, String(lt.pattern.length));
    w.pair(40, lt.pattern.reduce((a, x) => a + Math.abs(x), 0));
    for (const x of lt.pattern) w.pair(49, x);
  }
  w.pair(0, 'ENDTAB');
  w.pair(0, 'TABLE');
  w.pair(2, 'LAYER');
  w.pair(70, String(layers.length));
  for (const l of layers) {
    w.pair(0, 'LAYER');
    w.pair(2, l.name);
    w.pair(70, String((l.frozen ? 1 : 0) | (l.locked ? 4 : 0)));
    const aci = hexToAci(l.color);
    w.pair(62, String(l.visible ? aci : -aci));
    w.pair(6, LINETYPES[l.linetype ?? 'CONTINUOUS'].dxf);
  }
  w.pair(0, 'ENDTAB');
  w.pair(0, 'TABLE');
  w.pair(2, 'STYLE');
  w.pair(70, '1');
  w.pair(0, 'STYLE');
  w.pair(2, 'STANDARD');
  w.pair(70, '0');
  w.pair(40, 0);
  w.pair(41, 1);
  w.pair(50, 0);
  w.pair(71, '0');
  w.pair(42, 2.5);
  w.pair(3, 'txt');
  w.pair(4, '');
  w.pair(0, 'ENDTAB');
  w.pair(0, 'ENDSEC');

  w.pair(0, 'SECTION');
  w.pair(2, 'ENTITIES');
  for (const e of entities) writeEntity(w, e);
  w.pair(0, 'ENDSEC');
  w.pair(0, 'EOF');
  return w.text();
}

const DEG = 180 / Math.PI;

function head(w: Writer, type: string, e: { layer: string; color?: string }): void {
  w.pair(0, type);
  w.pair(8, e.layer);
  if (e.color) w.pair(62, String(hexToAci(e.color)));
}

function xyz(w: Writer, base: number, p: Vec3): void {
  w.pair(base, p.x);
  w.pair(base + 10, p.y);
  w.pair(base + 20, p.z);
}

function polyline(w: Writer, e: { layer: string; color?: string }, points: Vec3[], closed: boolean, bulges?: number[], is3d = false): void {
  head(w, 'POLYLINE', e);
  w.pair(66, '1');
  xyz(w, 10, { x: 0, y: 0, z: is3d ? 0 : (points[0]?.z ?? 0) });
  w.pair(70, String((closed ? 1 : 0) | (is3d ? 8 : 0)));
  points.forEach((p, i) => {
    head(w, 'VERTEX', e);
    xyz(w, 10, p);
    if (bulges?.[i]) w.pair(42, bulges[i]!);
    if (is3d) w.pair(70, '32');
  });
  head(w, 'SEQEND', e);
}

function writeEntity(w: Writer, e: Entity): void {
  switch (e.type) {
    case 'LINE':
      head(w, 'LINE', e);
      xyz(w, 10, e.start);
      xyz(w, 11, e.end);
      return;
    case 'CIRCLE':
      head(w, 'CIRCLE', e);
      xyz(w, 10, e.center);
      w.pair(40, e.radius);
      return;
    case 'ARC':
      head(w, 'ARC', e);
      xyz(w, 10, e.center);
      w.pair(40, e.radius);
      w.pair(50, e.startAngle * DEG);
      w.pair(51, e.endAngle * DEG);
      return;
    case 'POLYLINE':
      return polyline(w, e, e.points, e.closed, e.bulges);
    case 'POINT':
      head(w, 'POINT', e);
      xyz(w, 10, e.position);
      return;
    case 'TEXT': {
      // R12 n'a pas de MTEXT : une entité TEXT par ligne, avec sa justification
      const L = textLayout(e);
      const u = { x: Math.cos(e.rotation), y: Math.sin(e.rotation) }, v = { x: -u.y, y: u.x };
      const hj = e.align === 'center' ? 1 : e.align === 'right' ? 2 : 0;
      L.lines.forEach((line, k) => {
        const y = L.base0 - k * L.pitch;
        const p = { x: e.position.x + v.x * y, y: e.position.y + v.y * y, z: e.position.z };
        head(w, 'TEXT', e);
        xyz(w, 10, p);
        w.pair(40, e.height);
        w.pair(1, line.replace(/Ø/g, '%%c').replace(/°/g, '%%d').replace(/±/g, '%%p'));
        if (e.rotation) w.pair(50, e.rotation * DEG);
        if (e.widthFactor && e.widthFactor !== 1) w.pair(41, e.widthFactor);
        if (hj) {
          w.pair(72, String(hj));
          xyz(w, 11, p);
        }
      });
      return;
    }
    case 'ELLIPSE':
      return polyline(w, e, ellipsePoints(e.center, e.majorAxis, e.ratio, 96).slice(0, -1), true);
    case 'SPLINE': {
      const k = splineFit(e);
      const pts = splinePoints(k.fit, k.closed, 16);
      return polyline(w, e, k.closed ? pts.slice(0, -1) : pts, k.closed);
    }
    case 'HELIX': {
      const n = Math.max(16, Math.ceil(e.turns * 48));
      const pts = Array.from({ length: n + 1 }, (_, i) => {
        const t = i / n;
        const r = e.baseRadius + (e.topRadius - e.baseRadius) * t;
        const a = (e.ccw ? 1 : -1) * 2 * Math.PI * e.turns * t;
        return { x: e.center.x + r * Math.cos(a), y: e.center.y + r * Math.sin(a), z: e.center.z + e.height * t };
      });
      return polyline(w, e, pts, false, undefined, true);
    }
    case 'HATCH': {
      for (const b of e.boundaries) polyline(w, e, b, true);
      if (e.pattern !== 'SOLID' && e.pattern !== 'GRADIENT')
        for (const [a, b] of hatchSegments(e.boundaries, e.pattern, e.scale, e.angle) as [Vec3, Vec3][]) {
          head(w, 'LINE', e);
          xyz(w, 10, a);
          xyz(w, 11, b);
        }
      return;
    }
    case 'DIMENSION': {
      const g = dimensionGeometry(e);
      const lab = dimensionLabel(e, e.textHeight ?? 2.5);
      for (const l of [...g.lines, ...lab.lines]) for (let i = 0; i + 1 < l.length; i++) {
        head(w, 'LINE', e);
        xyz(w, 10, l[i]!);
        xyz(w, 11, l[i + 1]!);
      }
      for (const t of lab.texts) {
        head(w, 'TEXT', e);
        xyz(w, 10, t.at);
        w.pair(40, t.height);
        w.pair(1, t.text.replace(/Ø/g, '%%c').replace(/°/g, '%%d').replace(/±/g, '%%p'));
        w.pair(50, lab.angle * DEG);
        w.pair(72, '1');
        xyz(w, 11, t.at);
      }
      return;
    }
    case '3DSOLID': {
      const d = e.display;
      const v = (i: number): Vec3 => ({ x: d.positions[3 * i]!, y: d.positions[3 * i + 1]!, z: d.positions[3 * i + 2]! });
      for (let t = 0; t + 2 < d.indices.length; t += 3) {
        const a = v(d.indices[t]!), b = v(d.indices[t + 1]!), c = v(d.indices[t + 2]!);
        head(w, '3DFACE', e);
        xyz(w, 10, a);
        xyz(w, 11, b);
        xyz(w, 12, c);
        xyz(w, 13, c);
      }
      return;
    }
  }
}

