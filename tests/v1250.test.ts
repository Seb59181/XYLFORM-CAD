/** 1.25.0 : gaines, dimensionnement, émetteurs, conflits, DQE, schémas et notes de calcul, blocs dynamiques, indices de révision. */
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { AppHost, type FormSpec, type FormValues } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { blockDefs } from '../src/app/commands/blocks';
import { setDynParams } from '../src/app/commands/dynblocks';
import { takeoff } from '../src/app/commands/mep';
import { mepObjects } from '../src/app/commands/mepCommon';
import { sizingStudy } from '../src/app/commands/mepDucts';
import { calcNoteBlocks, clashStudy, emitterStudy } from '../src/app/commands/mepStudies';
import { nextIndex } from '../src/app/commands/templates';
import { frameItems, layoutResolver } from '../src/app/layouts';
import { detectClashes } from '../src/core/mep/clash';
import { buildDqe, dqeRows, dqeSheet } from '../src/core/mep/dqe';
import { heatingDiagram, ventilationDiagram } from '../src/core/mep/diagrams';
import { detectDuctFittings, ductFittingLabel, equivalentDiameter, type DuctInput } from '../src/core/mep/ducts';
import { chooseFloor, chooseRadiator, radiatorPower, regimeOf } from '../src/core/mep/emitters';
import { ductResult, gravityCapacity, heatingFlow, pipeResult, probableFlow, sizeDuct, sizePipe } from '../src/core/mep/sizing';
import { DYN_FAMILIES, dynEntities, dynKey, dynParams } from '../src/core/dynblocks';
import { setSaveRedirect } from '../src/io/fileAccess';
import { buildReport, pdfSafe } from '../src/io/pdfReport';
import { loadProject, saveProject } from '../src/io/project';
import { writeXlsx } from '../src/io/xlsx';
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
/** Application métier dont les formulaires répondent avec leurs valeurs proposées, modifiées par `answers`. */
function metierApp(answers: Record<string, string | number | boolean> = {}) {
  const app = new AppHost(registerAll, kernel);
  app.set('metier', true);
  app.ui = { ...app.ui, form: async (spec: FormSpec) => Object.fromEntries(spec.fields.map((f) => [f.key, f.key in answers ? answers[f.key] : f.value])) as FormValues };
  return app;
}

describe('dimensionnement', () => {
  it('eau : vitesse et pertes de charge plausibles, plus petit diamètre retenu', () => {
    // 600 l/h dans du cuivre 16×1 (Ø int. 14 mm) : v ≈ 1,08 m/s
    const r = pipeResult('EF', 'cuivre', 16, 1, 600, 10, 0);
    expect(r.state.v).toBeCloseTo(600 / 3.6e6 / ((Math.PI * 0.014 ** 2) / 4), 6);
    expect(r.state.R).toBeGreaterThan(700);
    expect(r.state.R).toBeLessThan(1300);
    expect(r.ok).toBe(false); // > 1 000 Pa/m
    const best = sizePipe({ network: 'EF', material: 'cuivre' }, 600, 10, 2)!;
    expect(best.de).toBe(18);
    expect(best.result.ok).toBe(true);
    // chauffage : 1 m/s et 150 Pa/m au plus
    const ch = sizePipe({ network: 'CHA', material: 'multicouche' }, heatingFlow(10000, 10), 30, 5)!;
    expect(ch.result.state.v).toBeLessThanOrEqual(1);
    expect(ch.result.state.R).toBeLessThanOrEqual(150);
    expect(heatingFlow(1163, 10)).toBeCloseTo(100, 6);
  });

  it('simultanéité, évacuations, gaines', () => {
    expect(probableFlow({ lavabo: 1 })).toBeCloseTo(0.2, 6);
    expect(probableFlow({ evier: 1, lavabo: 1, douche: 1, wc: 1, lavelinge: 1 })).toBeCloseTo(0.92 * 0.4, 6);
    // PVC 100 à 1 % : capacité à mi-hauteur ≈ 2,5 l/s
    const c = gravityCapacity(94, 1);
    expect(c).toBeGreaterThan(2);
    expect(c).toBeLessThan(3);
    expect(equivalentDiameter({ shape: 'rect', w: 400, h: 200 })).toBeCloseTo(305, 0);
    const d = ductResult('SOU', { shape: 'round', w: 160, h: 160 }, 200, 10, 0);
    expect(d.state.v).toBeCloseTo(200 / 3600 / ((Math.PI * 0.16 ** 2) / 4), 6);
    expect(d.ok).toBe(true); // 2,76 m/s, ≈ 0,7 Pa/m
    expect(d.state.R).toBeGreaterThan(0.5);
    expect(d.state.R).toBeLessThan(1);
    expect(sizeDuct('SOU', 'round', 200, 10, 0)!.w).toBe(160);
    expect(sizeDuct('SOU', 'round', 300, 10, 0)!.w).toBe(200);
    const rect = sizeDuct('SOU', 'rect', 1500, 10, 0, 200)!;
    expect(rect.h).toBeLessThanOrEqual(200);
    expect(rect.result.ok).toBe(true);
  });
});

