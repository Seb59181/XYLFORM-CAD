/**
 * Outils 2D : points à intervalle régulier (MESURER), allongement (MODIFLONG), inversion et
 * sommets de polyligne (EDITPOLY), nuage de révision (NUAGE), murs à deux traits (MULTILIGNE).
 */
import type { Vec3 } from '../commands/types';
import type { Entity, NewEntity } from '../document/Document';
import { arcSweep, curvePoints, polygonArea } from './geometry';
import { angleXY, dist, lerp, polar } from '../math/affine';

type Poly = Extract<Entity, { type: 'POLYLINE' }>;

/** Points (avec la direction de la courbe) à chaque `step` depuis le début (MESURER). */
export function measurePoints(e: Entity, step: number, max = 32767): { point: Vec3; angle: number }[] {
  if (!(step > 0)) return [];
  if (e.type === 'LINE') {
    const L = dist(e.start, e.end), a = angleXY(e.start, e.end);
    const out: { point: Vec3; angle: number }[] = [];
    for (let s = step; s < L - 1e-9 && out.length < max; s += step) out.push({ point: lerp(e.start, e.end, s / L), angle: a });
    return out;
  }
  if (e.type === 'ARC' || e.type === 'CIRCLE') {
    const a0 = e.type === 'ARC' ? e.startAngle : 0, sw = e.type === 'ARC' ? arcSweep(e.startAngle, e.endAngle) : 2 * Math.PI;
    const L = e.radius * sw;
    const out: { point: Vec3; angle: number }[] = [];
    for (let s = step; s < L - 1e-9 && out.length < max; s += step) {
      const t = a0 + s / e.radius;
      out.push({ point: polar(e.center, e.radius, t), angle: t + Math.PI / 2 });
    }
    return out;
  }
  const pts = curvePoints(e)[0];
  if (!pts || pts.length < 2) return [];
  const out: { point: Vec3; angle: number }[] = [];
  let acc = 0, next = step;
  for (let i = 1; i < pts.length && out.length < max; i++) {
    const a = pts[i - 1]!, b = pts[i]!, L = dist(a, b);
    while (acc + L >= next - 1e-9 && out.length < max) {
      if (i === pts.length - 1 && acc + L - next < 1e-9) break;
      out.push({ point: lerp(a, b, (next - acc) / (L || 1)), angle: angleXY(a, b) });
      next += step;
    }
    acc += L;
  }
  return out;
}

/** Longueur actuelle utile à MODIFLONG (lignes, arcs, polylignes ouvertes). */
export function lengthOf(e: Entity): number | null {
  if (e.type === 'LINE') return dist(e.start, e.end);
  if (e.type === 'ARC') return e.radius * arcSweep(e.startAngle, e.endAngle);
  if (e.type === 'POLYLINE' && !e.closed) {
    const pts = curvePoints(e)[0] ?? [];
    let L = 0;
    for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1]!, pts[i]!);
    return L;
  }
  return null;
}

/**
 * Allonge (delta > 0) ou raccourcit (delta < 0) une extrémité : ligne, arc, ou polyligne ouverte
 * dont le segment d'extrémité est droit. Renvoie la géométrie modifiée ou un message d'erreur.
 */
export function lengthen(e: Entity, atEnd: boolean, delta: number): Partial<NewEntity> | string {
  if (e.type === 'LINE') {
    const L = dist(e.start, e.end);
    if (L + delta <= 1e-9) return 'Longueur nulle ou négative.';
    if (atEnd) return { end: lerp(e.start, e.end, (L + delta) / L) };
    return { start: lerp(e.end, e.start, (L + delta) / L) };
  }
  if (e.type === 'ARC') {
    const sw = arcSweep(e.startAngle, e.endAngle), d = delta / e.radius;
    if (sw + d <= 1e-9) return 'Longueur nulle ou négative.';
    if (sw + d >= 2 * Math.PI) return 'L’arc ferait plus d’un tour.';
    return atEnd ? { endAngle: e.endAngle + d } : { startAngle: e.startAngle - d };
  }
  if (e.type === 'POLYLINE' && !e.closed && e.points.length >= 2) {
    const n = e.points.length;
    const segIdx = atEnd ? n - 2 : 0;
    if (e.bulges?.[segIdx]) return 'Le segment d’extrémité est un arc : seules les extrémités droites s’allongent.';
    const pts = e.points.slice();
    const [i, j] = atEnd ? [n - 2, n - 1] : [1, 0];
    const a = pts[i]!, b = pts[j]!, L = dist(a, b);
    if (L + delta <= 1e-9) return 'Le dernier segment deviendrait nul.';
    pts[j] = lerp(a, b, (L + delta) / L);
    return { points: pts };
  }
  return 'Seuls les lignes, arcs et polylignes ouvertes s’allongent.';
}

/** Polyligne parcourue dans l'autre sens (renflements inversés). */
export function reversePolyline(e: Poly): Pick<Poly, 'points' | 'bulges'> {
  const n = e.points.length;
  const points = e.points.slice().reverse();
  if (!e.bulges?.some((b) => b)) return { points, bulges: undefined };
  const segs = e.closed ? n : n - 1;
  const bulges = Array.from({ length: n }, (_, j) => (j < segs ? -(e.bulges![(n - 2 - j + n) % n] ?? 0) : 0));
  return { points, bulges };
}

