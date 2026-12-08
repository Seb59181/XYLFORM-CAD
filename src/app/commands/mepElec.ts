/**
 * Module métier — électricité : APPAREIL (prises, points lumineux, interrupteurs, tableau…),
 * CIRCUIT (affectation manuelle ou automatique), CIRCUITS (NF C 15-100 : sections, calibres,
 * différentiels, chutes de tension, équipement des pièces), UNIFILAIRE, CHEMINCABLE.
 */
import type { Vec3 } from '../../core/commands';
import { inside, ribbonOutline, signedArea } from '../../core/mep/building';
import { autoCircuits, buildCircuits, checkRooms, CIRCUIT_LABELS, deviceSymbol, DEVICES, DEVICE_TYPES, singleLine } from '../../core/mep/elec';
import type { DeviceInfo, DeviceType } from '../../core/mep/types';
import type { NewEntity } from '../../core/document/Document';
import { getAngle, getDistance, getKeyword, getPointOrKeyword, getString, kw, selectObjects } from './helpers';
import type { AppHost } from '../AppHost';
import { fromMm, labelHeight, layer, LAYERS, mepCmd, mepObjects, mepOf, toM, updateDeviceLabel, type Insert, type Poly } from './mepCommon';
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

const traySet = { width: 100, height: 50, z: 2500 };

const tray = mepCmd('MEPTRAY', 'CHEMINCABLE', ['CDC', 'CHEMINDECABLES'], 'Chemin de câbles par son axe : largeur, hauteur d’aile, hauteur de pose', async (ctx, app) => {
  const params = kw('Settings', 'Paramètres', 'P');
  const ask = async () => {
    const v = await app.ui.form({
      title: 'Chemin de câbles',
      fields: [
        { key: 'width', label: 'Largeur (mm)', type: 'number', value: traySet.width, min: 25, step: 25 },
        { key: 'height', label: 'Hauteur d’aile (mm)', type: 'number', value: traySet.height, min: 10, step: 5 },
        { key: 'z', label: 'Hauteur de pose (mm)', type: 'number', value: traySet.z, step: 50 },
      ],
    });
    if (v) Object.assign(traySet, { width: Math.max(25, Number(v.width) || 100), height: Math.max(10, Number(v.height) || 50), z: Number(v.z) || 0 });
  };
  const pts: Vec3[] = [];
  for (;;) {
    const last = pts[pts.length - 1];
    const r = await getPointOrKeyword(ctx, last ? 'Point suivant, Entrée pour terminer' : `Point de départ (largeur ${traySet.width} mm, pose à ${traySet.z} mm)`, {
      ...(last ? { basePoint: last } : {}),
      keywords: [params],
      allowNone: !!last,
      preview: (p) => (last ? [[...ribbonOutline([...pts, { ...p, z: last.z }], fromMm(app, traySet.width))]] : []),
    });
    if (r.keyword === 'Settings') {
      await ask();
      continue;
    }
    if (!r.point) break;
    const z = last ? last.z : r.point.z + fromMm(app, traySet.z);
    if (last && Math.hypot(r.point.x - last.x, r.point.y - last.y) < 1e-9) continue;
    pts.push({ ...r.point, z });
  }
  if (pts.length < 2) return;
  const outline = ribbonOutline(pts, fromMm(app, traySet.width));
  app.addEntity({ type: 'POLYLINE', points: outline, closed: true, layer: layer(app, LAYERS.trays), mep: { kind: 'tray', height: fromMm(app, traySet.height) } });
  ctx.print(`Chemin de câbles ${traySet.width} × ${traySet.height} mm créé.`);
});

export const mepElecCommands = [device, circuit, circuits, unifilaire, tray];
