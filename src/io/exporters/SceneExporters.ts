/**
 * Export de maquettes 3D pour la visualisation : OBJ (texte, un objet par corps, couleurs par
 * sommet) et glTF binaire .glb (un maillage par corps, matériau PBR de la couleur de l'objet,
 * mètres, axe Y vers le haut comme le veut le format). Les maillages sont ceux de l'affichage :
 * arêtes vives conservées (sommets dupliqués par face).
 */

export interface SceneObject {
  name: string;
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  /** #RRGGBB */
  color: string;
}

const rgb = (hex: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1]!, 16) : 0xb8c0ca;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

/** Normales lissées par sommet (les sommets étant dupliqués par face, les arêtes restent vives). */
export function vertexNormals(P: ArrayLike<number>, I: ArrayLike<number>): Float32Array {
  const N = new Float32Array(P.length);
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t]!, b = 3 * I[t + 1]!, c = 3 * I[t + 2]!;
    const ux = P[b]! - P[a]!, uy = P[b + 1]! - P[a + 1]!, uz = P[b + 2]! - P[a + 2]!;
    const vx = P[c]! - P[a]!, vy = P[c + 1]! - P[a + 1]!, vz = P[c + 2]! - P[a + 2]!;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) (N[k] = N[k]! + nx), (N[k + 1] = N[k + 1]! + ny), (N[k + 2] = N[k + 2]! + nz);
  }
  for (let i = 0; i < N.length; i += 3) {
    const l = Math.hypot(N[i]!, N[i + 1]!, N[i + 2]!) || 1;
    N[i] = N[i]! / l;
    N[i + 1] = N[i + 1]! / l;
    N[i + 2] = N[i + 2]! / l;
  }
  return N;
}

const num = (v: number) => (Math.abs(v) < 1e-12 ? '0' : String(+v.toFixed(6)));

/** OBJ en unités du dessin (Z vers le haut, comme le dessin). */
export function exportObj(objects: SceneObject[], header = 'Xylform CAD'): string {
  const out: string[] = [`# ${header}`, `# ${objects.length} objet(s)`];
  let base = 1;
  for (const o of objects) {
    const [r, g, b] = rgb(o.color);
    out.push(`o ${o.name.replace(/\s+/g, '_') || 'Objet'}`);
    const P = o.positions, n = P.length / 3;
    const N = vertexNormals(P, o.indices);
    for (let i = 0; i < n; i++) out.push(`v ${num(P[3 * i]!)} ${num(P[3 * i + 1]!)} ${num(P[3 * i + 2]!)} ${num(r)} ${num(g)} ${num(b)}`);
    for (let i = 0; i < n; i++) out.push(`vn ${num(N[3 * i]!)} ${num(N[3 * i + 1]!)} ${num(N[3 * i + 2]!)}`);
    for (let t = 0; t < o.indices.length; t += 3) {
      const a = o.indices[t]! + base, b2 = o.indices[t + 1]! + base, c = o.indices[t + 2]! + base;
      out.push(`f ${a}//${a} ${b2}//${b2} ${c}//${c}`);
    }
    base += n;
  }
  return out.join('\n') + '\n';
}

