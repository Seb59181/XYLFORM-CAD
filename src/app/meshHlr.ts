/**
 * Projection rapide avec lignes cachées, calculée sur les maillages d'affichage des solides
 * (sans le noyau 3D) : adaptée aux gros modèles (maison, aménagement, corps maillés) dont la
 * projection exacte est très lente.
 *
 * 1. Les triangles sont projetés et rastérisés dans un tampon de profondeur.
 * 2. Les arêtes réelles des solides (arêtes B-rep du maillage d'affichage), les contours
 *    apparents des faces courbes (cylindres, sphères…) et, pour les corps maillés, les arêtes
 *    vives sont projetés.
 * 3. Chaque arête est échantillonnée et comparée au tampon : les morceaux devant la surface la
 *    plus proche sont visibles, les autres cachés.
 * Les traits restent vectoriels et exacts ; seule la frontière visible / caché est arrondie à la
 * taille d'un pixel du tampon (quelques millimètres sur une maison).
 *
 * Calcul découpé en tranches (la fenêtre reste fluide), avec avancement et annulation.
 */
import type { Vec3 } from '../core/commands/types';
import type { DisplayMesh, HlrCurve, HlrResult } from '../kernel/protocol';

type P2 = [number, number];

export interface MeshHlrOptions {
  /** Garder les morceaux cachés (tirets). */
  hidden: boolean;
  /** Côté le plus long du tampon de profondeur, en pixels. */
  resolution?: number;
  /** Avancement de 0 à 1. */
  progress?: (fraction: number) => void;
  signal?: AbortSignal;
  /** Durée d'une tranche de calcul avant de rendre la main (ms). */
  slice?: number;
}

export class HlrCancelled extends Error {
  constructor() {
    super('Projection annulée.');
  }
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Rend la main à la fenêtre entre deux tranches de calcul. */
function yieldNow(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

export async function meshHlr(meshes: DisplayMesh[], dir: Vec3, xDir: Vec3, opts: MeshHlrOptions): Promise<HlrResult> {
  const out: HlrResult = { visible: [], hidden: [], smooth: [], cylinders: [] };
  const slice = opts.slice ?? 30;
  let t0 = now();
  const check = async (fraction: number) => {
    if (opts.signal?.aborted) throw new HlrCancelled();
    if (now() - t0 > slice) {
      opts.progress?.(fraction);
      await yieldNow();
      if (opts.signal?.aborted) throw new HlrCancelled();
      t0 = now();
    }
  };
  // repère de la vue : x = xDir, y = dir × xDir, profondeur = dir (vers l'observateur)
  const yDir = { x: dir.y * xDir.z - dir.z * xDir.y, y: dir.z * xDir.x - dir.x * xDir.z, z: dir.x * xDir.y - dir.y * xDir.x };
  const U = (x: number, y: number, z: number) => x * xDir.x + y * xDir.y + z * xDir.z;
  const V = (x: number, y: number, z: number) => x * yDir.x + y * yDir.y + z * yDir.z;
  const D = (x: number, y: number, z: number) => x * dir.x + y * dir.y + z * dir.z;

  // --- emprise -------------------------------------------------------------------------------
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity, d0 = Infinity, d1 = -Infinity;
  let triTotal = 0, edgeTotal = 0;
  for (const m of meshes) {
    const p = m.positions;
    for (let i = 0; i < p.length; i += 3) {
      const u = U(p[i]!, p[i + 1]!, p[i + 2]!), v = V(p[i]!, p[i + 1]!, p[i + 2]!), d = D(p[i]!, p[i + 1]!, p[i + 2]!);
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
      if (d < d0) d0 = d;
      if (d > d1) d1 = d;
    }
    const e = m.edgePoints;
    for (let i = 0; i < e.length; i += 3) {
      const u = U(e[i]!, e[i + 1]!, e[i + 2]!), v = V(e[i]!, e[i + 1]!, e[i + 2]!);
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
    triTotal += m.indices.length / 3;
    edgeTotal += m.edgePoints.length / 3;
  }
  if (!Number.isFinite(u0)) return out;
  const span = Math.max(u1 - u0, v1 - v0, 1e-9);
  const R = Math.max(256, Math.min(4096, Math.round(opts.resolution ?? 2048)));
  const px = span / (R - 1);
  const W = Math.max(2, Math.ceil((u1 - u0) / px) + 3), H = Math.max(2, Math.ceil((v1 - v0) / px) + 3);
  const ox = u0 - px, oy = v0 - px;
  const zbuf = new Float32Array(W * H).fill(-Infinity);
  const depthRange = Math.max(d1 - d0, span);
  // tolérance : pente d'une face presque rasante sur ±1,5 pixel, plus un rien relatif au modèle
  const eps = px * 3 + depthRange * 2e-5;

  // --- 1. tampon de profondeur ---------------------------------------------------------------
  const work = triTotal + edgeTotal * 0.5 + 1;
  let done = 0;
  for (const m of meshes) {
    const p = m.positions, idx = m.indices;
    const n = p.length / 3;
    const su = new Float32Array(n), sv = new Float32Array(n), sd = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = p[i * 3]!, y = p[i * 3 + 1]!, z = p[i * 3 + 2]!;
      su[i] = (U(x, y, z) - ox) / px;
      sv[i] = (V(x, y, z) - oy) / px;
      sd[i] = D(x, y, z);
    }
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t]!, b = idx[t + 1]!, c = idx[t + 2]!;
      rasterTriangle(zbuf, W, H, su[a]!, sv[a]!, sd[a]!, su[b]!, sv[b]!, sd[b]!, su[c]!, sv[c]!, sd[c]!);
      if ((t & 1023) === 0) await check((0.7 * (done + t / 3)) / work);
    }
    done += idx.length / 3;
  }

