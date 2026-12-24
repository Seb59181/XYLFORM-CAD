/**
 * Module métier — bâtiment et thermique :
 *   MUR, PORTE, FENETRE, PORTEFENETRE, PAROI, PIECE, CLIMAT, DEPERDITIONS, PROPMETIER, METRE.
 */
import { CommandCancelled, type CommandContext, type Vec3 } from '../../core/commands';
import type { Entity, NewEntity } from '../../core/document/Document';
import { alongWall, defaultRoom, frame, inside, OPENING_LABELS, openingSymbol, ROOM_USAGES, signedArea, usageOf, wallAt, wallGeometry, wallOutline } from '../../core/mep/building';
import { baseTemperature, department, DEPARTMENTS } from '../../core/mep/climate';
import { DEVICES, DEVICE_TYPES } from '../../core/mep/elec';
import { CEILING_B, DEFAULT_CLIMATE, FLOOR_B, heatLoss, lossSummary, type Climate } from '../../core/mep/heatloss';
import { MATERIALS_TH, OPENING_U, PAROIS, resistance, uValue, type Paroi } from '../../core/mep/parois';
import { applySlope, countFittings, detectFittings, NETWORKS, PIPE_SERIES, pathLength, sizeLabel } from '../../core/mep/pipes';
import { countDuctFittings, detectDuctFittings, DUCT_NETWORK_IDS, DUCT_NETWORKS, ductLayer, sectionLabel } from '../../core/mep/ducts';
import type { CeilingType, FloorType, MepInfo, PipeInfo, OpeningInfo, OpeningType, RoomInfo, TrayInfo, WallInfo, WallSide } from '../../core/mep/types';
import { countTrayFittings, detectTrayFittings, isCatalogFormat, nearestFormat, planPathLength, TRAY_FAMILIES, TRAY_FAMILY_IDS, trayAxis, trayLabel, trayLengths, trayOutline, type TrayFamily } from '../../core/mep/trays';
import { detectBoundary } from '../../core/entities/edit';
import { fitColumns, tableToCsv, type TableData } from '../../core/tables';
import { baseName, saveFile } from '../../io/fileAccess';
import type { AppHost, FormField } from '../AppHost';
import { getKeyword, getPointOrKeyword, kw, pickEntity, selectObjects } from './helpers';
import { attachOpenings, fromMm, layer, LAYERS, mepCmd, mepObjects, mepOf, refreshWallJoins, toM, toMm, trayRuns, updateDeviceLabel, updateRoomLabel, type Insert, type Poly } from './mepCommon';
import { placeTable } from './tables';

const fr = (x: number, d = 2) => (Math.round(x * 10 ** d) / 10 ** d).toString().replace('.', ',');

// ---------------------------------------------------------------------------------------------
// Tableaux de résultats (dans le dessin ou en CSV)
// ---------------------------------------------------------------------------------------------

export async function outputTable(ctx: CommandContext, app: AppHost, data: TableData, suffix: string): Promise<void> {
  for (;;) {
    const r = await getPointOrKeyword(ctx, 'Coin haut gauche du tableau, Entrée pour terminer', { keywords: [kw('Csv', 'Csv', 'CSV', 'Enregistrer un fichier CSV (tableur)')], allowNone: true });
    if (r.keyword === 'Csv') {
      const f = await saveFile(tableToCsv(data), { name: `${baseName(app.doc.fileName)}-${suffix}.csv`, mime: 'text/csv', description: 'Tableau CSV', extensions: ['.csv'] });
      if (f) ctx.print(`Enregistré : ${f.name}`);
      continue;
    }
    if (r.point) {
      const name = placeTable(app, data, r.point);
      ctx.print(`Tableau « ${name} » placé.`);
    }
    return;
  }
}

export function makeTable(app: AppHost, title: string, rows: string[][]): TableData {
  const h = Math.max(fromMm(app, 1), (Number(app.doc.sysvars.ANNOSCALE) || 1) > 1 ? 2.5 * Number(app.doc.sysvars.ANNOSCALE) : fromMm(app, 100)) * 0.8;
  const d: TableData = { cells: rows, colWidths: rows[0]!.map(() => h * 10), rowHeight: h * 2.4, textHeight: h, title, header: true };
  d.colWidths = fitColumns(d);
  return d;
}

// ---------------------------------------------------------------------------------------------
// MUR
// ---------------------------------------------------------------------------------------------

const wallSet = { thickness: 200, height: 2500, side: 'ext' as WallSide, compo: PAROIS[0]!.name, U: uValue(PAROIS[0]!) };

const SIDE_LABELS: Record<WallSide, string> = { ext: 'Extérieur', lnc: 'Sur local non chauffé', int: 'Intérieur (entre pièces)' };

/** Compositions proposées : celles du logiciel et celles enregistrées par PAROI. */
export function allParois(): Paroi[] {
  try {
    const raw = localStorage.getItem('xylform.parois');
    const mine = raw ? (JSON.parse(raw) as Paroi[]) : [];
    return [...PAROIS.filter((p) => !mine.some((m) => m.name === p.name)), ...mine];
  } catch {
    return PAROIS;
  }
}

function saveParoi(p: Paroi): void {
  try {
    const raw = localStorage.getItem('xylform.parois');
    const mine = (raw ? (JSON.parse(raw) as Paroi[]) : []).filter((m) => m.name !== p.name);
    localStorage.setItem('xylform.parois', JSON.stringify([...mine, p]));
  } catch {
    /* stockage indisponible */
  }
}

async function wallParams(app: AppHost): Promise<boolean> {
  const parois = allParois().filter((p) => p.flow === 'wall');
  const v = await app.ui.form({
    title: 'Mur',
    intro: 'Le mur se dessine par son axe. Le coefficient U vient de la composition choisie (PAROI pour en créer), ou de la valeur saisie si « U saisi ».',
    fields: [
      { key: 'thickness', label: 'Épaisseur (mm)', type: 'number', value: wallSet.thickness, min: 10, step: 10 },
      { key: 'height', label: 'Hauteur (mm)', type: 'number', value: wallSet.height, min: 100, step: 50 },
      { key: 'side', label: 'Paroi', type: 'select', value: wallSet.side, options: (Object.keys(SIDE_LABELS) as WallSide[]).map((k) => ({ value: k, label: SIDE_LABELS[k] })) },
      { key: 'compo', label: 'Composition', type: 'select', value: wallSet.compo, options: [...parois.map((p) => ({ value: p.name, label: `${p.name} (U ${fr(uValue(p))})` })), { value: '', label: 'U saisi' }] },
      { key: 'U', label: 'U saisi (W/m².K)', type: 'number', value: wallSet.U, min: 0.05, max: 6, step: 0.01 },
    ],
  });
  if (!v) return false;
  wallSet.thickness = Math.max(10, Number(v.thickness) || 200);
  wallSet.height = Math.max(100, Number(v.height) || 2500);
  wallSet.side = v.side as WallSide;
  wallSet.compo = String(v.compo);
  const p = parois.find((x) => x.name === wallSet.compo);
  wallSet.U = p ? uValue(p, wallSet.side === 'int') : Math.max(0.05, Number(v.U) || 1);
  return true;
}

