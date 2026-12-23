/**
 * 1.29.0 : volumes 3D des blocs de DWG/DXF (modèle SAT texte dans le 3DSOLID) gardés par
 * BIBLIOIMPORT en pièces 3D ; lus aussi à l'import d'un DXF.
 */
import { describe, expect, it } from 'vitest';
import { volumesToSolids } from '../src/app/biblioSolids';
import { buildLibrary } from '../src/core/biblio/library';
import { fromBase64 } from '../src/core/biblio/solids';
import { acisText, decodeAcisLine, parseSat, satToMesh } from '../src/io/dwg3d/sat';
import { readDxf, readDxfLibrary } from '../src/io/dxf';
import { isMeshData, loadMeshBody } from '../src/kernel/MeshBodies';

/** Modèle SAT (version 21500) d'une boîte alignée sur les axes, de `min` à `max`. */
function boxSat(min: number[], max: number[]): string {
  const v = (i: number) => [i & 1 ? max[0]! : min[0]!, i & 2 ? max[1]! : min[1]!, i & 4 ? max[2]! : min[2]!];
  // faces : sommets dans l'ordre direct vu de l'extérieur, normale sortante
  const faces: { q: number[]; n: number[] }[] = [
    { q: [0, 2, 3, 1], n: [0, 0, -1] },
    { q: [4, 5, 7, 6], n: [0, 0, 1] },
    { q: [0, 1, 5, 4], n: [0, -1, 0] },
    { q: [2, 6, 7, 3], n: [0, 1, 0] },
    { q: [0, 4, 6, 2], n: [-1, 0, 0] },
    { q: [1, 3, 7, 5], n: [1, 0, 0] },
  ];
  const recs: string[] = [];
  const add = (s: string) => recs.push(s) - 1;
  const body = add(''), lump = add(''), shell = add(''), transform = add('transform $-1 $-1 #');
  const faceIds = faces.map(() => add('')), loopIds = faces.map(() => add('')), surfIds = faces.map(() => add(''));
  const coedges = faces.map(() => [0, 1, 2, 3].map(() => add('')));
  const edgeKey = (a: number, b: number) => `${Math.min(a, b)}-${Math.max(a, b)}`;
  const edges = new Map<string, { id: number; a: number; b: number; uses: number[] }>();
  faces.forEach((f, fi) => f.q.forEach((a, k) => {
    const b = f.q[(k + 1) % 4]!;
    const key = edgeKey(a, b);
    if (!edges.has(key)) edges.set(key, { id: add(''), a, b, uses: [] });
    edges.get(key)!.uses.push(coedges[fi]![k]!);
  }));
  const pts = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => add(`point $-1 $-1 $-1 ${v(i).join(' ')} #`));
  const verts = [0, 1, 2, 3, 4, 5, 6, 7].map(() => add(''));
  const curves = new Map<string, number>();
  for (const [key, e] of edges) curves.set(key, add(`straight-curve $-1 $-1 $-1 ${v(e.a).join(' ')} ${[0, 1, 2].map((c) => v(e.b)[c]! - v(e.a)[c]!).join(' ')} I I #`));
  recs[body] = `body $-1 $-1 $-1 $${lump} $-1 $${transform} #`;
  recs[lump] = `lump $-1 $-1 $-1 $-1 $${shell} $${body} #`;
  recs[shell] = `shell $-1 $-1 $-1 $-1 $-1 $${faceIds[0]} $-1 $${lump} #`;
  faces.forEach((f, fi) => {
    recs[faceIds[fi]!] = `face $-1 $-1 $-1 $${fi < 5 ? faceIds[fi + 1] : -1} $${loopIds[fi]} $${shell} $-1 $${surfIds[fi]} forward single #`;
    recs[loopIds[fi]!] = `loop $-1 $-1 $-1 $-1 $${coedges[fi]![0]} $${faceIds[fi]} #`;
    const o = v(f.q[0]!), u = [0, 1, 2].map((c) => v(f.q[1]!)[c]! - o[c]!);
    recs[surfIds[fi]!] = `plane-surface $-1 $-1 $-1 ${o.join(' ')} ${f.n.join(' ')} ${u.join(' ')} forward_v I I I I #`;
    f.q.forEach((a, k) => {
      const b = f.q[(k + 1) % 4]!;
      const e = edges.get(edgeKey(a, b))!;
      const me = coedges[fi]![k]!;
      const partner = e.uses.find((x) => x !== me)!;
      recs[me] = `coedge $-1 $-1 $-1 $${coedges[fi]![(k + 1) % 4]} $${coedges[fi]![(k + 3) % 4]} $${partner} $${e.id} ${e.a === a ? 'F' : 'I'} $${loopIds[fi]} $-1 #`;
    });
  });
  for (const [key, e] of edges) recs[e.id] = `edge $-1 $-1 $-1 $${verts[e.a]} 0 $${verts[e.b]} 1 $${e.uses[0]} $${curves.get(key)} forward 7 unknown #`;
  for (let i = 0; i < 8; i++) {
    const e = [...edges.values()].find((x) => x.a === i || x.b === i)!;
    recs[verts[i]!] = `vertex $-1 $-1 $-1 $${e.id} $${pts[i]} #`;
  }
  return ['21500 0 1 0', '12 Test ACIS 7.00 NT 0', '1 1e-06 1e-10', ...recs, 'End-of-ASM-data'].join('\n');
}

