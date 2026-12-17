/**
 * Écriture DXF 2000 (AC1015) complète : tables avec identifiants, blocs et insertions, polylignes
 * légères, textes multilignes (MTEXT), ellipses et splines exactes, hachures, vraies cotes (avec
 * leur bloc d'affichage), solides en maillages polyface, présentations Objet/Présentation.
 *
 * C'est aussi la source de l'enregistrement DWG : le texte produit ici est converti en DWG 2000
 * par le module `dwgWrite` (LibreDWG compilé en WebAssembly).
 */
import { expandFields, hasFields } from '../core/fields';
import { LINETYPE_IDS, LINETYPES } from '../core/linetypes';
import type { Vec3 } from '../core/commands/types';
import type { Entity, LayerDef, NewEntity, UnderlayDef } from '../core/document/Document';
import { CUSTOM_HATCHES, dimensionGeometry, dimensionLabel, hatchSegments, measureScaleOf, splineBezier, splineFit, textLayout } from '../core/entities/geometry';
import { aciToHex, hexToAci } from './aci';
import { attrValue, underlayEntities } from '../core/entities/underlay';

type AnyEntity = Entity | NewEntity;
type Dim = Extract<Entity, { type: 'DIMENSION' }>;

export interface Dxf2000Input {
  entities: AnyEntity[];
  layers: LayerDef[];
  /** Définitions de blocs (et fonds de plan vectoriels) référencées par les UNDERLAY. */
  blocks?: UnderlayDef[];
  insunits?: number;
  ltscale?: number;
  /** Hauteur de texte des cotes (DIMTXT). */
  dimText?: number;
  /** Taille des flèches (DIMASZ). */
  dimArrow?: number;
  /** Décimales des cotes (DIMDEC). */
  dimDec?: number;
}

const DEG = 180 / Math.PI;

function fmt(v: number): string {
  if (!Number.isFinite(v)) return '0.0';
  const r = Math.abs(v) < 1e-12 ? 0 : v;
  return Number.isInteger(r) ? r.toFixed(1) : r.toPrecision(15).replace(/0+$/, '').replace(/\.$/, '.0');
}

/** Caractères hors ASCII : \U+XXXX (convention DXF 2000, page de code ANSI_1252). */
export function dxfString(s: string): string {
  let out = '';
  for (const ch of s.replace(/[\r\n]+/g, ' ')) {
    const c = ch.codePointAt(0)!;
    out += c < 128 ? ch : c <= 0xffff ? `\\U+${c.toString(16).toUpperCase().padStart(4, '0')}` : '?';
  }
  return out;
}

