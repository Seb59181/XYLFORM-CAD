/** Xylform CAD 1.9.0 : ajustements, estimation, boucles de script, lecture DXF/DWG élargie, échelle de cote. */
import { describe, expect, it } from 'vitest';
import { isoFit, isoTolerance } from '../src/core/geometry/fits';
import { estimatePrint, splitPositions } from '../src/app/commands/print3d';
import { evalExpr, substitute } from '../src/app/script/scriptExpr';
import { parseScript } from '../src/app/script/scriptParser';
import { isPendingSolid, readDxf } from '../src/io/dxf';
import { dimensionLabel } from '../src/core/entities/geometry';
import { standardHole } from '../src/core/geometry/holes';
import type { Entity } from '../src/core/document/Document';
import type { SabMesh } from '../src/io/dwg3d/sab';

/** DXF minimal à partir de groupes (code, valeur). */
const dxf = (sections: { blocks?: string[][]; entities: string[][] }) => {
  const out: string[] = [];
  const add = (...kv: (string | number)[]) => out.push(...kv.map(String));
  if (sections.blocks) {
    add(0, 'SECTION', 2, 'BLOCKS');
    for (const b of sections.blocks) out.push(...b);
    add(0, 'ENDSEC');
  }
  add(0, 'SECTION', 2, 'ENTITIES');
  for (const e of sections.entities) out.push(...e);
  add(0, 'ENDSEC', 0, 'EOF');
  return out.join('\n');
};

describe('ajustements ISO 286', () => {
  it('H7/g6 à Ø20 : jeu de 7 à 41 µm', () => {
    const f = isoFit('H7/g6', 20)!;
    expect(f.hole.upper).toBe(21);
    expect(f.hole.lower).toBe(0);
    expect(f.shaft.upper).toBe(-7);
    expect(f.shaft.lower).toBe(-20);
    expect(f.minClearance).toBe(7);
    expect(f.maxClearance).toBe(41);
    expect(f.kind).toBe('jeu');
  });
  it('H7/p6 serré, H7/k6 incertain', () => {
    expect(isoFit('H7/p6', 50)!.kind).toBe('serrage');
    expect(isoFit('H7/k6', 50)!.kind).toBe('incertain');
    expect(isoTolerance('JS7', 10)!.upper).toBe(7.5);
    expect(isoTolerance('H7', 600)).toBeNull();
  });
});

describe('impression 3D', () => {
  it('estimation : masse et filament proportionnés au remplissage', () => {
    const o = { material: 'PLA', infill: 20, walls: 2, lineWidth: 0.4, topBottom: 0.8, filament: 1.75, price: 25, flow: 8 } as never;
    const a = estimatePrint(100_000, 13_000, o);
    const b = estimatePrint(100_000, 13_000, { ...(o as object), infill: 100 } as never);
    expect(a.material).toBeLessThan(b.material);
    expect(b.material).toBeCloseTo(100_000, 0);
    expect(b.mass).toBeCloseTo(124, 0);
    expect(a.length).toBeGreaterThan(0);
  });
  it('découpe : morceaux qui tiennent sur le plateau', () => {
    const cuts = splitPositions(0, 500, 220);
    expect(cuts.length).toBe(2);
    const bounds = [0, ...cuts, 500];
    for (let i = 1; i < bounds.length; i++) expect(bounds[i]! - bounds[i - 1]!).toBeLessThanOrEqual(220);
  });
  it('écrou captif : logement hexagonal plus large que l’écrou', () => {
    const h = standardHole('nut', 'M5', 10)!;
    expect(h.nutS!).toBeGreaterThan(8);
    expect(h.nutDepth!).toBeGreaterThan(4);
  });
});

describe('scripts : variables, calculs, boucles', () => {
  it('expressions', () => {
    expect(evalExpr('2+3*4^2', {})).toBe(50);
    expect(evalExpr('racine(16) + max(1, 7) - abs(-2)', {})).toBe(9);
    expect(evalExpr('cos(60)', {})).toBeCloseTo(0.5, 12);
    expect(evalExpr('x > 2 et non(x > 5)', { x: 3 })).toBe(1);
    expect(substitute('CERCLE {x*10},0 {r}', { x: 2, r: 1.5 })).toBe('CERCLE 20,0 1.5');
  });
  it('POUR / REPETER / SI déroulés', () => {
    const s = parseScript(['SOIT n = 3', 'POUR i DE 1 A n', 'CERCLE {i*10},0 2', 'FIN', 'REPETER 2', 'SI REP = 2', 'LIGNE 0,0 {REP},0', 'FIN', 'FIN'].join('\n'));
    expect(s.errors).toEqual([]);
    const texts = s.lines.map((l) => [l.command, ...l.args].join(' '));
    expect(texts.filter((t) => t.startsWith('CERCLE'))).toEqual(['CERCLE 10,0 2', 'CERCLE 20,0 2', 'CERCLE 30,0 2']);
    expect(texts.filter((t) => t.startsWith('LIGNE'))).toEqual(['LIGNE 0,0 2,0']);
  });
});

