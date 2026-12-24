/** 1.35.0 : lecture des PDF vectoriels (plans exportés par un logiciel de dessin). */
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { addPdfPlan, guessPdfScale } from '../src/app/commands/pdfPlan';
import { detectPlan, planSourceOf } from '../src/core/mep/planDetect';
import { writePdf, type PdfItem } from '../src/io/pdf';
import { readPdfVector, scaleOf, scalePdfPlan } from '../src/io/pdfVector';

/** Plan de 3 pièces (mm réels) dessiné au 1:50 sur un A3 paysage, arcs de porte en segments. */
function planPdf(scale = 50): Uint8Array {
  const items: PdfItem[] = [];
  const o = 40; // marge (mm du papier)
  const P = (x: number, y: number): [number, number] => [o + x / scale, o + y / scale];
  const L = (x0: number, y0: number, x1: number, y1: number) => items.push({ kind: 'path', pts: [P(x0, y0), P(x1, y1)], stroke: '#000000', width: 0.35 });
  const A = (cx: number, cy: number, r: number) => {
    const pts: [number, number][] = [];
    for (let i = 0; i <= 12; i++) pts.push(P(cx + r * Math.cos((i / 12) * (Math.PI / 2)), cy + r * Math.sin((i / 12) * (Math.PI / 2))));
    items.push({ kind: 'path', pts, stroke: '#000000', width: 0.18 });
  };
  const T = (x: number, y: number, text: string) => items.push({ kind: 'text', ...{ x: P(x, y)[0], y: P(x, y)[1] }, size: 3, text });
  const e = 200, c = 70;
  items.push({ kind: 'path', pts: [P(-e, -e), P(8000 + e, -e), P(8000 + e, 4000 + e), P(-e, 4000 + e)], closed: true, stroke: '#000000', width: 0.5 });
  items.push({ kind: 'path', pts: [P(0, 0), P(8000, 0), P(8000, 4000), P(0, 4000)], closed: true, stroke: '#000000', width: 0.5 });
  for (const [a, b] of [[0, 2600], [3400, 4000]] as [number, number][]) L(5000, a, 5000, b), L(5000 + c, a, 5000 + c, b);
  L(5000, 2600, 5000 + c, 2600), L(5000, 3400, 5000 + c, 3400);
  A(5000 + c, 2600, 800);
  for (const [a, b] of [[5000 + c, 6000], [6800, 8000]] as [number, number][]) L(a, 2000, b, 2000), L(a, 2000 + c, b, 2000 + c);
  L(6000, 2000, 6000, 2000 + c), L(6800, 2000, 6800, 2000 + c);
  A(6000, 2000 + c, 800);
  T(2500, 2000, 'Séjour'), T(2500, 1700, '20,00 m²');
  T(6500, 3000, 'Chambre'), T(6500, 2700, '5,65 m²');
  T(6500, 1000, 'Bureau'), T(6500, 700, '5,86 m²');
  items.push({ kind: 'text', x: 300, y: 20, size: 3.5, text: `Échelle : 1/${scale}` });
  return writePdf([{ w: 420, h: 297, items }]);
}

describe('lecture d’un PDF vectoriel', () => {
  it('traits, arcs et textes lus en mm du papier, échelle écrite reconnue', async () => {
    const r = await readPdfVector(planPdf());
    expect(r.pages).toBe(1);
    expect(r.size[0]).toBeCloseTo(420, 0);
    expect(r.paths).toBeGreaterThan(10);
    expect(r.scaleHint).toBe(50);
    const t = r.entities.find((x) => x.type === 'TEXT' && x.text === 'Chambre') as { position: { x: number; y: number } };
    expect(t.position.x).toBeCloseTo(40 + 6500 / 50, 0);
    expect(t.position.y).toBeCloseTo(40 + 3000 / 50, 0);
    expect(r.layers.map((l) => l.name)).toEqual(['PDF-Textes', 'PDF-Traits 0,20 mm', 'PDF-Traits 0,35 mm', 'PDF-Traits 0,50 mm']);
  });

  it('à l’échelle, DETECTERPLAN reconnaît les pièces, leurs noms, leurs aires et les portes', async () => {
    const r = await readPdfVector(planPdf());
    const d = detectPlan(planSourceOf(scalePdfPlan(r.entities, 50) as never), { mmPerUnit: 1 });
    expect(d.rooms.map((x) => x.name).sort()).toEqual(['Bureau', 'Chambre', 'Séjour']);
    expect(d.areaMatches).toBe(3);
    expect(d.openings.filter((x) => x.type === 'door').length).toBe(2);
  });

  it('échelle Auto : retrouvée sans indication', async () => {
    const r = await readPdfVector(planPdf(100));
    expect(guessPdfScale(r.entities).scale).toBe(100);
  });

  it('import dans le dessin : calques créés, unités mm', async () => {
    const app = new AppHost(registerAll);
    const r = await readPdfVector(planPdf());
    const n = addPdfPlan(app, scalePdfPlan(r.entities, 50), r.layers);
    expect(n).toBe(r.entities.length);
    expect(app.doc.layer('PDF-Traits 0,50 mm')).toBeTruthy();
    expect(app.sysvars.INSUNITS).toBe(4);
  });

  it('échelle écrite', () => {
    expect(scaleOf('ECHELLE 1:100')).toBe(100);
    expect(scaleOf('Éch. 1/50e')).toBe(50);
    expect(scaleOf('1/2')).toBeNull();
    expect(scaleOf('R+1/3')).toBeNull();
  });
});