/** Nom de table valide (calque, bloc, type de ligne). */
export function dxfName(s: string, fallback = 'SANS_NOM'): string {
  const n = s.replace(/[<>/\\":;?*|=`,]/g, '_').trim();
  return n || fallback;
}

/** Texte de MTEXT : retours à la ligne en \P, caractères de contrôle protégés. */
export function mtextString(s: string): string {
  return dxfString(s.replace(/\\/g, '\\\\').replace(/\{/g, '\\{').replace(/\}/g, '\\}').replace(/\r?\n/g, '\u0000')).replace(/\u0000/g, '\\P');
}

const symbols = (s: string) => s.replace(/Ø/g, '%%c').replace(/°/g, '%%d').replace(/±/g, '%%p');

class W {
  private readonly out: string[] = [];
  private next = 0x100;
  h(): string {
    return (this.next++).toString(16).toUpperCase();
  }
  get seed(): string {
    return this.next.toString(16).toUpperCase();
  }
  p(code: number, value: string | number): void {
    this.out.push(String(code).padStart(3, ' '), typeof value === 'number' ? fmt(value) : value);
  }
  i(code: number, value: number): void {
    this.out.push(String(code).padStart(3, ' '), String(Math.round(value)));
  }
  xyz(base: number, p: Vec3, z = true): void {
    this.p(base, p.x);
    this.p(base + 10, p.y);
    if (z) this.p(base + 20, p.z ?? 0);
  }
  text(): string {
    return this.out.join('\r\n') + '\r\n';
  }
  /** Remplace un repère posé par `mark` (valeur connue seulement à la fin, ex. $HANDSEED). */
  mark(code: number): number {
    this.p(code, '');
    return this.out.length - 1;
  }
  set(at: number, v: string): void {
    this.out[at] = v;
  }
}

interface Ctx {
  w: W;
  layerNames: Map<string, string>;
  blockNames: Map<string, string>;
  dimBlocks: { name: string; br: string; dim: Dim }[];
  input: Dxf2000Input;
}

function bounds(es: AnyEntity[]): { min: Vec3; max: Vec3 } | null {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  const add = (p?: Vec3) => {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
    x0 = Math.min(x0, p.x), y0 = Math.min(y0, p.y), z0 = Math.min(z0, p.z ?? 0);
    x1 = Math.max(x1, p.x), y1 = Math.max(y1, p.y), z1 = Math.max(z1, p.z ?? 0);
  };
  for (const e of es) {
    switch (e.type) {
      case 'LINE': add(e.start), add(e.end); break;
      case 'CIRCLE': case 'ARC': add({ x: e.center.x - e.radius, y: e.center.y - e.radius, z: e.center.z }), add({ x: e.center.x + e.radius, y: e.center.y + e.radius, z: e.center.z }); break;
      case 'POLYLINE': e.points.forEach(add); break;
      case 'SPLINE': e.fitPoints.forEach(add); break;
      case 'ELLIPSE': { const r = Math.hypot(e.majorAxis.x, e.majorAxis.y); add({ x: e.center.x - r, y: e.center.y - r, z: e.center.z }), add({ x: e.center.x + r, y: e.center.y + r, z: e.center.z }); break; }
      case 'POINT': add(e.position); break;
      case 'TEXT': add(e.position); break;
      case 'HATCH': e.boundaries.forEach((b) => b.forEach(add)); break;
      case 'DIMENSION': add(e.p1), add(e.p2), add(e.offsetPoint); break;
      case 'HELIX': add({ x: e.center.x - e.baseRadius, y: e.center.y - e.baseRadius, z: e.center.z }), add({ x: e.center.x + e.baseRadius, y: e.center.y + e.baseRadius, z: e.center.z + e.height }); break;
      case 'UNDERLAY': add(e.position); break;
      case '3DSOLID': {
        const d = e.display.positions;
        for (let i = 0; i < d.length; i += 3) add({ x: d[i]!, y: d[i + 1]!, z: d[i + 2]! });
        break;
      }
    }
  }
  return Number.isFinite(x0) ? { min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } } : null;
}

const HEADER_DEFAULTS: [string, number, string | number][] = [
  ['$ATTMODE', 70, 1], ['$TEXTSIZE', 40, 2.5], ['$TRACEWID', 40, 1], ['$CELTSCALE', 40, 1], ['$DIMSCALE', 40, 1], ['$DIMEXO', 40, 0.625], ['$DIMDLI', 40, 3.75],
  ['$DIMEXE', 40, 1.25], ['$DIMTAD', 70, 1], ['$DIMZIN', 70, 8], ['$DIMASO', 70, 1], ['$DIMSHO', 70, 1], ['$DIMTOFL', 70, 1], ['$DIMGAP', 40, 0.625],
  ['$DIMDSEP', 70, 44], ['$DIMATFIT', 70, 3], ['$DIMLUNIT', 70, 2], ['$DIMLWD', 70, -2], ['$DIMLWE', 70, -2], ['$LUNITS', 70, 2], ['$LUPREC', 70, 4],
  ['$AUNITS', 70, 0], ['$AUPREC', 70, 2], ['$ANGBASE', 50, 0], ['$ANGDIR', 70, 0], ['$PDMODE', 70, 0], ['$PDSIZE', 40, 0], ['$SPLINETYPE', 70, 6],
  ['$SPLINESEGS', 70, 8], ['$SURFTAB1', 70, 6], ['$SURFTAB2', 70, 6], ['$WORLDVIEW', 70, 1], ['$TILEMODE', 70, 1], ['$MAXACTVP', 70, 64],
  ['$UNITMODE', 70, 0], ['$VISRETAIN', 70, 1], ['$PLINEGEN', 70, 0], ['$PSLTSCALE', 70, 1], ['$CMLJUST', 70, 0], ['$CMLSCALE', 40, 20],
  ['$PROXYGRAPHICS', 70, 1], ['$MEASUREMENT', 70, 1], ['$CELWEIGHT', 370, -1], ['$ENDCAPS', 280, 0], ['$JOINSTYLE', 280, 0], ['$LWDISPLAY', 290, 1],
  ['$XEDIT', 290, 1], ['$CEPSNTYPE', 380, 0], ['$PSTYLEMODE', 290, 1], ['$EXTNAMES', 290, 1], ['$PSVPSCALE', 40, 0],
];

/** Écrit un DXF 2000. */
export function writeDxf2000(input: Dxf2000Input): string {
  const w = new W();
  const ents = input.entities.filter((e) => !(e.type === 'LINE' && e.guide));
  const ext = bounds(ents) ?? { min: { x: 0, y: 0, z: 0 }, max: { x: 420, y: 297, z: 0 } };
  const dimText = input.dimText ?? 2.5, dimArrow = input.dimArrow ?? 2.5;

  // identifiants fixes
  const H = {
    vportT: w.h(), ltypeT: w.h(), layerT: w.h(), styleT: w.h(), viewT: w.h(), ucsT: w.h(), appidT: w.h(), dimT: w.h(), brT: w.h(),
    vport: w.h(), byBlock: w.h(), byLayer: w.h(), cont: w.h(), style: w.h(), acad: w.h(), dimStd: w.h(),
    msBr: w.h(), psBr: w.h(), msBlk: w.h(), msEnd: w.h(), psBlk: w.h(), psEnd: w.h(),
    root: w.h(), groups: w.h(), layouts: w.h(), mlDict: w.h(), mlStd: w.h(), psnDict: w.h(), psNormal: w.h(), msLayout: w.h(), psLayout: w.h(),
  };

  // calques (noms valides, uniques)
  const layerNames = new Map<string, string>();
  const used = new Set<string>();
  const layers: LayerDef[] = input.layers.some((l) => l.name === '0') ? input.layers : [{ name: '0', color: '#ffffff', lineweight: 0.25, visible: true, frozen: false, locked: false }, ...input.layers];
  for (const l of layers) {
    let n = dxfName(l.name, 'CALQUE');
    while (used.has(n.toLowerCase()) && n !== '0') n += '_';
    used.add(n.toLowerCase());
    layerNames.set(l.name, n);
  }
  // calques utilisés par des objets mais absents de la table
  const extraLayers: LayerDef[] = [];
  const seeLayer = (name: string | undefined) => {
    const n = name ?? '0';
    if (layerNames.has(n)) return;
    const d = dxfName(n, 'CALQUE');
    layerNames.set(n, d);
    extraLayers.push({ name: n, color: '#ffffff', lineweight: 0.25, visible: true, frozen: false, locked: false });
  };
  ents.forEach((e) => seeLayer(e.layer));

  // blocs utilisés
  const blockDefs = new Map<string, UnderlayDef>();
  for (const e of ents) if (e.type === 'UNDERLAY') {
    const d = input.blocks?.find((b) => b.id === e.ref);
    if (d?.entities?.length) blockDefs.set(d.id, d);
  }
  const blockNames = new Map<string, string>();
  const takenBlocks = new Set(['*model_space', '*paper_space']);
  for (const d of blockDefs.values()) {
    let n = dxfName(d.name, 'BLOC');
    if (n.startsWith('*')) n = n.slice(1) || 'BLOC';
    while (takenBlocks.has(n.toLowerCase())) n += '_';
    takenBlocks.add(n.toLowerCase());
    blockNames.set(d.id, n);
    d.entities!.forEach((e) => seeLayer(e.layer));
  }
  const ctx: Ctx = { w, layerNames, blockNames, dimBlocks: [], input };
  // cotes : un bloc anonyme *Dn chacune (2D seulement)
  let dn = 1;
  const dimBr = new Map<Dim, { name: string; br: string }>();
  for (const e of ents) if (e.type === 'DIMENSION' && dimKind(e as Dim) !== null) {
    const b = { name: `*D${dn++}`, br: w.h() };
    dimBr.set(e as Dim, b);
    ctx.dimBlocks.push({ ...b, dim: e as Dim });
  }
  const userBr = new Map<string, string>();
  for (const id of blockDefs.keys()) userBr.set(id, w.h());

  // ---------------------------------------------------------------- HEADER
  w.p(0, 'SECTION');
  w.p(2, 'HEADER');
  w.p(9, '$ACADVER'), w.p(1, 'AC1015');
  w.p(9, '$ACADMAINTVER'), w.i(70, 6);
  w.p(9, '$DWGCODEPAGE'), w.p(3, 'ANSI_1252');
  w.p(9, '$INSBASE'), w.xyz(10, { x: 0, y: 0, z: 0 });
  w.p(9, '$EXTMIN'), w.xyz(10, ext.min);
  w.p(9, '$EXTMAX'), w.xyz(10, ext.max);
  w.p(9, '$LIMMIN'), w.xyz(10, { x: 0, y: 0, z: 0 }, false);
  w.p(9, '$LIMMAX'), w.xyz(10, { x: 420, y: 297, z: 0 }, false);
  w.p(9, '$LTSCALE'), w.p(40, input.ltscale ?? 1);
  w.p(9, '$TEXTSTYLE'), w.p(7, 'Standard');
  w.p(9, '$CLAYER'), w.p(8, '0');
  w.p(9, '$CELTYPE'), w.p(6, 'ByLayer');
  w.p(9, '$CECOLOR'), w.i(62, 256);
  w.p(9, '$DIMSTYLE'), w.p(2, 'Standard');
  w.p(9, '$DIMTXT'), w.p(40, dimText);
  w.p(9, '$DIMASZ'), w.p(40, dimArrow);
  w.p(9, '$DIMDEC'), w.i(70, input.dimDec ?? 2);
  w.p(9, '$DIMTXSTY'), w.p(7, 'Standard');
  w.p(9, '$CMLSTYLE'), w.p(2, 'Standard');
  w.p(9, '$INSUNITS'), w.i(70, input.insunits ?? 4);
  w.p(9, '$HANDSEED');
  const seedAt = w.mark(5);
  for (const [n, code, v] of HEADER_DEFAULTS) {
    w.p(9, n);
    if (typeof v === 'number' && (code === 70 || code === 370 || code === 280 || code === 290 || code === 380)) w.i(code, v);
    else w.p(code, v);
  }
  w.p(9, '$UCSORG'), w.xyz(10, { x: 0, y: 0, z: 0 });
  w.p(9, '$UCSXDIR'), w.xyz(10, { x: 1, y: 0, z: 0 });
  w.p(9, '$UCSYDIR'), w.xyz(10, { x: 0, y: 1, z: 0 });
  w.p(0, 'ENDSEC');

  // ---------------------------------------------------------------- CLASSES
  w.p(0, 'SECTION');
  w.p(2, 'CLASSES');
  for (const [n, cpp] of [['ACDBDICTIONARYWDFLT', 'AcDbDictionaryWithDefault'], ['ACDBPLACEHOLDER', 'AcDbPlaceHolder'], ['LAYOUT', 'AcDbLayout']] as const) {
    w.p(0, 'CLASS'), w.p(1, n), w.p(2, cpp), w.p(3, 'ObjectDBX Classes'), w.i(90, 0), w.i(280, 0), w.i(281, 0);
  }
  w.p(0, 'ENDSEC');

  // ---------------------------------------------------------------- TABLES
  w.p(0, 'SECTION');
  w.p(2, 'TABLES');
  const table = (name: string, h: string, n: number, sub?: string) => {
    w.p(0, 'TABLE'), w.p(2, name), w.p(5, h), w.p(330, '0'), w.p(100, 'AcDbSymbolTable'), w.i(70, n);
    if (sub) w.p(100, sub);
  };
  const record = (type: string, h: string, owner: string, sub: string, name: string, flags = 0) => {
    w.p(0, type), w.p(type === 'DIMSTYLE' ? 105 : 5, h), w.p(330, owner), w.p(100, 'AcDbSymbolTableRecord'), w.p(100, sub), w.p(2, name), w.i(70, flags);
  };
  // VPORT
  table('VPORT', H.vportT, 1);
  record('VPORT', H.vport, H.vportT, 'AcDbViewportTableRecord', '*Active');
  const cx = (ext.min.x + ext.max.x) / 2, cy = (ext.min.y + ext.max.y) / 2;
  const vh = Math.max(ext.max.y - ext.min.y, (ext.max.x - ext.min.x) / 1.6, 1) * 1.1;
  w.xyz(10, { x: 0, y: 0, z: 0 }, false), w.xyz(11, { x: 1, y: 1, z: 0 }, false), w.xyz(12, { x: cx, y: cy, z: 0 }, false), w.xyz(13, { x: 0, y: 0, z: 0 }, false);
  w.xyz(14, { x: 10, y: 10, z: 0 }, false), w.xyz(15, { x: 10, y: 10, z: 0 }, false), w.xyz(16, { x: 0, y: 0, z: 1 }), w.xyz(17, { x: 0, y: 0, z: 0 });
  w.p(40, vh), w.p(41, 1.6), w.p(42, 50), w.p(43, 0), w.p(44, 0), w.p(50, 0), w.p(51, 0);
  w.i(71, 0), w.i(72, 1000), w.i(73, 1), w.i(74, 3), w.i(75, 0), w.i(76, 0), w.i(77, 0), w.i(78, 0);
  w.i(281, 0), w.i(65, 1), w.xyz(110, { x: 0, y: 0, z: 0 }), w.xyz(111, { x: 1, y: 0, z: 0 }), w.xyz(112, { x: 0, y: 1, z: 0 }), w.i(79, 0), w.p(146, 0);
  w.p(0, 'ENDTAB');
  // LTYPE
  const lts = LINETYPE_IDS.filter((id) => id !== 'CONTINUOUS');
  const ltHandles = lts.map(() => w.h());
  table('LTYPE', H.ltypeT, 3 + lts.length);
  for (const [h, n] of [[H.byBlock, 'ByBlock'], [H.byLayer, 'ByLayer'], [H.cont, 'Continuous']] as const) {
    record('LTYPE', h, H.ltypeT, 'AcDbLinetypeTableRecord', n);
    w.p(3, n === 'Continuous' ? 'Solid line' : ''), w.i(72, 65), w.i(73, 0), w.p(40, 0);
  }
  lts.forEach((id, k) => {
    const lt = LINETYPES[id];
    record('LTYPE', ltHandles[k]!, H.ltypeT, 'AcDbLinetypeTableRecord', lt.dxf);
    w.p(3, dxfString(lt.description)), w.i(72, 65), w.i(73, lt.pattern.length), w.p(40, lt.pattern.reduce((a, x) => a + Math.abs(x), 0));
    for (const x of lt.pattern) w.p(49, x), w.i(74, 0);
  });
  w.p(0, 'ENDTAB');
  // LAYER
  const allLayers = [...layers, ...extraLayers];
  const layerHandles = allLayers.map(() => w.h());
  table('LAYER', H.layerT, allLayers.length);
  allLayers.forEach((l, k) => {
    record('LAYER', layerHandles[k]!, H.layerT, 'AcDbLayerTableRecord', dxfString(layerNames.get(l.name)!), (l.frozen ? 1 : 0) | (l.locked ? 4 : 0));
    const aci = hexToAci(l.color);
    w.i(62, l.visible ? aci : -aci);
    if (aciToHex(aci).toLowerCase() !== l.color.toLowerCase()) w.i(420, trueColor(l.color));
    w.p(6, l.linetype && l.linetype !== 'CONTINUOUS' ? LINETYPES[l.linetype].dxf : 'Continuous');
    if (l.noPlot) w.i(290, 0);
    w.i(370, lineweight(l.lineweight));
    w.p(390, H.psNormal);
  });
  w.p(0, 'ENDTAB');
  // STYLE
  table('STYLE', H.styleT, 1);
  record('STYLE', H.style, H.styleT, 'AcDbTextStyleTableRecord', 'Standard');
  w.p(40, 0), w.p(41, 1), w.p(50, 0), w.i(71, 0), w.p(42, 2.5), w.p(3, 'arial.ttf'), w.p(4, '');
  w.p(0, 'ENDTAB');
  table('VIEW', H.viewT, 0);
  w.p(0, 'ENDTAB');
  table('UCS', H.ucsT, 0);
  w.p(0, 'ENDTAB');
  table('APPID', H.appidT, 1);
  record('APPID', H.acad, H.appidT, 'AcDbRegAppTableRecord', 'ACAD');
  w.p(0, 'ENDTAB');
  // DIMSTYLE
  table('DIMSTYLE', H.dimT, 1, 'AcDbDimStyleTable');
  record('DIMSTYLE', H.dimStd, H.dimT, 'AcDbDimStyleTableRecord', 'Standard');
  w.p(3, ''), w.p(4, ''), w.p(40, 1), w.p(41, dimArrow), w.p(42, 0.625), w.p(43, 3.75), w.p(44, 1.25), w.p(140, dimText), w.p(141, dimArrow), w.p(147, 0.625);
  w.i(77, 1), w.i(78, 8), w.i(172, 1), w.i(271, input.dimDec ?? 2), w.i(272, input.dimDec ?? 2), w.i(278, 44), w.i(289, 3), w.p(340, H.style);
  w.p(0, 'ENDTAB');
  // BLOCK_RECORD
  table('BLOCK_RECORD', H.brT, 2 + blockDefs.size + ctx.dimBlocks.length);
  record('BLOCK_RECORD', H.msBr, H.brT, 'AcDbBlockTableRecord', '*Model_Space');
  w.p(340, H.msLayout);
  record('BLOCK_RECORD', H.psBr, H.brT, 'AcDbBlockTableRecord', '*Paper_Space');
  w.p(340, H.psLayout);
  for (const [id, br] of userBr) {
    record('BLOCK_RECORD', br, H.brT, 'AcDbBlockTableRecord', dxfString(blockNames.get(id)!));
    w.p(340, '0'), w.i(70, input.insunits ?? 4), w.i(280, 1), w.i(281, 0);
  }
  for (const d of ctx.dimBlocks) {
    record('BLOCK_RECORD', d.br, H.brT, 'AcDbBlockTableRecord', d.name);
    w.p(340, '0');
  }
  w.p(0, 'ENDTAB');
  w.p(0, 'ENDSEC');

  // ---------------------------------------------------------------- BLOCKS
  w.p(0, 'SECTION');
  w.p(2, 'BLOCKS');
  const block = (name: string, br: string, bh: string, eh: string, body: () => void, anonymous = false) => {
    w.p(0, 'BLOCK'), w.p(5, bh), w.p(330, br), w.p(100, 'AcDbEntity'), w.p(8, '0'), w.p(100, 'AcDbBlockBegin'), w.p(2, name), w.i(70, anonymous ? 1 : 0);
    w.xyz(10, { x: 0, y: 0, z: 0 }), w.p(3, name), w.p(1, '');
    body();
    w.p(0, 'ENDBLK'), w.p(5, eh), w.p(330, br), w.p(100, 'AcDbEntity'), w.p(8, '0'), w.p(100, 'AcDbBlockEnd');
  };
  block('*Model_Space', H.msBr, H.msBlk, H.msEnd, () => undefined);
  block('*Paper_Space', H.psBr, H.psBlk, H.psEnd, () => undefined);
  for (const [id, d] of blockDefs) {
    const br = userBr.get(id)!;
    block(dxfString(blockNames.get(id)!), br, w.h(), w.h(), () => {
      for (const e of d.entities!) writeEntity(ctx, e, br, userBr, dimBr);
    });
  }
  for (const d of ctx.dimBlocks) block(d.name, d.br, w.h(), w.h(), () => dimBlockBody(ctx, d.dim, d.br), true);
  w.p(0, 'ENDSEC');

  // ---------------------------------------------------------------- ENTITIES
  w.p(0, 'SECTION');
  w.p(2, 'ENTITIES');
  for (const e of ents) writeEntity(ctx, e, H.msBr, userBr, dimBr);
  w.p(0, 'ENDSEC');

  // ---------------------------------------------------------------- OBJECTS
  w.p(0, 'SECTION');
  w.p(2, 'OBJECTS');
  const dict = (h: string, owner: string, items: [string, string][]) => {
    w.p(0, 'DICTIONARY'), w.p(5, h), w.p(330, owner), w.p(100, 'AcDbDictionary'), w.i(281, 1);
    for (const [k, v] of items) w.p(3, k), w.p(350, v);
  };
  dict(H.root, '0', [['ACAD_GROUP', H.groups], ['ACAD_LAYOUT', H.layouts], ['ACAD_MLINESTYLE', H.mlDict], ['ACAD_PLOTSTYLENAME', H.psnDict]]);
  dict(H.groups, H.root, []);
  dict(H.layouts, H.root, [['Model', H.msLayout], ['Presentation1', H.psLayout]]);
  dict(H.mlDict, H.root, [['Standard', H.mlStd]]);
  w.p(0, 'ACDBDICTIONARYWDFLT'), w.p(5, H.psnDict), w.p(330, H.root), w.p(100, 'AcDbDictionary'), w.i(281, 1), w.p(3, 'Normal'), w.p(350, H.psNormal);
  w.p(100, 'AcDbDictionaryWithDefault'), w.p(340, H.psNormal);
  w.p(0, 'ACDBPLACEHOLDER'), w.p(5, H.psNormal), w.p(330, H.psnDict);
  w.p(0, 'MLINESTYLE'), w.p(5, H.mlStd), w.p(330, H.mlDict), w.p(100, 'AcDbMlineStyle'), w.p(2, 'Standard'), w.i(70, 0), w.p(3, ''), w.i(62, 256);
  w.p(51, 90), w.p(52, 90), w.i(71, 2), w.p(49, 0.5), w.i(62, 256), w.p(6, 'BYLAYER'), w.p(49, -0.5), w.i(62, 256), w.p(6, 'BYLAYER');
  const layout = (h: string, name: string, tab: number, br: string, model: boolean) => {
    w.p(0, 'LAYOUT'), w.p(5, h), w.p(330, H.layouts), w.p(100, 'AcDbPlotSettings'), w.p(1, ''), w.p(2, 'none_device'), w.p(4, 'ISO_A3_(420.00_x_297.00_MM)'), w.p(6, '');
    w.p(40, 7.5), w.p(41, 20), w.p(42, 7.5), w.p(43, 20), w.p(44, 420), w.p(45, 297), w.p(46, 0), w.p(47, 0), w.p(48, 0), w.p(49, 0), w.p(140, 0), w.p(141, 0), w.p(142, 1), w.p(143, 1);
    w.i(70, model ? 1024 : 0), w.i(72, 1), w.i(73, 0), w.i(74, 5), w.p(7, ''), w.i(75, 16), w.p(147, 1), w.p(148, 0), w.p(149, 0);
    w.p(100, 'AcDbLayout'), w.p(1, name), w.i(70, 1), w.i(71, tab), w.xyz(10, { x: 0, y: 0, z: 0 }, false), w.xyz(11, { x: 420, y: 297, z: 0 }, false);
    w.xyz(12, { x: 0, y: 0, z: 0 }), w.xyz(14, model ? ext.min : { x: 1e20, y: 1e20, z: 1e20 }), w.xyz(15, model ? ext.max : { x: -1e20, y: -1e20, z: -1e20 });
    w.p(146, 0), w.xyz(13, { x: 0, y: 0, z: 0 }), w.xyz(16, { x: 1, y: 0, z: 0 }), w.xyz(17, { x: 0, y: 1, z: 0 }), w.i(76, 0), w.p(330, br);
  };
  layout(H.msLayout, 'Model', 0, H.msBr, true);
  layout(H.psLayout, 'Presentation1', 1, H.psBr, false);
  w.p(0, 'ENDSEC');
  w.p(0, 'EOF');
  w.set(seedAt, w.seed);
  return w.text();
}

function trueColor(hex: string): number {
  const v = parseInt(hex.replace('#', '').slice(0, 6), 16);
  return Number.isFinite(v) ? v : 0xffffff;
}

/** Épaisseur en mm → valeur DXF normalisée (centièmes de mm). */
function lineweight(mm: number | undefined): number {
  if (mm === undefined || !Number.isFinite(mm) || mm <= 0) return -3;
  const std = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
  const v = mm * 100;
  return std.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a), 25);
}

