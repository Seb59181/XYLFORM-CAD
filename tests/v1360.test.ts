/** 1.36.0 : reconnaissance des pièces affinée pour l'implantation automatique. */
import { describe, expect, it } from 'vitest';
import { detectPlan, healGaps, layerRole, planarFaces, planSourceOf } from '../src/core/mep/planDetect';
import type { NewEntity } from '../src/core/document/Document';

const P = (x: number, y: number) => ({ x, y, z: 0 });
type Ents = NewEntity[];
const line = (out: Ents, x0: number, y0: number, x1: number, y1: number, layer = 'MURS') => out.push({ type: 'LINE', start: P(x0, y0), end: P(x1, y1), layer } as NewEntity);
const text = (out: Ents, x: number, y: number, t: string) => out.push({ type: 'TEXT', position: P(x, y), height: 150, text: t, rotation: 0, layer: 'TEXTES' } as NewEntity);
const arc = (out: Ents, cx: number, cy: number, r: number, a0: number, a1: number, layer = 'PORTES') =>
  out.push({ type: 'ARC', center: P(cx, cy), radius: r, startAngle: (a0 * Math.PI) / 180, endAngle: (a1 * Math.PI) / 180, layer } as NewEntity);

/** Boîte à murs doubles (nu intérieur x0..x1 × y0..y1, épaisseur e), baies [début, fin] par côté. */
function box(out: Ents, x0: number, y0: number, x1: number, y1: number, e: number, gaps: { n?: [number, number][]; s?: [number, number][] } = {}) {
  const run = (a: number, b: number, cut: [number, number][] = []) => {
    const parts: [number, number][] = [];
    let s = a;
    for (const [g0, g1] of [...cut].sort((p, q) => p[0] - q[0])) parts.push([s, g0]), (s = g1);
    parts.push([s, b]);
    return parts;
  };
  for (const [a, b] of run(x0 - e, x1 + e, gaps.s)) line(out, a, y0 - e, b, y0 - e), line(out, Math.max(a, x0), y0, Math.min(b, x1), y0);
  for (const [a, b] of run(x0 - e, x1 + e, gaps.n)) line(out, a, y1 + e, b, y1 + e), line(out, Math.max(a, x0), y1, Math.min(b, x1), y1);
  for (const [g0, g1] of gaps.s ?? []) line(out, g0, y0 - e, g0, y0), line(out, g1, y0 - e, g1, y0);
  for (const [g0, g1] of gaps.n ?? []) line(out, g0, y1, g0, y1 + e), line(out, g1, y1, g1, y1 + e);
  line(out, x0 - e, y0 - e, x0 - e, y1 + e), line(out, x0, y0, x0, y1);
  line(out, x1 + e, y0 - e, x1 + e, y1 + e), line(out, x1, y0, x1, y1);
}

describe('jours aux angles', () => {
  it('healGaps relie un bout de trait isolé au trait voisin (jour de quelques cm)', () => {
    // carré de 4 m dont un angle n'est pas fermé : 85 mm entre le bout du mur nord et le mur est
    const net: [{ x: number; y: number }, { x: number; y: number }][] = [
      [{ x: 0, y: 0 }, { x: 4000, y: 0 }],
      [{ x: 4000, y: 0 }, { x: 4000, y: 4000 }],
      [{ x: 3915, y: 4000 }, { x: 0, y: 4000 }],
      [{ x: 0, y: 4000 }, { x: 0, y: 0 }],
    ];
    expect(planarFaces(net, 12).faces.length).toBe(0);
    expect(healGaps(net, 12, 120, 300)).toBeGreaterThan(0);
    const f = planarFaces(net, 12).faces;
    expect(f.length).toBe(1);
    expect(Math.abs(f[0]!.area) / 1e6).toBeCloseTo(16, 0);
  });

  it('un vrai passage (90 cm) n’est pas bouché', () => {
    const net: [{ x: number; y: number }, { x: number; y: number }][] = [
      [{ x: 0, y: 0 }, { x: 4000, y: 0 }],
      [{ x: 4000, y: 0 }, { x: 4000, y: 4000 }],
      [{ x: 3100, y: 4000 }, { x: 0, y: 4000 }],
      [{ x: 0, y: 4000 }, { x: 0, y: 0 }],
    ];
    expect(healGaps(net, 12, 120, 300)).toBe(0);
  });
});

describe('portes entrouvertes et arcs en tirets', () => {
  it('le calque des arcs en tirets d’un PDF est un calque de portes', () => {
    expect(layerRole('PDF-Arcs en tirets')).toBe('door');
  });

  it('une porte dessinée entrouverte (30°) sépare encore les deux pièces', () => {
    const out: Ents = [];
    box(out, 0, 0, 8000, 4000, 200);
    // cloison x 5000..5070 avec une baie y 2600..3400, porte ouverte de 30°
    line(out, 5000, 0, 5000, 2600), line(out, 5070, 0, 5070, 2600), line(out, 5000, 2600, 5070, 2600);
    line(out, 5000, 3400, 5000, 4000), line(out, 5070, 3400, 5070, 4000), line(out, 5000, 3400, 5070, 3400);
    arc(out, 5070, 2600, 800, 60, 90, 'PDF-Arcs en tirets');
    text(out, 2500, 2000, 'Séjour'), text(out, 2500, 1700, '20,00 m²');
    text(out, 6500, 2000, 'Chambre'), text(out, 6500, 1700, '11,72 m²');
    const d = detectPlan(planSourceOf(out as never), { mmPerUnit: 1 });
    expect(d.rooms.map((r) => r.name).sort()).toEqual(['Chambre', 'Séjour']);
    expect(d.openings.filter((o) => o.type === 'door').length).toBe(1);
  });
});

describe('immeuble', () => {
  /** Deux logements côte à côte, un vantail dessiné dans chaque mur de façade nord. */
  function building(pf: boolean): Ents {
    const out: Ents = [];
    box(out, 0, 0, 12000, 5000, 200, { n: [[2000, 3200], [8000, 9200]] });
    line(out, 6000, 0, 6000, 5000), line(out, 6200, 0, 6200, 5000);
    arc(out, 2000, 5000, 1200, 270, 360), arc(out, 8000, 5000, 1200, 270, 360);
    line(out, 2000, 5000, 2000, 3800, 'PORTES'), line(out, 8000, 5000, 8000, 3800, 'PORTES');
    text(out, 3000, 2500, 'Séjour'), text(out, 3000, 2200, '30,00 m²');
    text(out, 9000, 2500, 'Séjour'), text(out, 9000, 2200, '28,80 m²');
    if (pf) text(out, 8600, 5600, 'PF');
    return out;
  }

  it('un vantail dans un mur de façade est une fenêtre, ou une porte-fenêtre si le plan l’écrit', () => {
    const d = detectPlan(planSourceOf(building(true) as never), { mmPerUnit: 1 });
    expect(d.rooms.length).toBe(2);
    const ext = d.openings.filter((o) => d.walls[o.wall]!.side === 'ext');
    expect(ext.map((o) => o.type).sort()).toEqual(['frenchWindow', 'window']);
    expect(d.openings.some((o) => o.type === 'door')).toBe(false);
  });
});
