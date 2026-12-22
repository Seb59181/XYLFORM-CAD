/**
 * Module métier — électricité : APPAREIL (prises, points lumineux, interrupteurs, tableau…),
 * CIRCUIT (affectation manuelle ou automatique), CIRCUITS (NF C 15-100 : sections, calibres,
 * différentiels, chutes de tension, équipement des pièces), UNIFILAIRE, CHEMINCABLE.
 */
import type { Vec3 } from '../../core/commands';
import { inside, signedArea } from '../../core/mep/building';
import { arcOf, isCatalogFormat, nearestFormat, TRAY_FAMILIES, TRAY_FAMILY_IDS, trayLabel, trayOutline, type PlanPath, type TrayFamily } from '../../core/mep/trays';
import { autoCircuits, buildCircuits, checkRooms, CIRCUIT_LABELS, deviceSymbol, DEVICES, DEVICE_TYPES, singleLine } from '../../core/mep/elec';
import type { DeviceInfo, DeviceType } from '../../core/mep/types';
import type { NewEntity } from '../../core/document/Document';
import { getAngle, getDistance, getKeyword, getPointOrKeyword, getString, kw, selectObjects } from './helpers';
import type { AppHost } from '../AppHost';
import { fromMm, labelHeight, layer, LAYERS, mepCmd, mepObjects, mepOf, toM, trayRuns, updateDeviceLabel, type Insert, type Poly } from './mepCommon';
import { makeTable, outputTable } from './mep';

const fr = (x: number, d = 2) => (Math.round(x * 10 ** d) / 10 ** d).toString().replace('.', ',');

const DEVICE_KW: Record<DeviceType, [string, string]> = {
  socket: ['Prise', 'P'],
  socket20: ['Spécialisée', 'S'],
  socket32: ['Cuisson', 'C'],
  light: ['Lumière', 'L'],
  switch: ['Interrupteur', 'I'],
  twoWay: ['VaEtVient', 'V'],
  panel: ['Tableau', 'T'],
  heater: ['Radiateur', 'R'],
  waterHeater: ['ChauffeEau', 'E'],
  vmc: ['VMC', 'M'],
  rj45: ['RJ45', 'J'],
  tv: ['TV', 'TV'],
};

const devSet = { circuit: {} as Record<string, string>, rotation: 0, use: { socket20: 'LL', waterHeater: 'CE' } as Record<string, string>, power: {} as Record<string, number> };

/** Demi-taille des symboles (≈ 120 mm). */
const symbolSize = (app: AppHost) => fromMm(app, 120);

function placeSymbol(t: DeviceType, c: Vec3, r: number, rot: number) {
  const s = deviceSymbol(t, c, r);
  if (!rot) return s;
  const cs = Math.cos(rot), sn = Math.sin(rot);
  return { ...s, points: s.points.map((p) => ({ x: c.x + (p.x - c.x) * cs - (p.y - c.y) * sn, y: c.y + (p.x - c.x) * sn + (p.y - c.y) * cs, z: p.z })) };
}

