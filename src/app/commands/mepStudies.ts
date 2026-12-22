/**
 * Module métier — études et livrables :
 *   EMETTEURS       radiateurs ou plancher chauffant choisis d'après les déperditions ;
 *   CONFLITS        conflits entre réseaux, murs et structure, réservations aux traversées ;
 *   DQE             devis quantitatif estimatif à partir du métré, prix unitaires, classeur .xlsx ;
 *   SCHEMAPRINCIPE  schéma de principe du chauffage ou de la ventilation dessiné dans le plan ;
 *   NOTECALCUL      note de calcul PDF (hypothèses, déperditions, émetteurs, réseaux, électricité,
 *                   conflits, métré, schémas).
 */
import type { CommandContext, Vec3 } from '../../core/commands';
import type { NewEntity } from '../../core/document/Document';
import { signedArea, wallGeometry } from '../../core/mep/building';
import { planStations, trayLabel } from '../../core/mep/trays';
import { department } from '../../core/mep/climate';
import { CLASH_LABELS, detectClashes, type Clash, type ClashObstacle, type ClashRun, type ClashWall } from '../../core/mep/clash';
import { buildDqe, dqeRows, dqeSheet, takeoffSheet } from '../../core/mep/dqe';
import { heatingDiagram, ventilationDiagram, EXTRACT_FLOWS, type AirTerminal, type Diagram, type HeatingBranch } from '../../core/mep/diagrams';
import { ductRadius, sectionLabel } from '../../core/mep/ducts';
import { chooseFloor, chooseRadiator, RADIATOR_HEIGHTS, RADIATOR_TYPES, regimeOf, REGIMES, type RadiatorType } from '../../core/mep/emitters';
import { lossSummary, type RoomLoss } from '../../core/mep/heatloss';
import { sizeLabel } from '../../core/mep/pipes';
import type { RoomInfo } from '../../core/mep/types';
import { CIRCUIT_LABELS } from '../../core/mep/elec';
import type { PdfItem } from '../../io/pdf';
import { reportPdf, type ReportBlock } from '../../io/pdfReport';
import { baseName, saveFile } from '../../io/fileAccess';
import { writeXlsx } from '../../io/xlsx';
import type { AppHost } from '../AppHost';
import { getKeyword, getPointOrKeyword, kw } from './helpers';
import { climateOf, computeLosses, makeTable, outputTable, takeoff } from './mep';
import { sizingRows, sizingStudy } from './mepDucts';
import { electricalStudy } from './mepElec';
import { fromMm, labelHeight, layer, LAYERS, mepCmd, mepObjects, toM, trayRuns, updateRoomLabel } from './mepCommon';

const fr = (x: number, d = 2) => (Math.round(x * 10 ** d) / 10 ** d).toString().replace('.', ',');
const lsGet = <T,>(key: string, d: T): T => {
  try {
    const s = localStorage.getItem(key);
    return s ? (JSON.parse(s) as T) : d;
  } catch {
    return d;
  }
};
const lsSet = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* stockage indisponible */
  }
};

// ---------------------------------------------------------------------------------------------
// EMETTEURS
// ---------------------------------------------------------------------------------------------

export interface EmitterOptions {
  mode: 'radiator' | 'floor';
  regime: string;
  type: RadiatorType;
  height: number;
  /** Marge de puissance (%). */
  margin: number;
  /** Distance au collecteur (m). */
  distance: number;
}

export const emitterSet: EmitterOptions = { mode: 'radiator', regime: '70/55', type: '22', height: 600, margin: 10, distance: 5 };

export interface EmitterLine {
  handle: string;
  room: string;
  tInt: number;
  need: number;
  text: string;
  power: number;
  flow: number;
  ok: boolean;
  note: string;
  floor: boolean;
}