const wallInfo = (app: AppHost): WallInfo => ({ kind: 'wall', height: fromMm(app, wallSet.height), side: wallSet.side, U: wallSet.U, ...(wallSet.compo ? { compo: wallSet.compo } : {}) });

const wall = mepCmd('MEPWALL', 'MUR', ['MURMETIER'], 'Murs par leur axe (épaisseur, hauteur, extérieur / intérieur / sur local non chauffé, composition et U), raccordés en onglet', async (ctx, app) => {
  const params = kw('Settings', 'Paramètres', 'P', 'Épaisseur, hauteur, type de paroi, composition');
  ctx.print(`Mur : ${wallSet.thickness} mm, hauteur ${wallSet.height} mm, ${SIDE_LABELS[wallSet.side].toLowerCase()}, U = ${fr(wallSet.U)} W/m².K`);
  let first: Vec3 | undefined;
  for (;;) {
    const r = await getPointOrKeyword(ctx, 'Point de départ de l’axe du mur', { keywords: [params] });
    if (r.keyword === 'Settings') {
      await wallParams(app);
      continue;
    }
    if (!r.point) return;
    first = r.point;
    break;
  }
  const pts: Vec3[] = [first];
  const handles: string[] = [];
  const t = () => fromMm(app, wallSet.thickness);
  for (;;) {
    const last = pts[pts.length - 1]!;
    const keys = [params, kw('Undo', 'annUler', 'U', 'Retire le dernier mur')];
    if (pts.length > 2) keys.unshift(kw('Close', 'Clore', 'C', 'Ferme le contour sur le premier point'));
    const r = await getPointOrKeyword(ctx, 'Point suivant de l’axe', {
      basePoint: last,
      keywords: keys,
      allowNone: true,
      preview: (p) => (Math.hypot(p.x - last.x, p.y - last.y) > 1e-9 ? [[...wallOutline({ a: last, b: { ...p, z: last.z }, thickness: t(), prev: pts[pts.length - 2] }), wallOutline({ a: last, b: { ...p, z: last.z }, thickness: t() })[0]!]] : []),
    });
    if (r.keyword === 'Settings') {
      await wallParams(app);
      continue;
    }
    if (r.keyword === 'Undo') {
      if (handles.length) app.doc.removeEntity(handles.pop()!), pts.pop();
      continue;
    }
    const p = r.keyword === 'Close' ? first : r.point;
    if (!p) break;
    const b = { ...p, z: last.z };
    if (Math.hypot(b.x - last.x, b.y - last.y) < 1e-9) continue;
    handles.push(app.addEntity({ type: 'POLYLINE', points: wallOutline({ a: last, b, thickness: t() }), closed: true, layer: layer(app, LAYERS.walls), mep: wallInfo(app) }));
    pts.push(b);
    refreshWallJoins(app, handles.slice(-2));
    if (r.keyword === 'Close') break;
  }
  if (handles.length) refreshWallJoins(app, handles);
  ctx.print(`${handles.length} mur(s) créé(s).`);
});

// ---------------------------------------------------------------------------------------------
// PORTE / FENETRE / PORTEFENETRE
// ---------------------------------------------------------------------------------------------

const openSet: Record<OpeningType, { width: number; height: number; sill: number; U: number }> = {
  door: { width: 830, height: 2040, sill: 0, U: OPENING_U.door },
  window: { width: 1000, height: 1150, sill: 1000, U: OPENING_U.window },
  frenchWindow: { width: 1200, height: 2150, sill: 0, U: OPENING_U.frenchWindow },
};

async function openingParams(app: AppHost, type: OpeningType): Promise<void> {
  const s = openSet[type];
  const v = await app.ui.form({
    title: OPENING_LABELS[type],
    fields: [
      { key: 'width', label: 'Largeur (mm)', type: 'number', value: s.width, min: 100, step: 10 },
      { key: 'height', label: 'Hauteur (mm)', type: 'number', value: s.height, min: 100, step: 10 },
      ...(type === 'window' ? [{ key: 'sill', label: 'Allège (mm)', type: 'number' as const, value: s.sill, min: 0, step: 10 }] : []),
      { key: 'U', label: 'Uw (W/m².K)', type: 'number', value: s.U, min: 0.3, max: 7, step: 0.1 },
    ],
  });
  if (!v) return;
  s.width = Math.max(100, Number(v.width) || s.width);
  s.height = Math.max(100, Number(v.height) || s.height);
  if (type === 'window') s.sill = Math.max(0, Number(v.sill) || 0);
  s.U = Math.max(0.3, Number(v.U) || s.U);
}