  // --- 2. arêtes à projeter ------------------------------------------------------------------
  const lines: Float64Array[] = []; // polylignes 3D (x,y,z…)
  for (const m of meshes) {
    const e = m.edgePoints, off = m.edgeOffsets;
    for (let i = 0; i < off.length; i++) {
      const s = off[i]! * 3, end = (i + 1 < off.length ? off[i + 1]! : e.length / 3) * 3;
      if (end - s >= 6) lines.push(Float64Array.from(e.subarray(s, end)));
    }
    silhouettes(m, dir, lines, !off.length || m.meshTriangles !== undefined);
  }

  // --- 3. visibilité ----------------------------------------------------------------------------
  const zAt = (ix: number, iy: number) => (ix < 0 || iy < 0 || ix >= W || iy >= H ? -Infinity : zbuf[iy * W + ix]!);
  /** Caché si toutes les surfaces autour du point sont nettement devant lui. */
  const hiddenAt = (u: number, v: number, d: number) => {
    const ix = Math.round((u - ox) / px), iy = Math.round((v - oy) / px);
    let m = Infinity;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const z = zAt(ix + dx, iy + dy);
        if (z < m) m = z;
      }
    return m > d + eps;
  };
  const step = px * 0.5;
  let processed = 0;
  const totalPts = lines.reduce((s, l) => s + l.length / 3, 0) + 1;
  for (const L of lines) {
    let run: P2[] = [];
    let runHidden = false;
    const flush = () => {
      if (run.length >= 2) {
        const c: HlrCurve = run.length === 2 ? { k: 'line', a: run[0]!, b: run[1]! } : { k: 'poly', pts: run };
        (runHidden ? out.hidden : out.visible).push(c);
      }
    };
    const push = (p: P2, h: boolean) => {
      if (!run.length) {
        run = [p];
        runHidden = h;
        return;
      }
      if (h !== runHidden) {
        run.push(p);
        flush();
        run = [p];
        runHidden = h;
        return;
      }
      run.push(p);
    };
    for (let i = 0; i + 3 < L.length; i += 3) {
      const ax = L[i]!, ay = L[i + 1]!, az = L[i + 2]!, bx = L[i + 3]!, by = L[i + 4]!, bz = L[i + 5]!;
      const au = U(ax, ay, az), av = V(ax, ay, az), ad = D(ax, ay, az);
      const bu = U(bx, by, bz), bv = V(bx, by, bz), bd = D(bx, by, bz);
      const len = Math.hypot(bu - au, bv - av);
      const n = Math.max(1, Math.ceil(len / step));
      // premier point du segment (les suivants : points intermédiaires puis extrémité)
      if (i === 0) push([au, av], hiddenAt(au, av, ad));
      let prevH = run.length ? runHidden : false;
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const u = au + (bu - au) * t, v = av + (bv - av) * t, d = ad + (bd - ad) * t;
        const h = hiddenAt(u, v, d);
        if (h !== prevH || k === n) push([u, v], h);
        prevH = h;
      }
    }
    flush();
    processed += L.length / 3;
    await check(0.7 + (0.3 * processed) / totalPts);
  }
  if (!opts.hidden) out.hidden = [];
  out.visible = mergeRuns(out.visible);
  out.hidden = mergeRuns(out.hidden);
  opts.progress?.(1);
  return out;
}

