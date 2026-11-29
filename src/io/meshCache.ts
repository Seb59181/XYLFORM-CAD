/**
 * Copie binaire du maillage d'affichage d'un solide, rangée dans le fichier `.xcad`
 * (`meshes/<handle>.bin`) à côté de son B-rep. À l'ouverture, le solide s'affiche tout de suite
 * avec ce maillage : le noyau relit seulement la forme exacte, sans la remailler (c'était la
 * plus grosse part du temps d'ouverture d'un grand dessin : maison, assemblage…).
 *
 * Format (petit-boutiste) : « XMSH », version (u32), longueur de l'en-tête JSON (u32), en-tête
 * JSON (grandeurs et longueurs des tableaux), puis les tableaux alignés sur 4 octets.
 */
import type { DisplayMesh } from '../kernel/protocol';

const MAGIC = 0x48534d58; // « XMSH »
const VERSION = 1;

interface Header {
  n: [positions: number, indices: number, faceIds: number, edgePoints: number, edgeOffsets: number];
  volume: number;
  area: number;
  bbox: DisplayMesh['bbox'];
  faceCount: number;
  edgeCount: number;
  solidCount: number;
  meshTriangles?: number;
}

/** Le maillage vaut d'être enregistré (pas un résumé sans triangles). */
export function hasMesh(d: DisplayMesh | undefined): d is DisplayMesh {
  return !!d && d.positions.length > 0 && d.indices.length > 0;
}

export function encodeDisplay(d: DisplayMesh): Uint8Array {
  const arrays = [d.positions, d.indices, d.faceIds, d.edgePoints, d.edgeOffsets] as const;
  const head: Header = {
    n: arrays.map((a) => a.length) as Header['n'],
    volume: d.volume,
    area: d.area,
    bbox: d.bbox,
    faceCount: d.faceCount,
    edgeCount: d.edgeCount,
    solidCount: d.solidCount,
    ...(d.meshTriangles !== undefined ? { meshTriangles: d.meshTriangles } : {}),
  };
  const json = new TextEncoder().encode(JSON.stringify(head));
  const headLen = (json.length + 3) & ~3;
  let size = 12 + headLen;
  for (const a of arrays) size += a.length * 4;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, VERSION, true);
  dv.setUint32(8, json.length, true);
  out.set(json, 12);
  let off = 12 + headLen;
  for (const a of arrays) {
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.length * 4), off);
    off += a.length * 4;
  }
  return out;
}

/** null si les données ne sont pas un maillage reconnu (fichier abîmé, autre version). */
export function decodeDisplay(bin: Uint8Array): DisplayMesh | null {
  if (bin.length < 12) return null;
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  if (dv.getUint32(0, true) !== MAGIC || dv.getUint32(4, true) !== VERSION) return null;
  const jsonLen = dv.getUint32(8, true);
  if (12 + jsonLen > bin.length) return null;
  let head: Header;
  try {
    head = JSON.parse(new TextDecoder().decode(bin.subarray(12, 12 + jsonLen))) as Header;
  } catch {
    return null;
  }
  if (!Array.isArray(head.n) || head.n.length !== 5) return null;
  let off = 12 + ((jsonLen + 3) & ~3);
  const total = head.n.reduce((s, n) => s + n * 4, off);
  if (total !== bin.length) return null;
  // copie dans un tampon aligné (les données d'une archive ZIP ne le sont pas forcément)
  const take = <T extends Float32Array | Uint32Array>(Ctor: { new (b: ArrayBuffer): T }, n: number): T => {
    const buf = new ArrayBuffer(n * 4);
    new Uint8Array(buf).set(bin.subarray(off, off + n * 4));
    off += n * 4;
    return new Ctor(buf);
  };
  const [np, ni, nf, ne, no] = head.n;
  const d: DisplayMesh = {
    positions: take(Float32Array, np),
    indices: take(Uint32Array, ni),
    faceIds: take(Uint32Array, nf),
    edgePoints: take(Float32Array, ne),
    edgeOffsets: take(Uint32Array, no),
    volume: head.volume,
    area: head.area,
    bbox: head.bbox,
    faceCount: head.faceCount,
    edgeCount: head.edgeCount,
    solidCount: head.solidCount,
  };
  if (head.meshTriangles !== undefined) d.meshTriangles = head.meshTriangles;
  // garde-fous : indices dans les bornes
  const nv = np / 3;
  for (let i = 0; i < d.indices.length; i++) if (d.indices[i]! >= nv) return null;
  return d;
}