const device = mepCmd('MEPDEVICE', 'APPAREIL', ['APPAREILELEC', 'ELEC'], 'Appareils électriques en plan : prise 16 A, prise spécialisée 20 A, cuisson 32 A, point lumineux, interrupteur, va-et-vient, tableau, radiateur, chauffe-eau, VMC, RJ45, TV ; circuit, puissance, rotation', async (ctx, app) => {
  const t = (await getKeyword(ctx, 'Appareil', DEVICE_TYPES.map((d) => kw(d, DEVICE_KW[d][0], DEVICE_KW[d][1], DEVICES[d].label)), 'socket')) as DeviceType;
  const meta = DEVICES[t];
  // circuit proposé : le dernier choisi pour ce type de circuit (éclairage, prises…)
  const ck = meta.circuit ?? '';
  let n = 0;
  for (;;) {
    const r = await getPointOrKeyword(ctx, `${meta.label}${devSet.circuit[ck] ? ` (circuit ${devSet.circuit[ck]})` : ''} : point d’insertion, Entrée pour terminer`, {
      keywords: [kw('Circuit', 'Circuit', 'CI'), kw('Rotation', 'Rotation', 'RO'), kw('Power', 'Puissance', 'PU'), ...(t === 'socket20' ? [kw('Use', 'Usage', 'US', 'LL, LV, SL, Four…')] : [])],
      allowNone: true,
      preview: (p) => [placeSymbol(t, p, symbolSize(app), devSet.rotation).points],
    });
    if (r.keyword === 'Circuit') {
      devSet.circuit[ck] = ((await getString(ctx, 'Nom du circuit (C1, C2…, vide = aucun)', devSet.circuit[ck] ?? '')) ?? '').trim().toUpperCase();
      continue;
    }
    if (r.keyword === 'Rotation') {
      devSet.rotation = (await getAngle(ctx, 'Angle du symbole', { defaultValue: (devSet.rotation * 180) / Math.PI })) as number;
      continue;
    }
    if (r.keyword === 'Power') {
      devSet.power[t] = Math.max(0, (await getDistance(ctx, 'Puissance (W)', { defaultValue: devSet.power[t] ?? meta.power, allowZero: true })) as number);
      continue;
    }
    if (r.keyword === 'Use') {
      devSet.use[t] = ((await getString(ctx, 'Usage (LL, LV, SL, Four, Congélateur…)', devSet.use[t] ?? '')) ?? '').trim();
      continue;
    }
    if (!r.point) break;
    const s = placeSymbol(t, r.point, symbolSize(app), devSet.rotation);
    const info: DeviceInfo = { kind: 'device', device: t, circuit: meta.circuit ? (devSet.circuit[ck] ?? '') : '', power: devSet.power[t] ?? meta.power, ...(devSet.use[t] && (t === 'socket20' || t === 'waterHeater') ? { use: devSet.use[t] } : {}) };
    app.doc.transaction('Appareil', () => {
      const h = app.addEntity({ type: 'POLYLINE', points: s.points, bulges: s.bulges, closed: s.closed, layer: layer(app, LAYERS.elec), mep: info });
      updateDeviceLabel(app, app.doc.get(h) as Poly | Insert);
    });
    n++;
  }
  if (n) ctx.print(`${n} × ${meta.label}.`);
});

const circuit = mepCmd('MEPCIRCUIT', 'CIRCUIT', ['AFFECTERCIRCUIT'], 'Range des appareils sur un circuit (C1, C2…) ; option Auto : répartition des appareils sans circuit selon la NF C 15-100', async (ctx, app) => {
  const r = await getKeyword(ctx, 'Affectation', [kw('Select', 'Choisir', 'C', 'Appareils choisis → un circuit'), kw('Auto', 'Auto', 'A', 'Tous les appareils sans circuit')], 'Select');
  const all = mepObjects(app);
  if (r === 'Auto') {
    const roomOf = (d: { at: Vec3 }) => all.rooms.find((x) => inside(d.at, x.points))?.info;
    const map = autoCircuits(all.devices, roomOf);
    app.doc.transaction('Circuits', () => {
      for (const [h, name] of map) {
        const d = all.devices.find((x) => x.handle === h)!;
        app.doc.replaceEntity(h, { mep: { ...d.info, circuit: name } } as Partial<NewEntity>);
        updateDeviceLabel(app, app.doc.get(h) as Poly | Insert);
      }
    });
    ctx.print(`${map.size} appareil(s) affecté(s) sur ${new Set(map.values()).size} circuit(s).`);
    return;
  }
  const hs = await selectObjects(ctx, 'Choisissez les appareils', (e) => !!mepOf(e, 'device') && DEVICES[mepOf(e, 'device')!.device].circuit !== null);
  if (!hs.length) return;
  const name = ((await getString(ctx, 'Nom du circuit (C1, C2…)', 'C1')) ?? '').trim().toUpperCase();
  app.doc.transaction('Circuit', () => {
    for (const h of hs) {
      const d = mepOf(app.doc.get(h), 'device')!;
      app.doc.replaceEntity(h, { mep: { ...d, circuit: name } } as Partial<NewEntity>);
      updateDeviceLabel(app, app.doc.get(h) as Poly | Insert);
    }
  });
  ctx.print(`${hs.length} appareil(s) sur ${name || 'aucun circuit'}.`);
});

