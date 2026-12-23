/**
 * Lecture des volumes 3D au format binaire SAB (modeleur à frontières des fichiers DWG 2013+)
 * et maillage pour l'affichage : faces planes triangulées avec leurs trous, cylindres et cônes
 * facettés, arêtes droites et elliptiques (arcs, cercles) échantillonnées.
 */
import * as THREE from 'three';

type Tok =
  | { k: 'p' | 'i' | 'e'; v: number }
  | { k: 'd'; v: number }
  | { k: 's'; v: string }
  | { k: 'b'; v: boolean }
  | { k: 'v'; v: [number, number, number] };

export type { Tok };

export interface Rec {
  type: string;
  f: Tok[];
}

export interface SabHeader {
  version: number;
  product: string;
  /** Millimètres par unité. */
  unitsMm: number;
}

const SIG = 'ASM BinaryFile4';
const SIG_OLD = 'ACIS BinaryFile';

/** Analyse un bloc SAB ; `end` = position après le marqueur de fin. */
export function parseSab(data: Uint8Array, start = 0): { header: SabHeader; recs: Rec[]; end: number } | null {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const str = (p: number, n: number) => {
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(data[p + i]!);
    return s;
  };
  const sig = str(start, 15);
  if (sig !== SIG && sig !== SIG_OLD) return null;
  let p = start + 15;
  if (p + 16 > data.length) return null;
  const version = dv.getInt32(p, true);
  p += 16;
  const hdr: (string | number)[] = [];
  for (let k = 0; k < 3; k++) {
    const n = data[p + 1]!;
    hdr.push(str(p + 2, n));
    p += 2 + n;
  }
  for (let k = 0; k < 3; k++) {
    hdr.push(dv.getFloat64(p + 1, true));
    p += 9;
  }
  const recs: Rec[] = [];
  let names: string[] = [];
  let f: Tok[] = [];
  const vec = (q: number): [number, number, number] => [dv.getFloat64(q, true), dv.getFloat64(q + 8, true), dv.getFloat64(q + 16, true)];
  while (p < data.length) {
    const t = data[p++]!;
    switch (t) {
      case 0x01:
      case 0x02:
        p += 1;
        break;
      case 0x03:
        p += 2;
        break;
      case 0x04:
        f.push({ k: 'i', v: dv.getInt32(p, true) });
        p += 4;
        break;
      case 0x05:
        f.push({ k: 'd', v: dv.getFloat32(p, true) });
        p += 4;
        break;
      case 0x06:
      case 0x17:
        f.push({ k: 'd', v: dv.getFloat64(p, true) });
        p += 8;
        break;
      case 0x07: {
        const n = data[p]!;
        f.push({ k: 's', v: str(p + 1, n) });
        p += 1 + n;
        break;
      }
      case 0x08: {
        const n = dv.getUint16(p, true);
        f.push({ k: 's', v: str(p + 2, n) });
        p += 2 + n;
        break;
      }
      case 0x09:
      case 0x12: {
        const n = dv.getUint32(p, true);
        f.push({ k: 's', v: str(p + 4, n) });
        p += 4 + n;
        break;
      }
      case 0x0a:
        f.push({ k: 'b', v: true });
        break;
      case 0x0b:
        f.push({ k: 'b', v: false });
        break;
      case 0x0c:
        f.push({ k: 'p', v: dv.getInt32(p, true) });
        p += 4;
        break;
      case 0x0d: {
        const n = data[p]!;
        names.push(str(p + 1, n));
        p += 1 + n;
        // marqueur de fin « End-of-ASM-data » (sans fin d'enregistrement)
        if (names.join('-') === 'End-of-ASM-data' || names.join('-') === 'End-of-ACIS-data') return { header: { version, product: String(hdr[0]), unitsMm: Number(hdr[3]) || 1 }, recs, end: p };
        break;
      }
      case 0x0e: {
        const n = data[p]!;
        names.push(str(p + 1, n));
        p += 1 + n;
        break;
      }
      case 0x0f:
      case 0x10:
        break;
      case 0x11:
        recs.push({ type: names.join('-'), f });
        names = [];
        f = [];
        break;
      case 0x13:
      case 0x14:
        f.push({ k: 'v', v: vec(p) });
        p += 24;
        break;
      case 0x15:
        f.push({ k: 'e', v: dv.getInt32(p, true) });
        p += 4;
        break;
      case 0x16:
        f.push({ k: 'v', v: [dv.getFloat64(p, true), dv.getFloat64(p + 8, true), 0] });
        p += 16;
        break;
      default:
        return null; // étiquette inconnue : bloc illisible
    }
  }
  return null;
}

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export interface SabMesh {
  positions: Float32Array;
  indices: Uint32Array;
  /** Couleur trouvée dans les attributs du corps (#rrggbb). */
  color?: string;
  faces: number;
  /** Faces de surface non gérée, approchées par leur plan moyen. */
  approximated: number;
}