/** Remplit le tampon (profondeur la plus proche) avec un triangle en coordonnées pixel. */
function rasterTriangle(z: Float32Array, W: number, H: number, ax: number, ay: number, ad: number, bx: number, by: number, bd: number, cx: number, cy: number, cd: number): void {
  const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (Math.abs(area) < 1e-12) return;
  const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)));
  const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
  const inv = 1 / area;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const w0 = ((bx - x) * (cy - y) - (by - y) * (cx - x)) * inv;
      const w1 = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) * inv;
      const w2 = 1 - w0 - w1;
      // léger débord : les pixels traversés par une arête sont couverts
      if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
      const d = w0 * ad + w1 * bd + w2 * cd;
      const i = y * W + x;
      if (d > z[i]!) z[i] = d;
    }
  }
  // triangles minuscules ou vus par la tranche : au moins leurs sommets
  if (x1 - x0 <= 1 || y1 - y0 <= 1)
    for (const [x, y, d] of [
      [ax, ay, ad],
      [bx, by, bd],
      [cx, cy, cd],
    ] as const) {
      const ix = Math.round(x), iy = Math.round(y);
      if (ix < 0 || iy < 0 || ix >= W || iy >= H) continue;
      const i = iy * W + ix;
      if (d > z[i]!) z[i] = d;
    }
}

/**
 * Contours apparents : arêtes de triangles d'une même face dont un côté regarde l'observateur
 * et l'autre non. `sharp` (corps maillés, sans arêtes B-rep) : on ajoute les arêtes vives
 * (angle > 35°) et les bords libres, en reliant les triangles par la position des sommets.
 */
