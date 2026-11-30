/**
 * Volumes 3D des DWG 2013+ : leur géométrie n'est pas dans l'objet lui-même mais dans le magasin
 * de données « AcDs » du fichier. On relit ce magasin, on associe chaque bloc SAB au repère
 * (handle) de son objet, puis on le maille.
 */
import { readDwgSections } from './dwgSections';
import { sabToMesh, type SabMesh } from './sab';

const u32 = (d: Uint8Array, p: number) => (d[p]! | (d[p + 1]! << 8) | (d[p + 2]! << 16) | (d[p + 3]! << 24)) >>> 0;

/** Blocs SAB du magasin AcDs, par handle (hexadécimal, majuscules). */
export function acdsBlobs(ds: Uint8Array): Map<string, number> {
  const out = new Map<string, number>();
  if (ds.length < 0x80) return out;
  const segIdxOffset = u32(ds, 0x18);
  const segCount = u32(ds, 0x20);
  const segs: { off: number; size: number }[] = [];
  const base = segIdxOffset + 0x30;
  for (let k = 0; k < segCount && base + 12 * k + 12 <= ds.length; k++) segs.push({ off: u32(ds, base + 12 * k), size: u32(ds, base + 12 * k + 8) });
  const name = (o: number) => String.fromCharCode(...ds.subarray(o + 2, o + 8));
  for (const s of segs) {
    if (!s.size || s.off + s.size > ds.length || name(s.off) !== '_data_') continue;
    // table des enregistrements du segment : { 0x14, ?, handle (64 bits), position }
    const entries: { handle: number; at: number }[] = [];
    let p = s.off + 0x30;
    while (p + 20 <= s.off + s.size && u32(ds, p) === 0x14) {
      entries.push({ handle: u32(ds, p + 8) + u32(ds, p + 12) * 2 ** 32, at: u32(ds, p + 16) });
      p += 20;
    }
    const dataStart = p + 4;
    // chaque bloc commence par sa longueur puis la signature
    for (let q = dataStart; q < s.off + s.size - 19; q++) {
      if (ds[q] !== 0x41 || (ds[q + 1] !== 0x53 && ds[q + 1] !== 0x43)) continue;
      const sig = String.fromCharCode(...ds.subarray(q, q + 15));
      if (sig !== 'ASM BinaryFile4' && sig !== 'ACIS BinaryFile') continue;
      let best: { handle: number; at: number } | undefined;
      for (const e of entries) if (dataStart + e.at <= q && (!best || e.at > best.at)) best = e;
      if (best) {
        const h = best.handle.toString(16).toUpperCase();
        if (!out.has(h)) out.set(h, q);
      }
      q += 15;
    }
  }
  return out;
}

export interface DwgSolids {
  meshes: Map<string, SabMesh>;
  failed: number;
}

/** Maillages des volumes 3D d'un DWG 2013+ (null si le fichier n'en a pas ou est plus ancien). */
export function readDwgSolids(file: Uint8Array): DwgSolids | null {
  const sections = readDwgSections(file, (n) => n.includes('AcDsPrototype'));
  const ds = sections?.find((s) => s.name.includes('AcDsPrototype'))?.data;
  if (!ds) return null;
  const meshes = new Map<string, SabMesh>();
  let failed = 0;
  for (const [h, at] of acdsBlobs(ds)) {
    try {
      const m = sabToMesh(ds, at);
      if (m) meshes.set(h, m);
      else failed++;
    } catch {
      failed++;
    }
  }
  return { meshes, failed };
}
