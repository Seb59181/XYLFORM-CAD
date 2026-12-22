/** 1.26.0 : chemins de câbles fil et dalle marine (formats, coudes, raccords, maquettes, métré). */
import { describe, expect, it } from 'vitest';
import { AppHost, type FormSpec, type FormValues } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { applyMepFields, takeoff } from '../src/app/commands/mep';
import { trayRuns } from '../src/app/commands/mepCommon';
import { parseTrayFormat, snapTurn } from '../src/app/commands/mepElec';
import { clashStudy } from '../src/app/commands/mepStudies';
import { ribbonOutline } from '../src/core/mep/building';
import {
  detectTrayFittings,
  isCatalogFormat,
  nearestFormat,
  planPathLength,
  planStations,
  riserStations,
  sheetTrayMesh,
  TRAY_FAMILIES,
  trayAxis,
  trayFittingLabel,
  trayLengths,
  trayOutline,
  wireTrayMesh,
  type TrayFamily,
  type TrayRun,
} from '../src/core/mep/trays';
import type { KernelClient } from '../src/kernel/KernelClient';
import type { Entity } from '../src/core/document/Document';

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
function metierApp(answers: Record<string, string | number | boolean> = {}) {
  const app = new AppHost(registerAll, kernel);
  app.set('metier', true);
  app.ui = { ...app.ui, form: async (spec: FormSpec) => Object.fromEntries(spec.fields.map((f) => [f.key, f.key in answers ? answers[f.key] : f.value])) as FormValues };
  return app;
}
const run1 = (handle: string, corners: ReturnType<typeof P>[], w: number, h: number, family: TrayFamily | undefined = 'dalle', r = 100): TrayRun => {
  const o = trayOutline(corners, w, r);
  return { handle, family, axis: trayAxis(o.points, o.bulges)!, height: h, wMm: w, hMm: h };
};

/** Chaque arête d'un maillage fermé est partagée par exactement deux triangles, en sens opposés. */
function closedMesh(idx: Uint32Array): boolean {
  const m = new Map<string, number>();
  for (let i = 0; i < idx.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = idx[i + k]!, b = idx[i + ((k + 1) % 3)]!;
      m.set(`${a},${b}`, (m.get(`${a},${b}`) ?? 0) + 1);
    }
  for (const [key, n] of m) {
    const [a, b] = key.split(',');
    if (n !== 1 || m.get(`${b},${a}`) !== 1) return false;
  }
  return true;
}
function volume(pos: Float64Array, idx: Uint32Array): number {
  let v = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i]! * 3, b = idx[i + 1]! * 3, c = idx[i + 2]! * 3;
    v += pos[a]! * (pos[b + 1]! * pos[c + 2]! - pos[b + 2]! * pos[c + 1]!) - pos[a + 1]! * (pos[b]! * pos[c + 2]! - pos[b + 2]! * pos[c]!) + pos[a + 2]! * (pos[b]! * pos[c + 1]! - pos[b + 1]! * pos[c]!);
  }
  return v / 6;
}

