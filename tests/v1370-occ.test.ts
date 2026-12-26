/**
 * 1.37.0 avec le vrai noyau (OCC=1) : équipements de bassin construits, raccordement, assemblage
 * automatique, tuyau, vue éclatée, bassin et eau (volume, renouvellement),
 * propriétés gardées à l'enregistrement .xcad, commandes au clavier.
 */
import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import initOpenCascade from 'opencascade.js/dist/node.js';
import Module from 'manifold-3d';
import { OccKernel } from '../src/kernel/OccKernel';
import { run as runKernel } from '../src/kernel/dispatch';
import type { KernelRequest } from '../src/kernel/protocol';
import type { KernelClient } from '../src/kernel/KernelClient';
import { AppHost, type FormSpec } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import type { Entity } from '../src/core/document/Document';
import { usedPorts, worldPort, worldPorts } from '../src/core/components';
import { autoAssemble, componentSolids, connectPorts, createComponent, createPool, explode, fillWater, findComponent, pipeBetween, unexplode, waterFx, waterReport } from '../src/app/aquatics';
import { loadProject, saveProject } from '../src/io/project';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

type Solid = Extract<Entity, { type: '3DSOLID' }>;
const near = (a: number, b: number, tol = 1e-3) => expect(Math.abs(a - b)).toBeLessThan(tol);
const tick = () => new Promise((r) => setTimeout(r, 0));
const until = async (f: () => boolean, ms = 60000) => {
  const t = Date.now();
  while (!f() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 5));
};