function head(c: Ctx, type: string, e: { layer?: string; color?: string; hidden?: boolean }, owner: string, sub: string): string {
  const w = c.w, h = w.h();
  w.p(0, type), w.p(5, h), w.p(330, owner), w.p(100, 'AcDbEntity');
  w.p(8, dxfString(c.layerNames.get(e.layer ?? '0') ?? '0'));
  if (e.color) {
    const aci = hexToAci(e.color);
    w.i(62, aci);
    if (aciToHex(aci).toLowerCase() !== e.color.toLowerCase()) w.i(420, trueColor(e.color));
  }
  if (e.hidden) w.i(60, 1);
  if (sub) w.p(100, sub);
  return h;
}

const flatZ = (pts: Vec3[]) => pts.every((p) => Math.abs((p.z ?? 0) - (pts[0]?.z ?? 0)) < 1e-9);

function lwpolyline(c: Ctx, e: { layer?: string; color?: string; hidden?: boolean }, owner: string, pts: Vec3[], closed: boolean, bulges?: number[]): void {
  const w = c.w;
  head(c, 'LWPOLYLINE', e, owner, 'AcDbPolyline');
  w.i(90, pts.length), w.i(70, closed ? 1 : 0), w.p(43, 0);
  if (pts[0]?.z) w.p(38, pts[0].z);
  pts.forEach((p, i) => {
    w.xyz(10, p, false);
    if (bulges?.[i]) w.p(42, bulges[i]!);
  });
}