describe('ouverture DXF / DWG : rien ne manque', () => {
  it('cercle vu de dessous (extrusion −Z) remis à sa place', () => {
    const r = readDxf(dxf({ entities: [['0', 'CIRCLE', '8', '0', '10', '5', '20', '3', '30', '0', '40', '2', '210', '0', '220', '0', '230', '-1']] }));
    const c = r.entities[0] as Extract<Entity, { type: 'CIRCLE' }>;
    expect(c.center.x).toBeCloseTo(-5, 9);
    expect(c.center.y).toBeCloseTo(3, 9);
  });
  it('réseau de blocs (MINSERT) et échelle non uniforme', () => {
    const block = ['0', 'BLOCK', '2', 'B', '10', '0', '20', '0', '30', '0', '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '1', '21', '1', '0', 'ENDBLK'];
    const r = readDxf(dxf({ blocks: [block], entities: [['0', 'INSERT', '8', '0', '2', 'B', '10', '0', '20', '0', '41', '2', '42', '3', '70', '2', '71', '3', '44', '10', '45', '20']] }));
    const lines = r.entities.filter((e) => e.type === 'LINE') as Extract<Entity, { type: 'LINE' }>[];
    expect(lines.length).toBe(6);
    const ends = lines.map((l) => `${l.end.x},${l.end.y}`).sort();
    expect(ends).toContain('2,3');
    expect(ends).toContain('12,43');
  });
  it('cote sans bloc d’affichage refaite depuis ses points', () => {
    const r = readDxf(dxf({ entities: [['0', 'DIMENSION', '8', '0', '2', '*D99', '70', '1', '10', '0', '20', '10', '30', '0', '13', '0', '23', '0', '33', '0', '14', '40', '24', '0', '34', '0']] }));
    expect(r.entities.some((e) => e.type === 'DIMENSION')).toBe(true);
  });
  it('multiligne lue comme deux traits', () => {
    const r = readDxf(dxf({ entities: [['0', 'MLINE', '8', '0', '40', '1', '71', '1', '72', '2', '73', '2', '10', '0', '20', '0', '30', '0', '11', '0', '21', '0', '31', '0', '12', '1', '22', '0', '32', '0', '13', '0', '23', '1', '33', '0', '74', '2', '41', '0.5', '41', '0', '75', '0', '74', '2', '41', '-0.5', '41', '0', '75', '0', '11', '10', '21', '0', '31', '0', '12', '1', '22', '0', '32', '0', '13', '0', '23', '1', '33', '0', '74', '2', '41', '0.5', '41', '0', '75', '0', '74', '2', '41', '-0.5', '41', '0', '75', '0']] }));
    expect(r.entities.length).toBeGreaterThanOrEqual(2);
  });
  it('volume d’un DWG placé par son bloc', () => {
    const mesh: SabMesh = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]), faces: 4, approximated: 0 };
    const block = ['0', 'BLOCK', '2', 'V', '10', '0', '20', '0', '30', '0', '0', '3DSOLID', '5', '2A', '8', 'Murs', '0', 'ENDBLK'];
    const r = readDxf(dxf({ blocks: [block], entities: [['0', 'INSERT', '8', '0', '2', 'V', '10', '100', '20', '0', '30', '0']] }), new Map([['2A', mesh]]));
    const s = r.entities.find(isPendingSolid)!;
    expect(s).toBeTruthy();
    expect(s.layer).toBe('Murs');
    expect(s.display.positions[0]).toBe(100);
    // sans les volumes (fond de plan) : simplement compté comme non importé
    expect(readDxf(dxf({ blocks: [block], entities: [['0', 'INSERT', '8', '0', '2', 'V', '10', '100', '20', '0']] })).skipped['3DSOLID']).toBe(1);
  });
});

describe('échelle de la cote', () => {
  it('une cote à l’échelle 1:50 affiche la mesure réelle', () => {
    const d = { type: 'DIMENSION', handle: '1', layer: '0', dimType: 'linear', p1: { x: 0, y: 0, z: 0 }, p2: { x: 100, y: 0, z: 0 }, offsetPoint: { x: 50, y: 10, z: 0 }, textHeight: 2.5, measureScale: 50 } as unknown as Extract<Entity, { type: 'DIMENSION' }>;
    expect(dimensionLabel(d, 2.5).text).toContain('5000');
  });
});
