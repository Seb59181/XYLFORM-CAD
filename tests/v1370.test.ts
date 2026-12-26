/**
 * 1.37.0 : composants techniques (calculs purs) — placement des points de raccordement,
 * compatibilité, raccordement, assemblage automatique, vue éclatée, tracé des tuyaux, bilan de
 * l'eau, catégories enregistrées et annulées, catalogue des équipements de bassin.
 */
import { describe, expect, it } from 'vitest';
import {
  explodeOffsets,
  incompatibility,
  invert,
  kindsCompatible,
  mateMatrix,
  offsetPolygon,
  pipeRoute,
  placeComponent,
  planAssembly,
  signedArea,
  techFromJson,
  turnover,
  worldPorts,
  type ComponentInfo,
} from '../src/core/components';
import { apply, IDENTITY, multiply, rotationAxis, translation, type Affine } from '../src/core/math/affine';
import { DrawingDocument } from '../src/core/document/Document';
import { POOL_PARTS, poolPartByType } from '../src/app/poolParts';
import { defaultValues, partById, partComponent } from '../src/app/parts';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';

const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(tol);
const P = (x: number, y: number, z: number) => ({ x, y, z });
const I = () => [...IDENTITY] as Affine;

const comp = (id: string, ports: ComponentInfo['ports'], m: Affine = I()): ComponentInfo => ({ id, ports, matrix: m });

describe('points de raccordement', () => {
  it('suivent les déplacements ; une copie reçoit un nouvel identifiant sans relations', () => {
    const c = comp('A', [{ id: 'P1', at: P(10, 0, 0), dir: P(1, 0, 0), dn: 50 }]);
    c.links = [{ type: 'raccorde', to: 'B', port: 'P1', toPort: 'P1' }];
    const m = multiply(translation(P(0, 0, 100)), rotationAxis(P(0, 0, 0), P(0, 0, 1), Math.PI / 2));
    const moved = placeComponent(c, m)!;
    const w = worldPorts(moved)[0]!;
    near(w.at.x, 0);
    near(w.at.y, 10);
    near(w.at.z, 100);
    near(w.dir.y, 1);
    expect(moved.id).toBe('A');
    expect(moved.links).toHaveLength(1);
    const copy = placeComponent(c, translation(P(5, 0, 0)), new Map())!;
    expect(copy.id).not.toBe('A');
    expect(copy.id).toMatch(/^XC-/);
    expect(copy.links).toBeUndefined();
  });

  it('inverse d’une transformation', () => {
    const m = multiply(translation(P(3, -4, 7)), rotationAxis(P(1, 2, 3), P(0.3, 0.5, 0.8), 1.1));
    const p = P(5, 6, 7);
    const back = apply(invert(m), apply(m, p));
    near(back.x, 5);
    near(back.y, 6);
    near(back.z, 7);
  });

  it('compatibilité : DN égaux et natures accordées', () => {
    expect(kindsCompatible('sortie', 'entree')).toBe(true);
    expect(kindsCompatible('eau', 'sortie')).toBe(true);
    expect(kindsCompatible('entree', 'entree')).toBe(false);
    expect(kindsCompatible('air', 'eau')).toBe(false);
    expect(kindsCompatible('rejet', 'eau')).toBe(false);
    const a = { id: 'a', at: P(0, 0, 0), dir: P(1, 0, 0), dn: 50 };
    expect(incompatibility(a, { ...a, dn: 63 })).toMatch(/diamètres/);
    expect(incompatibility(a, { ...a, dn: 50.3 })).toBeNull();
  });

  it('raccorder : points confondus, directions opposées', () => {
    const fixed = { at: P(100, 0, 50), dir: P(1, 0, 0) };
    const moving = { at: P(0, 0, 0), dir: P(0, 0, -1) };
    const m = mateMatrix(fixed, moving);
    const p = apply(m, moving.at);
    near(p.x, 100);
    near(p.z, 50);
    const d = apply(m, P(0, 0, -1));
    const o = apply(m, P(0, 0, 0));
    near(d.x - o.x, -1); // la direction du point déplacé regarde le point fixe
    // directions déjà opposées / identiques (demi-tour vertical)
    const m2 = mateMatrix({ at: P(0, 0, 0), dir: P(1, 0, 0) }, { at: P(10, 0, 0), dir: P(1, 0, 0) });
    const d2 = apply(m2, P(11, 0, 0)), o2 = apply(m2, P(10, 0, 0));
    near(d2.x - o2.x, -1);
    near(d2.z - o2.z, 0);
  });
});