function polyline3d(c: Ctx, e: { layer?: string; color?: string; hidden?: boolean }, owner: string, pts: Vec3[], closed: boolean): void {
  const w = c.w;
  head(c, 'POLYLINE', e, owner, 'AcDb3dPolyline');
  w.i(66, 1), w.xyz(10, { x: 0, y: 0, z: 0 }), w.i(70, 8 | (closed ? 1 : 0));
  for (const p of pts) {
    head(c, 'VERTEX', e, owner, 'AcDbVertex');
    w.p(100, 'AcDb3dPolylineVertex'), w.xyz(10, p), w.i(70, 32);
  }
  head(c, 'SEQEND', e, owner, '');
}

/** Attribut (ATTDEF dans un bloc, ATTRIB d'une insertion) : texte sur une ligne avec étiquette. */
function writeAttr(c: Ctx, kind: 'ATTDEF' | 'ATTRIB', e: Extract<AnyEntity, { type: 'TEXT' }>, owner: string, value: string): void {
  const w = c.w, a = e.attr!;
  head(c, kind, e, owner, 'AcDbText');
  const hj = e.align === 'center' ? 1 : e.align === 'right' ? 2 : 0;
  const vj = e.valign === 'bottom' ? 1 : e.valign === 'middle' ? 2 : e.valign === 'top' ? 3 : 0;
  w.xyz(10, e.position), w.p(40, e.height), w.p(1, dxfString(symbols(value)));
  if (e.rotation) w.p(50, e.rotation * DEG);
  if (e.widthFactor && e.widthFactor !== 1) w.p(41, e.widthFactor);
  w.p(7, 'Standard');
  if (hj || vj) w.i(72, hj), w.xyz(11, e.position);
  const flags = (a.invisible ? 1 : 0) | (a.constant ? 2 : 0);
  if (kind === 'ATTDEF') {
    w.p(100, 'AcDbAttributeDefinition'), w.p(3, dxfString(a.prompt ?? a.tag)), w.p(2, dxfString(a.tag)), w.i(70, flags);
    if (vj) w.i(74, vj);
  } else {
    w.p(100, 'AcDbAttribute'), w.p(2, dxfString(a.tag)), w.i(70, flags);
    if (vj) w.i(74, vj);
  }
}