function openingCommand(name: string, local: string, aliases: string[], type: OpeningType) {
  return mepCmd(name, local, aliases, `${OPENING_LABELS[type]} dans un mur : cliquez sur le mur (côté d’ouverture pour une porte) ; largeur, hauteur${type === 'window' ? ', allège' : ''} et U réglables`, async (ctx, app) => {
    const s = openSet[type];
    ctx.print(`${OPENING_LABELS[type]} ${s.width} × ${s.height} mm, U = ${fr(s.U)}`);
    let n = 0;
    for (;;) {
      const walls = mepObjects(app).walls;
      if (!walls.length) throw new Error('Aucun mur métier dans le dessin (commande MUR).');
      const w = () => fromMm(app, s.width);
      const r = await getPointOrKeyword(ctx, `Point sur le mur${type === 'door' ? ' (du côté où la porte s’ouvre)' : ''}, Entrée pour terminer`, {
        keywords: [kw('Settings', 'Paramètres', 'P')],
        allowNone: true,
        preview: (p) => {
          const hit = wallAt(walls, p);
          if (!hit) return [];
          const at = Math.max(0, Math.min(frame(hit.geom.a, hit.geom.b).L - w(), alongWall(hit.geom, p).u - w() / 2));
          return [openingSymbol(hit.geom, { type, at, width: w(), swing: alongWall(hit.geom, p).v >= 0 ? 1 : -1 }).points];
        },
      });
      if (r.keyword === 'Settings') {
        await openingParams(app, type);
        continue;
      }
      if (!r.point) break;
      const hit = wallAt(walls, r.point);
      if (!hit) {
        ctx.print('Pas de mur sous ce point.');
        continue;
      }
      const L = frame(hit.geom.a, hit.geom.b).L;
      if (w() > L) {
        ctx.print('L’ouverture est plus large que le mur.');
        continue;
      }
      const at = Math.max(0, Math.min(L - w(), alongWall(hit.geom, r.point).u - w() / 2));
      const swing: 1 | -1 = alongWall(hit.geom, r.point).v >= 0 ? 1 : -1;
      const sym = openingSymbol(hit.geom, { type, at, width: w(), swing });
      const info: OpeningInfo = { kind: 'opening', type, height: fromMm(app, s.height), sill: fromMm(app, type === 'window' ? s.sill : 0), U: s.U, ...(type === 'door' ? { swing } : {}) };
      app.addEntity({ type: 'POLYLINE', points: sym.points, bulges: sym.bulges, closed: false, layer: layer(app, LAYERS.openings), mep: info });
      n++;
    }
    if (n) ctx.print(`${n} ${OPENING_LABELS[type].toLowerCase()}(s) posée(s).`);
  });
}

const door = openingCommand('MEPDOOR', 'PORTE', [], 'door');
const windowCmd = openingCommand('MEPWINDOW', 'FENETRE', ['FEN'], 'window');
const frenchWindow = openingCommand('MEPFRENCHWINDOW', 'PORTEFENETRE', ['PFEN'], 'frenchWindow');

// ---------------------------------------------------------------------------------------------
// PAROI
// ---------------------------------------------------------------------------------------------

const paroi = mepCmd('MEPWALLTYPE', 'PAROI', ['PAROIS', 'COMPOSITION'], 'Compositions de parois : couches (matériau, épaisseur) → coefficient U ; enregistrées et appliquées aux murs choisis', async (ctx, app) => {
  const list = allParois();
  const pick = await app.ui.form({
    title: 'Composition de paroi',
    fields: [{ key: 'name', label: 'Partir de', type: 'select', value: list[0]!.name, options: list.map((p) => ({ value: p.name, label: `${p.name} — U ${fr(uValue(p))}` })) }],
    ok: 'Modifier',
  });
  if (!pick) return;
  const base = list.find((p) => p.name === pick.name) ?? list[0]!;
  const rows = 6;
  const fields: FormField[] = [
    { key: 'name', label: 'Nom', type: 'text', value: base.name },
    { key: 'flow', label: 'Paroi', type: 'select', value: base.flow, options: [{ value: 'wall', label: 'Mur (flux horizontal)' }, { value: 'floor', label: 'Plancher bas (flux descendant)' }, { value: 'ceiling', label: 'Plafond, toiture (flux montant)' }] },
  ];
  for (let i = 0; i < rows; i++) {
    const l = base.layers[i];
    fields.push({ key: `m${i}`, label: `Couche ${i + 1} (de l’extérieur)`, type: 'select', value: l?.material ?? '', options: [{ value: '', label: '—' }, ...MATERIALS_TH.map((m) => ({ value: m.id, label: `${m.label} (λ ${fr(m.lambda, 3)})` }))] });
    fields.push({ key: `e${i}`, label: `Épaisseur ${i + 1} (cm)`, type: 'number', value: l?.cm ?? 0, min: 0, step: 0.5 });
  }
  const v = await app.ui.form({ title: 'Composition de paroi', intro: 'Résistances superficielles selon le sens du flux ; U = 1 / R total.', fields, ok: 'Enregistrer' });
  if (!v) return;
  const p: Paroi = {
    name: String(v.name).trim() || base.name,
    flow: v.flow as Paroi['flow'],
    layers: Array.from({ length: rows }, (_, i) => ({ material: String(v[`m${i}`] ?? ''), cm: Number(v[`e${i}`]) || 0 })).filter((l) => l.material && l.cm > 0),
  };
  saveParoi(p);
  ctx.print(`${p.name} : R = ${fr(resistance(p))} m².K/W, U = ${fr(uValue(p))} W/m².K (entre locaux chauffés : ${fr(uValue(p, true))}).`);
  if (p.flow !== 'wall') {
    ctx.print('Composition de plancher ou de plafond : reportez son U dans les pièces (PROPMETIER).');
    return;
  }
  const hs = await selectObjects(ctx, 'Murs auxquels appliquer cette composition (Entrée : aucun)', (e) => !!mepOf(e, 'wall'), true);
  app.doc.transaction('Paroi', () => {
    for (const h of hs) {
      const w = mepOf(app.doc.get(h), 'wall')!;
      app.doc.replaceEntity(h, { mep: { ...w, compo: p.name, U: uValue(p, w.side === 'int') } } as Partial<NewEntity>);
    }
  });
  if (hs.length) ctx.print(`${hs.length} mur(s) mis à jour.`);
});

// ---------------------------------------------------------------------------------------------
// PIECE
// ---------------------------------------------------------------------------------------------