/** Émetteurs de toutes les pièces chauffées (déperditions > 0). */
export function emitterStudy(app: AppHost, o: EmitterOptions = emitterSet): { lines: EmitterLine[]; losses: RoomLoss[] } {
  const { res, rooms } = computeLosses(app);
  const regime = regimeOf(o.regime);
  const lines: EmitterLine[] = [];
  for (const r of res) {
    if (r.total <= 0) continue;
    const room = rooms.find((x) => x.handle === r.handle)!;
    const need = r.total * (1 + o.margin / 100);
    const name = `${r.number ? r.number + ' ' : ''}${r.name}`;
    if (o.mode === 'floor') {
      const f = chooseFloor(need, r.area, r.tInt, regime, { distance: o.distance, wet: room.info.usage === 'sdb' });
      lines.push({ handle: r.handle, room: name, tInt: r.tInt, need: Math.round(need), text: `Plancher chauffant pas ${f.pitch} mm, ${fr(f.tube, 0)} m de tube, ${f.loops} boucle(s)`, power: Math.round(Math.min(need, f.area * 8.92 * (f.tMax - r.tInt) ** 1.1)), flow: Math.round(f.flow), ok: f.ok, note: f.why ?? `${fr(f.q, 0)} W/m², surface ${fr(f.tSurface, 1)} °C`, floor: true });
    } else {
      const c = chooseRadiator(need, r.tInt, regime, o.type, o.height);
      lines.push({ handle: r.handle, room: name, tInt: r.tInt, need: Math.round(need), text: `${c.count > 1 ? `${c.count} × ` : ''}Radiateur T${c.type} ${c.height} × ${c.length}`, power: c.power, flow: c.flow, ok: c.ok, note: c.ok ? `couvre ${Math.round(need)} W` : 'puissance insuffisante : régime plus chaud ou plancher', floor: false });
    }
  }
  return { lines, losses: res };
}

export function emitterRows(lines: EmitterLine[]): string[][] {
  const rows = [['Pièce', 'θi (°C)', 'Besoin (W)', 'Émetteur', 'Puissance (W)', 'Débit (l/h)', 'Avis']];
  for (const l of lines) rows.push([l.room, fr(l.tInt, 1), String(l.need), l.text, String(l.power), String(l.flow), `${l.ok ? 'OK' : 'À revoir'} — ${l.note}`]);
  rows.push(['Total', '', String(lines.reduce((s, l) => s + l.need, 0)), '', String(lines.reduce((s, l) => s + l.power, 0)), String(lines.reduce((s, l) => s + l.flow, 0)), '']);
  return rows;
}

const emitters = mepCmd('MEPEMITTERS', 'EMETTEURS', ['RADIATEURS', 'PLANCHERCHAUFFANT', 'EMETTEUR'], 'Choix des émetteurs d’après les déperditions : radiateurs à panneaux (type, hauteur, longueur) ou plancher chauffant (pas, longueur de tube, boucles), régime d’eau, débits ; étiquettes des pièces, tableau ou CSV', async (ctx, app) => {
  if (!mepObjects(app).rooms.length) throw new Error('Aucune pièce dans le dessin (commande LOCAL, puis DEPERDITIONS).');
  const v = await app.ui.form({
    title: 'Émetteurs de chauffage',
    intro: 'Les besoins viennent des déperditions de chaque pièce (DEPERDITIONS), majorées de la marge. Puissances des radiateurs : valeurs moyennes de catalogue, à vérifier sur le modèle retenu.',
    fields: [
      { key: 'mode', label: 'Émetteurs', type: 'select', value: emitterSet.mode, options: [{ value: 'radiator', label: 'Radiateurs à panneaux' }, { value: 'floor', label: 'Plancher chauffant à eau' }] },
      { key: 'regime', label: 'Régime d’eau', type: 'select', value: emitterSet.regime, options: REGIMES.map((r) => ({ value: r.key, label: r.label })) },
      { key: 'type', label: 'Type de radiateur', type: 'select', value: emitterSet.type, options: RADIATOR_TYPES.map((t) => ({ value: t, label: `Type ${t}` })) },
      { key: 'height', label: 'Hauteur de radiateur (mm)', type: 'select', value: String(emitterSet.height), options: RADIATOR_HEIGHTS.map((h) => ({ value: String(h), label: `${h} mm` })) },
      { key: 'margin', label: 'Marge de puissance (%)', type: 'number', value: emitterSet.margin, min: 0, max: 50, step: 5 },
      { key: 'distance', label: 'Plancher : distance au collecteur (m)', type: 'number', value: emitterSet.distance, min: 0, step: 1 },
    ],
    ok: 'Calculer',
  });
  if (!v) return;
  Object.assign(emitterSet, { mode: v.mode === 'floor' ? 'floor' : 'radiator', regime: String(v.regime), type: String(v.type) as RadiatorType, height: Number(v.height) || 600, margin: Math.max(0, Number(v.margin) || 0), distance: Math.max(0, Number(v.distance) || 0) });
  const { lines } = emitterStudy(app);
  if (!lines.length) throw new Error('Aucune pièce chauffée (déperditions nulles).');
  for (const l of lines) ctx.print(`${l.room} : ${l.need} W → ${l.text} (${l.power} W, ${l.flow} l/h)${l.ok ? '' : ` — ⚠ ${l.note}`}`);
  ctx.print(`Total installé ${lines.reduce((s, l) => s + l.power, 0)} W, débit ${lines.reduce((s, l) => s + l.flow, 0)} l/h (régime ${emitterSet.regime}).`);
  const objs = mepObjects(app);
  app.doc.transaction('Émetteurs', () => {
    for (const l of lines) {
      const room = objs.rooms.find((r) => r.handle === l.handle);
      if (!room) continue;
      const info: RoomInfo = { ...room.info, emitter: { kind: l.floor ? 'floor' : 'radiator', text: l.text, power: l.power, flow: l.flow } };
      app.doc.replaceEntity(l.handle, { mep: info } as Partial<NewEntity>);
      updateRoomLabel(app, { handle: l.handle, points: room.points, info }, l.text);
    }
  });
  await outputTable(ctx, app, makeTable(app, `Émetteurs — régime ${emitterSet.regime}`, emitterRows(lines)), 'emetteurs');
});