describe('émetteurs', () => {
  it('radiateur le plus court couvrant le besoin, plancher limité en surface', () => {
    const reg = regimeOf('75/65');
    expect(radiatorPower('22', 600, 1000, reg, 20)).toBeCloseTo(1700, 0);
    const c = chooseRadiator(1500, 20, reg, '22', 600);
    expect(c.length).toBe(900);
    expect(c.ok).toBe(true);
    // basse température : il faut un radiateur plus long
    expect(chooseRadiator(1500, 20, regimeOf('45/35'), '22', 600).length).toBeGreaterThan(900);
    const f = chooseFloor(1500, 20, 20, regimeOf('45/35'));
    expect(f.q).toBeCloseTo(1500 / 18, 6);
    expect(f.ok).toBe(true);
    expect(f.loops).toBeGreaterThanOrEqual(1);
    expect(chooseFloor(4000, 20, 20, regimeOf('45/35')).ok).toBe(false);
  });
});

describe('gaines et raccords', () => {
  const D = (handle: string, points: ReturnType<typeof P>[], shape: 'round' | 'rect', w: number, h = w): DuctInput => ({ handle, points, info: { kind: 'duct', network: 'SOU', shape, w, h } });
  it('coude, transition et té de piquage', () => {
    const list = detectDuctFittings([D('a', [P(0, 0), P(1000, 0), P(1000, 1000)], 'rect', 400, 200), D('b', [P(1000, 1000), P(1000, 2000)], 'round', 250), D('c', [P(500, 0), P(500, -800)], 'round', 160)], 1);
    const labels = list.map(ductFittingLabel).sort();
    expect(labels).toContain('Coude 90° 400×200');
    expect(labels).toContain('Transition 400×200/Ø250');
    expect(labels.some((l) => l.startsWith('Té réduit 400×200/Ø160'))).toBe(true);
  });
});

describe('conflits', () => {
  it('réseaux qui se croisent, traversée de mur, réseaux raccordés ignorés', () => {
    const wall = { handle: 'W', outline: [P(2000, -100), P(2000, 100), P(2200, 100), P(2200, -100)], z0: 0, z1: 2500, thickness: 200 };
    const runs = [
      { handle: 'A', label: 'A', points: [P(0, 0, 2000), P(4000, 0, 2000)], r: 50 },
      { handle: 'B', label: 'B', points: [P(1000, -1000, 2030), P(1000, 1000, 2030)], r: 50 },
      { handle: 'C', label: 'C', points: [P(3000, 0, 2000), P(3000, 900, 2000)], r: 20 },
    ];
    const list = detectClashes(runs, [{ ...wall, outline: [P(2000, -100), P(2200, -100), P(2200, 100), P(2000, 100)] }], [{ handle: 'S', label: 'Poutre', min: P(-10, 500, 1900), max: P(4000, 700, 2200) }], 20);
    expect(list.some((c) => c.kind === 'reseaux' && c.a === 'A' && c.b === 'B')).toBe(true);
    expect(list.some((c) => (c.a === 'A' && c.b === 'C') || (c.a === 'C' && c.b === 'A'))).toBe(false);
    const t = list.find((c) => c.kind === 'traversee')!;
    expect(t.a).toBe('A');
    expect(t.at.x).toBeCloseTo(2100, 6);
    expect(list.some((c) => c.kind === 'structure' && c.a === 'B')).toBe(true);
    expect(list.some((c) => c.kind === 'structure' && c.a === 'C')).toBe(true);
  });
});