describe('assemblage automatique', () => {
  it('chaîne pompe → filtre → UV par DN, la base ne bouge pas', () => {
    const pump = comp('pompe', [
      { id: 'asp', at: P(0, 0, 0), dir: P(-1, 0, 0), dn: 63, kind: 'entree' },
      { id: 'ref', at: P(50, 0, 100), dir: P(0, 0, 1), dn: 50, kind: 'sortie' },
    ]);
    const filter = comp('filtre', [
      { id: 'in', at: P(0, 0, 0), dir: P(1, 0, 0), dn: 50, kind: 'entree' },
      { id: 'out', at: P(-300, 0, 0), dir: P(-1, 0, 0), dn: 50, kind: 'sortie' },
    ], translation(P(2000, 0, 0)));
    const uv = comp('uv', [
      { id: 'in', at: P(-100, 0, 0), dir: P(-1, 0, 0), dn: 50, kind: 'entree' },
      { id: 'out', at: P(100, 0, 0), dir: P(1, 0, 0), dn: 50, kind: 'sortie' },
    ], translation(P(0, 3000, 0)));
    const lonely = comp('seul', [{ id: 'x', at: P(0, 0, 0), dir: P(1, 0, 0), dn: 125 }], translation(P(9000, 0, 0)));
    const plan = planAssembly([
      { handle: 'H1', comp: pump, size: 10 },
      { handle: 'H2', comp: filter, size: 5 },
      { handle: 'H3', comp: uv, size: 1 },
      { handle: 'H4', comp: lonely, size: 1 },
    ]);
    expect(plan.base).toBe('H1');
    expect(plan.links).toHaveLength(2);
    expect(plan.left).toEqual(['H4']);
    expect(plan.moves.map((m) => m.handle).sort()).toEqual(['H2', 'H3']);
    // le filtre est raccordé au refoulement de la pompe (sortie → entrée)
    const l0 = plan.links[0]!;
    expect(l0.a).toEqual({ comp: 'pompe', port: 'ref' });
    expect(l0.b.comp).toBe('filtre');
    expect(l0.b.port).toBe('in');
    const fm = plan.moves.find((m) => m.handle === 'H2')!.matrix;
    const placed = worldPorts({ ...filter, matrix: multiply(fm, filter.matrix) });
    const inPort = placed.find((p) => p.id === 'in')!;
    near(inPort.at.x, 50, 1e-6);
    near(inPort.at.z, 100, 1e-6);
    near(inPort.dir.z, -1, 1e-9);
  });

  it('vue éclatée radiale et verticale', () => {
    const offs = explodeOffsets([{ handle: 'a', center: P(-100, 0, 0), size: 50 }, { handle: 'b', center: P(100, 0, 0), size: 50 }], 1);
    expect(offs.get('a')).toEqual(P(-100, 0, 0));
    expect(offs.get('b')).toEqual(P(100, 0, 0));
    const v = explodeOffsets([{ handle: 'a', center: P(0, 0, 0), size: 100 }, { handle: 'b', center: P(0, 0, 10), size: 100 }], 1, 'vertical');
    expect(v.get('a')!.z).toBeLessThan(0);
    expect(v.get('b')!.z).toBeGreaterThan(0);
  });
});