// ---------------------------------------------------------------------------------------------
// CONFLITS
// ---------------------------------------------------------------------------------------------

const STRUCTURE = /poutre|poteau|beam|column|linteau/i;

/** Conflits du dessin (écart minimal en mm). */
export function clashStudy(app: AppHost, clearanceMm = 20): Clash[] {
  const o = mepObjects(app);
  const runs: ClashRun[] = [];
  for (const p of o.pipes) runs.push({ handle: p.handle, label: `Tuyau ${p.info.network} ${sizeLabel(p.info.de, p.info.ep)}`, points: p.points, r: fromMm(app, p.info.de / 2) });
  for (const d of o.ducts) runs.push({ handle: d.handle, label: `Gaine ${d.info.network} ${sectionLabel(d.info)}`, points: d.points, r: fromMm(app, ductRadius(d.info)) });
  for (const t of trayRuns(app, o.trays)) {
    // axe au milieu de la hauteur d'aile, arcs des coudes découpés
    const pts = planStations(t.axis.path).map((s) => ({ ...s.p, z: s.p.z + t.height / 2 }));
    runs.push({ handle: t.handle, label: trayLabel(t.family, t.wMm, t.hMm), points: pts, r: Math.hypot(t.axis.width, t.height) / 2 });
  }
  const walls: ClashWall[] = [];
  for (const w of o.walls) {
    const g = wallGeometry(w.e.points);
    if (!g) continue;
    walls.push({ handle: w.handle, outline: w.e.points, z0: g.a.z, z1: g.a.z + w.info.height, thickness: g.thickness });
  }
  const obstacles: ClashObstacle[] = [];
  for (const e of app.visible()) {
    if (e.type !== '3DSOLID' || e.mep) continue;
    const cls = e.bim?.cls ?? '';
    if (!/IfcBeam|IfcColumn|IfcMember/i.test(cls) && !STRUCTURE.test(e.name) && !STRUCTURE.test(e.layer)) continue;
    obstacles.push({ handle: e.handle, label: e.name || 'Structure', min: e.display.bbox.min, max: e.display.bbox.max });
  }
  return detectClashes(runs, walls, obstacles, fromMm(app, clearanceMm));
}

export function clashRows(app: AppHost, list: Clash[]): string[][] {
  const rows = [['N°', 'Type', 'Description', 'X', 'Y', 'Z', 'Réservation (mm)']];
  list.forEach((c, i) => rows.push([String(i + 1), CLASH_LABELS[c.kind], c.text, fr(c.at.x, 0), fr(c.at.y, 0), fr(c.at.z, 0), c.size ? String(Math.ceil((c.size / fromMm(app, 1)) / 10) * 10) : '']));
  return rows;
}

let clashClearance = 20;

