// 1.23.0 : motifs de matériaux (hachures), cotation rapide.
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { quickDimensions, quickPoints } from '../src/app/commands/dimensions';
import { CUSTOM_HATCHES, hatchSegments, pointInLoops } from '../src/core/entities/geometry';
import { writeDxf2000 } from '../src/io/dxf2000';
import type { KernelClient } from '../src/kernel/KernelClient';

const kernel = { status: 'idle', busy: 0, generation: 0, ready: Promise.resolve(), onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const P = (x: number, y: number) => ({ x, y, z: 0 });
const tick = () => new Promise((r) => setTimeout(r, 0));
async function run(app: AppHost, ...inputs: string[]) {
  for (const s of inputs) {
    app.processor.submit(s);
    for (let i = 0; i < 4; i++) await tick();
  }
}
const square = [P(0, 0), P(100, 0), P(100, 100), P(0, 100)];
const hole = [P(30, 30), P(70, 30), P(70, 70), P(30, 70)];

describe('Motifs de matériaux', () => {
  for (const c of CUSTOM_HATCHES) {
    it(`${c.label} : des traits, tous dans la zone et hors de l’îlot`, () => {
      const segs = hatchSegments([square, hole], c.value, 1, 0);
      expect(segs.length).toBeGreaterThan(20);
      for (const s of segs) {
        const m = P((s[0]!.x + s[1]!.x) / 2, (s[0]!.y + s[1]!.y) / 2);
        expect(pointInLoops(m, [square, hole])).toBe(true);
      }
    });
    it(`${c.label} : même résultat à chaque calcul ; l’échelle espace le motif ; l’angle le tourne`, () => {
      const a = hatchSegments([square], c.value, 1, 0);
      expect(hatchSegments([square], c.value, 1, 0)).toEqual(a);
      expect(hatchSegments([square], c.value, 3, 0).length).toBeLessThan(a.length);
      const r = hatchSegments([square], c.value, 1, Math.PI / 6);
      expect(r.length).toBeGreaterThan(5);
      for (const s of r) expect(pointInLoops(P((s[0]!.x + s[1]!.x) / 2, (s[0]!.y + s[1]!.y) / 2), [square])).toBe(true);
    });
  }

  it('échelle minuscule sur une grande zone : le motif est abandonné sans bloquer le dessin', () => {
    const big = [P(0, 0), P(100000, 0), P(100000, 100000), P(0, 100000)];
    expect(hatchSegments([big], 'BETON', 0.001, 0)).toEqual([]);
  });

  it('la commande HACHURES accepte les nouveaux motifs et le dessin les garde', async () => {
    const app = new AppHost(registerAll, kernel);
    app.addEntity({ type: 'POLYLINE', points: square, closed: true });
    await run(app, 'HACHURES', 'M', 'BOIS', '50,50', '');
    const h = app.doc.all().find((e) => e.type === 'HATCH');
    expect(h && h.type === 'HATCH' && h.pattern).toBe('BOIS');
  });

  it('export DXF : les motifs de matériaux sortent en traits, pas en remplissage plein', () => {
    const app = new AppHost(registerAll, kernel);
    app.doc.sysvars.HPNAME = 'BRIQUE';
    app.addEntity({ type: 'HATCH', boundaries: [square], pattern: 'BRIQUE', scale: 1, angle: 0 });
    const dxf = writeDxf2000({ entities: app.doc.all(), layers: app.doc.layers });
    expect(dxf).not.toMatch(/\nHATCH\r?\n/);
    expect((dxf.match(/\nLINE\r?\n/g) ?? []).length).toBeGreaterThan(30);
  });
});

describe('Cotation rapide', () => {
  const pts = [P(0, 0), P(40, 0), P(40, 20), P(100, 20)];

  it('au-dessus : cotes horizontales en série entre les positions successives', () => {
    const ds = quickDimensions(pts, P(50, 60), 'chain', false, 10, 3.5);
    expect(ds).toHaveLength(2);
    for (const d of ds) expect(d).toMatchObject({ type: 'DIMENSION', dimType: 'linear', rotation: 0 });
  });

  it('série : 4 points dont deux à la même abscisse donnent 2 cotes ; total en ajoute une', () => {
    const chain = quickDimensions(pts, P(50, 60), 'chain', false, 10, 3.5);
    expect(chain).toHaveLength(2);
    const withTotal = quickDimensions(pts, P(50, 60), 'chain', true, 10, 3.5);
    expect(withTotal).toHaveLength(3);
    const t = withTotal[2] as { p1: { x: number }; p2: { x: number }; offsetPoint: { y: number } };
    expect(t.p2.x - t.p1.x).toBe(100);
    expect(t.offsetPoint.y).toBeGreaterThan((withTotal[0] as { offsetPoint: { y: number } }).offsetPoint.y);
  });

  it('base : toutes depuis le premier point, lignes de cote empilées vers l’extérieur', () => {
    const ds = quickDimensions(pts, P(50, 60), 'base', false, 10, 3.5) as { p1: { x: number }; p2: { x: number }; offsetPoint: { y: number } }[];
    expect(ds).toHaveLength(2);
    expect(ds.every((d) => d.p1.x === 0)).toBe(true);
    expect(ds[1]!.offsetPoint.y - ds[0]!.offsetPoint.y).toBeCloseTo(10);
  });

  it('à droite : cotes verticales ; en dessous : la ligne de cote s’écarte vers le bas', () => {
    const v = quickDimensions(pts, P(150, 10), 'chain', false, 10, 3.5);
    expect(v.every((d) => (d as { rotation: number }).rotation === Math.PI / 2)).toBe(true);
    const below = quickDimensions(pts, P(50, -30), 'base', false, 10, 3.5) as { offsetPoint: { y: number } }[];
    expect(below[1]!.offsetPoint.y).toBeLessThan(below[0]!.offsetPoint.y);
  });

  it('points de cotation : lignes, polylignes, cercles', () => {
    expect(quickPoints({ type: 'LINE', start: P(0, 0), end: P(1, 0) } as never)).toHaveLength(2);
    expect(quickPoints({ type: 'CIRCLE', center: P(3, 4), radius: 1 } as never)).toEqual([P(3, 4)]);
    expect(quickPoints({ type: 'TEXT' } as never)).toEqual([]);
  });

  it('COTRAP : choisit des objets, pose les cotes en une seule opération annulable', async () => {
    const app = new AppHost(registerAll, kernel);
    app.addEntity({ type: 'LINE', start: P(0, 0), end: P(40, 0) });
    app.addEntity({ type: 'LINE', start: P(40, 0), end: P(100, 0) });
    await run(app, 'COTRAP', 'TO', '', '50,40');
    const dims = app.doc.all().filter((e) => e.type === 'DIMENSION');
    expect(dims).toHaveLength(2);
    await run(app, 'ANNULER');
    expect(app.doc.all().filter((e) => e.type === 'DIMENSION')).toHaveLength(0);
  });
});