describe('DQE et tableur', () => {
  it('lots numérotés, totaux, classeur à formules', () => {
    const rows = [['Lot', 'Désignation', 'Quantité', 'Unité'], ['Bâtiment', 'Mur 20', '14', 'm'], ['Bâtiment', 'Mur 10', '2,5', 'm'], ['Plomberie', 'Cuivre 16', '5,8', 'm']];
    const d = buildDqe(rows, { 'Mur 20': 100, 'Cuivre 16': 12.5 }, 0.1);
    expect(d.lots.map((l) => l.name)).toEqual(['Bâtiment', 'Plomberie']);
    expect(d.lots[0]!.lines[1]!.no).toBe('1.2');
    expect(d.totalHT).toBeCloseTo(1400 + 72.5, 6);
    expect(d.totalTTC).toBeCloseTo((1400 + 72.5) * 1.1, 6);
    expect(dqeRows(d).at(-1)![1]).toBe('Total TTC');
    expect(dqeRows(d).at(-1)![5]!.replace(/\s/g, '')).toBe('1619,75');
    const z = unzipSync(writeXlsx([dqeSheet(d, 'DQE test')]));
    expect(Object.keys(z)).toContain('xl/worksheets/sheet1.xml');
    const xml = strFromU8(z['xl/worksheets/sheet1.xml']!);
    expect(xml).toContain('<f>D5*E5</f>');
    expect(xml).toContain('SUM(F5:F6)');
    expect(xml).toContain('Cuivre 16');
  });
});

describe('notes de calcul PDF et schémas', () => {
  it('tableaux sur plusieurs pages, caractères hors police remplacés', () => {
    const rows = [['A', 'B'], ...Array.from({ length: 120 }, (_, i) => [`ligne ${i}`, String(i)])];
    const pages = buildReport({ title: 'Note', project: 'P' }, [{ kind: 'h1', text: 'Titre' }, { kind: 'table', rows }]);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.every((p) => p.items.some((it) => it.kind === 'text' && it.text.startsWith('Page ')))).toBe(true);
    expect(pdfSafe('Φ = 12 W, θ ≤ 20 → ok')).toBe('P = 12 W, t <= 20 -> ok');
    const h = heatingDiagram([{ room: 'Séjour', emitter: 'Rad', power: 1200, flow: 100 }], { label: 'Chaudière', regime: '70/55' });
    expect(h.items.some((i) => i.kind === 'text' && i.text === 'Séjour')).toBe(true);
    const v = ventilationDiagram([{ room: 'Cuisine', flow: 105, kind: 'extract' }], { label: 'VMC', doubleFlow: false });
    expect(v.items.some((i) => i.kind === 'text' && i.text.includes('105'))).toBe(true);
  });
});