const clashes = mepCmd('MEPCLASH', 'CONFLITS', ['DETECTIONCONFLITS', 'COLLISIONS', 'SYNTHESE'], 'Détection des conflits : réseaux trop proches entre eux, réseau dans un mur, contre une poutre ou un poteau (solides nommés poutre/poteau ou classés IFC) ; traversées de murs = réservations à prévoir ; repérage et tableau', async (ctx, app) => {
  const o = mepObjects(app);
  if (!o.pipes.length && !o.ducts.length && !o.trays.length) throw new Error('Aucun réseau dans le dessin (TUYAU, GAINE, CHEMINCABLE).');
  const v = await app.ui.form({
    title: 'Détection des conflits',
    intro: 'Les réseaux sont comparés en 3D (axe et encombrement). Poutres et poteaux : solides dont le nom ou le calque contient « poutre » ou « poteau », ou classés poutre / poteau (IFC).',
    fields: [
      { key: 'clearance', label: 'Écart minimal entre réseaux (mm)', type: 'number', value: clashClearance, min: 0, step: 5 },
      { key: 'reservations', label: 'Repérer aussi les réservations (traversées de murs)', type: 'checkbox', value: true },
    ],
    ok: 'Rechercher',
  });
  if (!v) return;
  clashClearance = Math.max(0, Number(v.clearance) || 0);
  const all = clashStudy(app, clashClearance);
  const list = v.reservations === true ? all : all.filter((c) => c.kind !== 'traversee');
  const bad = list.filter((c) => c.kind !== 'traversee').length, res = list.length - bad;
  for (const c of list) ctx.print(`${c.kind === 'traversee' ? '◻' : '⚠'} ${c.text}`);
  ctx.print(bad ? `${bad} conflit(s)${res ? `, ${res} réservation(s)` : ''}.` : `Aucun conflit${res ? ` ; ${res} réservation(s) à prévoir` : ''}.`);
  app.doc.transaction('Conflits', () => {
    for (const e of app.doc.all()) if (e.mep?.kind === 'label' && (e.mep.of === 'conflits' || e.mep.of === 'reservations')) app.doc.removeEntity(e.handle);
    const lc = layer(app, LAYERS.clashes), lr = layer(app, LAYERS.reservations);
    const h = labelHeight(app) * 0.8;
    list.forEach((c, i) => {
      const res = c.kind === 'traversee';
      const r = res ? Math.max(c.size! / 2, h) : h * 1.6;
      const of = res ? 'reservations' : 'conflits';
      app.addEntity({ type: 'CIRCLE', center: c.at, radius: r, layer: res ? lr : lc, mep: { kind: 'label', of } });
      app.addEntity({ type: 'TEXT', position: { x: c.at.x + r * 1.1, y: c.at.y + r * 1.1, z: c.at.z }, height: h, text: res ? `Résa Ø${Math.ceil(c.size! / fromMm(app, 1) / 10) * 10}` : `C${i + 1}`, rotation: 0, layer: res ? lr : lc, mep: { kind: 'label', of } });
    });
  });
  if (list.length) await outputTable(ctx, app, makeTable(app, 'Conflits et réservations', clashRows(app, list)), 'conflits');
});

// ---------------------------------------------------------------------------------------------
// DQE
// ---------------------------------------------------------------------------------------------

const PRICES_KEY = 'xylform.dqe.prix';
const VAT_KEY = 'xylform.dqe.tva';

/** Bordereau de prix unitaires HT (désignation → prix), gardé sur ce poste. */
export const readPrices = (): Record<string, number> => lsGet<Record<string, number>>(PRICES_KEY, {});
export const writePrices = (p: Record<string, number>) => lsSet(PRICES_KEY, p);

async function editPrices(app: AppHost, rows: string[][]): Promise<boolean> {
  const prices = readPrices();
  const items = rows.slice(1);
  const v = await app.ui.form({
    title: 'Prix unitaires HT (€)',
    intro: 'Les prix sont gardés sur cet ordinateur et repris pour tous les dessins (même désignation = même prix). 0 = à chiffrer ; le classeur .xlsx permet aussi de les saisir.',
    fields: items.map((r, i) => ({ key: `p${i}`, label: `${r[1]} (${r[3]})`, type: 'number' as const, value: prices[r[1]!] ?? 0, min: 0, step: 1 })),
    ok: 'Enregistrer',
  });
  if (!v) return false;
  items.forEach((r, i) => {
    const p = Math.max(0, Number(v[`p${i}`]) || 0);
    if (p) prices[r[1]!] = p;
    else delete prices[r[1]!];
  });
  writePrices(prices);
  return true;
}