const encode = (line: string) => [...line].map((c) => (c === ' ' ? ' ' : String.fromCharCode(159 - c.charCodeAt(0)))).join('');
/** Entité 3DSOLID d'un DXF portant ce modèle, chiffré comme dans les fichiers (lignes coupées en codes 1 et 3). */
const solidDxf = (sat: string, layer = '0') => [
  '0', '3DSOLID', '8', layer, '100', 'AcDbModelerGeometry', '70', '1',
  ...sat.split('\n').flatMap((l) => {
    const e = encode(l);
    return e.length > 60 ? ['1', e.slice(0, 60), '3', e.slice(60)] : ['1', e];
  }),
];

describe('volumes SAT des DXF et des DWG antérieurs à 2013', () => {
  it('déchiffrement et lecture des enregistrements', () => {
    expect(decodeAcisLine(encode('body $-1 #'))).toBe('body $-1 #');
    const sat = boxSat([0, 0, 0], [10, 20, 30]);
    const text = acisText(sat.split('\n').map((l) => ({ code: 1, value: encode(l) })));
    expect(text).toBe(sat);
    const p = parseSat(sat)!;
    expect(p.header.version).toBe(21500);
    const pt = p.recs.find((r) => r.type === 'point')!;
    expect(pt.f[3]).toEqual({ k: 'v', v: [0, 0, 0] });
    // transformation vide : l'identité
    expect(p.recs.some((r) => r.type === 'transform-identity')).toBe(true);
  });

  it('une boîte maillée fermée, à sa place', () => {
    const m = satToMesh(boxSat([100, 0, 0], [110, 20, 30]))!;
    expect(m.faces).toBe(6);
    expect(m.indices.length / 3).toBe(12);
    const xs = [...m.positions].filter((_, i) => i % 3 === 0);
    expect(Math.min(...xs)).toBe(100);
    expect(Math.max(...xs)).toBe(110);
  });

  it('IMPORTER un DXF : le volume devient un corps à créer', () => {
    const dxf = ['0', 'SECTION', '2', 'ENTITIES', ...solidDxf(boxSat([0, 0, 0], [5, 5, 5])), '0', 'ENDSEC', '0', 'EOF'].join('\n');
    const r = readDxf(dxf);
    const s = r.entities.find((e) => e.type === '3DSOLID');
    expect(s).toBeTruthy();
    expect(r.skipped['3DSOLID']).toBeUndefined();
  });

  it('BIBLIOIMPORT : bloc 2D + volume, et bloc en volume seul, gardés avec leurs pièces 3D', () => {
    const dxf = [
      '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'BLOCKS',
      '0', 'BLOCK', '8', '0', '2', 'Pompe a chaleur', '70', '0', '10', '100', '20', '0', '30', '0',
      '0', 'LINE', '8', '0', '10', '100', '20', '0', '30', '0', '11', '110', '21', '0', '31', '0',
      ...solidDxf(boxSat([100, 0, 0], [110, 20, 30]), 'C_CHAUFFAGE_3D'),
      '0', 'ENDBLK',
      '0', 'BLOCK', '8', '0', '2', 'Ballon', '70', '0', '10', '0', '20', '0', '30', '0',
      ...solidDxf(boxSat([-5, -5, 0], [5, 5, 50])),
      '0', 'ENDBLK',
      '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'INSERT', '8', 'C_CHAUFFAGE', '2', 'Pompe a chaleur', '10', '0', '20', '0', '30', '0',
      '0', 'INSERT', '8', 'C_CHAUFFAGE', '2', 'Ballon', '10', '500', '20', '0', '30', '0',
      '0', 'ENDSEC', '0', 'EOF',
    ].join('\n');
    const read = readDxfLibrary(dxf);
    const input = { blocks: read.blocks.map((b) => ({ name: b.name, entities: b.entities, layer: b.layer, uses: b.uses })), layers: [], units: read.insunits };
    // premier passage (écran de vérification) : volumes comptés, pas encore convertis
    const first = buildLibrary(input, { id: 'cvc', name: 'CVC', source: 'cvc.dwg' });
    expect(first.report.kept).toBe(2);
    expect(first.report.volumes).toBe(2);
    const { library } = buildLibrary(input, { id: 'cvc', name: 'CVC', source: 'cvc.dwg' }, undefined, volumesToSolids);
    const syms = library.families.flatMap((f) => f.symbols);
    const pac = syms.find((s) => s.block === 'Pompe a chaleur')!;
    expect(pac.entities).toHaveLength(1);
    expect(pac.solids).toHaveLength(1);
    // ramené au point de base du bloc (100, 0, 0)
    expect(pac.solids![0]!.bbox).toEqual({ min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 20, z: 30 } });
    expect(pac.solids![0]!.layer).toBe('C_CHAUFFAGE_3D');
    const data = fromBase64(pac.solids![0]!.data);
    expect(isMeshData(data)).toBe(true);
    expect(loadMeshBody(data).closed).toBe(true);
    const ballon = syms.find((s) => s.block === 'Ballon')!;
    expect(ballon.entities).toHaveLength(0);
    // calque 0 du volume : celui des poses du bloc
    expect(ballon.solids![0]!.layer).toBe('C_CHAUFFAGE');
  });
});