/** Circuits du dessin et contrôles. */
export function electricalStudy(app: AppHost) {
  const all = mepObjects(app);
  const panel = all.devices.find((d) => d.info.device === 'panel')?.at ?? null;
  const area = all.rooms.reduce((s, r) => s + Math.abs(signedArea(r.points)), 0) * toM(app) ** 2;
  const study = buildCircuits(all.devices, panel, toM(app), area);
  const rooms = checkRooms(all.rooms, all.devices, toM(app));
  return { ...study, rooms, area };
}

const circuits = mepCmd('MEPCIRCUITS', 'CIRCUITS', ['NFC15100', 'CONTROLEELEC', 'TABLEAUELEC'], 'Circuits du tableau (NF C 15-100) : type, section, calibre, nombre de points, différentiels 30 mA, longueur et chute de tension, équipement minimal des pièces ; tableau ou CSV', async (ctx, app) => {
  const s = electricalStudy(app);
  if (!s.circuits.length && !s.rooms.length) throw new Error('Aucun appareil sur un circuit (APPAREIL, puis CIRCUIT).');
  for (const c of s.circuits) ctx.print(`${c.name} ${c.kind === 'mixte' ? 'Mixte' : CIRCUIT_LABELS[c.kind]} : ${c.points} point(s), ${fr(c.section)} mm², ${c.rating} A, ID${c.rcd}${c.length ? `, ${fr(c.length, 1)} m, ΔU ${fr(c.dU)} %` : ''}${c.issues.length ? ' — ⚠ ' + c.issues.join(' ; ') : ''}`);
  for (const r of s.rcds) ctx.print(`ID${r.n} : interrupteur différentiel ${r.rating} A 30 mA type A — ${r.circuits.join(', ') || 'aucun circuit'}`);
  for (const i of [...s.issues, ...s.rooms]) ctx.print(`⚠ ${i}`);
  const bad = s.circuits.filter((c) => c.issues.length).length + s.rooms.length;
  ctx.print(bad ? `${bad} point(s) à revoir.` : 'Aucun écart relevé sur les règles contrôlées.');
  const rows = [['Circuit', 'Type', 'Points', 'Puissance (W)', 'Section (mm²)', 'Calibre (A)', 'Différentiel', 'Longueur (m)', 'ΔU (%)', 'Remarques']];
  for (const c of s.circuits) rows.push([c.name, c.kind === 'mixte' ? 'Mixte' : CIRCUIT_LABELS[c.kind], String(c.points), String(c.power), fr(c.section), String(c.rating), `ID${c.rcd}`, c.length ? fr(c.length, 1) : '', c.length ? fr(c.dU) : '', c.issues.join(' ; ')]);
  await outputTable(ctx, app, makeTable(app, 'Circuits — NF C 15-100', rows), 'circuits');
});

const unifilaire = mepCmd('MEPSINGLELINE', 'UNIFILAIRE', ['SCHEMAUNIFILAIRE'], 'Schéma unifilaire du tableau dessiné d’après les circuits : AGCP, interrupteurs différentiels, disjoncteurs, sections et chutes de tension', async (ctx, app) => {
  const s = electricalStudy(app);
  if (!s.circuits.length) throw new Error('Aucun circuit (APPAREIL puis CIRCUIT).');
  const r = await getPointOrKeyword(ctx, 'Coin haut gauche du schéma', { keywords: [] });
  if (!r.point) return;
  const h = (await getDistance(ctx, 'Hauteur du texte', { defaultValue: labelHeight(app), allowZero: false })) as number;
  const ents = singleLine(s.circuits, s.rcds, r.point, h);
  const lay = layer(app, LAYERS.schema);
  app.doc.transaction('Unifilaire', () => {
    const handles = ents.map((e) => app.addEntity({ ...e, layer: lay } as NewEntity));
    let i = 1;
    while (app.doc.groups.some((g) => g.name === `Unifilaire${i}`)) i++;
    app.doc.setGroups([...app.doc.groups, { name: `Unifilaire${i}`, description: 'Schéma unifilaire', handles, selectable: true }], 'Unifilaire');
  });
  ctx.print(`Schéma unifilaire : ${s.circuits.length} circuit(s), ${s.rcds.length} différentiel(s).`);
});