/** PDF fait main : deux calques (contenu optionnel), un arc en courbe de Bézier, une page tournée de rien. */
function layeredPdf(): Uint8Array {
  const k = 0.5523 * 100;
  const content = [
    '/OC /oc1 BDC', '0.5 w 100 100 m 300 100 l 300 200 l 100 200 l h S', 'EMC',
    '/OC /oc2 BDC', `q 2 0 0 2 0 0 cm 50 50 m ${50 + k / 2} 50 100 ${100 - k / 2} 100 100 c S Q`, 'EMC',
    '/OC /oc1 BDC', 'BT /F1 10 Tf 120 150 Td (Cuisine) Tj ET', 'EMC',
  ].join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [5 0 R 6 0 R] /D << /Order [5 0 R 6 0 R] >> >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 7 0 R >> /Properties << /oc1 5 0 R /oc2 6 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /OCG /Name (A-WALL) >>',
    '<< /Type /OCG /Name (A-DOOR) >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.5\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return new TextEncoder().encode(out);
}

describe('PDF à calques et courbes', () => {
  it('les calques du PDF sont repris, les courbes deviennent des arcs reconnus', async () => {
    const r = await readPdfVector(layeredPdf());
    expect(r.layers.map((l) => l.name)).toEqual(['A-DOOR', 'A-WALL']);
    const wall = r.entities.filter((e) => e.layer === 'A-WALL' && e.type === 'POLYLINE');
    expect(wall).toHaveLength(1);
    expect((wall[0] as { closed: boolean }).closed).toBe(true);
    const txt = r.entities.find((e) => e.type === 'TEXT') as { layer: string; text: string };
    expect(txt).toMatchObject({ layer: 'A-WALL', text: 'Cuisine' });
    // arc de rayon 50 dans un repère ×2 : rayon 100 pt = 35,3 mm
    const src = planSourceOf(r.entities as never);
    expect(src.arcs).toHaveLength(1);
    expect(src.arcs[0]!.r).toBeCloseTo((100 * 25.4) / 72, 0);
    expect(src.arcs[0]!.layer).toBe('A-DOOR');
  });
});

describe('PDF sans calques : murs choisis par l’épaisseur des traits', () => {
  it('les traits fins du mobilier ne font pas de faux murs', async () => {
    // murs à 0,5 mm, cloisons 0,35, mobilier (deux traits parallèles à 30 cm : un plan de travail) 0,13
    const pdf = planPdf();
    const r = await readPdfVector(pdf);
    const names = r.layers.map((l) => l.name);
    expect(names).toContain('PDF-Traits 0,50 mm');
    const extra = [
      { type: 'LINE', start: { x: 1000, y: 3000, z: 0 }, end: { x: 2800, y: 3000, z: 0 }, layer: 'PDF-Traits 0,15 mm' },
      { type: 'LINE', start: { x: 1000, y: 3300, z: 0 }, end: { x: 2800, y: 3300, z: 0 }, layer: 'PDF-Traits 0,15 mm' },
    ];
    const ents = [...scalePdfPlan(r.entities, 50), ...extra] as never;
    const d = detectPlan(planSourceOf(ents), { mmPerUnit: 1 });
    expect(d.rooms.map((x) => x.name).sort()).toEqual(['Bureau', 'Chambre', 'Séjour']);
    const ref = detectPlan(planSourceOf(scalePdfPlan(r.entities, 50) as never), { mmPerUnit: 1 });
    expect(d.walls.length).toBe(ref.walls.length);
    expect(d.openings.filter((x) => x.type === 'door').length).toBe(2);
  });
});
