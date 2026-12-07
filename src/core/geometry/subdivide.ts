/**
 * Maillages de subdivision : soudure des sommets puis subdivision de Loop (chaque triangle en
 * quatre, sommets lissés). Les bords ouverts restent des courbes lisses (règles de bord).
 */

export interface TriMesh {
  positions: Float64Array;
  indices: Uint32Array;
}

/** Soude les sommets confondus (le maillage d'affichage les duplique par face). */
export function weld(positions: ArrayLike<number>, indices: ArrayLike<number>, eps = 1e-6): TriMesh {
  let size = 0;
  for (let i = 0; i < positions.length; i++) size = Math.max(size, Math.abs(positions[i]!));
  const q = Math.max(eps, size * 1e-9);
  const map = new Map<string, number>();
  const pos: number[] = [];
  const remap = new Uint32Array(positions.length / 3);
  for (let i = 0; i < positions.length / 3; i++) {
    const x = positions[3 * i]!, y = positions[3 * i + 1]!, z = positions[3 * i + 2]!;
    const key = `${Math.round(x / q)},${Math.round(y / q)},${Math.round(z / q)}`;
    let k = map.get(key);
    if (k === undefined) {
      k = pos.length / 3;
      map.set(key, k);
      pos.push(x, y, z);
    }
    remap[i] = k;
  }
  const idx: number[] = [];
  for (let t = 0; t < indices.length / 3; t++) {
    const a = remap[indices[3 * t]!]!, b = remap[indices[3 * t + 1]!]!, c = remap[indices[3 * t + 2]!]!;
    if (a !== b && b !== c && a !== c) idx.push(a, b, c);
  }
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) };
}

/** Une passe de subdivision de Loop. */
export function loopSubdivide(m: TriMesh): TriMesh {
  const P = m.positions, I = m.indices;
  const nv = P.length / 3;
  const ekey = (a: number, b: number) => (a < b ? a * nv + b : b * nv + a);
  // arêtes : sommets opposés (1 = bord, 2 = intérieur)
  const edges = new Map<number, { a: number; b: number; opp: number[]; id: number }>();
  const nbr: Set<number>[] = Array.from({ length: nv }, () => new Set());
  for (let t = 0; t < I.length / 3; t++) {
    for (let k = 0; k < 3; k++) {
      const a = I[3 * t + k]!, b = I[3 * t + ((k + 1) % 3)]!, c = I[3 * t + ((k + 2) % 3)]!;
      const key = ekey(a, b);
      let e = edges.get(key);
      if (!e) edges.set(key, (e = { a, b, opp: [], id: nv + edges.size }));
      e.opp.push(c);
      nbr[a]!.add(b);
      nbr[b]!.add(a);
    }
  }
  const out = new Float64Array((nv + edges.size) * 3);
  const g = (i: number, k: number) => P[3 * i + k]!;
  // sommets de bord : voisins par arêtes de bord
  const boundaryNbr: number[][] = Array.from({ length: nv }, () => []);
  for (const e of edges.values())
    if (e.opp.length === 1) {
      boundaryNbr[e.a]!.push(e.b);
      boundaryNbr[e.b]!.push(e.a);
    }
  for (let v = 0; v < nv; v++) {
    const bn = boundaryNbr[v]!;
    for (let k = 0; k < 3; k++) {
      if (bn.length >= 2) out[3 * v + k] = 0.75 * g(v, k) + 0.125 * (g(bn[0]!, k) + g(bn[1]!, k));
      else {
        const ns = [...nbr[v]!];
        const n = ns.length;
        if (!n) {
          out[3 * v + k] = g(v, k);
          continue;
        }
        const beta = n === 3 ? 3 / 16 : 3 / (8 * n);
        let s = 0;
        for (const w of ns) s += g(w, k);
        out[3 * v + k] = (1 - n * beta) * g(v, k) + beta * s;
      }
    }
  }
  for (const e of edges.values()) {
    for (let k = 0; k < 3; k++) {
      out[3 * e.id + k] = e.opp.length === 2 ? 0.375 * (g(e.a, k) + g(e.b, k)) + 0.125 * (g(e.opp[0]!, k) + g(e.opp[1]!, k)) : 0.5 * (g(e.a, k) + g(e.b, k));
    }
  }
  const idx = new Uint32Array(I.length * 4);
  let o = 0;
  for (let t = 0; t < I.length / 3; t++) {
    const a = I[3 * t]!, b = I[3 * t + 1]!, c = I[3 * t + 2]!;
    const ab = edges.get(ekey(a, b))!.id, bc = edges.get(ekey(b, c))!.id, ca = edges.get(ekey(c, a))!.id;
    idx.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], o);
    o += 12;
  }
  return { positions: out, indices: idx };
}

/** `levels` passes de Loop (le nombre de triangles est multiplié par 4 à chaque passe). */
export function subdivide(m: TriMesh, levels: number): TriMesh {
  let r = m;
  for (let i = 0; i < levels; i++) r = loopSubdivide(r);
  return r;
}

/** Volume (maillage fermé et orienté). */
export function meshVolume(m: TriMesh): number {
  const P = m.positions, I = m.indices;
  let v = 0;
  for (let t = 0; t < I.length / 3; t++) {
    const a = 3 * I[3 * t]!, b = 3 * I[3 * t + 1]!, c = 3 * I[3 * t + 2]!;
    v += P[a]! * (P[b + 1]! * P[c + 2]! - P[b + 2]! * P[c + 1]!) - P[a + 1]! * (P[b]! * P[c + 2]! - P[b + 2]! * P[c]!) + P[a + 2]! * (P[b]! * P[c + 1]! - P[b + 1]! * P[c]!);
  }
  return v / 6;
}