describe('module métier de bout en bout', () => {
  it('pièces, gaines, tuyaux : RACCORDS, DIMENSIONNER, EMETTEURS, CONFLITS, DQE, NOTECALCUL', async () => {
    const app = metierApp();
    await run(app, 'MUR', '#0,0', '#5000,0', '#5000,4000', '#0,4000', 'C');
    await run(app, 'LOCAL', '#2500,2000', '');
    // gaine ronde avec un coude, qui traverse le mur de droite
    await run(app, 'GAINE', '#1000,1000', '#6000,1000', '#6000,3000', '');
    // tuyau d'eau froide qui croise la gaine à la même hauteur
    await run(app, 'TUYAU', 'P', '#3000,-500', '#3000,3500', '');
    const o = mepObjects(app);
    expect(o.ducts.length).toBe(1);
    expect(o.ducts[0]!.points[0]!.z).toBe(2400);
    expect(o.pipes.length).toBe(1);
    // le tuyau est posé à 0 : on le remonte à l'axe de la gaine
    app.doc.replaceEntity(o.pipes[0]!.handle, { points: o.pipes[0]!.points.map((p) => ({ ...p, z: 2400 })) } as never);
    // métré : longueur de gaine et coude
    const rows = takeoff(app);
    expect(rows.some((r) => r[0] === 'Ventilation' && r[1]!.includes('Ø160') && r[2] === '7')).toBe(true);
    expect(rows.some((r) => r[1]!.includes('Coude 90° Ø160'))).toBe(true);
    // débits puis dimensionnement
    app.doc.replaceEntity(o.ducts[0]!.handle, { mep: { ...o.ducts[0]!.info, flow: 300 } } as never);
    const lines = sizingStudy(app, [o.ducts[0]!.handle, o.pipes[0]!.handle]);
    const dl = lines.find((l) => l.kind === 'duct')!;
    expect(dl.ok).toBe(false);
    expect(dl.apply?.w).toBe(200);
    expect(lines.find((l) => l.kind === 'pipe')!.note).toContain('débit non renseigné');
    await run(app, 'DIMENSIONNER', '', 'A', 'Q');
    expect(mepObjects(app).ducts[0]!.info.w).toBe(200);
    // émetteurs : un radiateur pour la pièce, étiquette mise à jour
    const em = emitterStudy(app);
    expect(em.lines.length).toBe(1);
    expect(em.lines[0]!.text).toMatch(/^Radiateur T22 600 × \d+/);
    await run(app, 'EMETTEURS', '');
    expect(mepObjects(app).rooms[0]!.info.emitter?.kind).toBe('radiator');
    // conflits : gaine / tuyau, traversée de mur
    const cl = clashStudy(app, 20);
    expect(cl.some((c) => c.kind === 'reseaux')).toBe(true);
    expect(cl.some((c) => c.kind === 'traversee')).toBe(true);
    await run(app, 'CONFLITS', '');
    expect(app.doc.all().some((e) => e.mep?.kind === 'label' && e.mep.of === 'reservations')).toBe(true);
    // DQE en classeur et note de calcul en PDF
    const files: { name: string; bytes: Uint8Array }[] = [];
    const prev = setSaveRedirect(async (bytes, opts) => (files.push({ name: opts.name, bytes }), { name: opts.name }));
    try {
      await run(app, 'DQE', 'X');
      await run(app, 'NOTECALCUL');
      await tick();
    } finally {
      setSaveRedirect(prev);
    }
    expect(files.some((f) => f.name.endsWith('-dqe.xlsx') && f.bytes[0] === 0x50)).toBe(true);
    const pdf = files.find((f) => f.name.endsWith('note-de-calcul.pdf'))!;
    expect(new TextDecoder().decode(pdf.bytes.slice(0, 5))).toBe('%PDF-');
    const titles = calcNoteBlocks(app).filter((b) => b.kind === 'h1').map((b) => (b as { text: string }).text);
    expect(titles).toEqual(expect.arrayContaining(['Hypothèses', 'Déperditions par pièce', 'Émetteurs de chauffage', 'Dimensionnement des réseaux', 'Conflits et réservations', 'Schéma de principe — chauffage', 'Métré']));
    // schéma de principe dans le dessin (groupe)
    await run(app, 'SCHEMAPRINCIPE', 'C', '#0,-2000');
    expect(app.doc.groups.some((g) => g.name.startsWith('Schema'))).toBe(true);
    // enregistrement : gaine et émetteur conservés
    const other = new AppHost(registerAll, kernel);
    await loadProject(other, await saveProject(app), 't.xcad');
    other.set('metier', true);
    expect(mepObjects(other).ducts[0]!.info.flow).toBe(300);
    expect(mepObjects(other).rooms[0]!.info.emitter).toBeTruthy();
  });
});