function roomFields(app: AppHost, r: RoomInfo): FormField[] {
  return [
    { key: 'name', label: 'Nom', type: 'text', value: r.name },
    { key: 'number', label: 'Numéro', type: 'text', value: r.number },
    { key: 'usage', label: 'Usage', type: 'select', value: r.usage, options: ROOM_USAGES.map((u) => ({ value: u.id, label: `${u.label} (${u.tInt} °C)` })) },
    { key: 'tInt', label: 'Consigne (°C)', type: 'number', value: r.tInt, min: -10, max: 35, step: 0.5 },
    { key: 'height', label: 'Hauteur sous plafond (mm)', type: 'number', value: toMm(app, r.height), min: 500, step: 10 },
    { key: 'zone', label: 'Zone', type: 'text', value: r.zone },
    { key: 'floor', label: 'Plancher bas', type: 'select', value: r.floor, options: (Object.keys(FLOOR_B) as FloorType[]).map((k) => ({ value: k, label: `${FLOOR_B[k].label} (b ${fr(FLOOR_B[k].b)})` })) },
    { key: 'Ufloor', label: 'U plancher (W/m².K)', type: 'number', value: r.Ufloor, min: 0, step: 0.01 },
    { key: 'ceiling', label: 'Plafond', type: 'select', value: r.ceiling, options: (Object.keys(CEILING_B) as CeilingType[]).map((k) => ({ value: k, label: `${CEILING_B[k].label} (b ${fr(CEILING_B[k].b)})` })) },
    { key: 'Uceil', label: 'U plafond (W/m².K)', type: 'number', value: r.Uceil, min: 0, step: 0.01 },
    { key: 'airChange', label: 'Renouvellement d’air (vol/h)', type: 'number', value: r.airChange, min: 0, step: 0.1 },
    { key: 'flow', label: 'Ou débit imposé (m³/h, 0 = aucun)', type: 'number', value: r.flow, min: 0, step: 5 },
  ];
}

function readRoom(app: AppHost, r: RoomInfo, v: Record<string, unknown>): RoomInfo {
  const usage = String(v.usage);
  const changed = usage !== r.usage;
  const u = usageOf(usage);
  return {
    ...r,
    name: String(v.name).trim() || (changed ? u.label : r.name),
    number: String(v.number ?? '').trim(),
    usage,
    // usage changé sans toucher à la consigne : celle de l'usage
    tInt: changed && Number(v.tInt) === r.tInt ? u.tInt : Number(v.tInt),
    height: Math.max(fromMm(app, 500), fromMm(app, Number(v.height) || toMm(app, r.height))),
    zone: String(v.zone ?? '').trim(),
    floor: v.floor as FloorType,
    Ufloor: Math.max(0, Number(v.Ufloor) || 0),
    ceiling: v.ceiling as CeilingType,
    Uceil: Math.max(0, Number(v.Uceil) || 0),
    airChange: changed && Number(v.airChange) === r.airChange ? u.airChange : Math.max(0, Number(v.airChange) || 0),
    flow: Math.max(0, Number(v.flow) || 0),
  };
}

let roomTemplate: RoomInfo | null = null;

const room = mepCmd('MEPROOM', 'LOCAL', ['PIECEMETIER', 'LOCAUX'], 'Pièce : clic à l’intérieur d’un espace fermé par des murs → contour, nom, usage, consigne, hauteur, plancher, plafond, ventilation ; étiquette avec l’aire', async (ctx, app) => {
  for (;;) {
    const r = await getPointOrKeyword(ctx, 'Cliquez à l’intérieur d’une pièce, Entrée pour terminer', { allowNone: true });
    if (!r.point) return;
    const objs = mepObjects(app);
    const existing = objs.rooms.find((x) => inside(r.point!, x.points));
    if (existing) {
      const v = await app.ui.form({ title: `Pièce ${existing.info.name}`, fields: roomFields(app, existing.info), ok: 'Enregistrer' });
      if (!v) continue;
      const info = readRoom(app, existing.info, v);
      app.doc.transaction('Pièce', () => {
        app.doc.replaceEntity(existing.handle, { mep: info } as Partial<NewEntity>);
        updateRoomLabel(app, { ...existing, info });
      });
      continue;
    }
    const wallEnts = objs.walls.map((w) => w.e as Entity);
    const loops = wallEnts.length ? detectBoundary(r.point, wallEnts) : null;
    if (!loops?.length) {
      ctx.print('Aucun espace fermé par des murs autour de ce point.');
      continue;
    }
    const loop = loops[0]!;
    const pts = Math.hypot(loop[0]!.x - loop[loop.length - 1]!.x, loop[0]!.y - loop[loop.length - 1]!.y) < 1e-9 ? loop.slice(0, -1) : loop;
    const n = objs.rooms.length + 1;
    const base = roomTemplate ? { ...roomTemplate, number: String(n) } : { ...defaultRoom('sejour', n), height: fromMm(app, 2500) };
    const v = await app.ui.form({ title: 'Nouvelle pièce', intro: `Aire ${fr(Math.abs(signedArea(pts)) * toM(app) ** 2)} m²`, fields: roomFields(app, base), ok: 'Créer' });
    if (!v) continue;
    const info = readRoom(app, base, v);
    roomTemplate = { ...info, name: usageOf(info.usage).label };
    app.doc.transaction('Pièce', () => {
      const z = pts[0]!.z;
      const handle = app.addEntity({ type: 'POLYLINE', points: pts.map((p) => ({ ...p, z })), closed: true, layer: layer(app, LAYERS.rooms), mep: info });
      updateRoomLabel(app, { handle, points: pts, info });
    });
    ctx.print(`Pièce « ${info.name} » : ${fr(Math.abs(signedArea(pts)) * toM(app) ** 2)} m².`);
  }
});

// ---------------------------------------------------------------------------------------------
// CLIMAT
// ---------------------------------------------------------------------------------------------

/** Climat du projet, lu dans les propriétés du dessin. */
export function climateOf(app: AppHost): Climate & { dept: string; altitude: number; manual: boolean } {
  const p = app.doc.props;
  const dept = p.METIERDEPT ?? '';
  const altitude = Number(p.METIERALTITUDE) || 0;
  const manual = p.METIERTE !== undefined && p.METIERTE !== '';
  const te = manual ? Number(p.METIERTE!.replace(',', '.')) : (baseTemperature(dept, altitude) ?? DEFAULT_CLIMATE.te);
  const num = (k: string, d: number) => (p[k] !== undefined && p[k] !== '' ? Number(String(p[k]).replace(',', '.')) : d);
  return { te, dUtb: num('METIERDUTB', DEFAULT_CLIMATE.dUtb), fRH: num('METIERFRH', DEFAULT_CLIMATE.fRH), eta: num('METIERETA', DEFAULT_CLIMATE.eta * 100) / 100, dept, altitude, manual };
}

