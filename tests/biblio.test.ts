/** Bibliothèques métier : lecture d'un DXF de blocs, classement, familles à variantes, pose, Tab. */
import { describe, expect, it } from 'vitest';
import { makeThumb, primeLibraries } from '../src/app/biblio';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { biblioTab, requestPlacement } from '../src/app/commands/biblio';
import { mepObjects } from '../src/app/commands/mepCommon';
import { blockBaseName, classify, defaultHeightMm, deviceTypeOf, isJunkBlock, parseFamily, prettyName } from '../src/core/biblio/classify';
import { buildLibrary, symbolFor } from '../src/core/biblio/library';
import type { Entity, NewEntity } from '../src/core/document/Document';
import { readDxfLibrary } from '../src/io/dxf';
import type { KernelClient } from '../src/kernel/KernelClient';
import { shownMenus } from '../src/ui/MenuBar';

const kernel = { status: 'idle', busy: 0, generation: 0, onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const tick = () => new Promise((r) => setTimeout(r, 0));
async function run(app: AppHost, ...inputs: string[]) {
  for (const s of inputs) {
    app.processor.submit(s);
    await tick();
    await tick();
  }
}

const square = (layer = '0'): NewEntity => ({ type: 'POLYLINE', points: [{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 10, y: 10, z: 0 }, { x: 0, y: 10, z: 0 }], closed: true, layer } as NewEntity);

describe('classement des symboles', () => {
  it('métier et type d’après le calque puis le nom', () => {
    expect(classify('Prise 2P+T_ Encastré', 'BUREAU_ELEC_CFO')).toEqual({ trade: 'elec', type: 'Prises et alimentations' });
    expect(classify('BAES', 'BUREAU_ELEC_Eclairage_de_secu').type).toBe('Éclairage de sécurité');
    expect(classify('DAAF', 'V_DESENFUMAGE')).toEqual({ trade: 'elec', type: 'Détection incendie' });
    expect(classify('Chaudière murale', 'C_CHAUFFAGE').trade).toBe('chauffage');
    expect(classify('Bouche hygro', 'V_VMC').trade).toBe('ventilation');
  });

  it('copies d’export fusionnées, débris écartés', () => {
    expect(blockBaseName('Prise_A0AR1EXYXI')).toBe('Prise');
    expect(isJunkBlock('Hachurage_A0AR1EXYXI')).toBe(true);
    expect(isJunkBlock('Prise 2P+T')).toBe(false);
  });

  it('variantes lues dans le nom', () => {
    const f = parseFamily('Chaudière condensation 24kW (Ventouse Ø125)');
    expect(f.params.Puissance).toBe('24 kW');
    expect(f.params['Évacuation']).toBe('Ventouse Ø125');
    expect(prettyName('Coude_87_3°')).toContain('87,3°');
  });

  it('hauteurs de pose et appareils comptés', () => {
    const cls = classify('Prise 2P+T', 'BUREAU_ELEC_CFO');
    expect(defaultHeightMm('Prise 2P+T', cls)).toBe(300);
    expect(deviceTypeOf('Prise 2P+T', cls)).toBe('socket');
    expect(defaultHeightMm('Thermostat', classify('Thermostat', 'BUREAU_ELEC_CFA'))).toBe(1500);
  });
});

/** DXF minimal : deux blocs posés (dont une copie d'export) et un débris. */
const DXF = [
  '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER',
  '0', 'LAYER', '2', 'BUREAU_ELEC_CFO', '70', '0', '62', '1',
  '0', 'ENDTAB', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'BLOCKS',
  '0', 'BLOCK', '8', '0', '2', 'Prise 2P+T_ Encastre', '70', '0', '10', '5', '20', '5', '30', '0',
  '0', 'LWPOLYLINE', '8', '0', '90', '4', '70', '1', '10', '0', '20', '0', '10', '10', '20', '0', '10', '10', '20', '10', '10', '0', '20', '10',
  '0', 'TEXT', '8', '0', '10', '5', '20', '5', '30', '0', '40', '2', '1', 'PC',
  '0', 'ENDBLK',
  '0', 'BLOCK', '8', '0', '2', 'Prise 2P+T_ Encastre_A0AR1EXYXI', '70', '0', '10', '0', '20', '0', '30', '0',
  '0', 'LINE', '8', '0', '10', '0', '20', '0', '30', '0', '11', '1', '21', '0', '31', '0',
  '0', 'ENDBLK',
  '0', 'BLOCK', '8', '0', '2', 'Prise 2P+T_ Saillie', '70', '0', '10', '0', '20', '0', '30', '0',
  '0', 'CIRCLE', '8', '0', '10', '0', '20', '0', '30', '0', '40', '4',
  '0', 'ENDBLK',
  '0', 'BLOCK', '8', '0', '2', 'Hachurage', '70', '0', '10', '0', '20', '0', '30', '0',
  '0', 'LINE', '8', '0', '10', '0', '20', '0', '30', '0', '11', '1', '21', '1', '31', '0',
  '0', 'ENDBLK',
  '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES',
  '0', 'INSERT', '8', 'BUREAU_ELEC_CFO', '2', 'Prise 2P+T_ Encastre', '10', '100', '20', '0', '30', '0',
  '0', 'INSERT', '8', 'BUREAU_ELEC_CFO', '2', 'Prise 2P+T_ Encastre', '10', '200', '20', '0', '30', '0',
  '0', 'INSERT', '8', 'BUREAU_ELEC_CFO', '2', 'Prise 2P+T_ Encastre_A0AR1EXYXI', '10', '300', '20', '0', '30', '0',
  '0', 'INSERT', '8', 'BUREAU_ELEC_CFO', '2', 'Prise 2P+T_ Saillie', '10', '400', '20', '0', '30', '0',
  '0', 'INSERT', '8', '0', '2', 'Hachurage', '10', '500', '20', '0', '30', '0',
  '0', 'TEXT', '8', 'BUREAU_ELEC_CFO', '10', '0', '20', '50', '30', '0', '40', '5', '1', 'PRISES',
  '0', 'ENDSEC', '0', 'EOF',
].join('\n');

function sampleLibrary() {
  const r = readDxfLibrary(DXF);
  return buildLibrary({ blocks: r.blocks, layers: r.layers.map((l) => ({ name: l.name, color: l.color })), units: r.insunits }, { id: 'test', name: 'Test', source: 'test.dxf' });
}

describe('lecture d’une bibliothèque DXF', () => {
  it('blocs posés, ramenés au point de base, avec le calque de pose', () => {
    const r = readDxfLibrary(DXF);
    const b = r.blocks.find((x) => x.name === 'Prise 2P+T_ Encastre')!;
    expect(b.uses).toBe(2);
    expect(b.layer).toBe('BUREAU_ELEC_CFO');
    const pl = b.entities.find((e) => e.type === 'POLYLINE') as Extract<Entity, { type: 'POLYLINE' }>;
    expect(pl.points[0]).toMatchObject({ x: -5, y: -5 });
    expect(b.entities.some((e) => e.type === 'TEXT')).toBe(true);
    expect(r.texts.map((t) => t.text)).toContain('PRISES');
    expect(r.insunits).toBe(4);
  });

  it('famille à variantes, copie d’export fusionnée, débris écarté', () => {
    const { library, report } = sampleLibrary();
    expect(report.merged).toBe(1);
    expect(report.ignored).toContain('Hachurage');
    expect(library.families).toHaveLength(1);
    const f = library.families[0]!;
    expect(f.trade).toBe('elec');
    expect(f.symbols).toHaveLength(2);
    expect(f.params.map((p) => p.label)).toEqual(['Pose']);
    expect(f.heightMm).toBe(300);
    expect(f.device).toBe('socket');
    // le bloc d'origine est gardé tel quel (texte compris), calque 0 → calque de pose
    const enc = f.symbols.find((s) => s.block === 'Prise 2P+T_ Encastre')!;
    expect(enc.entities.every((e) => e.layer === 'BUREAU_ELEC_CFO')).toBe(true);
    expect(enc.entities.some((e) => e.type === 'TEXT')).toBe(true);
    expect(symbolFor(f, { Pose: f.symbols[1]!.variant.Pose! }).block).toBe(f.symbols[1]!.block);
  });

  it('vignette : traits et textes du bloc d’origine', () => {
    const t = makeThumb([square(), { type: 'TEXT', position: { x: 5, y: 5, z: 0 }, height: 2, text: 'PC', rotation: 0, align: 'center', valign: 'middle' } as NewEntity]);
    expect(t.strokes).toHaveLength(1);
    expect(t.texts[0]).toMatchObject({ text: 'PC', anchor: 'middle' });
  });
});

describe('pose depuis la palette', () => {
  const metierApp = () => {
    const app = new AppHost(registerAll, kernel);
    app.set('metier', true);
    primeLibraries([sampleLibrary().library]);
    return app;
  };

  it('palette à part : disponible sans le module métier (1.17.0)', () => {
    const app = new AppHost(registerAll, kernel);
    expect(app.registry.resolve('BIBLIO')).not.toBeNull();
    expect(biblioTab(app)).toBe(false);
    expect(shownMenus(app).some((m) => m.items.some((i) => typeof i === 'object' && 'cmd' in i && i.cmd === 'BIBLIO'))).toBe(true);
  });

  it('sans le module métier, Tab ne tourne que les symboles venus des bibliothèques', () => {
    const app = new AppHost(registerAll, kernel);
    app.addEntity({ type: 'LINE', start: { x: 0, y: 0, z: 0 }, end: { x: 1, y: 0, z: 0 } });
    app.selection.set(app.doc.all().map((e) => e.handle));
    expect(biblioTab(app)).toBe(false);
  });

  it('pose libre : bloc d’origine, hauteur Z, Tab = +90°, appareil compté', async () => {
    const app = metierApp();
    const f = sampleLibrary().library.families[0]!;
    requestPlacement(app, { lib: 'test', family: f.id, settings: { variant: { ...f.symbols[0]!.variant }, heightMm: 300, scale: 1, rotation: 0 } });
    await tick();
    await tick();
    expect(biblioTab(app)).toBe(true); // pendant la pose
    await run(app, '1000,2000', '');
    const ins = app.doc.all().filter((e): e is Extract<Entity, { type: 'UNDERLAY' }> => e.type === 'UNDERLAY');
    expect(ins).toHaveLength(1);
    const e = ins[0]!;
    expect(app.doc.underlays[e.ref]!.name).toBe(f.symbols[0]!.block);
    expect(e.position).toMatchObject({ x: 1000, y: 2000, z: 300 });
    expect(e.rotation).toBeCloseTo(Math.PI / 2);
    expect(e.layer).toBe('BUREAU_ELEC_CFO');
    expect(mepObjects(app).devices.map((d) => d.info.device)).toEqual(['socket']);
    // symbole sélectionné : Tab tourne encore de 90°, annulable
    app.selection.set([e.handle]);
    expect(biblioTab(app)).toBe(true);
    expect((app.doc.get(e.handle) as typeof e).rotation).toBeCloseTo(Math.PI);
    app.doc.undo();
    expect((app.doc.get(e.handle) as typeof e).rotation).toBeCloseTo(Math.PI / 2);
  });

  it('Rotation, HauteurZ, Échelle en options ; une deuxième pose réutilise le bloc', async () => {
    const app = metierApp();
    const f = sampleLibrary().library.families[0]!;
    requestPlacement(app, { lib: 'test', family: f.id, settings: { variant: { ...f.symbols[1]!.variant }, heightMm: 0, scale: 1, rotation: 0 }, layer: 'Mes prises' });
    await tick();
    await tick();
    await run(app, 'R', '45', 'H', '1100', 'E', '2', '0,0', '100,0', '');
    const ins = app.doc.all().filter((e): e is Extract<Entity, { type: 'UNDERLAY' }> => e.type === 'UNDERLAY');
    expect(ins).toHaveLength(2);
    expect(ins[0]!.rotation).toBeCloseTo(Math.PI / 4);
    expect(ins[0]!.position.z).toBe(1100);
    expect(ins[0]!.scale).toBe(2);
    expect(ins[0]!.layer).toBe('Mes prises');
    expect(ins[0]!.ref).toBe(ins[1]!.ref);
  });
});