describe('blocs dynamiques', () => {
  it('familles valides, clé stable, géométrie à l’échelle', () => {
    for (const f of DYN_FAMILIES) expect(dynEntities({ family: f.id, params: dynParams(f) }, 1).length).toBeGreaterThan(0);
    const f = DYN_FAMILIES[0]!;
    expect(dynKey('porte', dynParams(f, { L: 900 }))).toBe(dynKey('porte', dynParams(f, { L: '900' })));
    expect(dynParams(f, { L: 99999 }).L).toBe(2000);
    const big = dynEntities({ family: 'porte', params: { L: 900 } }, 1).find((e) => e.type === 'LINE' && e.start.x > 0) as Extract<Entity, { type: 'LINE' }>;
    expect(big.start.x).toBe(900);
  });

  it('BLOCDYN pose, les Propriétés modifient, les définitions inutiles disparaissent', async () => {
    const app = metierApp({ L: 900 });
    await run(app, 'BLOCDYN', 'PO', '#0,0', '#2000,0', '');
    const ins = app.doc.all().filter((e): e is Extract<Entity, { type: 'UNDERLAY' }> => e.type === 'UNDERLAY');
    expect(ins.length).toBe(2);
    expect(ins[0]!.ref).toBe(ins[1]!.ref);
    expect(ins[0]!.dyn?.params.L).toBe(900);
    expect(ins[0]!.bounds.max.x - ins[0]!.bounds.min.x).toBeCloseTo(900, 6);
    expect(blockDefs(app).length).toBe(0);
    setDynParams(app, ins[0]!.handle, { L: 1200, sens: 'D' });
    const a = app.doc.get(ins[0]!.handle) as Extract<Entity, { type: 'UNDERLAY' }>;
    expect(a.ref).not.toBe(ins[1]!.ref);
    expect(a.bounds.max.x - a.bounds.min.x).toBeCloseTo(1200, 6);
    setDynParams(app, ins[1]!.handle, { L: 1200, sens: 'D' });
    expect(Object.values(app.doc.underlays).filter((d) => d.dyn).length).toBe(1);
    const other = new AppHost(registerAll, kernel);
    await loadProject(other, await saveProject(app), 't.xcad');
    const b = other.doc.get(ins[0]!.handle) as Extract<Entity, { type: 'UNDERLAY' }>;
    expect(b.dyn?.params.sens).toBe('D');
    expect(other.doc.underlays[b.ref]?.dyn).toBe('porte');
    // MODIFDYN sur la sélection
    app.selection.set([ins[0]!.handle, ins[1]!.handle]);
    const app2 = app;
    app2.ui = { ...app2.ui, form: async (spec: FormSpec) => Object.fromEntries(spec.fields.map((f) => [f.key, f.key === 'L' ? 700 : f.value])) };
    await run(app2, 'MODIFDYN');
    expect((app.doc.get(ins[1]!.handle) as Extract<Entity, { type: 'UNDERLAY' }>).dyn?.params.L).toBe(700);
  });
});

describe('indices de révision', () => {
  it('indice suivant', () => {
    expect(nextIndex(undefined)).toBe('A');
    expect(nextIndex('A')).toBe('B');
    expect(nextIndex('Z')).toBe('AA');
    expect(nextIndex('AZ')).toBe('BA');
    expect(nextIndex('3')).toBe('4');
  });

  it('INDICES ajoute, modifie, supprime ; tableau au-dessus du cartouche ; champ INDICE', async () => {
    const app = metierApp({ description: 'Première diffusion', author: 'SB' });
    await run(app, 'INDICES', 'A');
    expect(app.doc.layouts.length).toBe(1);
    let l = app.doc.layouts[0]!;
    expect(l.revisions?.[0]).toMatchObject({ index: 'A', description: 'Première diffusion', author: 'SB' });
    app.ui = { ...app.ui, form: async (spec: FormSpec) => Object.fromEntries(spec.fields.map((f) => [f.key, f.key === 'description' ? 'Ajout des gaines' : f.value])) };
    await run(app, 'INDICES', 'A');
    l = app.doc.layouts[0]!;
    expect(l.revisions!.map((r) => r.index)).toEqual(['A', 'B']);
    expect(layoutResolver(app, l)('INDICE')).toBe('B');
    const texts = frameItems(app, l, '1/1').filter((i) => i.kind === 'text').map((i) => (i as { text: string }).text);
    expect(texts).toEqual(expect.arrayContaining(['Ind.', 'Modification', 'Ajout des gaines', 'Première diffusion']));
    expect(texts.some((t) => t.includes('Ind. B'))).toBe(true);
    // les fenêtres sont remontées au-dessus du tableau
    for (const vp of l.viewports) if (vp.x + vp.w > 210) expect(vp.y).toBeGreaterThanOrEqual(10 + 30 + 15);
    await run(app, 'INDICES', 'S');
    expect(app.doc.layouts[0]!.revisions!.map((r) => r.index)).toEqual(['A']);
  });
});