/** Insère un sommet au point `p` du segment `seg` (renflement partagé à parts égales si arc). */
export function insertVertex(e: Poly, seg: number, p: Vec3): Pick<Poly, 'points' | 'bulges'> {
  const points = [...e.points.slice(0, seg + 1), p, ...e.points.slice(seg + 1)];
  if (!e.bulges?.some((b) => b)) return { points, bulges: undefined };
  // arc coupé en deux : chaque moitié garde un quart d'angle inclus approché
  const b = e.bulges[seg] ?? 0;
  const half = b ? Math.tan(Math.atan(b) / 2) : 0;
  const bulges = [...e.bulges.slice(0, seg), half, half, ...e.bulges.slice(seg + 1)];
  while (bulges.length < points.length) bulges.push(0);
  return { points, bulges: bulges.slice(0, points.length) };
}

/** Retire le sommet `k` (au moins 2 sommets restent). */
export function removeVertex(e: Poly, k: number): Pick<Poly, 'points' | 'bulges'> | null {
  if (e.points.length <= 2 || (e.closed && e.points.length <= 3)) return null;
  const points = e.points.filter((_, i) => i !== k);
  if (!e.bulges?.some((b) => b)) return { points, bulges: undefined };
  const bulges = e.bulges.filter((_, i) => i !== k);
  if (k > 0) bulges[k - 1] = 0;
  return { points, bulges };
}

/** Sommet le plus proche. */
export function nearestVertex(e: Poly, p: Vec3): number {
  let best = 0, d = Infinity;
  e.points.forEach((q, i) => {
    const di = dist(p, q);
    if (di < d) (d = di), (best = i);
  });
  return best;
}

/**
 * Nuage de révision autour d'un contour fermé : arcs d'environ `arc` de corde tournés vers
 * l'extérieur (sens du contour pris en compte).
 */
export function revisionCloud(loop: Vec3[], arc: number, style: 'normal' | 'calligraphy' = 'normal'): { points: Vec3[]; bulges: number[] } {
  const pts = loop.length > 1 && dist(loop[0]!, loop[loop.length - 1]!) < 1e-9 ? loop.slice(0, -1) : loop.slice();
  const ccw = polygonArea([...pts, pts[0]!]) >= 0;
  const out: Vec3[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
    const L = dist(a, b);
    const n = Math.max(1, Math.round(L / arc));
    for (let k = 0; k < n; k++) out.push(lerp(a, b, k / n));
  }
  // renflement > 0 : arc à droite de la corde ; à droite = extérieur d'un contour trigonométrique
  const b = (ccw ? 1 : -1) * (style === 'calligraphy' ? 0.7 : 0.5);
  return { points: out, bulges: out.map(() => b) };
}

/** Décalage à gauche (d > 0) d'une polyligne droite, avec raccords en onglet. */
export function offsetLeft(points: Vec3[], closed: boolean, d: number): Vec3[] {
  const n = points.length;
  const nrm = (a: Vec3, b: Vec3) => {
    const L = dist(a, b) || 1;
    return { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
  };
  const out: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const prev = i > 0 ? points[i - 1] : closed ? points[n - 1] : undefined;
    const next = i < n - 1 ? points[i + 1] : closed ? points[0] : undefined;
    const p = points[i]!;
    const n1 = prev ? nrm(prev, p) : null, n2 = next ? nrm(p, next) : null;
    if (n1 && n2) {
      const mx = n1.x + n2.x, my = n1.y + n2.y;
      const k = 1 + n1.x * n2.x + n1.y * n2.y;
      // onglet limité (angles très aigus)
      const f = k > 0.05 ? d / k : d / 0.05;
      out.push({ x: p.x + mx * f, y: p.y + my * f, z: p.z });
    } else {
      const m = (n1 ?? n2)!;
      out.push({ x: p.x + m.x * d, y: p.y + m.y * d, z: p.z });
    }
  }
  return out;
}

/**
 * Multiligne (murs, gaines) : deux traits parallèles d'épaisseur `width` le long du tracé,
 * calés à gauche (`top`), au centre (`zero`) ou à droite (`bottom`) ; extrémités fermées en option.
 */
export function multiline(points: Vec3[], closed: boolean, width: number, just: 'top' | 'zero' | 'bottom', caps: boolean): NewEntity[] {
  if (points.length < 2) return [];
  const [l, r] = just === 'top' ? [0, -width] : just === 'bottom' ? [width, 0] : [width / 2, -width / 2];
  const left = l ? offsetLeft(points, closed, l) : points.slice();
  const right = r ? offsetLeft(points, closed, r) : points.slice();
  const out: NewEntity[] = [
    { type: 'POLYLINE', points: left, closed },
    { type: 'POLYLINE', points: right, closed },
  ];
  if (caps && !closed) {
    out.push({ type: 'LINE', start: left[0]!, end: right[0]! }, { type: 'LINE', start: left[left.length - 1]!, end: right[right.length - 1]! });
  }
  return out;
}
