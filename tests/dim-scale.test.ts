/** Taille d'affichage des cotes : facteur propre à la cote ou à son style (texte et flèches). */
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import type { Entity } from '../src/core/document/Document';
import { dimensionGeometry, dimensionLabel } from '../src/core/entities/geometry';
import type { KernelClient } from '../src/kernel/KernelClient';

type Dim = Extract<Entity, { type: 'DIMENSION' }>;
const kernel = { status: 'idle', busy: 0, ready: Promise.resolve(), start: () => Promise.resolve(), onStatus: () => undefined, onProgress: () => undefined, call: () => Promise.reject(new Error('pas de noyau')) } as unknown as KernelClient;

const arrowLen = (d: Dim) => {
  const f = dimensionGeometry(d, 2.5).fills[0]!;
  return Math.hypot(f[0]!.x - f[1]!.x, f[0]!.y - f[1]!.y);
};

describe('taille d’affichage des cotes', () => {
  it('facteur de la cote, puis celui du style', () => {
    const app = new AppHost(registerAll, kernel);
    const h = app.doc.addEntity({ type: 'DIMENSION', dimType: 'linear', p1: { x: 0, y: 0, z: 0 }, p2: { x: 100, y: 0, z: 0 }, offsetPoint: { x: 50, y: 20, z: 0 }, textHeight: 2.5 } as never);
    const get = () => app.doc.get(typeof h === 'string' ? h : (h as Entity).handle) as Dim;
    const a1 = arrowLen(get());
    const t1 = dimensionLabel(get(), 2.5).texts[0]!.height;
    app.doc.replaceEntity(get().handle, { dimScale: 2 } as never);
    expect(arrowLen(get())).toBeCloseTo(2 * a1, 6);
    expect(dimensionLabel(get(), 2.5).texts[0]!.height).toBeCloseTo(2 * t1, 6);
    // sans facteur propre : celui du style
    app.doc.replaceEntity(get().handle, { dimScale: undefined } as never);
    app.doc.putDimStyle({ ...app.doc.dimStyles.Standard!, scale: 3 });
    expect(dimensionLabel(get(), 2.5).texts[0]!.height).toBeCloseTo(3 * t1, 6);
    expect(arrowLen(get())).toBeCloseTo(3 * a1, 6);
  });
});