const traySet: { family: TrayFamily; width: number; height: number; z: number; radius: Record<TrayFamily, number>; snap: boolean } = {
  family: 'dalle',
  width: 200,
  height: 50,
  z: 2500,
  radius: { fil: TRAY_FAMILIES.fil.radius, dalle: TRAY_FAMILIES.dalle.radius },
  snap: true,
};

/** Change de famille en gardant le format le plus proche du catalogue. */
function setTrayFamily(f: TrayFamily): void {
  traySet.family = f;
  if (!isCatalogFormat(f, traySet.width, traySet.height)) {
    const n = nearestFormat(f, traySet.width, traySet.height);
    traySet.width = n.w;
    traySet.height = n.h;
  }
}

/** Format « 300x54 », « 300 × 54 », « 300,54 » → largeur, hauteur (mm). */
export function parseTrayFormat(s: string): { w: number; h: number } | null {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*(?:[x×*,;/ ]\s*(\d+(?:[.,]\d+)?))?\s*$/i.exec(s);
  if (!m) return null;
  const w = Number(m[1]!.replace(',', '.'));
  const h = m[2] ? Number(m[2].replace(',', '.')) : traySet.height;
  return w >= 10 && h >= 10 ? { w, h } : null;
}

const trayStatus = () =>
  `${trayLabel(traySet.family, traySet.width, traySet.height)}, coudes à rayon intérieur ${traySet.radius[traySet.family]} mm${traySet.snap ? ` (angles ${TRAY_FAMILIES[traySet.family].angles.join('/')}°)` : ''}, pose à ${traySet.z} mm`;

async function trayParams(app: AppHost): Promise<void> {
  const fam = TRAY_FAMILIES[traySet.family];
  const cur = `${traySet.width}x${traySet.height}`;
  const v = await app.ui.form({
    title: 'Chemin de câbles',
    intro: `${fam.label} : ${fam.note} Pour changer de famille, choisissez-la puis rouvrez les paramètres pour voir ses formats.`,
    fields: [
      { key: 'family', label: 'Famille', type: 'select', value: traySet.family, options: TRAY_FAMILY_IDS.map((f) => ({ value: f, label: TRAY_FAMILIES[f].label })) },
      {
        key: 'format',
        label: 'Format (largeur × hauteur d’aile)',
        type: 'select',
        value: isCatalogFormat(traySet.family, traySet.width, traySet.height) ? cur : 'custom',
        options: [...fam.formats.map((f) => ({ value: `${f.w}x${f.h}`, label: `${f.w} × ${f.h} mm` })), { value: 'custom', label: 'Sur mesure (cases ci-dessous)' }],
      },
      { key: 'width', label: 'Largeur sur mesure (mm)', type: 'number', value: traySet.width, min: 25, step: 25 },
      { key: 'height', label: 'Hauteur d’aile sur mesure (mm)', type: 'number', value: traySet.height, min: 10, step: 5 },
      { key: 'radius', label: 'Rayon intérieur des coudes (mm, 0 = angles vifs)', type: 'number', value: traySet.radius[traySet.family], min: 0, step: 10, hint: traySet.family === 'dalle' ? 'Coudes du catalogue : 100 mm.' : 'Coudes façonnés : petit rayon, environ 50 mm.' },
      { key: 'snap', label: 'Angles des coudes du catalogue', type: 'checkbox', value: traySet.snap, hint: `Change de direction par ${fam.angles.join(', ')}° seulement.` },
      { key: 'z', label: 'Hauteur de pose (mm)', type: 'number', value: traySet.z, step: 50 },
    ],
  });
  if (!v) return;
  const family = (TRAY_FAMILY_IDS.includes(v.family as TrayFamily) ? v.family : traySet.family) as TrayFamily;
  if (family !== traySet.family) setTrayFamily(family);
  else if (v.format && v.format !== 'custom') {
    const f = parseTrayFormat(String(v.format));
    if (f) (traySet.width = f.w), (traySet.height = f.h);
  } else (traySet.width = Math.max(25, Number(v.width) || traySet.width)), (traySet.height = Math.max(10, Number(v.height) || traySet.height));
  traySet.radius[family] = Math.max(0, Number(v.radius) || 0);
  traySet.snap = !!v.snap;
  traySet.z = Number(v.z) || 0;
}

