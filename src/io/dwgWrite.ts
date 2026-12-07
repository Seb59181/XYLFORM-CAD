/**
 * Écriture DWG 2000 (AC1015) : le DXF 2000 de `writeDxf2000` est converti par LibreDWG compilé en
 * WebAssembly (`src/vendor/libredwg-writer`, GPL-3.0), chargé à la demande au premier enregistrement.
 */
import wasmUrl from '../vendor/libredwg-writer/xydwg.wasm?url';

interface XyModule {
  FS: { writeFile(path: string, data: Uint8Array | string): void; readFile(path: string): Uint8Array; unlink(path: string): void };
  ccall(name: string, ret: 'number', args: string[], values: unknown[]): number;
}

let mod: Promise<XyModule> | null = null;

/** Options de chargement (tests : octets du .wasm fournis directement). */
export function loadDwgWriter(opts?: { wasmBinary?: Uint8Array }): Promise<XyModule> {
  mod ??= (async () => {
    const { default: create } = await import('../vendor/libredwg-writer/xydwg.mjs');
    return (await create(opts?.wasmBinary ? { wasmBinary: opts.wasmBinary } : { locateFile: (f: string) => (f.endsWith('.wasm') ? wasmUrl : f) })) as XyModule;
  })();
  mod.catch(() => (mod = null));
  return mod;
}

/** Convertit un texte DXF 2000 en fichier DWG 2000. */
export async function dxfToDwg(dxf: string): Promise<Uint8Array> {
  const m = await loadDwgWriter();
  const inName = 'in.dxf', outName = 'out.dwg';
  m.FS.writeFile(inName, new TextEncoder().encode(dxf));
  try {
    const code = m.ccall('xy_dxf_to_dwg', 'number', ['string', 'string'], [inName, outName]);
    let out: Uint8Array | null = null;
    try {
      out = m.FS.readFile(outName).slice();
    } catch {
      out = null;
    }
    // codes < 128 : avertissements (objets inconnus ignorés), au-delà : échec
    if (!out?.length || code >= 128) throw new Error(`Écriture DWG impossible (code ${code}).`);
    return out;
  } finally {
    for (const f of [inName, outName]) try { m.FS.unlink(f); } catch { /* absent */ }
  }
}