const climate = mepCmd('MEPCLIMATE', 'CLIMAT', ['TEMPERATUREBASE'], 'Climat du projet : département et altitude → température extérieure de base ; ponts thermiques, relance, récupération de chaleur', async (ctx, app) => {
  const c = climateOf(app);
  const v = await app.ui.form({
    title: 'Climat du projet',
    intro: 'Températures de base usuelles (plaine) corrigées de l’altitude par zone : valeurs indicatives, la carte de l’annexe nationale fait foi. Saisissez une température pour imposer la vôtre.',
    fields: [
      { key: 'dept', label: 'Département', type: 'select', value: c.dept || '59', options: DEPARTMENTS.map((d) => ({ value: d.code, label: `${d.code} ${d.name} (${d.base} °C)` })) },
      { key: 'altitude', label: 'Altitude (m)', type: 'number', value: c.altitude, min: 0, max: 3000, step: 10 },
      { key: 'te', label: 'Température imposée (°C, vide = d’après le département)', type: 'text', value: c.manual ? String(c.te) : '' },
      { key: 'dUtb', label: 'Ponts thermiques ΔU (W/m².K)', type: 'number', value: c.dUtb, min: 0, max: 0.5, step: 0.01 },
      { key: 'fRH', label: 'Relance (W/m², 0 = sans)', type: 'number', value: c.fRH, min: 0, max: 50, step: 1 },
      { key: 'eta', label: 'Récupération de chaleur double flux (%)', type: 'number', value: Math.round(c.eta * 100), min: 0, max: 95, step: 5 },
    ],
    ok: 'Enregistrer',
  });
  if (!v) return;
  const props: Record<string, string> = { ...app.doc.props, METIERDEPT: String(v.dept), METIERALTITUDE: String(Math.max(0, Number(v.altitude) || 0)), METIERDUTB: String(Number(v.dUtb) || 0), METIERFRH: String(Number(v.fRH) || 0), METIERETA: String(Number(v.eta) || 0) };
  const te = String(v.te ?? '').trim();
  if (te && Number.isFinite(Number(te.replace(',', '.')))) props.METIERTE = te.replace(',', '.');
  else delete props.METIERTE;
  app.doc.setProps(props, 'Climat');
  const n = climateOf(app);
  ctx.print(`${department(n.dept)?.name ?? n.dept}, ${n.altitude} m : température extérieure de base ${n.te} °C${n.manual ? ' (imposée)' : ''}.`);
});

// ---------------------------------------------------------------------------------------------
// DEPERDITIONS
// ---------------------------------------------------------------------------------------------

/** Déperditions des pièces visibles (ou choisies). */
export function computeLosses(app: AppHost, only?: Set<string>) {
  const o = mepObjects(app);
  const ops = attachOpenings(o.walls, o.openings);
  const rooms = only ? o.rooms.filter((r) => only.has(r.handle)) : o.rooms;
  return { res: heatLoss(rooms, o.walls, ops, climateOf(app), toM(app)), objs: o, rooms };
}

const losses = mepCmd('MEPHEATLOSS', 'DEPERDITIONS', ['DEPERDITION', 'THERMIQUE', 'BILANTHERMIQUE'], 'Déperditions de base pièce par pièce (NF EN 12831) : transmission par les murs, baies, planchers et plafonds, renouvellement d’air, relance ; tableau, détail, CSV', async (ctx, app) => {
  const { res, objs } = computeLosses(app);
  if (!objs.rooms.length) throw new Error('Aucune pièce dans le dessin (commande LOCAL).');
  const c = climateOf(app);
  ctx.print(`Température extérieure de base ${c.te} °C${c.dept ? ` (${department(c.dept)?.name ?? c.dept}, ${c.altitude} m)` : ' (CLIMAT pour la régler)'} ; ponts thermiques ΔU ${fr(c.dUtb)}.`);
  for (const r of res) {
    ctx.print(`${r.number ? r.number + ' ' : ''}${r.name} (${r.tInt} °C, ${fr(r.area)} m²) : Φ = ${r.total} W (transmission ${r.phiT}, air ${r.phiV}${r.phiRH ? `, relance ${r.phiRH}` : ''})`);
    for (const n of r.notes) ctx.print(`  ⚠ ${n}`);
  }
  const s = lossSummary(res);
  ctx.print(`Total : ${s.total} W pour ${fr(s.area)} m², soit ${s.wPerM2} W/m².`);
  app.doc.transaction('Déperditions', () => {
    for (const r of res) {
      const room = objs.rooms.find((x) => x.handle === r.handle)!;
      updateRoomLabel(app, room, `Φ ${r.total} W`);
    }
  });
  const rows = [['N°', 'Pièce', 'θi (°C)', 'Aire (m²)', 'Volume (m³)', 'Φ transmission (W)', 'Φ air (W)', 'Φ relance (W)', 'Φ total (W)', 'W/m²']];
  for (const r of res) rows.push([r.number, r.name, fr(r.tInt, 1), fr(r.area), fr(r.volume, 1), String(r.phiT), String(r.phiV), String(r.phiRH), String(r.total), r.area > 0 ? String(Math.round(r.total / r.area)) : '']);
  rows.push(['', 'Total', '', fr(s.area), '', String(res.reduce((x, r) => x + r.phiT, 0)), String(res.reduce((x, r) => x + r.phiV, 0)), String(res.reduce((x, r) => x + r.phiRH, 0)), String(s.total), String(s.wPerM2)]);
  for (;;) {
    const k = await getKeyword(ctx, 'Sortie', [kw('Table', 'Tableau', 'T', 'Tableau dans le dessin ou CSV'), kw('Detail', 'Détail', 'D', 'Paroi par paroi'), kw('Exit', 'Quitter', 'Q')], 'Table');
    if (k === 'Detail') {
      const detail = [['Pièce', 'Élément', 'Aire (m²)', 'U (W/m².K)', 'Δθ (°C)', 'Φ (W)']];
      for (const r of res) for (const l of r.lines) detail.push([r.name, l.label, fr(l.area), fr(l.U), fr(l.dT, 1), String(Math.round(l.phi))]);
      for (const row of detail.slice(1)) ctx.print(`  ${row[0]} — ${row[1]} : ${row[2]} m² × ${row[3]} × ${row[4]} = ${row[5]} W`);
      await outputTable(ctx, app, makeTable(app, 'Déperditions par paroi', detail), 'deperditions-detail');
      return;
    }
    if (k === 'Table') return outputTable(ctx, app, makeTable(app, `Déperditions NF EN 12831 — θe ${c.te} °C`, rows), 'deperditions');
    return;
  }
});

// ---------------------------------------------------------------------------------------------
// PROPMETIER : données métier d'un objet
// ---------------------------------------------------------------------------------------------