/** Point recalé pour que le changement de direction soit un angle du catalogue (longueur gardée). */
export function snapTurn(prev: Vec3, last: Vec3, p: Vec3, angles: number[]): Vec3 {
  const a0 = Math.atan2(last.y - prev.y, last.x - prev.x);
  const a1 = Math.atan2(p.y - last.y, p.x - last.x);
  const L = Math.hypot(p.x - last.x, p.y - last.y);
  let d = ((((a1 - a0) * 180) / Math.PI + 540) % 360) - 180;
  const allowed = [0, ...angles, ...angles.map((a) => -a)];
  d = allowed.reduce((b, a) => (Math.abs(a - d) < Math.abs(b - d) ? a : b));
  const a = a0 + (d * Math.PI) / 180;
  return { x: last.x + Math.cos(a) * L, y: last.y + Math.sin(a) * L, z: p.z };
}

/** Points d'un chemin à arcs (aperçu). */
function densify(path: PlanPath): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < path.points.length; i++) {
    const p = path.points[i]!;
    out.push(p);
    const q = path.points[(i + 1) % path.points.length]!;
    const b = path.bulges[i] ?? 0;
    if (Math.abs(b) < 1e-9) continue;
    const a = arcOf(p, q, b);
    const m = Math.max(2, Math.ceil(Math.abs(a.theta) / (Math.PI / 24)));
    for (let j = 1; j < m; j++) {
      const t = a.a0 + (a.theta * j) / m;
      out.push({ x: a.c.x + a.r * Math.cos(t), y: a.c.y + a.r * Math.sin(t), z: p.z });
    }
  }
  return out;
}

/** Chemin de câbles sous un point (en plan) : altitude, famille. */
function trayUnder(app: AppHost, p: Vec3): ReturnType<typeof trayRuns>[number] | null {
  for (const r of trayRuns(app)) if (inside(p, r.e.points)) return r;
  return null;
}