describe('tuyaux, bassin, eau', () => {
  it('tracé à angles droits entre deux points', () => {
    const r = pipeRoute({ at: P(0, 0, 0), dir: P(1, 0, 0) }, { at: P(1000, 500, 300), dir: P(0, 0, -1) }, 100);
    expect(r[0]).toEqual(P(0, 0, 0));
    expect(r.at(-1)).toEqual(P(1000, 500, 300));
    for (let i = 1; i < r.length; i++) {
      const d = [r[i]!.x - r[i - 1]!.x, r[i]!.y - r[i - 1]!.y, r[i]!.z - r[i - 1]!.z].filter((v) => Math.abs(v) > 1e-9);
      expect(d).toHaveLength(1); // parallèle à un axe
    }
    // face à face : un seul segment
    expect(pipeRoute({ at: P(0, 0, 0), dir: P(1, 0, 0) }, { at: P(500, 0, 0), dir: P(-1, 0, 0) }, 50)).toHaveLength(2);
  });

  it('contour décalé vers l’extérieur', () => {
    const sq = [P(0, 0, 0), P(100, 0, 0), P(100, 100, 0), P(0, 100, 0)];
    const o = offsetPolygon(sq, 10);
    near(Math.abs(signedArea(o)), 120 * 120);
    const cw = offsetPolygon([...sq].reverse(), 10);
    near(Math.abs(signedArea(cw)), 120 * 120);
  });

  it('temps de renouvellement', () => {
    const t = turnover(12e9, 6); // 12 m³ à 6 m³/h
    near(t.m3, 12);
    near(t.litres, 12000);
    near(t.hours!, 2);
    near(t.perDay!, 12);
    expect(turnover(1e9, 0).hours).toBeNull();
  });

  it('propriétés lues en JSON (noms de l’API)', () => {
    expect(techFromJson({ reference: 'P-12', debit: '12,5', puissance: 550, dn: null })).toEqual({ ref: 'P-12', flow: 12.5, power: 550, dn: undefined });
    expect(() => techFromJson({ prix: 'cher' })).toThrow(/nombre/);
  });
});

describe('catalogue des équipements de bassin', () => {
  it('8 équipements avec points et propriétés ; les raccords PVC ont leurs points', () => {
    expect(POOL_PARTS.map((p) => p.poolType)).toEqual(['bonde', 'skimmer', 'buse', 'pompe', 'filtre', 'uv', 'diffuseur', 'pompe-air']);
    for (const p of POOL_PARTS) {
      const v = defaultValues(p);
      const ports = p.ports(v);
      expect(ports.length, p.id).toBeGreaterThan(0);
      for (const q of ports) expect(Math.hypot(q.dir.x, q.dir.y, q.dir.z), `${p.id} ${q.id}`).toBeCloseTo(1, 9);
      const c = partComponent(p, v, I())!;
      expect(c.type).toBe(p.poolType);
      expect(c.part?.id).toBe(p.id);
    }
    expect(poolPartByType('Pompe')!.id).toBe('bassin-pompe');
    expect(poolPartByType('bassin-uv')!.poolType).toBe('uv');
    const pump = partComponent(poolPartByType('pompe')!, defaultValues(poolPartByType('pompe')!), I())!;
    expect(pump.flow).toBe(12);
    expect(pump.power).toBe(550);
    const tee = partById('pvc-te-90')!;
    expect(tee.ports!(defaultValues(tee)).map((p) => p.id)).toEqual(['A', 'B', 'C']);
    const elbow = partById('pvc-coude-90')!;
    const [a, b] = elbow.ports!(defaultValues(elbow));
    near(a!.dir.z, -1);
    near(b!.dir.x, -1, 1e-9); // coude 90° : la seconde emboîture regarde −X
  });
});

describe('document (sans noyau)', () => {
  it('catégories annulables et enregistrées dans le document', () => {
    const d = new DrawingDocument();
    d.setCategories([{ name: 'Filtration', color: '#ff0000', fields: ['Média'] }]);
    expect(d.categories).toHaveLength(1);
    d.undo();
    expect(d.categories).toHaveLength(0);
    d.redo();
    expect(d.categories[0]!.fields).toEqual(['Média']);
  });
});
