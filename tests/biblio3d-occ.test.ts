/**
 * 1.28.0 : pièces 3D dans les bibliothèques avec le vrai noyau (OCC=1) : enregistrer un solide,
 * le reposer en solide indépendant (rotation, hauteur, Tab), copies, remplacement, .xlib, dossier
 * STEP/STL.
 */
import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import initOpenCascade from 'opencascade.js/dist/node.js';
import Module from 'manifold-3d';
import { OccKernel } from '../src/kernel/OccKernel';
import { run as runKernel } from '../src/kernel/dispatch';
import type { KernelRequest, SolidResult } from '../src/kernel/protocol';
import type { KernelClient } from '../src/kernel/KernelClient';
import { AppHost, type FormSpec } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { exportXlib, importXlib, libraries, loadLibraries, PERSO_LIB_ID, primeLibraries } from '../src/app/biblio';
import { biblioTab, copiesOf, replaceCopies, requestPlacement } from '../src/app/commands/biblio';
import type { BiblioLibrary } from '../src/core/biblio/library';
import type { Entity, NewEntity } from '../src/core/document/Document';
import { translation } from '../src/core/math/affine';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

const tick = () => new Promise((r) => setTimeout(r, 0));
const until = async (f: () => boolean, ms = 30000) => {
  const t = Date.now();
  while (!f() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 5));
};
type Solid = Extract<Entity, { type: '3DSOLID' }>;
const near = (a: number, b: number, tol = 1e-4) => expect(Math.abs(a - b)).toBeLessThan(tol);

/** Cube STL ASCII de côté `a` (mm), coin à l'origine. */
function cubeStl(a: number): string {
  const v = (i: number) => [i & 1 ? a : 0, i & 2 ? a : 0, i & 4 ? a : 0];
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const out = ['solid cube'];
  for (const [a0, b, c, d] of quads)
    for (const t of [[a0!, b!, c!], [a0!, c!, d!]]) {
      out.push(' facet normal 0 0 0', '  outer loop');
      for (const i of t) out.push(`   vertex ${v(i).join(' ')}`);
      out.push('  endloop', ' endfacet');
    }
  out.push('endsolid cube');
  return out.join('\n');
}