const tray = mepCmd('MEPTRAY', 'CHEMINCABLE', ['CDC', 'CHEMINDECABLES'], 'Chemin de câbles fil ou dalle marine : formats du catalogue (largeur × hauteur d’aile), coudes arrondis aux angles du catalogue, changements de niveau, départ en té sur un chemin existant', async (ctx, app) => {
  const params = kw('Settings', 'Paramètres', 'P', 'Formats, rayon, angles, hauteur de pose');
  const famKw = kw('Family', 'Famille', 'F', 'Fil ou dalle marine');
  const fmtKw = kw('Format', 'Format', 'O', 'Largeur × hauteur d’aile, ex. 300x50');
  const radKw = kw('Radius', 'Rayon', 'R', 'Rayon intérieur des coudes');
  const lvlKw = kw('Level', 'Niveau', 'N', 'Changement de niveau');
  const undoKw = kw('Undo', 'annUler', 'U');
  const handle = async (k: string | undefined): Promise<boolean> => {
    if (k === 'Settings') await trayParams(app);
    else if (k === 'Family') setTrayFamily((await getKeyword(ctx, 'Famille', [kw('fil', 'Fil', 'FI', 'Treillis soudé'), kw('dalle', 'Dalle', 'D', 'Dalle marine, tôle perforée')], traySet.family === 'fil' ? 'dalle' : 'fil')) as TrayFamily);
    else if (k === 'Format') {
      const s = await getString(ctx, `Format largeur × hauteur d’aile (${TRAY_FAMILIES[traySet.family].formats.filter((f) => f.h === traySet.height).map((f) => f.w).join(', ')} × ${traySet.height}…)`, `${traySet.width}x${traySet.height}`);
      const f = s ? parseTrayFormat(s) : null;
      if (f) (traySet.width = f.w), (traySet.height = f.h);
      else if (s) ctx.print('Format non compris (ex. 300x50).');
    } else if (k === 'Radius') {
      const r = await getDistance(ctx, 'Rayon intérieur des coudes (mm, 0 = angles vifs)', { defaultValue: traySet.radius[traySet.family], allowZero: true });
      if (typeof r === 'number') traySet.radius[traySet.family] = Math.max(0, r);
    } else return false;
    ctx.print(trayStatus());
    return true;
  };
  ctx.print(trayStatus());
  if (!isCatalogFormat(traySet.family, traySet.width, traySet.height)) ctx.print('Format hors catalogue : chemin sur mesure.');
  let pts: Vec3[] = [];
  let made = 0;
  const finish = () => {
    if (pts.length < 2) return;
    const w = fromMm(app, traySet.width);
    const o = trayOutline(pts, w, fromMm(app, traySet.radius[traySet.family]));
    app.addEntity({ type: 'POLYLINE', points: o.points, bulges: o.bulges, closed: true, layer: layer(app, LAYERS.trays), mep: { kind: 'tray', height: fromMm(app, traySet.height), family: traySet.family, radius: fromMm(app, traySet.radius[traySet.family]) } } as NewEntity);
    made++;
  };
  for (;;) {
    const last = pts[pts.length - 1];
    const prev = pts[pts.length - 2];
    const fix = (p: Vec3): Vec3 => (prev && last && traySet.snap ? snapTurn(prev, last, p, TRAY_FAMILIES[traySet.family].angles) : p);
    const r = await getPointOrKeyword(ctx, last ? 'Point suivant, Entrée pour terminer' : 'Point de départ (sur un chemin existant pour un té)', {
      ...(last ? { basePoint: last } : {}),
      keywords: last ? [lvlKw, famKw, fmtKw, radKw, undoKw, params] : [famKw, fmtKw, radKw, params],
      allowNone: !!last,
      preview: (p) => {
        if (!last) return [];
        const o = trayOutline([...pts, { ...fix(p), z: last.z }], fromMm(app, traySet.width), fromMm(app, traySet.radius[traySet.family]));
        const d = densify(o);
        return [[...d, d[0]!]];
      },
    });
    if (await handle(r.keyword)) continue;
    if (r.keyword === 'Undo') {
      pts = pts.slice(0, -1);
      continue;
    }
    if (r.keyword === 'Level') {
      if (!last) continue;
      const v = await getDistance(ctx, 'Nouvelle hauteur de pose (mm)', { defaultValue: traySet.z });
      if (typeof v !== 'number') continue;
      const z = last.z - fromMm(app, traySet.z) + fromMm(app, v);
      if (Math.abs(z - last.z) < 1e-9) continue;
      finish();
      ctx.print(`Changement de niveau ${v > traySet.z ? 'montant' : 'descendant'} : ${traySet.z} → ${v} mm.`);
      traySet.z = v;
      pts = pts.length >= 2 ? [{ ...last, z }] : [];
      continue;
    }
    if (!r.point) break;
    if (!last) {
      const on = trayUnder(app, r.point);
      if (on) {
        if (on.family && on.family !== traySet.family) setTrayFamily(on.family);
        pts.push({ ...r.point, z: on.axis.path.points[0]!.z });
        ctx.print(`Départ en té sur le ${trayLabel(on.family, on.wMm, on.hMm).toLowerCase()}.`);
        continue;
      }
      pts.push({ ...r.point, z: r.point.z + fromMm(app, traySet.z) });
      continue;
    }
    const p = { ...fix(r.point), z: last.z };
    if (Math.hypot(p.x - last.x, p.y - last.y) < 1e-9) continue;
    pts.push(p);
  }
  finish();
  if (made) ctx.print(`${made} ${made > 1 ? 'chemins' : 'chemin'} de câbles ${trayLabel(traySet.family, traySet.width, traySet.height).replace('Chemin de câbles ', '')} créé${made > 1 ? 's' : ''}.`);
});

export const mepElecCommands = [device, circuit, circuits, unifilaire, tray];
