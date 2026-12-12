/** Digraphe ±45° avec le vrai noyau (OCC=1) : commande DIGRAPHE de bout en bout, fusion lettres + socle. */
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

const tick = () => new Promise((r) => setTimeout(r, 0));
const until = async (f: () => boolean, ms = 30000) => {
  const t = Date.now();
  while (!f() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 5));
};
type Solid = Extract<Entity, { type: '3DSOLID' }>;

describe.skipIf(!process.env.OCC)('DIGRAPHE (noyau)', () => {
  let app: AppHost;
  let overrides: Record<string, string | number | boolean> = {};
  const logs: string[] = [];
  beforeAll(async () => {
    vi.stubGlobal('window', {}); // la liste des polices installées interroge window (absent sous Node)
    const k = new OccKernel(await initOpenCascade());
    const wasm = await Module();
    wasm.setup();
    k.manifold = wasm;
    const kernel = {
      status: 'ready', busy: 0, ready: Promise.resolve(), start: () => Promise.resolve(), onStatus: () => undefined, onProgress: () => undefined,
      solid: (r: KernelRequest) => Promise.resolve(runKernel(k, r)),
      call: (r: KernelRequest) => Promise.resolve(runKernel(k, r)),
    } as unknown as KernelClient;
    app = new AppHost(registerAll, kernel);
    const orig = app.log.bind(app);
    app.log = (m: string, ...rest: unknown[]) => (logs.push(m), (orig as (...a: unknown[]) => void)(m, ...rest));
    app.ui = { ...app.ui, form: async (spec: FormSpec) => Object.fromEntries(spec.fields.map((f) => [f.key, overrides[f.key] ?? f.value])) };
  }, 60_000);

  async function cmd(...inputs: string[]) {
    for (const s of inputs) {
      app.processor.submit(s);
      await tick();
      await until(() => !!app.activeSpec || app.processor.isIdle, 60000);
    }
    await until(() => app.processor.isIdle, 120000);
  }
  const solids = () => app.doc.all().filter((e): e is Solid => e.type === '3DSOLID');

  it('un seul volume : lettres et socle fondus en un solide fermé', async () => {
    overrides = { front: 'ANNA', side: 'LUCA', autoSpacing: true };
    await cmd('DIGRAPHE', '#0,0,0');
    const all = solids();
    expect(all, logs.join(' | ')).toHaveLength(1);
    const d = all[0]!.display;
    expect(d.volume).toBeGreaterThan(1500);
    expect(all[0]!.name).toContain('ANNA / LUCA');
    expect(d.bbox.max.z - d.bbox.min.z).toBeGreaterThan(30);
    expect(d.bbox.min.z).toBeCloseTo(0, 3);
    expect(d.meshTriangles).toBeGreaterThan(1000);
  }, 180_000);

  it('plateau étroit : plusieurs pièces dans le dessin, mots de longueurs différentes complétés', async () => {
    const before = solids().length;
    overrides = { front: 'ANNA', side: 'LUCAS', layout: 'bed', bedW: 100, bedD: 250, gap: 10, pad: 'end' };
    await cmd('TEXTEFLIP', '#0,200,0');
    const made = solids().slice(before);
    expect(made.length).toBeGreaterThan(1);
    expect(made.every((s) => s.display.volume > 100)).toBe(true);
  }, 240_000);

  it('lettre par lettre : un solide par lettre', async () => {
    const before = solids().length;
    overrides = { front: 'ANNA', side: 'LUCA', layout: 'letters', letterBase: true, angle: '45' };
    await cmd('TEXTEFLIP', '#0,400,0');
    expect(solids().length - before).toBe(4);
  }, 240_000);
});