/** Champs du formulaire des données métier d'un objet (palette Propriétés, PROPMETIER). */
export function mepFields(app: AppHost, e: Entity): FormField[] | null {
  const m = e.mep;
  if (!m) return null;
  if (m.kind === 'wall' && e.type === 'POLYLINE') {
    const g = wallGeometry(e.points);
    return [
      { key: 'thickness', label: 'Épaisseur (mm)', type: 'number', value: g ? toMm(app, g.thickness) : 0, min: 10, step: 10 },
      { key: 'height', label: 'Hauteur (mm)', type: 'number', value: toMm(app, m.height), min: 100, step: 50 },
      { key: 'side', label: 'Paroi', type: 'select', value: m.side, options: (Object.keys(SIDE_LABELS) as WallSide[]).map((k) => ({ value: k, label: SIDE_LABELS[k] })) },
      { key: 'compo', label: 'Composition', type: 'text', value: m.compo ?? '' },
      { key: 'U', label: 'U (W/m².K)', type: 'number', value: m.U, min: 0.05, step: 0.01 },
      { key: 'bLnc', label: 'b vers local non chauffé', type: 'number', value: m.bLnc ?? 0.5, min: 0, max: 1, step: 0.05 },
    ];
  }
  if (m.kind === 'opening')
    return [
      { key: 'height', label: 'Hauteur (mm)', type: 'number', value: toMm(app, m.height), min: 100, step: 10 },
      { key: 'sill', label: 'Allège (mm)', type: 'number', value: toMm(app, m.sill), min: 0, step: 10 },
      { key: 'U', label: 'U (W/m².K)', type: 'number', value: m.U, min: 0.3, step: 0.1 },
    ];
  if (m.kind === 'room') return roomFields(app, m);
  if (m.kind === 'pipe') {
    const series = PIPE_SERIES[m.material];
    return [
      { key: 'network', label: 'Réseau', type: 'select', value: m.network, options: Object.entries(NETWORKS).map(([k, n]) => ({ value: k, label: n.label })) },
      { key: 'material', label: 'Matériau', type: 'select', value: m.material, options: Object.entries(PIPE_SERIES).map(([k, s]) => ({ value: k, label: s.label })) },
      { key: 'size', label: 'Diamètre ext. × épaisseur (mm)', type: 'select', value: sizeLabel(m.de, m.ep), options: (series?.sizes ?? [[m.de, m.ep]]).map(([d, t]) => ({ value: sizeLabel(d, t), label: sizeLabel(d, t) })) },
      { key: 'slope', label: 'Pente (%)', type: 'number', value: m.slope, min: 0, max: 20, step: 0.5 },
      { key: 'flow', label: 'Débit de calcul (l/h)', type: 'number', value: m.flow ?? 0, min: 0, step: 10 },
      { key: 'length', label: 'Longueur (m), lecture seule', type: 'text', value: fr(pathLength(e.type === 'POLYLINE' ? e.points : []) * toM(app)) },
    ];
  }
  if (m.kind === 'duct')
    return [
      { key: 'network', label: 'Réseau', type: 'select', value: m.network, options: DUCT_NETWORK_IDS.map((n) => ({ value: n, label: DUCT_NETWORKS[n].label })) },
      { key: 'shape', label: 'Section', type: 'select', value: m.shape, options: [{ value: 'round', label: 'Ronde' }, { value: 'rect', label: 'Rectangulaire' }] },
      { key: 'w', label: m.shape === 'round' ? 'Diamètre (mm)' : 'Largeur (mm)', type: 'number', value: m.w, min: 50, step: m.shape === 'round' ? 5 : 50 },
      ...(m.shape === 'rect' ? [{ key: 'h', label: 'Hauteur (mm)', type: 'number' as const, value: m.h, min: 50, step: 50 }] : []),
      { key: 'flow', label: 'Débit d’air (m³/h)', type: 'number', value: m.flow ?? 0, min: 0, step: 5 },
      { key: 'length', label: 'Longueur (m), lecture seule', type: 'text', value: fr(pathLength(e.type === 'POLYLINE' ? e.points : []) * toM(app)) },
    ];
  if (m.kind === 'tray' && e.type === 'POLYLINE') {
    const ax = trayAxis(e.points, e.bulges);
    const w = ax ? toMm(app, ax.width) : 0, h = toMm(app, m.height);
    const fam = m.family ? TRAY_FAMILIES[m.family] : null;
    const cat = !!m.family && isCatalogFormat(m.family, w, h);
    return [
      { key: 'family', label: 'Famille', type: 'select', value: m.family ?? 'none', options: [...TRAY_FAMILY_IDS.map((f) => ({ value: f, label: TRAY_FAMILIES[f].label })), { value: 'none', label: 'Générique' }] },
      ...(fam ? [{ key: 'format', label: 'Format du catalogue', type: 'select' as const, value: cat ? `${w}x${h}` : 'custom', options: [...fam.formats.map((f) => ({ value: `${f.w}x${f.h}`, label: `${f.w} × ${f.h} mm` })), { value: 'custom', label: 'Sur mesure (cases ci-dessous)' }] }] : []),
      { key: 'width', label: 'Largeur (mm)', type: 'number', value: w, min: 10, step: 10 },
      { key: 'height', label: 'Hauteur d’aile (mm)', type: 'number', value: h, min: 10, step: 5 },
      { key: 'radius', label: 'Rayon intérieur des coudes (mm)', type: 'number', value: toMm(app, m.radius ?? ax?.rInt ?? 0), min: 0, step: 10 },
      { key: 'length', label: 'Longueur développée (m), lecture seule', type: 'text', value: ax ? fr(planPathLength(ax.path) * toM(app)) : '' },
    ];
  }
  if (m.kind === 'device')
    return [
      { key: 'device', label: 'Appareil', type: 'select', value: m.device, options: DEVICE_TYPES.map((d) => ({ value: d, label: DEVICES[d].label })) },
      { key: 'circuit', label: 'Circuit', type: 'text', value: m.circuit },
      { key: 'power', label: 'Puissance (W)', type: 'number', value: m.power, min: 0, step: 50 },
      { key: 'use', label: 'Usage (LL, LV, Four…)', type: 'text', value: m.use ?? '' },
    ];
  return null;
}