describe.skipIf(!process.env.OCC)('bassins et composants (noyau)', () => {
  let app: AppHost;
  const S = (h: string) => app.doc.get(h) as Solid;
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
    app.ui = { ...app.ui, form: async (spec: FormSpec) => Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), confirm: async () => true };
  }, 60_000);

  it('chaque équipement de bassin se construit, avec ses points', async () => {
    let x = 0;
    for (const t of ['bonde', 'skimmer', 'buse', 'pompe', 'filtre', 'uv', 'diffuseur', 'pompe-air']) {
      const h = await createComponent(app, t, {}, { x, y: 5000, z: 0 });
      const s = S(h);
      expect(s.display.solidCount, t).toBe(1);
      expect(s.display.volume, t).toBeGreaterThan(0);
      expect(s.comp!.type).toBe(t);
      expect(s.layer).toBe('EQUIPEMENTS');
      // chaque point de raccordement est sur (ou tout près de) la pièce
      const { min, max } = s.display.bbox;
      for (const p of worldPorts(s.comp!)) {
        expect(p.at.x, `${t} ${p.id}`).toBeGreaterThanOrEqual(min.x - 1);
        expect(p.at.x, `${t} ${p.id}`).toBeLessThanOrEqual(max.x + 1);
        expect(p.at.z, `${t} ${p.id}`).toBeGreaterThanOrEqual(min.z - 1);
        expect(p.at.z, `${t} ${p.id}`).toBeLessThanOrEqual(max.z + 1);
      }
      x += 1500;
    }
  }, 180_000);

  it('raccorder un coude PVC sur le refoulement de la pompe, puis assemblage automatique', async () => {
    const pump = await createComponent(app, 'pompe', { dnr: '50' }, { x: 0, y: 0, z: 0 });
    const elbow = await createComponent(app, 'pvc-coude-90', {}, { x: 800, y: 800, z: 0 });
    // coude Ø100 par défaut : diamètre différent refusé
    await expect(connectPorts(app, elbow, 'A', pump, 'refoulement')).rejects.toThrow(/diamètres/);
    const e50 = await createComponent(app, 'pvc-coude-90', { size: 'Ø50' }, { x: 800, y: 800, z: 0 });
    await connectPorts(app, e50, 'A', pump, 'refoulement');
    const pa = worldPort(S(e50).comp!, 'A')!, pr = worldPort(S(pump).comp!, 'refoulement')!;
    near(pa.at.x, pr.at.x);
    near(pa.at.y, pr.at.y);
    near(pa.at.z, pr.at.z);
    near(pa.dir.z, -1, 1e-6);
    expect(usedPorts(S(pump).comp!).has('refoulement')).toBe(true);
    expect(S(e50).comp!.links![0]).toMatchObject({ type: 'raccorde', to: S(pump).comp!.id, port: 'A', toPort: 'refoulement' });
    app.doc.removeEntity(elbow);

    const filt = await createComponent(app, 'filtre', {}, { x: 3000, y: -2000, z: 0 });
    const uv = await createComponent(app, 'uv', {}, { x: -3000, y: 2000, z: 500 });
    const r = await autoAssemble(app, [pump, e50, filt, uv], pump);
    expect(r.base).toBe(pump);
    expect(r.connected).toBeGreaterThanOrEqual(2);
    // tout point raccordé coïncide avec son vis-à-vis
    for (const h of [pump, e50, filt, uv]) {
      const c = S(h).comp!;
      for (const l of c.links ?? []) {
        if (l.type !== 'raccorde') continue;
        const other = componentSolids(app).find((s) => s.comp!.id === l.to)!;
        const a = worldPort(c, l.port!)!, b = worldPort(other.comp!, l.toPort!)!;
        near(a.at.x, b.at.x, 1e-3);
        near(a.at.y, b.at.y, 1e-3);
        near(a.at.z, b.at.z, 1e-3);
        near(a.dir.x + b.dir.x, 0, 1e-6);
      }
    }
    // une seule étape d'annulation
    const before = S(filt).display.bbox.min.x;
    app.doc.undo();
    expect(Math.abs(S(filt).display.bbox.min.x - before)).toBeGreaterThan(1);
    app.doc.redo();
  }, 180_000);

  it('tuyau entre deux points, vue éclatée et retour', async () => {
    const a = await createComponent(app, 'uv', {}, { x: 0, y: 10000, z: 0 });
    const b = await createComponent(app, 'filtre', {}, { x: 2000, y: 11000, z: 0 });
    const h = await pipeBetween(app, { handle: a, port: 'sortie' }, { handle: b, port: 'entree' });
    const t = S(h);
    expect(t.display.solidCount).toBe(1);
    expect(t.comp!.type).toBe('tuyau');
    expect(t.comp!.links![0]!.path!.length).toBeGreaterThan(2);
    expect(usedPorts(S(a).comp!).has('sortie')).toBe(true);
    expect(usedPorts(S(b).comp!).has('entree')).toBe(true);
    const c0 = S(a).display.bbox.min;
    const n = await explode(app, [a, b, h], 1);
    expect(n).toBe(3);
    expect(S(a).comp!.explode).toBeTruthy();
    expect(Math.hypot(S(a).display.bbox.min.x - c0.x, S(a).display.bbox.min.y - c0.y)).toBeGreaterThan(10);
    await unexplode(app);
    near(S(a).display.bbox.min.x, c0.x, 1e-6);
    near(S(a).display.bbox.min.y, c0.y, 1e-6);
    expect(S(a).comp!.explode).toBeUndefined();
  }, 180_000);

  it('bassin, eau, volume exact et temps de renouvellement', async () => {
    const pool = await createPool(app, { kind: 'rect', corner: { x: 0, y: -20000, z: 0 }, L: 4000, W: 2500 }, 1200, 200, 200);
    const w = await fillWater(app, { basin: pool }, -200);
    const s = S(w);
    near(s.display.volume, 4000 * 2500 * 1000, 1e3);
    expect(s.material).toBe('eau');
    const rep = waterReport(app).find((r) => r.handle === w)!;
    near(rep.volumeM3, 10, 1e-6);
    // pompes du dessin (12 m³/h chacune) : renouvellement calculé
    expect(rep.flow).toBeGreaterThan(0);
    near(rep.hours!, 10 / rep.flow, 1e-9);
    // eau d'un bloc creusé (solide quelconque)
    const block = await app.solid(undefined, { op: 'box', corner: { x: 0, y: -30000, z: -1000 }, size: { x: 1000, y: 1000, z: 1000 } });
    const hole = await app.solid(undefined, { op: 'box', corner: { x: 100, y: -29900, z: -800 }, size: { x: 800, y: 800, z: 900 } });
    const dug = await app.solid(undefined, { op: 'boolean', kind: 'subtract', targets: [block.shapeId], tools: [hole.shapeId] });
    const hb = app.addSolid(dug, 'Bloc creusé');
    const w2 = await fillWater(app, { basin: hb }, -100);
    near(S(w2).display.volume, 800 * 800 * 700, 1);
    // animation : bulles au-dessus d'un diffuseur immergé, jet de buse
    await createComponent(app, 'diffuseur', {}, { x: 1000, y: -19000, z: -1200 });
    const fx = waterFx(app);
    expect(fx.surfaces.length).toBe(2);
    expect(fx.bubbles.length).toBe(1);
    near(fx.bubbles[0]!.top, -200);
    expect(fx.flows.length).toBeGreaterThan(0); // le tuyau du test précédent
  }, 180_000);

  it('identifiants, propriétés, points et catégories gardés à l’enregistrement .xcad', async () => {
    app.doc.setCategories([{ name: 'Pompage', color: '#ff8800' }]);
    const before = componentSolids(app).map((s) => ({ id: s.comp!.id, ports: s.comp!.ports?.length ?? 0, links: s.comp!.links?.length ?? 0 }));
    const waterCount = app.doc.all().filter((e) => e.type === '3DSOLID' && e.water).length;
    const data = await saveProject(app);
    app.newTab();
    await loadProject(app, data, 'essai.xcad');
    const after = componentSolids(app).map((s) => ({ id: s.comp!.id, ports: s.comp!.ports?.length ?? 0, links: s.comp!.links?.length ?? 0 }));
    expect(after).toEqual(before);
    expect(app.doc.categories).toEqual([{ name: 'Pompage', color: '#ff8800' }]);
    expect(app.doc.all().filter((e) => e.type === '3DSOLID' && e.water).length).toBe(waterCount);
  }, 180_000);

  it('commandes : EQUIPBASSIN, PROPTECH, POINTRACCORD, LISTECOMPOSANTS', async () => {
    app.newTab();
    const cmd = async (...inputs: (string | { x: number; y: number; z: number })[]) => {
      for (const s of inputs) {
        if (typeof s === 'string') app.processor.submit(s);
        else app.processor.pick(s);
        await tick();
        await until(() => !!app.activeSpec || app.processor.isIdle, 60000);
      }
      await until(() => app.processor.isIdle, 60000);
    };
    await cmd('EQUIPBASSIN', 'Skimmer', { x: 0, y: 0, z: 0 }, '0');
    const sk0 = componentSolids(app).find((s) => s.comp!.type === 'skimmer')!;
    expect(worldPorts(sk0.comp!).map((p) => p.id)).toEqual(['sortie', 'prise']);
    const r = await app.script.run('EQUIPBASSIN Skimmer 0,2000,0 0\nPROPTECH DERNIER reference=SK-250 fabricant=Générique prix=89', { headless: true });
    const sk = componentSolids(app).filter((s) => s.comp!.type === 'skimmer')[1]!;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(app.doc.get(sk.handle)).toMatchObject({ comp: { ref: 'SK-250', maker: 'Générique', price: 89 } });
    const r2 = await app.script.run('BOITE 5000,0,0 5100,100,100\nPOINTRACCORD Point DERNIER 5100,50,50 +X 40 Sortie refoulement', { headless: true });
    const hb = app.doc.all().filter((e) => e.type === '3DSOLID').at(-1)!.handle;
    expect(r2.ok, JSON.stringify(r2)).toBe(true);
    const bp = worldPorts(S(hb).comp!)[0]!;
    expect(bp).toMatchObject({ id: 'refoulement', dn: 40, kind: 'sortie' });
    near(bp.at.x, 5100);
    const r3 = await app.script.run('LISTECOMPOSANTS Lister\nEAU Bilan\nCATEGORIES Nouvelle Filtration #00aa00 "Média ; Volume"', { headless: true });
    expect(r3.ok, JSON.stringify(r3)).toBe(true);
    expect(app.doc.categories[0]).toEqual({ name: 'Filtration', color: '#00aa00', fields: ['Média', 'Volume'] });
  }, 180_000);
});
