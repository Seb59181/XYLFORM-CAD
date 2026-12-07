import { describe, expect, it } from 'vitest';
import { DrawingDocument, type Entity, type UnderlayDef } from '../src/core/document/Document';
import { attrDefs, underlayEntities } from '../src/core/entities/underlay';
import { extractAttributes, tableCsv } from '../src/app/attributes';
import { writeDxf2000 } from '../src/io/dxf2000';
import { readDxf } from '../src/io/dxf';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dxfToDwg, loadDwgWriter } from '../src/io/dwgWrite';

type Insert = Extract<Entity, { type: 'UNDERLAY' }>;

const def: UnderlayDef = {
  id: 'B1', name: 'Radiateur', kind: 'block', fileName: '', loaded: true, fade: 0, monochrome: false, loadedAt: 0,
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 2, z: 0 } },
  entities: [
    { type: 'POLYLINE', points: [{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 10, y: 2, z: 0 }, { x: 0, y: 2, z: 0 }], closed: true },
    { type: 'TEXT', position: { x: 0, y: 3, z: 0 }, height: 1, rotation: 0, text: 'PUISSANCE', attr: { tag: 'PUISSANCE', prompt: 'Puissance (W)', value: '1000' } },
    { type: 'TEXT', position: { x: 0, y: 5, z: 0 }, height: 1, rotation: 0, text: 'PIECE', attr: { tag: 'PIECE', invisible: true } },
    { type: 'TEXT', position: { x: 0, y: 7, z: 0 }, height: 1, rotation: 0, text: 'MARQUE', attr: { tag: 'MARQUE', value: 'Acier', constant: true } },
  ],
};

function doc() {
  const d = new DrawingDocument();
  d.setUnderlayDef(def, 'Bloc');
  d.addEntity({ type: 'UNDERLAY', ref: 'B1', position: { x: 0, y: 0, z: 0 }, scale: 1, rotation: 0, bounds: def.bounds, attrs: { PUISSANCE: '1500', PIECE: 'Séjour' } });
  d.addEntity({ type: 'UNDERLAY', ref: 'B1', position: { x: 20, y: 0, z: 0 }, scale: 1, rotation: 0, bounds: def.bounds, attrs: { PUISSANCE: '1500', PIECE: 'Séjour' } });
  d.addEntity({ type: 'UNDERLAY', ref: 'B1', position: { x: 40, y: 0, z: 0 }, scale: 2, rotation: Math.PI / 2, bounds: def.bounds, attrs: { PUISSANCE: '750', PIECE: 'Chambre' } });
  return d;
}

describe('Attributs de blocs', () => {
  it('chaque copie affiche ses valeurs ; invisibles masqués ; valeur fixe', () => {
    const d = doc();
    const [a] = d.all().filter((e) => e.type === 'UNDERLAY') as Insert[];
    const texts = underlayEntities(a!, def).filter((e) => e.type === 'TEXT').map((e) => (e as Extract<Entity, { type: 'TEXT' }>).text);
    expect(texts).toEqual(['1500', 'Acier']);
    // MODIFBLOC : les définitions reviennent telles quelles
    const defs = underlayEntities(a!, def, { keepDefs: true }).filter((e) => e.type === 'TEXT');
    expect(defs).toHaveLength(3);
    expect(attrDefs(def).map((x) => x.tag)).toEqual(['PUISSANCE', 'PIECE', 'MARQUE']);
  });

  it('extraction : comptage par valeurs identiques et une ligne par copie, CSV', () => {
    const d = doc();
    const ins = d.all().filter((e) => e.type === 'UNDERLAY') as Insert[];
    const count = extractAttributes(ins, d.underlays, 'comptage');
    expect(count.columns).toEqual(['Bloc', 'PUISSANCE', 'PIECE', 'MARQUE', 'Nombre']);
    expect(count.rows).toContainEqual(['Radiateur', '1500', 'Séjour', 'Acier', 2]);
    expect(count.rows).toContainEqual(['Radiateur', '750', 'Chambre', 'Acier', 1]);
    const each = extractAttributes(ins, d.underlays, 'copies');
    expect(each.rows).toHaveLength(3);
    expect(each.rows[2]).toEqual(['Radiateur', '0', 40, 0, 90, '750', 'Chambre', 'Acier']);
    const csv = tableCsv(count);
    expect(csv.startsWith('﻿Bloc;PUISSANCE;PIECE;MARQUE;Nombre\r\n')).toBe(true);
  });

  it('DXF 2000 : ATTDEF dans le bloc, ATTRIB sur chaque insertion', () => {
    const d = doc();
    const dxf = writeDxf2000({ entities: d.all(), layers: d.layers, blocks: Object.values(d.underlays) });
    expect(dxf.match(/\r\nATTDEF\r\n/g)).toHaveLength(3);
    expect(dxf.match(/\r\nATTRIB\r\n/g)).toHaveLength(6);
    const texts = readDxf(dxf).entities.filter((e) => e.type === 'TEXT').map((e) => (e as Extract<Entity, { type: 'TEXT' }>).text);
    expect(texts.filter((t) => t === '1500')).toHaveLength(2);
    expect(texts).toContain('750');
  });

  it('DWG : attributs conservés après conversion et relecture', async () => {
    const d = doc();
    const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
    await loadDwgWriter({ wasmBinary: readFileSync(here('../src/vendor/libredwg-writer/xydwg.wasm')) });
    const dwg = await dxfToDwg(writeDxf2000({ entities: d.all(), layers: d.layers, blocks: Object.values(d.underlays) }));
    const mod = await import('@mlightcad/libredwg-web');
    const lib = mod.LibreDwg.createByWasmInstance(await mod.createModule({ wasmBinary: readFileSync(here('../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm')) } as never));
    const back = new TextDecoder().decode(lib.dwg_write_dxf(dwg.slice().buffer)!);
    expect(back).toContain('ATTRIB');
    const texts = readDxf(back).entities.filter((e) => e.type === 'TEXT').map((e) => (e as Extract<Entity, { type: 'TEXT' }>).text);
    expect(texts.filter((t) => t === '1500')).toHaveLength(2);
  }, 60000);
});
