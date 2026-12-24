/** Module métier : interrupteur, bâtiment, déperditions, tuyauteries, électricité. */
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { computeLosses, takeoff } from '../src/app/commands/mep';
import { mepObjects } from '../src/app/commands/mepCommon';
import { electricalStudy } from '../src/app/commands/mepElec';
import { tubeMesh } from '../src/app/commands/mepModel';
import { CommandRegistry } from '../src/core/commands';
import type { Entity } from '../src/core/document/Document';
import { openingSymbol, ribbonAxis, ribbonOutline, signedArea, wallGeometry, wallOutline } from '../src/core/mep/building';
import { baseTemperature } from '../src/core/mep/climate';
import { autoCircuits, buildCircuits, checkRooms, roomRequirements, singleLine, type DeviceInput } from '../src/core/mep/elec';
import { PAROIS, uValue } from '../src/core/mep/parois';
import { applySlope, detectFittings, fittingLabel, type PipeInput } from '../src/core/mep/pipes';
import { loadProject, saveProject } from '../src/io/project';
import type { KernelClient } from '../src/kernel/KernelClient';
import { shownMenus } from '../src/ui/MenuBar';

const kernel = { status: 'idle', busy: 0, generation: 0, onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const P = (x: number, y: number, z = 0) => ({ x, y, z });
const tick = () => new Promise((r) => setTimeout(r, 0));
async function run(app: AppHost, ...inputs: string[]) {
  for (const s of inputs) {
    app.processor.submit(s);
    await tick();
    await tick();
  }
}
const metierApp = () => {
  const app = new AppHost(registerAll, kernel);
  app.set('metier', true);
  return app;
};

describe('interrupteur du module métier', () => {
  it('désactivé : commandes introuvables, MUR reste la multiligne ; activé : tout apparaît', () => {
    const r = new CommandRegistry();
    registerAll(r);
    expect(r.resolve('DEPERDITIONS')).toBeNull();
    expect(r.resolve('MUR')!.def.name).toBe('MLINE');
    expect(r.complete('DEPERD').some((s) => s.name === 'MEPHEATLOSS')).toBe(false);
    expect(r.all().some((d) => d.module)).toBe(false);
    r.setModule('metier', true);
    expect(r.resolve('DEPERDITIONS')!.def.name).toBe('MEPHEATLOSS');
    expect(r.resolve('MUR')!.def.name).toBe('MEPWALL');
    expect(r.resolve('MULTILIGNE')!.def.name).toBe('MLINE');
    expect(r.complete('DEPERD')[0]!.name).toBe('MEPHEATLOSS');
    // l'alias MUR de la multiligne n'est plus proposé pour elle
    expect(r.complete('MUR')[0]!.name).toBe('MEPWALL');
    expect(r.all().filter((d) => d.module).length).toBeGreaterThanOrEqual(18);
  });

  it('menu Métier et réglage suivis par l’application', () => {
    const app = new AppHost(registerAll, kernel);
    app.set('metier', false);
    expect(shownMenus(app).some((m) => m.label === 'Métier')).toBe(false);
    expect(app.registry.resolve('TUYAU')).toBeNull();
    app.set('metier', true);
    expect(shownMenus(app).map((m) => m.label).slice(-3)).toEqual(['Métier', 'Implantation', 'Aide']);
    expect(app.registry.resolve('TUYAU')).not.toBeNull();
  });
});

describe('données climatiques', () => {
  it('température de base selon le département et l’altitude', () => {
    expect(baseTemperature('59')).toBe(-9);
    expect(baseTemperature('76', 70)).toBe(-7);
    expect(baseTemperature('05', 1200)).toBe(-19);
    expect(baseTemperature('67', 500)).toBe(-19);
    expect(baseTemperature('2a')).toBe(-2);
    expect(baseTemperature('99')).toBeUndefined();
  });
});

describe('murs et ouvertures', () => {
  it('contour en onglet, axe et épaisseur relus sur le contour', () => {
    const o = wallOutline({ a: P(0, 0), b: P(4000, 0), thickness: 200, prev: P(0, 3000), next: P(4000, 3000) });
    expect(o.map((p) => [Math.round(p.x), Math.round(p.y)])).toEqual([[100, 100], [3900, 100], [4100, -100], [-100, -100]]);
    const g = wallGeometry(o)!;
    expect(g.thickness).toBeCloseTo(200);
    expect(g.a.x).toBeCloseTo(0);
    expect(g.b.x).toBeCloseTo(4000);
    const r = ribbonOutline([P(0, 0), P(1000, 0), P(1000, 1000)], 100);
    const ax = ribbonAxis(r)!;
    expect(ax.width).toBeCloseTo(100);
    expect(ax.axis[2]!.y).toBeCloseTo(1000);
    const door = openingSymbol(g, { type: 'door', at: 500, width: 800, swing: 1 });
    expect(door.bulges.filter((b) => b !== 0).length).toBe(1);
  });
});

describe('pièce et déperditions', () => {
  it('MUR fermé, FENETRE, LOCAL puis DEPERDITIONS', async () => {
    const app = metierApp();
    await run(app, 'MUR', '#0,0', '#4200,0', '#4200,5200', '#0,5200', 'C');
    const o1 = mepObjects(app);
    expect(o1.walls.length).toBe(4);
    // onglets : faces intérieures se rejoignant aux angles
    expect(o1.walls.every((w) => w.e.points.some((p) => Math.abs(p.x - 100) < 1e-6 && Math.abs(p.y - 100) < 1e-6) || w.e.points.some((p) => Math.abs(p.x - 4100) < 1e-6 || Math.abs(p.y - 5100) < 1e-6))).toBe(true);
    await run(app, 'FENETRE', '#2100,0', '');
    await run(app, 'LOCAL', '#2000,2500', '');
    const o = mepObjects(app);
    expect(o.openings.length).toBe(1);
    expect(o.rooms.length).toBe(1);
    expect(Math.abs(signedArea(o.rooms[0]!.points)) / 1e6).toBeCloseTo(20, 6);
    const { res } = computeLosses(app);
    const r = res[0]!;
    const U = uValue(PAROIS[0]!);
    const dT = 20 - -7;
    const walls = (18 * 2.5 - 1.0 * 1.15) * (U + 0.1) * dT;
    const win = 1.15 * (1.4 + 0.1) * dT;
    const air = 0.34 * 0.5 * 50 * dT;
    expect(r.phiT).toBe(Math.round(walls + win));
    expect(r.phiV).toBe(Math.round(air));
    expect(r.total).toBe(Math.round(walls + win + air));
    // étiquette de la pièce
    const label = app.doc.all().find((e) => e.type === 'TEXT' && e.mep?.kind === 'label') as Extract<Entity, { type: 'TEXT' }>;
    expect(label.text).toContain('20,00 m² – 20 °C');
    // métré
    const rows = takeoff(app);
    expect(rows.some((x) => x[1]!.startsWith('Fenêtre 1000 × 1150') && x[2] === '1')).toBe(true);
    // enregistrement
    const other = new AppHost(registerAll, kernel);
    await loadProject(other, await saveProject(app), 't.xcad');
    expect(mepObjects(other).rooms[0]!.info.tInt).toBe(20);
  });

  it('mur intérieur entre deux pièces à des consignes différentes', async () => {
    const app = metierApp();
    await run(app, 'MUR', '#0,0', '#6000,0', '#6000,3000', '#0,3000', 'C');
    await run(app, 'MUR', 'P', '#3000,0', '#3000,3000', '');
    // la cloison est créée avec les mêmes paramètres : on la passe en intérieur
    const part = mepObjects(app).walls.find((w) => Math.abs(w.geom.a.x - 3000) < 1e-6)!;
    app.doc.replaceEntity(part.handle, { mep: { ...part.info, side: 'int', U: 2 } });
    await run(app, 'LOCAL', '#1500,1500', '');
    await run(app, 'LOCAL', '#4500,1500', '');
    const rooms = mepObjects(app).rooms;
    app.doc.replaceEntity(rooms[1]!.handle, { mep: { ...rooms[1]!.info, tInt: 18 } });
    const { res } = computeLosses(app);
    const warm = res.find((r) => r.tInt === 20)!;
    const line = warm.lines.find((l) => l.label.includes('vers'))!;
    expect(line.dT).toBe(2);
    expect(line.area).toBeCloseTo(2.8 * 2.5, 6);
  });
});

describe('tuyauteries', () => {
  it('pente des évacuations, coudes et tés détectés', () => {
    const pts = applySlope([P(0, 0, 0), P(1000, 0, 0), P(1000, 0, -500), P(1000, 2000, 0)], 2);
    expect(pts.map((p) => p.z)).toEqual([0, -20, -520, -560]);
    const pipe = (handle: string, points: ReturnType<typeof P>[], de = 40): PipeInput => ({ handle, points, info: { kind: 'pipe', network: 'EF', material: 'multicouche', de, ep: 2, slope: 0 } });
    const f = detectFittings([pipe('A', [P(0, 0), P(1000, 0), P(1000, 1000)]), pipe('B', [P(500, 0), P(500, -800)], 20), pipe('C', [P(1000, 1000), P(2000, 1000)], 32)], 1);
    expect(f.map((x) => fittingLabel(x)).sort()).toEqual(['Coude 90° Ø40', 'Coude 90° Ø40/32', 'Té réduit Ø40/20']);
  });

  it('TUYAU en eaux usées descend de 1 %', async () => {
    const app = metierApp();
    await run(app, 'TUYAU', 'R', 'EU', '#0,0', '#2000,0', '#2000,1000', '');
    const p = mepObjects(app).pipes[0]!;
    expect(p.info.network).toBe('EU');
    expect(p.points.map((q) => Math.round(q.z))).toEqual([0, -20, -30]);
    expect(app.doc.get(p.handle)!.layer).toBe('Plomberie-EU');
    const m = tubeMesh(p.points, 20, 8);
    expect(m.indices.length % 3).toBe(0);
    expect(m.positions.length / 3).toBeGreaterThan(2 * 2 * 8);
  });
});

describe('électricité', () => {
  const dev = (handle: string, device: DeviceInput['info']['device'], x: number, y: number, circuit = ''): DeviceInput => ({ handle, at: P(x, y), info: { kind: 'device', device, circuit, power: device === 'light' ? 75 : 0 } });

  it('circuits automatiques, règles et chute de tension', () => {
    const devices = [dev('T', 'panel', 0, 0), ...Array.from({ length: 10 }, (_, i) => dev(`L${i}`, 'light', 1000 * i, 0)), ...Array.from({ length: 5 }, (_, i) => dev(`S${i}`, 'socket', 1000 * i, 3000)), dev('K', 'socket32', 0, 5000)];
    const map = autoCircuits(devices, () => undefined);
    for (const d of devices) if (map.has(d.handle)) d.info.circuit = map.get(d.handle)!;
    const s = buildCircuits(devices, P(0, 0), 0.001, 80);
    expect(s.circuits.length).toBe(4); // cuisson, 2 × éclairage (8 + 2), prises
    expect(s.circuits.find((c) => c.kind === 'cuisson')!.section).toBe(6);
    expect(s.circuits.filter((c) => c.kind === 'eclairage').map((c) => c.points).sort()).toEqual([2, 8]);
    expect(s.rcds.length).toBe(2);
    expect(s.circuits.every((c) => c.dU > 0 && c.dU < 3)).toBe(true);
    // 9 points sur un circuit d'éclairage : signalé
    const over = buildCircuits(Array.from({ length: 9 }, (_, i) => dev(`X${i}`, 'light', i, 0, 'C9')), null, 0.001, 30);
    expect(over.circuits[0]!.issues[0]).toContain('9 points');
    expect(singleLine(s.circuits, s.rcds, P(0, 0), 2.5).filter((e) => e.type === 'TEXT').length).toBe(2 + 2 + 4);
  });

  it('équipement minimal des pièces', () => {
    expect(roomRequirements('sejour', 30)).toEqual({ sockets: 7, lights: 1 });
    expect(roomRequirements('sejour', 18)).toEqual({ sockets: 5, lights: 1 });
    const room = { points: [P(0, 0), P(4000, 0), P(4000, 3000), P(0, 3000)], info: { kind: 'room' as const, name: 'Chambre', number: '2', usage: 'chambre', tInt: 18, height: 2500, zone: '', floor: 'chauffe' as const, Ufloor: 0, ceiling: 'chauffe' as const, Uceil: 0, airChange: 0.5, flow: 0 } };
    const msgs = checkRooms([room], [dev('a', 'socket', 100, 100), dev('b', 'light', 2000, 1500)], 0.001);
    expect(msgs).toEqual(['2 Chambre : 1 prise(s) 16 A pour 3 au minimum.']);
  });

  it('APPAREIL, CIRCUIT et étiquettes à la ligne de commande', async () => {
    const app = metierApp();
    await run(app, 'APPAREIL', 'T', '#0,0', '');
    await run(app, 'APPAREIL', 'L', 'CI', 'c1', '#3000,0', '#5000,0', '');
    await run(app, 'APPAREIL', 'P', '#3000,2000', '');
    await run(app, 'CIRCUIT', 'A');
    const s = electricalStudy(app);
    expect(s.circuits.map((c) => `${c.name}:${c.kind}:${c.points}`)).toEqual(['C1:eclairage:2', 'C2:prises:1']);
    const labels = app.doc.all().filter((e) => e.type === 'TEXT' && e.mep?.kind === 'label').map((e) => (e as Extract<Entity, { type: 'TEXT' }>).text).sort();
    expect(labels).toEqual(['C1', 'C1', 'C2']);
  });
});
