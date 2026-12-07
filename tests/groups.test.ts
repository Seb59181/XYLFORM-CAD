/**
 * Groupes nommés : création, sélection par groupe, Ctrl+Z, enregistrement, DEGROUPER.
 */
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { createGroup } from '../src/app/commands/groups';
import { loadProject, saveProject } from '../src/io/project';
import type { KernelClient } from '../src/kernel/KernelClient';

const kernel = { status: 'idle', busy: 0, generation: 0, onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const P = (x: number, y: number) => ({ x, y, z: 0 });
const tick = () => new Promise((r) => setTimeout(r, 0));
async function run(app: AppHost, ...inputs: string[]) {
  for (const s of inputs) {
    app.processor.submit(s);
    await tick();
    await tick();
  }
}

describe('Groupes nommés', () => {
  it('un membre désigné entraîne tout le groupe, sauf si non sélectionnable ou SELGROUPE', async () => {
    const app = new AppHost(registerAll, kernel);
    const a = app.addEntity({ type: 'LINE', start: P(0, 0), end: P(10, 0) });
    const b = app.addEntity({ type: 'CIRCLE', center: P(5, 5), radius: 2 });
    const c = app.addEntity({ type: 'LINE', start: P(0, 20), end: P(10, 20) });
    expect(typeof createGroup(app, 'Porte', [a, b])).toBe('object');
    expect(typeof createGroup(app, 'porte', [c])).toBe('string');
    expect(app.doc.expandGroups([a]).sort()).toEqual([a, b].sort());
    expect(app.doc.expandGroups([c])).toEqual([c]);
    await run(app, 'SELGROUPE');
    expect(app.doc.expandGroups([a])).toEqual([a]);
    await run(app, 'SELGROUPE');
    await run(app, 'GROUPE', 'S', 'Porte');
    expect(app.doc.expandGroups([a])).toEqual([a]);
    app.doc.undo();
    expect(app.doc.expandGroups([a]).length).toBe(2);
  });

  it('GROUPE Créer à la ligne de commande, enregistrement .xcad, DEGROUPER', async () => {
    const app = new AppHost(registerAll, kernel);
    const a = app.addEntity({ type: 'LINE', start: P(0, 0), end: P(10, 0) });
    const b = app.addEntity({ type: 'LINE', start: P(0, 5), end: P(10, 5) });
    app.selection.set([a, b]);
    await run(app, 'GROUPE', 'C', 'Mur nord', 'Façade');
    expect(app.doc.groups).toEqual([{ name: 'Mur nord', description: 'Façade', handles: [a, b], selectable: true }]);
    app.doc.removeEntity(b);
    const other = new AppHost(registerAll, kernel);
    await loadProject(other, await saveProject(app), 'g.xcad');
    expect(other.doc.groups).toEqual([{ name: 'Mur nord', description: 'Façade', handles: [a], selectable: true }]);
    other.selection.set([a]);
    await run(other, 'DEGROUPER');
    expect(other.doc.groups).toEqual([]);
  });
});