describe('catalogue des chemins de câbles', () => {
  it('formats fil et dalle marine, sans références', () => {
    const fil = TRAY_FAMILIES.fil, dalle = TRAY_FAMILIES.dalle;
    expect([...new Set(fil.formats.map((f) => f.h))]).toEqual([30, 54, 80, 105, 150]);
    expect([...new Set(dalle.formats.map((f) => f.h))]).toEqual([25, 50, 100]);
    expect(Math.max(...dalle.formats.filter((f) => f.h === 25).map((f) => f.w))).toBe(500);
    expect(Math.max(...dalle.formats.map((f) => f.w))).toBe(600);
    expect(dalle.angles).toEqual([15, 30, 45, 90]);
    expect(dalle.radius).toBe(100);
    expect(fil.length).toBe(3000);
    expect(isCatalogFormat('fil', 300, 54)).toBe(true);
    expect(isCatalogFormat('dalle', 300, 54)).toBe(false);
    expect(nearestFormat('dalle', 300, 54)).toEqual({ w: 300, h: 50 });
    expect(nearestFormat('fil', 250, 50)).toEqual({ w: 300, h: 54 });
    expect(parseTrayFormat('300x54')).toEqual({ w: 300, h: 54 });
    expect(parseTrayFormat('400 × 100')).toEqual({ w: 400, h: 100 });
    expect(parseTrayFormat('abc')).toBeNull();
    // aucune désignation commerciale dans les libellés
    expect(JSON.stringify(TRAY_FAMILIES)).not.toMatch(/[A-Z]{2,}\d{2,}/);
  });

  it('éléments de 3 m et éclisses', () => {
    const straight = run1('A', [P(0, 0), P(7200, 0)], 300, 50).axis;
    expect(trayLengths('dalle', straight, 1)).toEqual({ pieces: 3, joints: 2 });
    expect(trayLengths('fil', run1('A', [P(0, 0), P(3000, 0)], 300, 54, 'fil').axis, 1)).toEqual({ pieces: 1, joints: 0 });
    // coude entre 3 750 et 2 750 mm droits : 2 + 1 éléments, 3 éclisses (coude compris)
    expect(trayLengths('dalle', run1('A', [P(0, 0), P(4000, 0), P(4000, 3000)], 300, 50).axis, 1)).toEqual({ pieces: 3, joints: 3 });
  });
});

describe('tracé en plan', () => {
  it('coude arrondi au rayon intérieur, axe et sommets relus', () => {
    const corners = [P(0, 0, 2500), P(2000, 0, 2500), P(2000, 2000, 2500)];
    const o = trayOutline(corners, 300, 100);
    expect(o.points.length).toBe(8);
    expect(o.bulges.filter((b) => Math.abs(b) > 1e-9).length).toBe(2);
    const ax = trayAxis(o.points, o.bulges)!;
    expect(ax.width).toBeCloseTo(300, 6);
    expect(ax.rInt).toBeCloseTo(100, 6);
    expect(ax.corners.length).toBe(3);
    ax.corners.forEach((c, i) => (expect(c.x).toBeCloseTo(corners[i]!.x, 6), expect(c.y).toBeCloseTo(corners[i]!.y, 6), expect(c.z).toBeCloseTo(2500, 6)));
    // 2 × (2000 − 250) droits + quart de cercle de rayon d'axe 250
    expect(planPathLength(ax.path)).toBeCloseTo(3500 + (250 * Math.PI) / 2, 6);
    // stations : tangentes continues, altitude gardée
    const st = planStations(ax.path);
    expect(st[st.length - 1]!.s).toBeCloseTo(planPathLength(ax.path), 6);
    expect(st[st.length - 1]!.t.y).toBeCloseTo(1, 6);
  });

  it('angle vif (rayon 0) et ancien contour en onglet', () => {
    const corners = [P(0, 0), P(1000, 0), P(1000, 1000)];
    const o = trayOutline(corners, 200, 0);
    expect(o.bulges.every((b) => b === 0)).toBe(true);
    const legacy = trayAxis(ribbonOutline(corners, 200))!;
    expect(legacy.corners.length).toBe(3);
    expect(legacy.width).toBeCloseTo(200, 6);
    expect(planPathLength(legacy.path)).toBeCloseTo(2000, 6);
  });

  it('coude réduit si les segments sont trop courts', () => {
    const o = trayOutline([P(0, 0), P(150, 0), P(150, 1000)], 300, 100);
    const ax = trayAxis(o.points, o.bulges)!;
    expect(ax.corners[1]!.x).toBeCloseTo(150, 6);
    expect(ax.corners[1]!.y).toBeCloseTo(0, 6);
  });

  it('angles du catalogue au tracé', () => {
    const p = snapTurn(P(0, 0), P(1000, 0), P(1700, 650), [15, 30, 45, 90]);
    expect(Math.atan2(p.y, p.x - 1000) * (180 / Math.PI)).toBeCloseTo(45, 6);
    expect(Math.hypot(p.x - 1000, p.y)).toBeCloseTo(Math.hypot(700, 650), 6);
  });
});