/** Applique les valeurs du formulaire (géométrie redessinée si l'épaisseur, la largeur ou la pente change). */
export function applyMepFields(app: AppHost, e: Entity, v: Record<string, unknown>): void {
  const m = e.mep;
  if (m?.kind === 'device' && (e.type === 'POLYLINE' || e.type === 'UNDERLAY')) {
    const use = String(v.use ?? '').trim();
    const next = { ...m, device: v.device as typeof m.device, circuit: String(v.circuit ?? '').trim().toUpperCase(), power: Math.max(0, Number(v.power) || 0), ...(use ? { use } : {}) };
    if (!use) delete next.use;
    app.doc.transaction('Propriétés métier', () => {
      app.doc.replaceEntity(e.handle, { mep: next } as Partial<NewEntity>);
      updateDeviceLabel(app, app.doc.get(e.handle) as Poly | Insert);
    });
    return;
  }
  if (!m || e.type !== 'POLYLINE') return;
  app.doc.transaction('Propriétés métier', () => {
    if (m.kind === 'wall') {
      const info: WallInfo = { ...m, height: fromMm(app, Number(v.height) || toMm(app, m.height)), side: v.side as WallSide, U: Math.max(0.05, Number(v.U) || m.U), bLnc: Math.max(0, Math.min(1, Number(v.bLnc))) };
      const compo = String(v.compo ?? '').trim();
      if (compo) info.compo = compo;
      else delete info.compo;
      const g = wallGeometry(e.points);
      const t = fromMm(app, Number(v.thickness) || 0);
      app.doc.replaceEntity(e.handle, { mep: info, ...(g && t > 0 && Math.abs(t - g.thickness) > 1e-9 ? { points: wallOutline({ ...g, thickness: t }) } : {}) } as Partial<NewEntity>);
      if (g && t > 0 && Math.abs(t - g.thickness) > 1e-9) refreshWallJoins(app, [e.handle]);
    } else if (m.kind === 'opening') {
      app.doc.replaceEntity(e.handle, { mep: { ...m, height: fromMm(app, Number(v.height) || toMm(app, m.height)), sill: fromMm(app, Number(v.sill) || 0), U: Math.max(0.3, Number(v.U) || m.U) } } as Partial<NewEntity>);
    } else if (m.kind === 'room') {
      const info = readRoom(app, m, v);
      app.doc.replaceEntity(e.handle, { mep: info } as Partial<NewEntity>);
      updateRoomLabel(app, { handle: e.handle, points: e.points, info });
    } else if (m.kind === 'pipe') {
      const [de, ep] = String(v.size).replace(/,/g, '.').split('×').map(Number);
      const material = String(v.material);
      const sizes = PIPE_SERIES[material]?.sizes ?? [];
      const fit = de && sizes.some(([d, t]) => d === de && t === ep) ? [de, ep!] : (sizes.find(([d]) => d >= m.de) ?? sizes[sizes.length - 1] ?? [m.de, m.ep]);
      const network = v.network as typeof m.network;
      const slope = Math.max(0, Number(v.slope) || 0);
      const flow = Math.max(0, Number(v.flow) || 0);
      const info: PipeInfo = { ...m, network, material, de: fit[0]!, ep: fit[1]!, slope, flow };
      if (!flow) delete info.flow;
      const pts = slope !== m.slope ? applySlope(e.points, slope) : e.points;
      app.doc.replaceEntity(e.handle, { mep: info, points: pts, ...(network !== m.network ? { layer: app.doc.addLayer(`Plomberie-${network}`, NETWORKS[network].color) } : {}) } as Partial<NewEntity>);
    } else if (m.kind === 'duct') {
      const shape = v.shape === 'rect' ? 'rect' : 'round';
      const w = Math.max(20, Number(v.w) || m.w);
      const h = shape === 'round' ? w : Math.max(20, Number(v.h ?? m.h) || m.h);
      const flow = Math.max(0, Number(v.flow) || 0);
      const network = (v.network ?? m.network) as typeof m.network;
      const info = { ...m, network, shape, w, h, flow } as typeof m;
      if (!flow) delete info.flow;
      app.doc.replaceEntity(e.handle, { mep: info, ...(network !== m.network ? { layer: app.doc.addLayer(ductLayer(network), DUCT_NETWORKS[network].color) } : {}) } as Partial<NewEntity>);
    } else if (m.kind === 'tray') {
      const ax = trayAxis(e.points, e.bulges);
      const family = TRAY_FAMILY_IDS.includes(v.family as TrayFamily) ? (v.family as TrayFamily) : undefined;
      let wMm = Number(v.width) || (ax ? toMm(app, ax.width) : 0);
      let hMm = Number(v.height) || toMm(app, m.height);
      const fmt = typeof v.format === 'string' && v.format !== 'custom' ? v.format.split('x').map(Number) : null;
      const before = ax ? `${toMm(app, ax.width)}x${toMm(app, m.height)}` : '';
      // format choisi dans la liste, sauf si les cases sur mesure ont été changées
      if (family && family === m.family && fmt && fmt[0] && fmt[1] && `${wMm}x${hMm}` === before) (wMm = fmt[0]), (hMm = fmt[1]);
      else if (family && family !== m.family && !isCatalogFormat(family, wMm, hMm)) ({ w: wMm, h: hMm } = nearestFormat(family, wMm, hMm));
      const radius = fromMm(app, Math.max(0, Number(v.radius) || 0));
      const info: TrayInfo = { ...m, height: fromMm(app, hMm), radius };
      if (family) info.family = family;
      else delete info.family;
      const o = ax && wMm > 0 ? trayOutline(ax.corners, fromMm(app, wMm), radius) : null;
      app.doc.replaceEntity(e.handle, { mep: info, ...(o ? { points: o.points, bulges: o.bulges } : {}) } as Partial<NewEntity>);
    }
  });
}

export const MEP_TITLES: Record<MepInfo['kind'], string> = { wall: 'Mur', opening: 'Ouverture', room: 'Pièce', label: 'Étiquette', pipe: 'Tuyau', duct: 'Gaine de ventilation', tray: 'Chemin de câbles', device: 'Appareil électrique', equipment: 'Équipement (implantation)', model3d: 'Volume de la maquette' };

/** Ouvre le formulaire des données métier d'un objet ; vrai si modifié. */
export async function editMep(app: AppHost, e: Entity): Promise<boolean> {
  const fields = mepFields(app, e);
  if (!fields) return false;
  const title = e.mep?.kind === 'opening' ? OPENING_LABELS[e.mep.type] : MEP_TITLES[e.mep!.kind];
  const v = await app.ui.form({ title: `${title} — données métier`, fields, ok: 'Appliquer' });
  if (!v) return false;
  applyMepFields(app, e, v);
  return true;
}