/** glTF 2.0 binaire (.glb) ; `scale` : facteur vers le mètre (0,001 pour un dessin en mm). */
export function exportGlb(objects: SceneObject[], scale: number, generator = 'Xylform CAD'): Uint8Array {
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const bufferViews: object[] = [];
  const accessors: object[] = [];
  const meshes: object[] = [];
  const nodes: object[] = [];
  const materials: object[] = [];
  const push = (data: ArrayBufferView, target: number) => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const pad = (4 - (bytes.length % 4)) % 4;
    chunks.push(bytes);
    if (pad) chunks.push(new Uint8Array(pad));
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target });
    offset += bytes.length + pad;
    return bufferViews.length - 1;
  };
  for (const o of objects) {
    const n = o.positions.length / 3;
    if (!n || !o.indices.length) continue;
    // Z vers le haut (dessin) → Y vers le haut (glTF) : (x, y, z) → (x, z, −y)
    const pos = new Float32Array(n * 3);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) {
      const x = o.positions[3 * i]! * scale, y = o.positions[3 * i + 1]! * scale, z = o.positions[3 * i + 2]! * scale;
      const v = [x, z, -y];
      for (let k = 0; k < 3; k++) {
        pos[3 * i + k] = v[k]!;
        min[k] = Math.min(min[k]!, v[k]!);
        max[k] = Math.max(max[k]!, v[k]!);
      }
    }
    const nz = vertexNormals(o.positions, o.indices);
    const nor = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) (nor[3 * i] = nz[3 * i]!), (nor[3 * i + 1] = nz[3 * i + 2]!), (nor[3 * i + 2] = -nz[3 * i + 1]!);
    const idx = Uint32Array.from(o.indices);
    const bvP = push(pos, 34962), bvN = push(nor, 34962), bvI = push(idx, 34963);
    accessors.push({ bufferView: bvP, componentType: 5126, count: n, type: 'VEC3', min, max });
    accessors.push({ bufferView: bvN, componentType: 5126, count: n, type: 'VEC3' });
    accessors.push({ bufferView: bvI, componentType: 5125, count: idx.length, type: 'SCALAR' });
    const [r, g, b] = rgb(o.color);
    materials.push({ name: o.name, pbrMetallicRoughness: { baseColorFactor: [r, g, b, 1], metallicFactor: 0, roughnessFactor: 0.6 }, doubleSided: true });
    const a = accessors.length - 3;
    meshes.push({ name: o.name, primitives: [{ attributes: { POSITION: a, NORMAL: a + 1 }, indices: a + 2, material: materials.length - 1 }] });
    nodes.push({ name: o.name, mesh: meshes.length - 1 });
  }
  const bin = new Uint8Array(offset);
  let p = 0;
  for (const c of chunks) bin.set(c, p), (p += c.length);
  const json = {
    asset: { version: '2.0', generator },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: bin.length }],
  };
  let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jp = (4 - (jsonBytes.length % 4)) % 4;
  if (jp) {
    const t = new Uint8Array(jsonBytes.length + jp).fill(0x20);
    t.set(jsonBytes);
    jsonBytes = t;
  }
  const total = 12 + 8 + jsonBytes.length + 8 + bin.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); // glTF
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length, true);
  dv.setUint32(16, 0x4e4f534a, true); // JSON
  out.set(jsonBytes, 20);
  const o2 = 20 + jsonBytes.length;
  dv.setUint32(o2, bin.length, true);
  dv.setUint32(o2 + 4, 0x004e4942, true); // BIN
  out.set(bin, o2 + 8);
  return out;
}

/** Lecture d'un OBJ : un maillage par objet (o) ou groupe (g), faces triangulées en éventail. */
export function readObj(text: string, baseName = 'Objet'): { name: string; positions: number[]; indices: number[] }[] {
  const V: number[] = [];
  const objs: { name: string; positions: number[]; indices: number[]; map: Map<number, number> }[] = [];
  let cur: (typeof objs)[number] | null = null;
  const start = (name: string) => {
    cur = { name, positions: [], indices: [], map: new Map() };
    objs.push(cur);
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const k = parts[0];
    if (k === 'v') V.push(Number(parts[1]), Number(parts[2]), Number(parts[3]));
    else if (k === 'o' || k === 'g') {
      const name = parts.slice(1).join(' ') || baseName;
      if (!cur || (cur as { indices: number[] }).indices.length) start(name);
      else (cur as { name: string }).name = name;
    } else if (k === 'f') {
      if (!cur) start(baseName);
      const c = cur!;
      const ids = parts.slice(1).map((t) => {
        let i = parseInt(t.split('/')[0]!, 10);
        if (i < 0) i = V.length / 3 + i;
        else i -= 1;
        let m = c.map.get(i);
        if (m === undefined) {
          m = c.positions.length / 3;
          c.map.set(i, m);
          c.positions.push(V[3 * i]!, V[3 * i + 1]!, V[3 * i + 2]!);
        }
        return m;
      });
      for (let j = 1; j + 1 < ids.length; j++) c.indices.push(ids[0]!, ids[j]!, ids[j + 1]!);
    }
  }
  return objs.filter((o) => o.indices.length).map(({ name, positions, indices }) => ({ name, positions, indices }));
}