function silhouettes(m: DisplayMesh, dir: Vec3, into: Float64Array[], sharp: boolean): void {
  const p = m.positions, idx = m.indices, faces = m.faceIds;
  const nt = idx.length / 3;
  if (!nt) return;
  const normals = new Float32Array(nt * 3);
  const facing = new Int8Array(nt);
  for (let t = 0; t < nt; t++) {
    const a = idx[t * 3]! * 3, b = idx[t * 3 + 1]! * 3, c = idx[t * 3 + 2]! * 3;
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
    const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    (nx /= l), (ny /= l), (nz /= l);
    normals[t * 3] = nx;
    normals[t * 3 + 1] = ny;
    normals[t * 3 + 2] = nz;
    const f = nx * dir.x + ny * dir.y + nz * dir.z;
    facing[t] = f > 1e-6 ? 1 : f < -1e-6 ? -1 : 0;
  }
  // sommet → identifiant (par position pour les corps maillés, sinon par indice)
  let vid: (i: number) => number = (i) => i;
  if (sharp) {
    const map = new Map<string, number>();
    const ids = new Int32Array(p.length / 3);
    const q = (v: number) => Math.round(v * 1e5);
    for (let i = 0; i < ids.length; i++) {
      const k = `${q(p[i * 3]!)},${q(p[i * 3 + 1]!)},${q(p[i * 3 + 2]!)}`;
      let id = map.get(k);
      if (id === undefined) map.set(k, (id = i));
      ids[i] = id;
    }
    vid = (i) => ids[i]!;
  }
  const edges = new Map<number, number>(); // clé arête → triangle (+1), −1 si déjà apparié
  const nv = p.length / 3 + 1;
  const emit = (a: number, b: number) => into.push(Float64Array.of(p[a * 3]!, p[a * 3 + 1]!, p[a * 3 + 2]!, p[b * 3]!, p[b * 3 + 1]!, p[b * 3 + 2]!));
  const firstOf = new Map<number, [number, number]>();
  for (let t = 0; t < nt; t++)
    for (let k = 0; k < 3; k++) {
      const ia = idx[t * 3 + k]!, ib = idx[t * 3 + ((k + 1) % 3)]!;
      const a = vid(ia), b = vid(ib);
      if (a === b) continue;
      const key = a < b ? a * nv + b : b * nv + a;
      const other = edges.get(key);
      if (other === undefined) {
        edges.set(key, t + 1);
        firstOf.set(key, [ia, ib]);
        continue;
      }
      if (other < 0) continue;
      edges.set(key, -1);
      const u = other - 1;
      const sameFace = !faces.length || faces[u] === faces[t];
      const sil = facing[u]! * facing[t]! < 0 || (facing[u] === 0) !== (facing[t] === 0);
      if (sil && (sameFace || sharp)) emit(ia, ib);
      else if (sharp) {
        const c = normals[u * 3]! * normals[t * 3]! + normals[u * 3 + 1]! * normals[t * 3 + 1]! + normals[u * 3 + 2]! * normals[t * 3 + 2]!;
        if (c < 0.82) emit(ia, ib); // arête vive (> 35°)
      }
    }
  // corps maillés ouverts : bords libres
  if (sharp)
    for (const [key, t] of edges)
      if (t > 0) {
        const e = firstOf.get(key)!;
        emit(e[0], e[1]);
      }
}

/** Raccorde les morceaux bout à bout (même sens) pour alléger le dessin. */
function mergeRuns(cs: HlrCurve[]): HlrCurve[] {
  const pts = (c: HlrCurve): P2[] => (c.k === 'line' ? [c.a, c.b] : c.k === 'poly' ? c.pts : []);
  const key = (p: P2) => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)}`;
  const byStart = new Map<string, number[]>();
  const list = cs.map(pts);
  list.forEach((l, i) => {
    const k = key(l[0]!);
    const a = byStart.get(k);
    if (a) a.push(i);
    else byStart.set(k, [i]);
  });
  const used = new Uint8Array(list.length);
  const out: HlrCurve[] = [];
  for (let i = 0; i < list.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let chain = [...list[i]!];
    for (;;) {
      const nxt = byStart.get(key(chain[chain.length - 1]!))?.find((j) => !used[j]);
      if (nxt === undefined) break;
      used[nxt] = 1;
      chain = chain.concat(list[nxt]!.slice(1));
      if (chain.length > 4000) break;
    }
    // points alignés retirés
    const simp: P2[] = [chain[0]!];
    for (let k = 1; k < chain.length - 1; k++) {
      const a = simp[simp.length - 1]!, b = chain[k]!, c = chain[k + 1]!;
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
      if (Math.abs(cross) / l > 1e-6 * (1 + l)) simp.push(b);
    }
    simp.push(chain[chain.length - 1]!);
    if (simp.length === 2) {
      if (Math.hypot(simp[1]![0] - simp[0]![0], simp[1]![1] - simp[0]![1]) > 1e-9) out.push({ k: 'line', a: simp[0]!, b: simp[1]! });
    } else out.push({ k: 'poly', pts: simp });
  }
  return out;
}

/** Nombre de triangles des maillages d'affichage (choix exact / rapide). */
export function meshLoad(meshes: DisplayMesh[]): { triangles: number; meshed: boolean } {
  let triangles = 0, meshed = false;
  for (const m of meshes) {
    triangles += m.indices.length / 3;
    if (m.meshTriangles !== undefined) meshed = true;
  }
  return { triangles, meshed };
}