const props = mepCmd('MEPPROPS', 'PROPMETIER', ['PROPRIETESMETIER', 'DONNEESMETIER'], 'Modifie les données métier d’un objet : épaisseur et U d’un mur, consigne d’une pièce, diamètre et pente d’un tuyau, circuit d’un appareil…', async (ctx, app) => {
  const pre = app.takePreselection((h) => !!mepFields(app, app.doc.get(h)!));
  let e = pre.length ? app.doc.get(pre[0]!) : undefined;
  if (!e) {
    const r = await pickEntity(ctx, 'Choisissez un objet métier', { filter: (x) => !!mepFields(app, x) });
    if (!r || typeof r !== 'object') throw new CommandCancelled();
    e = app.doc.get(r.handle);
  }
  if (e && (await editMep(app, e))) ctx.print('Données métier mises à jour.');
});

// ---------------------------------------------------------------------------------------------
// METRE
// ---------------------------------------------------------------------------------------------

/** Lignes du métré : catégorie, désignation, quantité, unité. */
export function takeoff(app: AppHost): string[][] {
  const o = mepObjects(app);
  const k = toM(app);
  const rows: string[][] = [['Lot', 'Désignation', 'Quantité', 'Unité']];
  const add = (map: Map<string, number>, key: string, q: number) => map.set(key, (map.get(key) ?? 0) + q);
  const ops = attachOpenings(o.walls, o.openings);
  const wallLen = new Map<string, number>(), wallArea = new Map<string, number>();
  for (const w of o.walls) {
    const L = frame(w.geom.a, w.geom.b).L * k;
    const key = `Mur ${SIDE_LABELS[w.info.side].toLowerCase()} — ${w.info.compo ?? `U ${fr(w.info.U)}`} — ép. ${toMm(app, w.geom.thickness)} mm`;
    const aOpen = ops.filter((x) => x.wall === w.handle).reduce((s, x) => s + x.width * Math.min(x.info.height, w.info.height) * k * k, 0);
    add(wallLen, key, L);
    add(wallArea, key, L * w.info.height * k - aOpen);
  }
  for (const [key, L] of wallLen) rows.push(['Bâtiment', `${key} (longueur)`, fr(L), 'm'], ['Bâtiment', `${key} (surface nette)`, fr(wallArea.get(key)!), 'm²']);
  const opn = new Map<string, number>();
  for (const x of ops) add(opn, `${OPENING_LABELS[x.info.type]} ${Math.round(toMm(app, x.width))} × ${Math.round(toMm(app, x.info.height))}`, 1);
  for (const [key, n] of opn) rows.push(['Menuiseries', key, String(n), 'u']);
  for (const r of o.rooms) rows.push(['Pièces', `${r.info.number ? r.info.number + ' ' : ''}${r.info.name}`, fr(Math.abs(signedArea(r.points)) * k * k), 'm²']);
  const pipeLen = new Map<string, number>();
  for (const p of o.pipes) add(pipeLen, `${NETWORKS[p.info.network].label} — ${PIPE_SERIES[p.info.material]?.label ?? p.info.material} ${sizeLabel(p.info.de, p.info.ep)}`, pathLength(p.points) * k);
  for (const [key, L] of [...pipeLen].sort()) rows.push(['Plomberie, chauffage', key, fr(L), 'm']);
  const tol = Math.max(fromMm(app, 5), 1e-6);
  for (const [key, n] of [...countFittings(detectFittings(o.pipes, tol))].sort()) rows.push(['Raccords', key, String(n), 'u']);
  const ductLen = new Map<string, number>();
  for (const d of o.ducts) add(ductLen, `Gaine ${DUCT_NETWORKS[d.info.network].label.toLowerCase()} ${d.info.shape === 'round' ? 'ronde' : 'rectangulaire'} ${sectionLabel(d.info)}`, pathLength(d.points) * k);
  for (const [key, L] of [...ductLen].sort()) rows.push(['Ventilation', key, fr(L), 'm']);
  for (const [key, n] of [...countDuctFittings(detectDuctFittings(o.ducts, tol))].sort()) rows.push(['Ventilation', `Raccord ${key}`, String(n), 'u']);
  const trayLen = new Map<string, number>();
  const trayPieces = new Map<string, number>();
  const runs = trayRuns(app, o.trays);
  let joints = 0;
  for (const t of runs) {
    const label = trayLabel(t.family, t.wMm, t.hMm);
    add(trayLen, label, planPathLength(t.axis.path) * k);
    const n = trayLengths(t.family, t.axis, k * 1000);
    add(trayPieces, `${label} — éléments de ${(t.family ? TRAY_FAMILIES[t.family].length : 3000) / 1000} m`, n.pieces);
    joints += n.joints;
  }
  for (const [key, L] of [...trayLen].sort()) rows.push(['Électricité', key, fr(L), 'm']);
  for (const [key, n] of [...trayPieces].sort()) rows.push(['Électricité', key, String(n), 'u']);
  const tf = countTrayFittings(detectTrayFittings(runs, tol));
  if (joints) tf.set('Éclisse de jonction (entre éléments)', joints);
  for (const [key, n] of [...tf].sort()) rows.push(['Électricité', key, String(n), 'u']);
  const dev = new Map<string, number>();
  for (const d of o.devices) add(dev, DEVICES[d.info.device].label + (d.info.use ? ` (${d.info.use})` : ''), 1);
  for (const [key, n] of [...dev].sort()) rows.push(['Électricité', key, String(n), 'u']);
  return rows;
}

const metre = mepCmd('MEPTAKEOFF', 'METRES', ['QUANTITATIF'], 'Métré des objets métier : murs (longueurs, surfaces nettes), menuiseries, pièces, tuyaux par réseau et diamètre, raccords, chemins de câbles, appareils ; tableau ou CSV', async (ctx, app) => {
  const rows = takeoff(app);
  if (rows.length < 2) throw new Error('Aucun objet métier dans le dessin.');
  for (const r of rows.slice(1)) ctx.print(`${r[0]} — ${r[1]} : ${r[2]} ${r[3]}`);
  await outputTable(ctx, app, makeTable(app, 'Métré', rows), 'metre');
});

export const mepBuildingCommands = [wall, door, windowCmd, frenchWindow, paroi, room, climate, losses, props, metre];