const dqe = mepCmd('MEPDQE', 'DQE', ['DEVIS', 'DEVISQUANTITATIF', 'ESTIMATION_TRAVAUX'], 'Devis quantitatif estimatif à partir du métré : lots numérotés, prix unitaires (gardés sur ce poste), sous-totaux, TVA, TTC ; classeur .xlsx à formules, CSV ou tableau dans le dessin', async (ctx, app) => {
  const rows = takeoff(app);
  if (rows.length < 2) throw new Error('Aucun objet métier dans le dessin : rien à chiffrer.');
  let vat = lsGet<number>(VAT_KEY, 20);
  for (;;) {
    const d = buildDqe(rows, readPrices(), vat / 100);
    const missing = d.lots.reduce((s, l) => s + l.lines.filter((x) => !x.price).length, 0);
    ctx.print(`DQE : ${d.lots.length} lot(s), ${d.lots.reduce((s, l) => s + l.lines.length, 0)} ligne(s), total HT ${fr(d.totalHT)} €, TTC ${fr(d.totalTTC)} €${missing ? ` — ${missing} prix à saisir` : ''}.`);
    const k = await getKeyword(ctx, 'Sortie', [kw('Xlsx', 'Xlsx', 'X', 'Classeur tableur à formules'), kw('Prices', 'Prix', 'P', 'Saisir les prix unitaires'), kw('Vat', 'Tva', 'TV', 'Taux de TVA'), kw('Csv', 'Csv', 'CSV'), kw('Table', 'Tableau', 'T', 'Tableau dans le dessin'), kw('Exit', 'Quitter', 'Q')], missing === d.lots.reduce((s, l) => s + l.lines.length, 0) ? 'Prices' : 'Xlsx');
    if (k === 'Prices') {
      await editPrices(app, rows);
      continue;
    }
    if (k === 'Vat') {
      const v = await app.ui.form({ title: 'TVA', fields: [{ key: 'vat', label: 'Taux de TVA (%)', type: 'select', value: String(vat), options: ['0', '5.5', '10', '20'].map((x) => ({ value: x, label: `${x.replace('.', ',')} %` })) }], ok: 'Appliquer' });
      if (v) lsSet(VAT_KEY, (vat = Number(v.vat) || 0));
      continue;
    }
    const title = `DQE — ${app.doc.props.PROJET || baseName(app.doc.fileName)}`;
    if (k === 'Xlsx') {
      const bytes = writeXlsx([dqeSheet(d, title), takeoffSheet(rows)], title);
      const f = await saveFile(bytes, { name: `${baseName(app.doc.fileName)}-dqe.xlsx`, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', description: 'Classeur tableur', extensions: ['.xlsx'] });
      if (f) ctx.print(`Enregistré : ${f.name} (formules : saisissez les prix dans le tableur, les totaux suivent).`);
      return;
    }
    if (k === 'Csv' || k === 'Table') return outputTable(ctx, app, makeTable(app, title, dqeRows(d)), 'dqe');
    return;
  }
});

// ---------------------------------------------------------------------------------------------
// Schémas de principe
// ---------------------------------------------------------------------------------------------

/** Branches du schéma de chauffage : émetteurs choisis (EMETTEURS) ou radiateurs par défaut. */
export function heatingBranches(app: AppHost): HeatingBranch[] {
  const { lines } = emitterStudy(app);
  const objs = mepObjects(app);
  return lines.map((l) => {
    const em = objs.rooms.find((r) => r.handle === l.handle)?.info.emitter;
    return em ? { room: l.room, emitter: em.text, power: em.power, flow: em.flow, floor: em.kind === 'floor' } : { room: l.room, emitter: l.text, power: l.power, flow: l.flow, floor: l.floor };
  });
}

/** Bouches du schéma de ventilation : extraction dans les pièces humides, soufflage dans les pièces sèches en double flux. */
export function airTerminals(app: AppHost, doubleFlow: boolean): AirTerminal[] {
  const out: AirTerminal[] = [];
  const k = toM(app);
  const rooms = mepObjects(app).rooms;
  const wet = rooms.filter((r) => EXTRACT_FLOWS[r.info.usage] !== undefined);
  const dry = rooms.filter((r) => EXTRACT_FLOWS[r.info.usage] === undefined && r.info.usage !== 'garage' && r.info.usage !== 'circulation');
  const name = (r: (typeof rooms)[number]) => `${r.info.number ? r.info.number + ' ' : ''}${r.info.name}`;
  const roomFlow = (r: (typeof rooms)[number]) => (r.info.flow > 0 ? r.info.flow : Math.abs(signedArea(r.points)) * k * k * r.info.height * k * r.info.airChange);
  for (const r of wet) out.push({ room: name(r), flow: r.info.flow > 0 ? r.info.flow : EXTRACT_FLOWS[r.info.usage]!, kind: 'extract' });
  if (doubleFlow) {
    const qe = out.reduce((s, t) => s + t.flow, 0);
    const base = dry.map(roomFlow);
    const sum = base.reduce((s, q) => s + q, 0) || 1;
    dry.forEach((r, i) => out.push({ room: name(r), flow: Math.round((qe * base[i]!) / sum), kind: 'supply' }));
  }
  return out;
}

export function diagramToPdf(d: Diagram): PdfItem[] {
  return d.items.map((it) => (it.kind === 'line' ? { kind: 'path', pts: it.pts, closed: it.closed, stroke: '#000000', width: it.width ?? 0.3, ...(it.dash ? { dash: [1.5, 1] } : {}) } : { kind: 'text', x: it.x, y: it.y, size: it.size, text: it.text, align: it.align ?? 'left', color: '#000000' }));
}

function diagramEntities(d: Diagram, at: Vec3, k: number, lay: string): NewEntity[] {
  // `at` = coin haut gauche
  const P = (x: number, y: number): Vec3 => ({ x: at.x + x * k, y: at.y - (d.h - y) * k, z: at.z });
  return d.items.map((it) =>
    it.kind === 'line'
      ? ({ type: 'POLYLINE', points: it.pts.map(([x, y]) => P(x, y)), closed: !!it.closed, layer: lay, ...(it.color && it.color !== '#000000' ? { color: it.color } : {}), ...(it.dash ? { linetype: 'DASHED' } : {}) } as NewEntity)
      : ({ type: 'TEXT', position: P(it.x, it.y), height: it.size * k, text: it.text, rotation: 0, align: it.align ?? 'left', layer: lay } as NewEntity),
  );
}

async function diagramFor(app: AppHost, kind: 'heating' | 'ventilation'): Promise<Diagram> {
  if (kind === 'heating') {
    const b = heatingBranches(app);
    if (!b.length) throw new Error('Aucune pièce chauffée : LOCAL puis DEPERDITIONS (et EMETTEURS pour choisir les émetteurs).');
    const reg = regimeOf(emitterSet.regime);
    return heatingDiagram(b, { label: reg.tFlow <= 55 ? 'Pompe à chaleur' : 'Chaudière', regime: `${reg.tFlow}/${reg.tReturn} °C` });
  }
  const df = mepObjects(app).ducts.some((d) => d.info.network === 'SOU');
  const t = airTerminals(app, df);
  if (!t.length) throw new Error('Aucune pièce humide (cuisine, salle de bains, WC, cellier) : LOCAL pour les créer.');
  return ventilationDiagram(t, { label: df ? 'Centrale DF' : 'Caisson VMC', doubleFlow: df });
}

const diagram = mepCmd('MEPDIAGRAM', 'SCHEMAPRINCIPE', ['SCHEMADEPRINCIPE', 'SYNOPTIQUE'], 'Schéma de principe dessiné dans le plan : chauffage (générateur, collecteur aller / retour, émetteurs, puissances et débits) ou ventilation (caisson, bouches d’extraction et de soufflage, débits) ; repris dans NOTECALCUL', async (ctx, app) => {
  const k = (await getKeyword(ctx, 'Schéma', [kw('Heating', 'Chauffage', 'C'), kw('Ventilation', 'Ventilation', 'V')], 'Heating')) as 'Heating' | 'Ventilation';
  const d = await diagramFor(app, k === 'Heating' ? 'heating' : 'ventilation');
  const scale = labelHeight(app) / 2.5;
  const r = await getPointOrKeyword(ctx, 'Coin haut gauche du schéma', { keywords: [], preview: (p) => [[p, { x: p.x + d.w * scale, y: p.y, z: p.z }, { x: p.x + d.w * scale, y: p.y - d.h * scale, z: p.z }, { x: p.x, y: p.y - d.h * scale, z: p.z }, p]] });
  if (!r.point) return;
  const lay = layer(app, LAYERS.diagrams);
  app.doc.transaction('Schéma de principe', () => {
    const handles = diagramEntities(d, r.point!, scale, lay).map((e) => app.addEntity(e));
    let i = 1;
    while (app.doc.groups.some((g) => g.name === `Schema${i}`)) i++;
    app.doc.setGroups([...app.doc.groups, { name: `Schema${i}`, description: k === 'Heating' ? 'Schéma de principe chauffage' : 'Schéma de principe ventilation', handles, selectable: true }], 'Schéma de principe');
  });
  ctx.print(`Schéma de principe ${k === 'Heating' ? 'du chauffage' : 'de la ventilation'} placé (groupe).`);
});

// ---------------------------------------------------------------------------------------------
// NOTECALCUL
// ---------------------------------------------------------------------------------------------

/** Blocs de la note de calcul (ce qui existe dans le dessin). */
export function calcNoteBlocks(app: AppHost, parts: { losses?: boolean; emitters?: boolean; sizing?: boolean; elec?: boolean; clashes?: boolean; takeoff?: boolean; diagrams?: boolean } = {}): ReportBlock[] {
  const on = (k: keyof typeof parts) => parts[k] !== false;
  const o = mepObjects(app);
  const blocks: ReportBlock[] = [];
  const c = climateOf(app);
  blocks.push({ kind: 'h1', text: 'Hypothèses' });
  blocks.push({ kind: 'p', text: `Température extérieure de base ${fr(c.te, 1)} °C${c.dept ? ` (${department(c.dept)?.name ?? c.dept}, altitude ${c.altitude} m)` : ''}. Majoration des ponts thermiques ΔU = ${fr(c.dUtb)} W/m².K${c.fRH ? `, relance ${fr(c.fRH)} W/m²` : ''}${c.eta ? `, récupération de chaleur ${Math.round(c.eta * 100)} %` : ''}.` });
  blocks.push({ kind: 'p', text: 'Méthodes : déperditions de base selon la NF EN 12831 (méthode simplifiée), pertes de charge par Darcy-Weisbach (frottement de Swamee-Jain) et coefficients de pertes singulières usuels, capacité des évacuations par Manning-Strickler à mi-hauteur, puissances des radiateurs à Δθ 50 K corrigées par (Δθ/50)^1,3. Valeurs usuelles résumées : elles ne remplacent pas les textes des normes et DTU pour un dossier réel.' });
  if (on('losses') && o.rooms.length) {
    const { res } = computeLosses(app);
    const s = lossSummary(res);
    blocks.push({ kind: 'h1', text: 'Déperditions par pièce' });
    const rows = [['N°', 'Pièce', 'θi (°C)', 'Aire (m²)', 'Volume (m³)', 'Transmission (W)', 'Air (W)', 'Relance (W)', 'Total (W)', 'W/m²']];
    for (const r of res) rows.push([r.number, r.name, fr(r.tInt, 1), fr(r.area), fr(r.volume, 1), String(r.phiT), String(r.phiV), String(r.phiRH), String(r.total), r.area > 0 ? String(Math.round(r.total / r.area)) : '']);
    rows.push(['', 'Total', '', fr(s.area), '', '', '', '', String(s.total), String(s.wPerM2)]);
    blocks.push({ kind: 'table', rows });
    const detail = [['Pièce', 'Élément', 'Aire (m²)', 'U (W/m².K)', 'Δθ (°C)', 'Φ (W)']];
    for (const r of res) for (const l of r.lines) detail.push([r.name, l.label, fr(l.area), fr(l.U), fr(l.dT, 1), String(Math.round(l.phi))]);
    blocks.push({ kind: 'h2', text: 'Détail paroi par paroi' });
    blocks.push({ kind: 'table', rows: detail });
    const notes = res.flatMap((r) => r.notes.map((n) => `${r.name} : ${n}`));
    if (notes.length) blocks.push({ kind: 'p', text: `Remarques : ${notes.join(' ; ')}.` });
  }
  if (on('emitters') && o.rooms.length) {
    const { lines } = emitterStudy(app);
    if (lines.length) {
      blocks.push({ kind: 'h1', text: 'Émetteurs de chauffage' });
      blocks.push({ kind: 'p', text: `Régime ${emitterSet.regime}, marge ${emitterSet.margin} %. ${emitterSet.mode === 'floor' ? 'Plancher chauffant : température de surface limitée à 28 °C (33 °C en salle d’eau), boucles de 100 m au plus.' : `Radiateurs à panneaux type ${emitterSet.type}, hauteur ${emitterSet.height} mm.`}` });
      blocks.push({ kind: 'table', rows: emitterRows(lines) });
    }
  }
  if (on('sizing') && (o.pipes.length || o.ducts.length)) {
    const lines = sizingStudy(app, [...o.pipes.map((p) => p.handle), ...o.ducts.map((d) => d.handle)]);
    blocks.push({ kind: 'h1', text: 'Dimensionnement des réseaux' });
    blocks.push({ kind: 'p', text: 'Critères : eau sanitaire 2 m/s au plus, chauffage 1 m/s et 150 Pa/m au plus, gaines 4 m/s (air neuf et rejet 5 m/s) et 1 Pa/m au plus.' });
    blocks.push({ kind: 'table', rows: sizingRows(lines) });
  }
  if (on('elec')) {
    const s = electricalStudy(app);
    if (s.circuits.length) {
      blocks.push({ kind: 'h1', text: 'Installation électrique (NF C 15-100)' });
      const rows = [['Circuit', 'Type', 'Points', 'Puissance (W)', 'Section (mm²)', 'Calibre (A)', 'Différentiel', 'Longueur (m)', 'ΔU (%)', 'Remarques']];
      for (const c2 of s.circuits) rows.push([c2.name, c2.kind === 'mixte' ? 'Mixte' : CIRCUIT_LABELS[c2.kind], String(c2.points), String(c2.power), fr(c2.section), String(c2.rating), `ID${c2.rcd}`, c2.length ? fr(c2.length, 1) : '', c2.length ? fr(c2.dU) : '', c2.issues.join(' ; ')]);
      blocks.push({ kind: 'table', rows });
      const issues = [...s.issues, ...s.rooms];
      if (issues.length) blocks.push({ kind: 'p', text: `Points à revoir : ${issues.join(' ; ')}.` });
    }
  }
  if (on('clashes') && (o.pipes.length || o.ducts.length || o.trays.length)) {
    const list = clashStudy(app, clashClearance);
    blocks.push({ kind: 'h1', text: 'Conflits et réservations' });
    if (list.length) blocks.push({ kind: 'table', rows: clashRows(app, list) });
    else blocks.push({ kind: 'p', text: 'Aucun conflit ni traversée de mur relevé.' });
  }
  if (on('diagrams') && o.rooms.length) {
    try {
      const branches = heatingBranches(app);
      if (branches.length) {
        const reg = regimeOf(emitterSet.regime);
        const d = heatingDiagram(branches, { label: reg.tFlow <= 55 ? 'Pompe à chaleur' : 'Chaudière', regime: `${reg.tFlow}/${reg.tReturn} °C` });
        blocks.push({ kind: 'h1', text: 'Schéma de principe — chauffage' });
        blocks.push({ kind: 'figure', items: diagramToPdf(d), w: d.w, h: d.h });
      }
      const df = o.ducts.some((x) => x.info.network === 'SOU');
      const t = airTerminals(app, df);
      if (t.length) {
        const v = ventilationDiagram(t, { label: df ? 'Centrale DF' : 'Caisson VMC', doubleFlow: df });
        blocks.push({ kind: 'h1', text: 'Schéma de principe — ventilation' });
        blocks.push({ kind: 'figure', items: diagramToPdf(v), w: v.w, h: v.h });
      }
    } catch {
      /* schéma impossible : ignoré */
    }
  }
  if (on('takeoff')) {
    const rows = takeoff(app);
    if (rows.length > 1) {
      blocks.push({ kind: 'h1', text: 'Métré' });
      blocks.push({ kind: 'table', rows });
    }
  }
  return blocks;
}

const calcNote = mepCmd('MEPCALCNOTE', 'NOTECALCUL', ['NOTEDECALCUL', 'NOTESCALCUL', 'RAPPORTMETIER'], 'Note de calcul en PDF : hypothèses, déperditions (pièce et paroi), émetteurs, dimensionnement des réseaux, électricité, conflits, schémas de principe et métré ; parties au choix', async (ctx: CommandContext, app: AppHost) => {
  const o = mepObjects(app);
  if (!o.rooms.length && !o.pipes.length && !o.ducts.length && !o.devices.length) throw new Error('Aucun objet métier dans le dessin.');
  const props = app.doc.props;
  const v = await app.ui.form({
    title: 'Note de calcul (PDF)',
    intro: 'Seules les parties qui ont des données dans le dessin sont imprimées. Titre, projet et auteur viennent des propriétés du dessin (PROPSDESSIN) et restent modifiables ici.',
    fields: [
      { key: 'title', label: 'Titre', type: 'text', value: 'Note de calcul — génie climatique et électricité' },
      { key: 'project', label: 'Projet', type: 'text', value: props.PROJET || props.TITRE || baseName(app.doc.fileName) },
      { key: 'author', label: 'Établie par', type: 'text', value: props.AUTEUR ?? '' },
      { key: 'losses', label: 'Déperditions', type: 'checkbox', value: true },
      { key: 'emitters', label: 'Émetteurs', type: 'checkbox', value: true },
      { key: 'sizing', label: 'Dimensionnement des réseaux', type: 'checkbox', value: true },
      { key: 'elec', label: 'Électricité', type: 'checkbox', value: true },
      { key: 'clashes', label: 'Conflits et réservations', type: 'checkbox', value: true },
      { key: 'diagrams', label: 'Schémas de principe', type: 'checkbox', value: true },
      { key: 'takeoff', label: 'Métré', type: 'checkbox', value: true },
    ],
    ok: 'Créer le PDF',
  });
  if (!v) return;
  const blocks = calcNoteBlocks(app, { losses: v.losses === true, emitters: v.emitters === true, sizing: v.sizing === true, elec: v.elec === true, clashes: v.clashes === true, diagrams: v.diagrams === true, takeoff: v.takeoff === true });
  const date = new Date().toLocaleDateString('fr-FR');
  const bytes = reportPdf({ title: String(v.title || 'Note de calcul'), project: String(v.project ?? ''), author: String(v.author ?? ''), date }, blocks);
  const f = await saveFile(bytes, { name: `${baseName(app.doc.fileName)}-note-de-calcul.pdf`, mime: 'application/pdf', description: 'Document PDF', extensions: ['.pdf'] });
  if (f) ctx.print(`Note de calcul enregistrée : ${f.name} (${blocks.filter((b) => b.kind === 'h1').length} partie(s)).`);
});

export const mepStudyCommands = [emitters, clashes, dqe, diagram, calcNote];
