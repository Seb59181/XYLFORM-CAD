/**
 * Glisser-déplacer : clic gauche maintenu sur un objet, lâcher au point d'arrivée.
 */
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import type { KernelClient } from '../src/kernel/KernelClient';

const kernel = { status: 'idle', busy: 0, generation: 0, onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const P = (x: number, y: number) => ({ x, y, z: 0 });
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('Glisser-déplacer', () => {
  it('déplace les objets du point de base au point lâché, annulable par Ctrl+Z', async () => {
    const app = new AppHost(registerAll, kernel);
    const a = app.addEntity({ type: 'LINE', start: P(0, 0), end: P(10, 0) });
    app.startDragMove([a], P(10, 0), []);
    await tick();
    expect(app.activeSpec?.kind).toBe('point');
    expect(app.activeSpec?.basePoint).toEqual(P(10, 0));
    app.processor.pick(P(15, 5));
    await tick();
    await tick();
    const e = app.doc.get(a) as { start: { x: number; y: number } };
    expect(e.start).toMatchObject({ x: 5, y: 5 });
    expect(app.processor.isIdle).toBe(true);
    expect(app.selection.list()).toEqual([a]);
    app.doc.undo();
    expect((app.doc.get(a) as { start: { x: number } }).start.x).toBe(0);
  });

  it('Ctrl au lâcher : copie ; Échap : rien ne bouge', async () => {
    const app = new AppHost(registerAll, kernel);
    const a = app.addEntity({ type: 'CIRCLE', center: P(0, 0), radius: 2 });
    app.startDragMove([a], P(0, 0), []);
    await tick();
    app.dragCopy = true;
    app.processor.pick(P(20, 0));
    await tick();
    await tick();
    expect(app.doc.all().length).toBe(2);
    expect((app.doc.get(a) as { center: { x: number } }).center.x).toBe(0);
    app.startDragMove([a], P(0, 0), []);
    await tick();
    await app.processor.cancelAll();
    expect((app.doc.get(a) as { center: { x: number } }).center.x).toBe(0);
    expect(app.doc.all().length).toBe(2);
  });

  it('réglage dans les Options, actif par défaut', () => {
    const app = new AppHost(registerAll, kernel);
    expect(app.settings.dragMove).toBe(true);
  });
});