describe('raccords des chemins de câbles', () => {
  it('coudes, tés, croix, réductions, changements de niveau, éclisses, embouts', () => {
    const z = 2500;
    const runs = [
      run1('A', [P(0, 0, z), P(4000, 0, z), P(4000, 3000, z)], 300, 50), // coude 90°
      run1('B', [P(2000, 150, z), P(2000, 1500, z)], 200, 50), // té sur A (côté gauche)
      run1('C', [P(2000, -150, z), P(2000, -1500, z)], 200, 50), // en face : croix
      run1('D', [P(4000, 3000, z), P(4000, 5000, z)], 200, 50), // réduction 300/200
      run1('E', [P(4000, 5000, z + 500), P(6000, 5000, z + 500)], 200, 50), // changement de niveau
      run1('F', [P(6000, 5000, z + 500), P(9000, 5000, z + 500)], 200, 50), // éclisse
    ];
    const f = detectTrayFittings(runs, 5);
    const by = (t: string) => f.filter((x) => x.type === t);
    expect(by('coude').length).toBe(1);
    expect(trayFittingLabel(by('coude')[0]!)).toBe('Coude 90° dalle marine 300 × 50');
    expect(by('croix').length).toBe(1);
    expect(by('te').length).toBe(0);
    expect(by('reduction').length).toBe(1);
    expect(trayFittingLabel(by('reduction')[0]!)).toBe('Réduction dalle marine 300/200 × 50');
    expect(by('niveau').length).toBe(1);
    expect(trayFittingLabel(by('niveau')[0]!)).toBe('Changement de niveau montant dalle marine 200 × 50');
    expect(by('eclisse').length).toBe(1);
    // bouts libres : départ de A, fin de B, fin de C, fin de F
    expect(by('embout').length).toBe(4);
    const te = detectTrayFittings(runs.filter((r) => r.handle !== 'C'), 5).filter((x) => x.type === 'te');
    expect(te.length).toBe(1);
    expect(trayFittingLabel(te[0]!)).toBe('Té dalle marine 300 × 50');
  });

  it('angle hors catalogue (dalle) et coudes façonnés (fil)', () => {
    const c = [P(0, 0), P(2000, 0), P(2000 + 1000 * Math.cos(Math.PI / 3), 1000 * Math.sin(Math.PI / 3))];
    const d = detectTrayFittings([run1('A', c, 300, 50)], 5).find((x) => x.type === 'coude')!;
    expect(trayFittingLabel(d)).toBe('Coude 60° dalle marine 300 × 50 (hors catalogue, à façonner)');
    const w = detectTrayFittings([run1('A', [P(0, 0), P(2000, 0), P(2000, 2000)], 300, 54, 'fil', 50)], 5).find((x) => x.type === 'coude')!;
    expect(trayFittingLabel(w)).toBe('Coude 90° fil 300 × 54 façonné');
  });
});

describe('maquettes 3D', () => {
  it('tôle en U fermée, volume = section × longueur développée', () => {
    const r = run1('A', [P(0, 0, 0), P(2000, 0, 0), P(2000, 2000, 0)], 300, 50);
    const st = planStations(r.axis.path);
    const m = sheetTrayMesh(st, 300, 50, 1);
    expect(closedMesh(m.indices)).toBe(true);
    const section = 300 * 1 + 2 * (50 - 1) * 1;
    // l'arc découpé en cordes raccourcit un peu la longueur
    expect(volume(m.positions, m.indices) / (section * planPathLength(r.axis.path))).toBeGreaterThan(0.995);
    expect(volume(m.positions, m.indices) / (section * planPathLength(r.axis.path))).toBeLessThan(1.001);
    // pièce verticale d'un changement de niveau : fermée elle aussi
    const v = sheetTrayMesh(riserStations(P(2000, 2000, 0), { x: 0, y: 1 }, 500, 50), 300, 50, 1);
    expect(closedMesh(v.indices)).toBe(true);
    expect(volume(v.positions, v.indices)).toBeCloseTo(section * 550, -1);
  });

  it('treillis de fils : longitudinaux tous les 50 mm, transversaux tous les 100 mm', () => {
    const r = run1('A', [P(0, 0, 0), P(3000, 0, 0)], 300, 54, 'fil', 50);
    const m = wireTrayMesh(planStations(r.axis.path), 300, 54, 4.5, 1);
    // aile de 54 mm : seulement le fil de bord ; 7 fils de fond + 2 fils de bord (2 anneaux chacun), 31 fils en U (4 anneaux)
    const rings = m.positions.length / 3 / 6;
    expect(rings).toBe(9 * 2 + 31 * 4);
    let zmax = -Infinity;
    for (let i = 2; i < m.positions.length; i += 3) zmax = Math.max(zmax, m.positions[i]!);
    expect(zmax).toBeCloseTo(54, 0);
  });
});

