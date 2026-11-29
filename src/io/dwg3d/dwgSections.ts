/**
 * Lecture des sections d'un DWG au format 2004 et suivants (AC1018 à AC1032) : en-tête chiffré,
 * carte des pages, carte des sections, pages de données compressées (LZ77 propre au format).
 * Sert à extraire la section « AcDb:AcDsPrototype_1b » (stockage des solides 3D en SAB) que le
 * convertisseur DWG → DXF ne restitue pas.
 */

const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
const i32 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24);
const u64 = (b: Uint8Array, o: number) => u32(b, o) + u32(b, o + 4) * 0x100000000;

/** Décompression des pages (variante LZ77 des DWG 2004+). */
export function decompressR2004(src: Uint8Array, outSize: number): Uint8Array {
  const out = new Uint8Array(outSize);
  let ip = 0, op = 0;
  const rc = () => src[ip++] ?? 0;
  let opcode = 0;
  const literalLength = (): number => {
    const b = rc();
    opcode = 0;
    if (b >= 0x01 && b <= 0x0f) return b + 3;
    if (b === 0) {
      let total = 0x0f;
      let x: number;
      while ((x = rc()) === 0 && ip < src.length) total += 0xff;
      return total + x + 3;
    }
    if (b & 0xf0) opcode = b;
    return 0;
  };
  const longOffset = (): number => {
    let total = 0;
    let b = rc();
    if (b === 0) {
      total = 0xff;
      while ((b = rc()) === 0 && ip < src.length) total += 0xff;
    }
    return total + b;
  };
  let lit = 0;
  const twoByte = (): number => {
    const a = rc(), b = rc();
    lit = a & 3;
    return (a >> 2) | (b << 6);
  };
  const copyLit = (n: number) => {
    for (let i = 0; i < n && op < outSize; i++) out[op++] = rc();
  };
  copyLit(literalLength());
  while (ip < src.length && op < outSize) {
    if (opcode === 0) opcode = rc();
    let n: number, off: number;
    if (opcode >= 0x40) {
      n = ((opcode & 0xf0) >> 4) - 1;
      const o2 = rc();
      off = (o2 << 2) | ((opcode & 0x0c) >> 2);
      lit = opcode & 3;
    } else if (opcode >= 0x21) {
      n = opcode - 0x1e;
      off = twoByte();
    } else if (opcode === 0x20) {
      n = longOffset() + 0x21;
      off = twoByte();
    } else if (opcode >= 0x12) {
      n = (opcode & 0x0f) + 2;
      off = twoByte() + 0x3fff;
    } else if (opcode === 0x10) {
      n = longOffset() + 9;
      off = twoByte() + 0x3fff;
    } else break; // 0x11 = fin
    const from = op - off - 1;
    if (from < 0) break;
    for (let i = 0; i < n && op < outSize; i++) out[op++] = out[from + i]!;
    if (lit === 0) lit = literalLength();
    else opcode = 0;
    copyLit(lit);
  }
  return out;
}

export interface DwgSection {
  name: string;
  data: Uint8Array;
}

/** Sections nommées d'un DWG 2004+ (null pour les versions plus anciennes ou un fichier illisible). */
export function readDwgSections(file: Uint8Array, wanted?: (name: string) => boolean): DwgSection[] | null {
  const ver = String.fromCharCode(...file.slice(0, 6));
  if (!['AC1018', 'AC1024', 'AC1027', 'AC1032'].includes(ver)) return null;
  // en-tête chiffré à 0x80 (0x6C octets)
  const h = file.slice(0x80, 0x80 + 0x6c);
  let seed = 1;
  for (let i = 0; i < h.length; i++) {
    seed = (Math.imul(seed, 0x343fd) + 0x269ec3) >>> 0;
    h[i] = h[i]! ^ ((seed >>> 16) & 0xff);
  }
  if (String.fromCharCode(...h.slice(0, 11)) !== 'AcFssFcAJMB') return null;
  const pageMapAddr = u64(h, 0x54) + 0x100;
  const sectionMapId = u32(h, 0x5c);
  const systemPage = (addr: number, type: number): Uint8Array | null => {
    if (u32(file, addr) !== type) return null;
    const dsize = u32(file, addr + 4), csize = u32(file, addr + 8), comp = u32(file, addr + 12);
    const body = file.subarray(addr + 20, addr + 20 + csize);
    return comp === 2 ? decompressR2004(body, dsize) : body.slice(0, dsize);
  };
  const pm = systemPage(pageMapAddr, 0x41630e3b);
  if (!pm) return null;
  const pages = new Map<number, number>();
  let addr = 0x100;
  for (let o = 0; o + 8 <= pm.length; ) {
    const id = i32(pm, o), size = u32(pm, o + 4);
    o += 8;
    if (id < 0) o += 16;
    else pages.set(id, addr);
    addr += size;
  }
  const smAddr = pages.get(sectionMapId);
  if (smAddr === undefined) return null;
  const sm = systemPage(smAddr, 0x4163003b);
  if (!sm) return null;
  const count = u32(sm, 0);
  const out: DwgSection[] = [];
  let o = 20;
  for (let s = 0; s < count && o < sm.length; s++) {
    const size = u64(sm, o);
    const pageCount = u32(sm, o + 8);
    const maxSize = u32(sm, o + 12);
    const compressed = u32(sm, o + 20);
    let name = '';
    for (let k = 0; k < 64 && sm[o + 32 + k]; k++) name += String.fromCharCode(sm[o + 32 + k]!);
    o += 96;
    const list: { id: number; csize: number; start: number }[] = [];
    for (let p = 0; p < pageCount; p++, o += 16) list.push({ id: u32(sm, o), csize: u32(sm, o + 4), start: u64(sm, o + 8) });
    if (wanted && !wanted(name)) continue;
    const data = new Uint8Array(Math.max(size, 0));
    for (const pg of list) {
      const a = pages.get(pg.id);
      if (a === undefined) continue;
      // en-tête de page de données (32 octets) chiffré par l'adresse
      const mask = (0x4164536b ^ a) >>> 0;
      const hd = (k: number) => (u32(file, a + k) ^ mask) >>> 0;
      if (hd(0) !== 0x4163043b) continue;
      const csize = hd(8), start = hd(16);
      const body = file.subarray(a + 32, a + 32 + csize);
      const chunk = compressed === 2 ? decompressR2004(body, maxSize) : body;
      data.set(chunk.subarray(0, Math.max(0, Math.min(chunk.length, data.length - start))), start);
    }
    out.push({ name, data });
  }
  return out;
}