function writeText(c: Ctx, e: Extract<AnyEntity, { type: 'TEXT' }>, owner: string): void {
  const w = c.w;
  if (e.attr) return writeAttr(c, 'ATTDEF', e, owner, e.attr.value ?? '');
  if (hasFields(e.text)) e = { ...e, text: expandFields(e.text) };
  const rich = !!(e.boxWidth || e.bold || e.italic || e.underline);
  if (!e.text.includes('\n') && !rich) {
    head(c, 'TEXT', e, owner, 'AcDbText');
    const hj = e.align === 'center' ? 1 : e.align === 'right' ? 2 : 0;
    const vj = e.valign === 'bottom' ? 1 : e.valign === 'middle' ? 2 : e.valign === 'top' ? 3 : 0;
    w.xyz(10, e.position), w.p(40, e.height), w.p(1, dxfString(symbols(e.text)));
    if (e.rotation) w.p(50, e.rotation * DEG);
    if (e.widthFactor && e.widthFactor !== 1) w.p(41, e.widthFactor);
    w.p(7, 'Standard');
    if (hj || vj) w.i(72, hj), w.xyz(11, e.position);
    w.p(100, 'AcDbText');
    if (vj) w.i(73, vj);
    return;
  }
  // texte multiligne : MTEXT (cadre de largeur `boxWidth`, gras / italique / souligné en codes de format)
  const u = { x: Math.cos(e.rotation), y: Math.sin(e.rotation) }, v = { x: -u.y, y: u.x };
  const col = e.align === 'center' ? 2 : e.align === 'right' ? 3 : 1;
  let at: Vec3 = e.position, row = 0;
  if (e.valign === 'top') row = 0;
  else if (e.valign === 'middle') row = 1;
  else if (e.valign === 'bottom') row = 2;
  else {
    // ligne de base de la 1re ligne : accroche en haut du bloc
    const L = textLayout(e);
    at = { x: e.position.x + v.x * L.top, y: e.position.y + v.y * L.top, z: e.position.z };
  }
  head(c, 'MTEXT', e, owner, 'AcDbMText');
  w.xyz(10, at), w.p(40, e.height), w.p(41, e.boxWidth ?? 0), w.i(71, row * 3 + col), w.i(72, 1);
  const body = mtextString(symbols(e.text));
  const wf = e.widthFactor && e.widthFactor !== 1 ? `\\W${fmt(e.widthFactor)};` : '';
  const font = e.bold || e.italic ? `\\fArial|b${e.bold ? 1 : 0}|i${e.italic ? 1 : 0}|c0|p34;` : '';
  const str = font || wf || e.underline ? `{${font}${wf}${e.underline ? '\\L' : ''}${body}}` : body;
  // morceaux de 250 caractères au plus, sans couper un code (\\U+00E9, \\P…)
  let rest = str;
  while (rest.length > 250) {
    let cut = 250;
    const bs = rest.lastIndexOf('\\', cut);
    if (bs > cut - 8) cut = bs > 0 ? bs : cut;
    w.p(3, rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  w.p(1, rest);
  w.p(7, 'Standard'), w.xyz(11, { x: u.x, y: u.y, z: 0 }), w.i(73, 1), w.p(44, e.lineSpacing ?? 1);
}

/** Motifs de hachures prédéfinis : (angle°, décalage perpendiculaire) par famille. */
const HATCH_DEFS: Record<string, [number, number][]> = {
  ANSI31: [[45, 3.175]],
  ANSI37: [[45, 3.175], [135, 3.175]],
  NET: [[0, 3.175], [90, 3.175]],
};

function writeHatch(c: Ctx, e: Extract<AnyEntity, { type: 'HATCH' }>, owner: string): void {
  const w = c.w;
  // motifs de matériaux (bois, béton…) : pas de définition DXF équivalente, ils sortent en traits
  if (CUSTOM_HATCHES.some((m) => m.value === e.pattern)) {
    for (const b of e.boundaries) {
      if (b.length < 2) continue;
      for (let i = 0; i < b.length; i++) {
        head(c, 'LINE', e, owner, 'AcDbLine');
        w.xyz(10, b[i]!), w.xyz(11, b[(i + 1) % b.length]!);
      }
    }
    for (const sg of hatchSegments(e.boundaries, e.pattern, e.scale, e.angle)) {
      head(c, 'LINE', e, owner, 'AcDbLine');
      w.xyz(10, sg[0]!), w.xyz(11, sg[1]!);
    }
    return;
  }
  const solid = e.pattern === 'SOLID' || e.pattern === 'GRADIENT' || !HATCH_DEFS[e.pattern];
  const z = e.boundaries[0]?.[0]?.z ?? 0;
  head(c, 'HATCH', e, owner, 'AcDbHatch');
  w.xyz(10, { x: 0, y: 0, z }), w.xyz(210, { x: 0, y: 0, z: 1 });
  w.p(2, solid ? 'SOLID' : e.pattern), w.i(70, solid ? 1 : 0), w.i(71, 0);
  const loops = e.boundaries.filter((b) => b.length >= 3);
  w.i(91, loops.length);
  loops.forEach((b, i) => {
    const pts = b.length > 3 && Math.hypot(b[0]!.x - b[b.length - 1]!.x, b[0]!.y - b[b.length - 1]!.y) < 1e-9 ? b.slice(0, -1) : b;
    w.i(92, 2 | (i === 0 ? 1 : 16)), w.i(72, 0), w.i(73, 1), w.i(93, pts.length);
    for (const p of pts) w.xyz(10, p, false);
    w.i(97, 0);
  });
  w.i(75, 0), w.i(76, 1);
  if (!solid) {
    const sc = e.scale || 1, ang = (e.angle || 0) * DEG;
    w.p(52, ang), w.p(41, sc), w.i(77, 0);
    const fams = HATCH_DEFS[e.pattern]!;
    w.i(78, fams.length);
    for (const [a0, d] of fams) {
      const a = (a0 + ang) / DEG;
      w.p(53, a0 + ang), w.p(43, 0), w.p(44, 0), w.p(45, -Math.sin(a) * d * sc), w.p(46, Math.cos(a) * d * sc), w.i(79, 0);
    }
  }
  w.i(98, 0);
}

function writeMesh(c: Ctx, e: Extract<AnyEntity, { type: '3DSOLID' }>, owner: string): void {
  const w = c.w;
  const d = e.display;
  const nv = d.positions.length / 3;
  // maillage polyface par paquets (indices de sommets limités à 32 767)
  const MAXV = 30000;
  for (let t0 = 0; t0 < d.indices.length; ) {
    const map = new Map<number, number>();
    const verts: number[] = [];
    const faces: number[][] = [];
    let t = t0;
    for (; t + 2 < d.indices.length; t += 3) {
      const tri = [d.indices[t]!, d.indices[t + 1]!, d.indices[t + 2]!];
      const fresh = tri.filter((i) => !map.has(i)).length;
      if (verts.length + fresh > MAXV) break;
      faces.push(tri.map((i) => {
        let k = map.get(i);
        if (k === undefined) map.set(i, (k = verts.length + 1)), verts.push(i);
        return k;
      }));
    }
    t0 = t;
    if (!faces.length) break;
    head(c, 'POLYLINE', e, owner, 'AcDbPolyFaceMesh');
    w.i(66, 1), w.xyz(10, { x: 0, y: 0, z: 0 }), w.i(70, 64), w.i(71, verts.length), w.i(72, faces.length);
    for (const i of verts) {
      if (i >= nv) continue;
      head(c, 'VERTEX', e, owner, 'AcDbVertex');
      w.p(100, 'AcDbPolyFaceMeshVertex'), w.xyz(10, { x: d.positions[3 * i]!, y: d.positions[3 * i + 1]!, z: d.positions[3 * i + 2]! }), w.i(70, 192);
    }
    for (const f of faces) {
      head(c, 'VERTEX', e, owner, 'AcDbVertex');
      w.p(100, 'AcDbFaceRecord'), w.xyz(10, { x: 0, y: 0, z: 0 }), w.i(70, 128), w.i(71, f[0]!), w.i(72, f[1]!), w.i(73, f[2]!);
    }
    head(c, 'SEQEND', e, owner, '');
  }
}

// ---------------------------------------------------------------------------------- cotes

type DimKind = 0 | 1 | 2 | 3 | 4 | 5 | 6;

function dimKind(e: Dim): DimKind | null {
  if (e.dim3d) return null;
  switch (e.dimType ?? 'aligned') {
    case 'linear': return 0;
    case 'aligned': return 1;
    case 'diameter': return 3;
    case 'radius': return 4;
    case 'angular': return e.center && !e.angLines ? 5 : null;
    case 'ordinate': return e.center ? 6 : null;
    default: return null;
  }
}

function dimBlockBody(c: Ctx, e: Dim, owner: string): void {
  const w = c.w;
  const g = dimensionGeometry(e, c.input.dimArrow ?? 2.5);
  const lab = dimensionLabel(e, e.textHeight ?? c.input.dimText ?? 2.5, c.input.dimArrow ?? 2.5, c.input.dimDec ?? 2);
  const base = { layer: '0', color: undefined as string | undefined };
  for (const l of [...g.lines, ...lab.lines]) for (let i = 0; i + 1 < l.length; i++) {
    head(c, 'LINE', base, owner, 'AcDbLine');
    w.xyz(10, l[i]!), w.xyz(11, l[i + 1]!);
  }
  for (const f of g.fills) if (f.length >= 3) {
    head(c, 'SOLID', base, owner, 'AcDbTrace');
    w.xyz(10, f[0]!), w.xyz(11, f[1]!), w.xyz(12, f[2]!), w.xyz(13, f[3] ?? f[2]!);
  }
  for (const t of lab.texts) {
    head(c, 'MTEXT', base, owner, 'AcDbMText');
    w.xyz(10, t.at), w.p(40, t.height), w.p(41, 0), w.i(71, 5), w.i(72, 1), w.p(1, mtextString(symbols(t.text))), w.p(7, 'Standard');
    w.xyz(11, { x: Math.cos(lab.angle), y: Math.sin(lab.angle), z: 0 });
  }
}

function writeDimension(c: Ctx, e: Dim, owner: string, blk: { name: string } | undefined): void {
  const w = c.w;
  const k = dimKind(e);
  if (k === null || !blk) {
    // cote non représentable (3D, repère, longueur d'arc…) : son tracé en objets simples
    const g = dimensionGeometry(e, c.input.dimArrow ?? 2.5);
    const lab = dimensionLabel(e, e.textHeight ?? c.input.dimText ?? 2.5, c.input.dimArrow ?? 2.5, c.input.dimDec ?? 2);
    for (const l of [...g.lines, ...lab.lines]) for (let i = 0; i + 1 < l.length; i++) {
      head(c, 'LINE', e, owner, 'AcDbLine');
      w.xyz(10, l[i]!), w.xyz(11, l[i + 1]!);
    }
    for (const t of lab.texts) {
      head(c, 'TEXT', e, owner, 'AcDbText');
      w.xyz(10, t.at), w.p(40, t.height), w.p(1, dxfString(symbols(t.text))), w.p(50, lab.angle * DEG), w.i(72, 1), w.xyz(11, t.at);
      w.p(100, 'AcDbText'), w.i(73, 2);
    }
    return;
  }
  const g = dimensionGeometry(e, c.input.dimArrow ?? 2.5);
  const lab = dimensionLabel(e, e.textHeight ?? c.input.dimText ?? 2.5, c.input.dimArrow ?? 2.5, c.input.dimDec ?? 2);
  const sub = (a: Vec3, b: Vec3) => ({ x: a.x - b.x, y: a.y - b.y, z: (a.z ?? 0) - (b.z ?? 0) });
  const plus = (a: Vec3, b: Vec3) => ({ x: a.x + b.x, y: a.y + b.y, z: (a.z ?? 0) + (b.z ?? 0) });
  const mul = (a: Vec3, s: number) => ({ x: a.x * s, y: a.y * s, z: (a.z ?? 0) * s });
  let defPt: Vec3 = e.offsetPoint;
  if (k === 0 || k === 1) {
    const r = k === 0 ? e.rotation ?? 0 : Math.atan2(e.p2.y - e.p1.y, e.p2.x - e.p1.x);
    const n = { x: -Math.sin(r), y: Math.cos(r), z: 0 };
    const s = n.x * (e.offsetPoint.x - e.p2.x) + n.y * (e.offsetPoint.y - e.p2.y);
    defPt = plus(e.p2, mul(n, s));
  } else if (k === 3) defPt = plus(e.p1, sub(e.p1, e.p2)); // diamètre : point opposé
  else if (k === 4) defPt = e.p1; // rayon : centre
  else if (k === 6) defPt = e.center!;
  const plain = !e.textOverride && measureScaleOf(e) === 1 && !/[^\d.,\-−]/.test(lab.text.replace(/^[ØR]/, ''));
  head(c, 'DIMENSION', e, owner, 'AcDbDimension');
  w.p(2, blk.name), w.xyz(10, defPt), w.xyz(11, lab.at);
  w.i(70, k | 32 | 128 | (k === 6 && (e.ordAxis ?? 'x') === 'x' ? 64 : 0));
  w.p(1, plain ? '' : dxfString(symbols(lab.text.replace(/\n/g, ' '))));
  w.i(71, 5), w.p(42, g.value), w.p(3, 'Standard');
  if (k === 0 || k === 1) {
    w.p(100, 'AcDbAlignedDimension'), w.xyz(13, e.p1), w.xyz(14, e.p2);
    if (k === 0) w.p(50, (e.rotation ?? 0) * DEG), w.p(100, 'AcDbRotatedDimension');
  } else if (k === 3) {
    w.p(100, 'AcDbDiametricDimension'), w.xyz(15, e.p2), w.p(40, 0);
  } else if (k === 4) {
    w.p(100, 'AcDbRadialDimension'), w.xyz(15, e.p2), w.p(40, 0);
  } else if (k === 5) {
    w.p(100, 'AcDb3PointAngularDimension'), w.xyz(13, e.p1), w.xyz(14, e.p2), w.xyz(15, e.center!);
  } else if (k === 6) {
    w.p(100, 'AcDbOrdinateDimension'), w.xyz(13, e.p1), w.xyz(14, e.offsetPoint);
  }
}

// ---------------------------------------------------------------------------------- objets

function writeEntity(c: Ctx, e: AnyEntity, owner: string, userBr: Map<string, string>, dimBr: Map<Dim, { name: string; br: string }>): void {
  const w = c.w;
  switch (e.type) {
    case 'LINE':
      if (e.guide) return;
      head(c, 'LINE', e, owner, 'AcDbLine');
      w.xyz(10, e.start), w.xyz(11, e.end);
      return;
    case 'CIRCLE':
      head(c, 'CIRCLE', e, owner, 'AcDbCircle');
      w.xyz(10, e.center), w.p(40, e.radius);
      return;
    case 'ARC':
      head(c, 'ARC', e, owner, 'AcDbCircle');
      w.xyz(10, e.center), w.p(40, e.radius), w.p(100, 'AcDbArc'), w.p(50, e.startAngle * DEG), w.p(51, e.endAngle * DEG);
      return;
    case 'POLYLINE':
      if (flatZ(e.points)) return lwpolyline(c, e, owner, e.points, e.closed, e.bulges);
      return polyline3d(c, e, owner, e.points, e.closed);
    case 'POINT':
      head(c, 'POINT', e, owner, 'AcDbPoint');
      w.xyz(10, e.position);
      return;
    case 'TEXT':
      return writeText(c, e, owner);
    case 'ELLIPSE': {
      let major = e.majorAxis, ratio = e.ratio;
      if (ratio > 1) {
        major = { x: -e.majorAxis.y * ratio, y: e.majorAxis.x * ratio, z: 0 };
        ratio = 1 / ratio;
      }
      head(c, 'ELLIPSE', e, owner, 'AcDbEllipse');
      w.xyz(10, e.center), w.xyz(11, major), w.xyz(210, { x: 0, y: 0, z: 1 }), w.p(40, ratio), w.p(41, 0), w.p(42, 2 * Math.PI);
      return;
    }
    case 'SPLINE': {
      const k = splineFit(e as Extract<Entity, { type: 'SPLINE' }>);
      const ctrl = splineBezier(k.fit, k.closed);
      const spans = (ctrl.length - 1) / 3;
      const knots = [0, 0, 0, 0];
      for (let i = 1; i < spans; i++) knots.push(i, i, i);
      knots.push(spans, spans, spans, spans);
      const planar = flatZ(ctrl);
      head(c, 'SPLINE', e, owner, 'AcDbSpline');
      if (planar) w.xyz(210, { x: 0, y: 0, z: 1 });
      w.i(70, (planar ? 8 : 0) | (k.closed ? 1 : 0)), w.i(71, 3), w.i(72, knots.length), w.i(73, ctrl.length), w.i(74, 0);
      w.p(42, 1e-10), w.p(43, 1e-10);
      for (const t of knots) w.p(40, t);
      for (const p of ctrl) w.xyz(10, p);
      return;
    }
    case 'HELIX': {
      const n = Math.max(16, Math.ceil(e.turns * 48));
      const pts = Array.from({ length: n + 1 }, (_, i) => {
        const t = i / n;
        const r = e.baseRadius + (e.topRadius - e.baseRadius) * t;
        const a = (e.ccw ? 1 : -1) * 2 * Math.PI * e.turns * t;
        return { x: e.center.x + r * Math.cos(a), y: e.center.y + r * Math.sin(a), z: e.center.z + e.height * t };
      });
      return polyline3d(c, e, owner, pts, false);
    }
    case 'HATCH':
      return writeHatch(c, e, owner);
    case 'DIMENSION':
      return writeDimension(c, e as Dim, owner, dimBr.get(e as Dim));
    case '3DSOLID':
      return writeMesh(c, e, owner);
    case 'UNDERLAY': {
      const name = c.blockNames.get(e.ref);
      if (!name || !userBr.has(e.ref)) return;
      const def = c.input.blocks?.find((b) => b.id === e.ref);
      // attributs de la copie, placés comme dans le bloc (valeurs propres à la copie)
      const atts = def ? underlayEntities(e as Extract<Entity, { type: 'UNDERLAY' }>, def, { keepDefs: true }).filter((x): x is Extract<Entity, { type: 'TEXT' }> => x.type === 'TEXT' && !!x.attr && !x.attr.constant) : [];
      head(c, 'INSERT', e, owner, 'AcDbBlockReference');
      if (atts.length) w.i(66, 1);
      w.p(2, dxfString(name)), w.xyz(10, e.position);
      w.p(41, e.mirrored ? -e.scale : e.scale), w.p(42, e.scale), w.p(43, e.scale);
      if (e.rotation) w.p(50, e.rotation * DEG);
      if (atts.length) {
        for (const a of atts) writeAttr(c, 'ATTRIB', { ...a, layer: e.layer, color: undefined }, owner, expandFields(attrValue(a.attr!, e.attrs)));
        head(c, 'SEQEND', e, owner, '');
      }
      return;
    }
  }
}