describe('commande CHEMINCABLE', () => {
  it('dalle marine par défaut, coude arrondi, métré, raccords et propriétés', async () => {
    const app = metierApp();
    await run(app, 'CHEMINCABLE', 'O', '300x50', '#0,0', '#4000,0', '#4000,3000', '');
    const t = app.doc.all().filter((e) => e.mep?.kind === 'tray') as Extract<Entity, { type: 'POLYLINE' }>[];
    expect(t.length).toBe(1);
    expect(t[0]!.mep).toMatchObject({ kind: 'tray', family: 'dalle', height: 50, radius: 100 });
    expect(t[0]!.bulges?.some((b) => Math.abs(b) > 1e-9)).toBe(true);
    const r = trayRuns(app)[0]!;
    expect(r.axis.corners[1]!.x).toBeCloseTo(4000, 6);
    expect(r.axis.path.points[0]!.z).toBeCloseTo(2500, 6);
    const rows = takeoff(app);
    const find = (s: string) => rows.find((x) => x[1] === s);
    expect(find('Chemin de câbles dalle marine 300 × 50')?.[3]).toBe('m');
    expect(find('Chemin de câbles dalle marine 300 × 50 — éléments de 3 m')?.[2]).toBe('3');
    expect(find('Coude 90° dalle marine 300 × 50')?.[2]).toBe('1');
    expect(find('Embout dalle marine 300 × 50')?.[2]).toBe('2');
    expect(find('Éclisse de jonction (entre éléments)')?.[2]).toBe('3');
    // propriétés : passage en fil, format le plus proche, rayon 50
    applyMepFields(app, t[0]!, { family: 'fil', format: 'custom', width: 300, height: 50, radius: 50 });
    const e2 = app.doc.get(t[0]!.handle) as Extract<Entity, { type: 'POLYLINE' }>;
    expect(e2.mep).toMatchObject({ family: 'fil', height: 54, radius: 50 });
    const r2 = trayRuns(app)[0]!;
    expect(r2.axis.rInt).toBeCloseTo(50, 6);
    expect(r2.axis.corners[1]!.x).toBeCloseTo(4000, 6);
    expect(clashStudy(app).length).toBe(0);
  });

  it('changement de niveau, départ en té, famille fil', async () => {
    const app = metierApp();
    await run(app, 'CHEMINCABLE', 'F', 'FI', 'O', '200x54', '#0,0', '#3000,0', 'N', '3000', '#6000,0', '');
    await run(app, 'CHEMINCABLE', '#1500,0', '#1500,2000', '');
    const runs = trayRuns(app);
    expect(runs.length).toBe(3);
    expect(runs.every((r) => r.family === 'fil')).toBe(true);
    expect(runs.map((r) => Math.round(r.axis.path.points[0]!.z))).toEqual([2500, 3000, 2500]);
    const f = detectTrayFittings(runs, 5);
    expect(f.filter((x) => x.type === 'niveau').length).toBe(1);
    expect(f.filter((x) => x.type === 'te').length).toBe(1);
  });
});
