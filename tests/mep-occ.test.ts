/** Module métier avec le noyau (OCC=1) : MAQUETTE3D (mur percé d'une fenêtre, tuyau, chemin de câbles). */
import { beforeAll, describe, expect, it } from 'vitest';
import initOpenCascade from 'opencascade.js/dist/node.js';
import { OccKernel } from '../src/kernel/OccKernel';
import { run as runKernel } from '../src/kernel/dispatch';
import type { KernelRequest } from '../src/kernel/protocol';
import type { KernelClient } from '../src/kernel/KernelClient';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import type { Entity } from '../src/core/document/Document';

const tick = () => new Promise((r) => setTimeout(r, 0));
const until = async (f: () => boolean, ms = 60000) => {
  const t = Date.now();
  while (!f() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 5));
};
type Solid = Extract<Entity, { type: '3DSOLID' }>;

describe.skipIf(!process.env.OCC)('maquette 3D du module métier (noyau)', () => {
  let app: AppHost;
  beforeAll(async () => {
    const k = new OccKernel(await initOpenCascade());
    const kernel = {
      status: 'ready',
      busy: 0,
      ready: Promise.resolve(),
      start: () => Promise.resolve(),
      onStatus: () => undefined,
      onProgress: () => undefined,
      solid: (r: KernelRequest) => Promise.resolve(runKernel(k, r)),
      call: (r: KernelRequest) => Promise.resolve(runKernel(k, r)),
    } as unknown as KernelClient;
    app = new AppHost(registerAll, kernel);
    app.set('metier', true);
    const log = app.log.bind(app);
    app.log = (l: string) => (process.env.MEPDEBUG && console.log(l), log(l));
  }, 120000);

  const run = async (...inputs: string[]) => {
    for (const s of inputs) {
      app.processor.submit(s);
      await tick();
      await tick();
    }
  };

  it('murs percés, tuyau et chemin de câbles, régénérés sans doublon', async () => {
    await run('MUR', '#0,0', '#4200,0', '#4200,5200', '#0,5200', 'C');
    await run('FENETRE', '#2100,0', '');
    await run('TUYAU', 'R', 'EF', '#500,500', '#3000,500', '#3000,3000', '');
    await run('CHEMINCABLE', '#500,4500', '#3500,4500', '');
    const solids = () => app.doc.all().filter((e): e is Solid => e.type === '3DSOLID');
    await run('MAQUETTE3D');
    await until(() => solids().length === 6);
    expect(solids().length).toBe(6);
    const front = solids().find((s) => s.bim?.cls === 'IfcWall' && s.display.bbox.max.y < 200)!;
    // mur de 4,4 m × 0,2 m × 2,5 m (onglets) moins la fenêtre 1,0 × 1,15 × 0,2
    const full = ((4400 + 4000) / 2) * 200 * 2500;
    expect(front.display.volume).toBeCloseTo(full - 1000 * 1150 * 200, -4);
    await run('MAQUETTE3D');
    await tick();
    await until(() => app.lines.at(-1)?.startsWith('Maquette 3D') === true && app.lines.filter((l) => l.startsWith('Maquette 3D')).length === 2, 60000);
    expect(solids().length).toBe(6);
  }, 120000);

  it('chemins de câbles fil et dalle marine : coude arrondi, changement de niveau', async () => {
    for (const e of app.doc.all()) app.doc.removeEntity(e.handle);
    await run('CHEMINCABLE', 'O', '300x50', '#0,0', '#3000,0', '#3000,2000', 'N', '3000', '#3000,4000', '');
    await run('CHEMINCABLE', 'F', 'FI', 'O', '200x54', '#0,6000', '#2000,6000', '#2000,8000', '');
    const solids = () => app.doc.all().filter((e): e is Solid => e.type === '3DSOLID');
    await run('MAQUETTE3D');
    await until(() => app.lines.some((l) => l.startsWith('Maquette 3D') && l.includes('3 chemin')));
    // 3 chemins + la pièce verticale du changement de niveau
    expect(solids().length).toBe(4);
    const sheet = solids().find((s) => s.name === 'Chemin de câbles dalle marine 300 × 50' && s.display.bbox.max.z < 2600)!;
    expect(sheet.display.bbox.min.z).toBeCloseTo(2500, 3);
    expect(sheet.display.bbox.max.z).toBeCloseTo(2550, 3);
    expect(sheet.display.volume).toBeGreaterThan(0);
    const riser = solids().find((s) => s.name.startsWith('Changement de niveau montant'))!;
    expect(riser.display.bbox.max.z).toBeCloseTo(3050, 3);
    const wire = solids().find((s) => s.name === 'Chemin de câbles fil 200 × 54')!;
    // la hauteur de pose (3 000 mm) est gardée d'une commande à l'autre
    expect(wire.display.bbox.max.z).toBeCloseTo(3054, 0);
  }, 120000);
});