/** Nombre de segments d'un arc d'angle `a` (rad). */
const segs = (a: number) => Math.max(2, Math.ceil((Math.abs(a) / (2 * Math.PI)) * 32));

/** Maille un bloc SAB (tous ses corps). */
export function sabToMesh(data: Uint8Array, start = 0): SabMesh | null {
  const parsed = parseSab(data, start);
  return parsed ? meshRecords(parsed.recs, parsed.header) : null;
}

/** Maille les corps d'un modèle déjà lu (binaire SAB ou texte SAT : mêmes enregistrements). */
export function meshRecords(recs: Rec[], header: SabHeader): SabMesh | null {
  // format 7 et suivants : un pointeur supplémentaire après l'identifiant
  const o = header.version >= 700 ? 1 : 0;
  const at = (i: number): Rec | undefined => (i >= 0 ? recs[i] : undefined);
  const ptr = (r: Rec | undefined, i: number) => {
    const t = r?.f[i + o];
    return t && t.k === 'p' ? t.v : -1;
  };
  const vecAt = (r: Rec, i: number): V3 => {
    const t = r.f[i + o];
    return t && t.k === 'v' ? t.v : [0, 0, 0];
  };
  const numAt = (r: Rec, i: number) => {
    const t = r.f[i + o];
    return t && (t.k === 'd' || t.k === 'i') ? t.v : 0;
  };
  const boolAt = (r: Rec, i: number) => {
    const t = r.f[i + o];
    return t?.k === 'b' ? t.v : false;
  };
  const pos: number[] = [];
  const idx: number[] = [];
  let faces = 0, approximated = 0;
  let color: string | undefined;

  const pointOfVertex = (vi: number): V3 => {
    const v = at(vi);
    // sommet (ou sommet avec tolérance) : premier pointeur vers un « point »
    for (const t of v?.f ?? []) {
      const pt = t.k === 'p' ? at(t.v) : undefined;
      if (pt?.type === 'point') return vecAt(pt, 2);
    }
    throw new Error('sommet sans point');
  };

  /** Points d'une arête, du sommet de départ (exclu le dernier si `dropLast`). */
  const edgePoints = (ei: number): V3[] => {
    const e = at(ei);
    if (!e) return [];
    const a = pointOfVertex(ptr(e, 2)), b = pointOfVertex(ptr(e, 4));
    const c = at(ptr(e, 7));
    const reversed = boolAt(e, 8);
    if (c && c.type === 'ellipse-curve') {
      const center = vecAt(c, 2), n = norm(vecAt(c, 3)), maj = vecAt(c, 4), ratio = numAt(c, 5) || 1;
      const r = len(maj);
      const ux = norm(maj), uy = cross(n, ux);
      const ang = (p: V3) => {
        const d = sub(p, center);
        return Math.atan2(dot(d, uy) / ratio, dot(d, ux));
      };
      let t0 = ang(a), t1 = ang(b);
      // sens de parcours : celui de la courbe, inversé si l'arête est « reversed »
      let sweep = reversed ? t0 - t1 : t1 - t0;
      while (sweep <= 1e-9) sweep += 2 * Math.PI;
      if (len(sub(a, b)) < 1e-9 * Math.max(1, r)) sweep = 2 * Math.PI;
      const sgn = reversed ? -1 : 1;
      const n_ = segs(sweep);
      const out: V3[] = [];
      for (let k = 0; k <= n_; k++) {
        const t = t0 + (sgn * sweep * k) / n_;
        out.push(add(center, add(mul(ux, r * Math.cos(t)), mul(uy, r * ratio * Math.sin(t)))));
      }
      out[0] = a;
      out[out.length - 1] = b;
      void t1;
      return out;
    }
    return [a, b];
  };

  /** Contour d'une boucle (points ordonnés, sans répétition du premier). */
  const loopPoints = (li: number): V3[] => {
    const l = at(li);
    const first = l ? ptr(l, 3) : -1;
    const out: V3[] = [];
    let ci = first;
    for (let guard = 0; ci >= 0 && guard < 100000; guard++) {
      const ce = at(ci)!;
      let pts = edgePoints(ptr(ce, 5));
      if (boolAt(ce, 6)) pts = pts.slice().reverse();
      for (let k = 0; k < pts.length - 1; k++) out.push(pts[k]!);
      ci = ptr(ce, 2);
      if (ci === first) break;
    }
    // points doubles consécutifs
    return out.filter((p, k) => len(sub(p, out[(k + 1) % out.length]!)) > 1e-9);
  };

  const emit = (pts: V3[], tris: number[][], want: V3 | ((c: V3) => V3)) => {
    const base = pos.length / 3;
    for (const p of pts) pos.push(p[0], p[1], p[2]);
    for (const t of tris) {
      const [i, j, k] = t as [number, number, number];
      const A = pts[i]!, B = pts[j]!, C = pts[k]!;
      const nrm = cross(sub(B, A), sub(C, A));
      const w = typeof want === 'function' ? want(mul(add(add(A, B), C), 1 / 3)) : want;
      if (dot(nrm, w) < 0) idx.push(base + i, base + k, base + j);
      else idx.push(base + i, base + j, base + k);
    }
  };

  /** Triangule des contours projetés dans le repère (ux, uy). */
  const triangulate = (loops: V3[][], origin: V3, ux: V3, uy: V3, map?: (p: V3) => [number, number]) => {
    const proj = map ?? ((p: V3) => [dot(sub(p, origin), ux), dot(sub(p, origin), uy)] as [number, number]);
    const polys = loops.map((l) => l.map((p) => new THREE.Vector2(...proj(p))));
    // contour extérieur = le plus grand
    let outer = 0, best = -1;
    polys.forEach((p, k) => {
      const a = Math.abs(THREE.ShapeUtils.area(p));
      if (a > best) (best = a), (outer = k);
    });
    const holes = polys.filter((_, k) => k !== outer);
    const tris = THREE.ShapeUtils.triangulateShape(polys[outer]!, holes);
    const pts = [loops[outer]!, ...loops.filter((_, k) => k !== outer)].flat();
    const p2 = [polys[outer]!, ...holes].flat();
    // la triangulation écarte les points alignés : on les remet (sinon arêtes en T, volume non fermé)
    const used = new Uint8Array(p2.length);
    for (const t of tris) for (const i of t) used[i] = 1;
    for (let v = 0; v < p2.length; v++) {
      if (used[v]) continue;
      const P = p2[v]!;
      for (let ti = 0; ti < tris.length; ti++) {
        const t = tris[ti]!;
        let done = false;
        for (let e = 0; e < 3 && !done; e++) {
          const a = t[e]!, b = t[(e + 1) % 3]!, c = t[(e + 2) % 3]!;
          const A = p2[a]!, B = p2[b]!;
          const abx = B.x - A.x, aby = B.y - A.y, l2 = abx * abx + aby * aby;
          if (!l2) continue;
          const u = ((P.x - A.x) * abx + (P.y - A.y) * aby) / l2;
          const dist = Math.abs((P.x - A.x) * aby - (P.y - A.y) * abx) / Math.sqrt(l2);
          if (u <= 1e-9 || u >= 1 - 1e-9 || dist > 1e-7 * Math.sqrt(l2) + 1e-9) continue;
          tris.splice(ti, 1, [a, v, c], [v, b, c]);
          done = true;
        }
        if (done) break;
      }
    }
    return { pts, tris };
  };

  const doFace = (fr: Rec) => {
    faces++;
    const surf = at(ptr(fr, 6));
    const reversed = boolAt(fr, 7);
    const loops: V3[][] = [];
    for (let li = ptr(fr, 3), guard = 0; li >= 0 && guard < 10000; guard++) {
      const pts = loopPoints(li);
      if (pts.length >= 2) loops.push(pts);
      li = ptr(at(li), 2);
    }
    if (!loops.length) return;
    const sgn = reversed ? -1 : 1;
    if (surf?.type === 'cone-surface') {
      const c = vecAt(surf, 2), ax = norm(vecAt(surf, 3)), maj = vecAt(surf, 4);
      const ux = norm(maj), uy = cross(ax, ux);
      const R = len(maj) || 1;
      const outward = (p: V3): V3 => {
        const d = sub(p, c);
        return mul(norm(sub(d, mul(ax, dot(d, ax)))), sgn);
      };
      const theta = (p: V3) => Math.atan2(dot(sub(p, c), uy), dot(sub(p, c), ux));
      // bande entre deux cercles complets : couture directe
      const periodic = loops.filter((l) => {
        let w = 0;
        for (let k = 0; k < l.length; k++) {
          let d = theta(l[(k + 1) % l.length]!) - theta(l[k]!);
          if (d > Math.PI) d -= 2 * Math.PI;
          if (d < -Math.PI) d += 2 * Math.PI;
          w += d;
        }
        return Math.abs(w) > Math.PI;
      });
      if (periodic.length === 2 && loops.length === 2) {
        const [A, B] = periodic as [V3[], V3[]];
        // couture des deux cercles avec leurs propres points (arêtes partagées avec les faces voisines)
        const tw = (p: V3) => (theta(p) + 2 * Math.PI) % (2 * Math.PI);
        const pa = A.slice().sort((x, y) => tw(x) - tw(y)), pb = B.slice().sort((x, y) => tw(x) - tw(y));
        const na = pa.length, nb = pb.length;
        const tris: number[][] = [];
        let i = 0, j = 0;
        const ang = (l: V3[], k: number, n: number) => tw(l[k % n]!) + 2 * Math.PI * Math.floor(k / n);
        while (i < na || j < nb) {
          const ai = ang(pa, i + 1, na), bj = ang(pb, j + 1, nb);
          if (j >= nb || (i < na && ai <= bj)) {
            tris.push([i % na, (i + 1) % na, na + (j % nb)]);
            i++;
          } else {
            tris.push([i % na, na + ((j + 1) % nb), na + (j % nb)]);
            j++;
          }
        }
        emit([...pa, ...pb], tris, outward);
        return;
      }
      if (!periodic.length) {
        // morceau de cylindre : triangulé dans le plan déroulé (angle × rayon, hauteur)
        const t0 = theta(loops[0]![0]!);
        const unwrap = (p: V3): [number, number] => {
          let t = theta(p) - t0;
          while (t > Math.PI) t -= 2 * Math.PI;
          while (t < -Math.PI) t += 2 * Math.PI;
          return [t * R, dot(sub(p, c), ax)];
        };
        const { pts, tris } = triangulate(loops, c, ux, uy, unwrap);
        emit(pts, tris, outward);
        return;
      }
    }
    if (surf?.type !== 'plane-surface') approximated++;
    // plan (ou plan moyen d'une surface non gérée)
    let n: V3;
    let origin: V3;
    if (surf?.type === 'plane-surface') {
      n = mul(norm(vecAt(surf, 3)), sgn);
      origin = vecAt(surf, 2);
    } else {
      // normale de Newell du plus grand contour
      const l = loops.reduce((a, b) => (b.length > a.length ? b : a));
      let nn: V3 = [0, 0, 0];
      for (let k = 0; k < l.length; k++) {
        const a = l[k]!, b = l[(k + 1) % l.length]!;
        nn = add(nn, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]);
      }
      n = norm(nn);
      origin = l[0]!;
    }
    const ref: V3 = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const ux = norm(cross(ref, n)), uy = cross(n, ux);
    const ok = loops.filter((l) => l.length >= 3);
    if (!ok.length) return;
    const { pts, tris } = triangulate(ok, origin, ux, uy);
    emit(pts, tris, n);
  };

  for (const r of recs) {
    if (r.type !== 'body') continue;
    // transformation du corps : p' = (x·L0 + y·L1 + z·L2) × échelle + T
    const tr = at(ptr(r, 4));
    const startVert = pos.length / 3;
    for (let li = ptr(r, 2), g1 = 0; li >= 0 && g1 < 100000; g1++) {
      const lump = at(li)!;
      for (let si = ptr(lump, 3), g2 = 0; si >= 0 && g2 < 100000; g2++) {
        const shell = at(si)!;
        for (let fi = ptr(shell, 4), g3 = 0; fi >= 0 && g3 < 1000000; g3++) {
          const fr = at(fi);
          if (!fr || fr.type !== 'face') break;
          try {
            doFace(fr);
          } catch {
            approximated++;
          }
          fi = ptr(fr, 2);
        }
        si = ptr(shell, 2);
      }
      li = ptr(lump, 2);
    }
    // transformation écrite (une transformation vide vaut l'identité)
    if (tr && tr.type === 'transform' && tr.f[5]?.k === 'v') {
      const v = (i: number): V3 => {
        const t = tr.f[i];
        return t && t.k === 'v' ? t.v : [0, 0, 0];
      };
      const L0 = v(2), L1 = v(3), L2 = v(4), T = v(5);
      const sc = (tr.f[6]?.k === 'd' ? (tr.f[6].v as number) : 1) || 1;
      for (let k = startVert * 3; k < pos.length; k += 3) {
        const x = pos[k]!, y = pos[k + 1]!, z = pos[k + 2]!;
        pos[k] = (x * L0[0] + y * L1[0] + z * L2[0]) * sc + T[0];
        pos[k + 1] = (x * L0[1] + y * L1[1] + z * L2[1]) * sc + T[1];
        pos[k + 2] = (x * L0[2] + y * L1[2] + z * L2[2]) * sc + T[2];
      }
      // symétrie : on retourne les triangles
      if (dot(cross(L0, L1), L2) < 0) {
        for (let k = 0; k < idx.length; k += 3) if (idx[k]! >= startVert) [idx[k + 1], idx[k + 2]] = [idx[k + 2]!, idx[k + 1]!];
      }
    }
  }
  for (const r of recs) {
    if (r.type === 'truecolor-adesk-attrib' && !color) {
      const t = r.f.find((x, i) => i > 2 && x.k === 'i');
      if (t) color = '#' + ((t.v as number) & 0xffffff).toString(16).padStart(6, '0');
    }
  }
  if (!idx.length) return null;
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx), color, faces, approximated };
}