describe.skipIf(!process.env.OCC)('pièces 3D des bibliothèques (noyau)', () => {
  let app: AppHost;
  let overrides: Record<string, string | number | boolean> = {};
  let picked: File[] = [];
  const logs: string[] = [];
  beforeAll(async () => {
    const k = new OccKernel(await initOpenCascade());
    const wasm = await Module();
    wasm.setup();
    k.manifold = wasm;
    const kernel = {
      status: 'ready', busy: 0, generation: 0, ready: Promise.resolve(), start: () => Promise.resolve(), onStatus: () => () => undefined, onProgress: () => () => undefined,
      solid: (r: KernelRequest) => Promise.resolve(runKernel(k, r)),
      call: (r: KernelRequest) => Promise.resolve(runKernel(k, r)),
    } as unknown as KernelClient;
    app = new AppHost(registerAll, kernel);
    const orig = app.log.bind(app);
    app.log = (m: string, ...rest: unknown[]) => (logs.push(m), (orig as (...a: unknown[]) => void)(m, ...rest));
    app.ui = { ...app.ui, form: async (spec: FormSpec) => Object.fromEntries(spec.fields.map((f) => [f.key, overrides[f.key] ?? f.value])), openFiles: async () => picked };
  }, 60_000);

  async function cmd(...inputs: (string | { x: number; y: number; z: number })[]) {
    for (const s of inputs) {
      if (typeof s === 'string') app.processor.submit(s);
      else app.processor.pick(s);
      await tick();
      await until(() => !!app.activeSpec || app.processor.isIdle, 60000);
    }
    await until(() => app.processor.isIdle, 120000);
  }
  const solids = () => app.doc.all().filter((e): e is Solid => e.type === '3DSOLID');
  const placed = () => solids().filter((e) => !!e.biblio);
  const bb = (e: Solid) => e.display.bbox;

  it('BIBLIOAJOUTER enregistre un solide du dessin, ramené au point de base', async () => {
    const r = await app.kernel.solid({ op: 'box', corner: { x: 100, y: 100, z: 0 }, size: { x: 10, y: 20, z: 30 } });
    const h = app.addSolid(r, 'Caisse');
    app.doc.replaceEntity(h, { color: '#ff8800', material: 'chene' } as Partial<NewEntity>);
    app.selection.set([h]);
    overrides = { name: 'Caisse bois', tags: 'meuble' };
    await cmd('BIBLIOAJOUTER', { x: 100, y: 100, z: 0 });
    await loadLibraries();
    const perso = libraries()!.find((l) => l.id === PERSO_LIB_ID)!;
    const fam = perso.families.find((f) => f.name === 'Caisse bois')!;
    expect(fam).toBeTruthy();
    const sym = fam.symbols[0]!;
    expect(sym.entities).toHaveLength(0);
    expect(sym.solids).toHaveLength(1);
    const p = sym.solids![0]!;
    expect(p).toMatchObject({ name: 'Caisse', color: '#ff8800', material: 'chene' });
    near(p.bbox.min.x, 0), near(p.bbox.max.x, 10), near(p.bbox.max.y, 20), near(p.bbox.max.z, 30);
    expect(p.data.length).toBeGreaterThan(100);
    // le dessin n'a pas changé : le solide d'origine est toujours là, sans repère
    expect(solids()).toHaveLength(1);
    expect(solids()[0]!.biblio).toBeUndefined();
  }, 60_000);

  it('BIBLIOPOSER : solide indépendant à la place voulue (rotation, hauteur Z), repéré', async () => {
    const perso = libraries()!.find((l) => l.id === PERSO_LIB_ID)!;
    const fam = perso.families.find((f) => f.name === 'Caisse bois')!;
    requestPlacement(app, { lib: perso.id, family: fam.id, settings: { variant: {}, heightMm: 500, scale: 1, rotation: 90 }, at: { x: 1000, y: 0, z: 0 } });
    await until(() => placed().length === 1);
    await until(() => app.processor.isIdle);
    const s = placed()[0]!;
    expect(s.name).toBe('Caisse');
    expect(s.material).toBe('chene');
    near(s.display.volume, 6000, 1e-3);
    // rotation de 90° autour du point de base : x ∈ [980, 1000], y ∈ [0, 10], z ∈ [500, 530]
    near(bb(s).min.x, 980, 1e-3), near(bb(s).max.x, 1000, 1e-3), near(bb(s).min.y, 0, 1e-3), near(bb(s).max.y, 10, 1e-3), near(bb(s).min.z, 500, 1e-3);
    expect(s.biblio).toMatchObject({ lib: perso.id, family: fam.id, counted: true });
    expect(copiesOf(app, fam)).toEqual([s.handle]);
  }, 60_000);

  it('Tab tourne la pièce posée de 90° autour de son point d’insertion', async () => {
    const s = placed()[0]!;
    app.selection.set([s.handle]);
    expect(biblioTab(app)).toBe(true);
    await until(() => app.doc.get(s.handle) !== s);
    const t = app.doc.get(s.handle) as Solid;
    // 180° au total : x ∈ [990, 1000], y ∈ [-20, 0]
    near(bb(t).min.x, 990, 1e-3), near(bb(t).max.x, 1000, 1e-3), near(bb(t).min.y, -20, 1e-3), near(bb(t).max.y, 0, 1e-3);
    near(t.biblio!.matrix[3], 1000, 1e-6);
  }, 60_000);

  it('une copie (COPIER) est une nouvelle pose ; le déplacement suit le repère', async () => {
    const s = placed()[0]!;
    const [c] = await app.copyEntities([s.handle], [translation({ x: 0, y: 300, z: 0 })], 'Copier');
    const copy = app.doc.get(c!) as Solid;
    expect(copy.biblio!.copy).not.toBe(s.biblio!.copy);
    near(copy.biblio!.matrix[7], 300, 1e-6);
    app.doc.removeEntity(c!);
  }, 60_000);

  it('BIBLIOREMPLACER : la pièce 3D devient un symbole 2D à la même place', async () => {
    const perso = libraries()!.find((l) => l.id === PERSO_LIB_ID)!;
    const rond = { id: 'rond', name: 'Rond', trade: 'commun', type: 'Repères', heightMm: 0, params: [], symbols: [{ block: 'Rond', variant: {}, layer: '0', entities: [{ type: 'CIRCLE', center: { x: 0, y: 0, z: 0 }, radius: 5, layer: '0' } as NewEntity] }] };
    primeLibraries([...libraries()!.filter((l) => l.id !== perso.id), { ...perso, families: [...perso.families, rond] } as BiblioLibrary]);
    const s = placed()[0]!;
    const lib = libraries()!.find((l) => l.id === perso.id)!;
    const n = await replaceCopies(app, undefined, [s.handle], lib, lib.families.find((f) => f.id === 'rond')!);
    expect(n).toBe(1);
    expect(placed()).toHaveLength(0);
    const ins = app.doc.all().find((e) => e.type === 'UNDERLAY') as Extract<Entity, { type: 'UNDERLAY' }>;
    near(ins.position.x, 1000, 1e-6), near(ins.position.z, 500, 1e-6);
    near(ins.rotation, Math.PI, 1e-9);
    // et retour : le symbole 2D redevient la pièce 3D
    const caisse = lib.families.find((f) => f.name === 'Caisse bois')!;
    expect(await replaceCopies(app, undefined, [ins.handle], lib, caisse)).toBe(1);
    expect(app.doc.all().some((e) => e.type === 'UNDERLAY')).toBe(false);
    near(bb(placed()[0]!).min.z, 500, 1e-3);
  }, 60_000);

  it('.xlib : les pièces 3D voyagent avec la bibliothèque', async () => {
    const perso = libraries()!.find((l) => l.id === PERSO_LIB_ID)!;
    const back = await importXlib(await exportXlib(perso));
    const p = back.libraries[0]!.families.find((f) => f.name === 'Caisse bois')!.symbols[0]!.solids![0]!;
    expect(p.data).toBe(perso.families.find((f) => f.name === 'Caisse bois')!.symbols[0]!.solids![0]!.data);
  }, 60_000);

  it('BIBLIODOSSIER : fichiers STEP et STL deviennent des pièces 3D', async () => {
    const r = (await app.kernel.solid({ op: 'cylinder', center: { x: 50, y: 50, z: 10 }, radius: 5, height: 40 })) as SolidResult;
    const step = await app.kernel.call<Uint8Array>({ op: 'exportStep', shapeIds: [r.shapeId] });
    const file = (name: string, data: BlobPart) => {
      const f = new File([data], name);
      Object.defineProperty(f, 'webkitRelativePath', { value: `Pieces/Visserie/${name}` });
      return f;
    };
    picked = [file('Entretoise_M5.step', step as BlobPart), file('Cube_20.stl', cubeStl(20))];
    overrides = { meshUnit: 'Millimeters' };
    await cmd('BIBLIODOSSIER');
    await until(() => !!libraries()?.some((l) => l.name === 'Pieces'));
    const lib = libraries()!.find((l) => l.name === 'Pieces')!;
    expect(lib.units).toBe(4);
    const ent = lib.families.find((f) => f.name === 'Entretoise M5')!;
    const cube = lib.families.find((f) => f.name === 'Cube 20')!;
    expect(ent.type).toBe('Visserie');
    // centre en plan, posé sur son dessous
    const pe = ent.symbols[0]!.solids![0]!;
    near(pe.bbox.min.x, -5, 1e-2), near(pe.bbox.max.x, 5, 1e-2), near(pe.bbox.min.z, 0, 1e-2), near(pe.bbox.max.z, 40, 1e-2);
    // le cube a son coin à l'origine : origine gardée
    const pc = cube.symbols[0]!.solids![0]!;
    near(pc.bbox.min.x, 0, 1e-3), near(pc.bbox.max.z, 20, 1e-3);
    // posé dans le dessin : corps maillé de 20 mm de côté
    const before = placed().length;
    requestPlacement(app, { lib: lib.id, family: cube.id, settings: { variant: {}, heightMm: 0, scale: 1, rotation: 0 }, at: { x: 0, y: 0, z: 0 } });
    await until(() => placed().length === before + 1);
    near(placed().at(-1)!.display.volume, 8000, 1);
  }, 120_000);

  it('1.30.0 : exemple « bibliothèques » de la consigne IA, par script sans interface (pièce 3D posée, percée)', async () => {
    const { readFileSync } = await import('node:fs');
    const guide = readFileSync('docs/scripts-ia.md', 'utf8').replace(/\r\n/g, '\n');
    const example = /Exemple \(bibliothèques\) :\s*```\n([\s\S]*?)```/.exec(guide)![1]!;
    const before = new Set(placed().map((e) => e.handle));
    const r = await app.script.run(example, { headless: true });
    const { formatReport } = await import('../src/app/script/ScriptRunner');
    expect(formatReport(r, true)).not.toMatch(/ERREUR|par défaut/);
    expect(r.ok).toBe(true);
    await loadLibraries();
    const fam = libraries()!.find((l) => l.id === PERSO_LIB_ID)!.families.find((f) => f.name === 'Bloc essai')!;
    expect(fam).toMatchObject({ type: 'Essais', heightMm: 100, tags: ['test', 'cube'] });
    const news = placed().filter((e) => !before.has(e.handle));
    expect(news).toHaveLength(3);
    // pose tournée de 90°, à 250 mm, percée d'un trou Ø10 : 64 000 − π·25·40
    const p = app.script.names.get('p')!.map((h) => app.doc.get(h) as Solid);
    expect(p).toHaveLength(1);
    near(bb(p[0]!).min.x, 960, 1e-3), near(bb(p[0]!).max.x, 1000, 1e-3), near(bb(p[0]!).min.z, 250, 1e-3);
    near(p[0]!.display.volume, 64000 - Math.PI * 25 * 40, 1);
    // les deux autres poses : hauteur Z proposée par le symbole (100 mm)
    const others = news.filter((e) => !p.some((x) => x.handle === e.handle) && e.handle !== p[0]!.handle);
    expect(others.map((e) => Math.round(bb(e).min.z))).toEqual([100, 100]);
  }, 120_000);
});
