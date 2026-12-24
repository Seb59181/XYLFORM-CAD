/** 1.34.0 : reconnaissance des pièces (étiquettes de pièces, pièces coupées) et parcours Implantation. */
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { runScript } from '../src/app/commands/script';
import { detectPlan, planSourceOf } from '../src/core/mep/planDetect';
import { tutorialById, tutorialStates } from '../src/app/tutorials';
import { MENUS } from '../src/ui/MenuBar';
import type { NewEntity } from '../src/core/document/Document';

const P = (x: number, y: number) => ({ x, y, z: 0 });

/**
 * Trois pièces (mm) : séjour à gauche coupé par un trait isolé (limite de revêtement sur le calque
 * des murs), chambre et bureau à droite. Étiquettes sur A-AREA-IDEN, noms d'appareils sur un
 * calque d'équipements.
 */
function plan(): NewEntity[] {
  const out: NewEntity[] = [];
  const L = (x0: number, y0: number, x1: number, y1: number, layer = 'A-WALL-MCUT') => out.push({ type: 'LINE', start: P(x0, y0), end: P(x1, y1), layer } as NewEntity);
  const T = (x: number, y: number, text: string, layer = 'A-AREA-IDEN') => out.push({ type: 'TEXT', position: P(x, y), height: 150, text, rotation: 0, layer } as NewEntity);
  const e = 200, c = 70;
  L(-e, -e, 8000 + e, -e), L(8000 + e, -e, 8000 + e, 4000 + e), L(8000 + e, 4000 + e, -e, 4000 + e), L(-e, 4000 + e, -e, -e);
  L(0, 0, 8000, 0), L(8000, 0, 8000, 4000), L(8000, 4000, 0, 4000), L(0, 4000, 0, 0);
  // cloison x = 5000 avec porte 2600..3400 (charnière en bas, ouverture vers la chambre)
  for (const [a, b] of [[0, 2600], [3400, 4000]] as [number, number][]) L(5000, a, 5000, b), L(5000 + c, a, 5000 + c, b);
  L(5000, 2600, 5000 + c, 2600), L(5000, 3400, 5000 + c, 3400);
  out.push({ type: 'ARC', center: P(5000 + c, 2600), radius: 800, startAngle: 0, endAngle: Math.PI / 2, layer: 'A-DOOR' } as NewEntity);
  // cloison y = 2000 (chambre | bureau) avec porte 6000..6800
  for (const [a, b] of [[5000 + c, 6000], [6800, 8000]] as [number, number][]) L(a, 2000, b, 2000), L(a, 2000 + c, b, 2000 + c);
  L(6000, 2000, 6000, 2000 + c), L(6800, 2000, 6800, 2000 + c);
  out.push({ type: 'ARC', center: P(6000, 2000 + c), radius: 800, startAngle: 0, endAngle: Math.PI / 2, layer: 'A-DOOR' } as NewEntity);
  // trait isolé dans le séjour (limite de carrelage) : coupe la face en deux
  L(3000, 0, 3000, 4000);
  T(1500, 2000, 'Séjour'), T(1500, 1800, '20,00 m²');
  T(6500, 3000, 'Chambre'), T(6500, 2800, '5,65 m²');
  T(6500, 1000, 'Bureau'), T(6500, 800, '5,86 m²');
  T(6500, 500, 'WC suspendu', 'S_Terminaux_texte');
  T(4000, 3500, 'Douche 120x90', 'S_Terminaux_texte');
  return out;
}

describe('reconnaissance des pièces', () => {
  const r = detectPlan(planSourceOf(plan() as never), { mmPerUnit: 1 });

  it('les étiquettes de pièces nomment les pièces, pas les noms d’appareils', () => {
    expect(r.rooms.map((x) => x.name).sort()).toEqual(['Bureau', 'Chambre', 'Séjour']);
    expect(r.rooms.every((x) => !x.unnamed)).toBe(true);
  });

  it('une pièce coupée par un trait isolé est réunie d’après son aire écrite', () => {
    const sejour = r.rooms.find((x) => x.name === 'Séjour')!;
    expect(sejour.areaM2).toBeCloseTo(20, 1);
    expect(r.areaMatches).toBe(3);
  });
});

describe('parcours Implantation', () => {
  it('menu Implantation : les étapes dans l’ordre, jusqu’à l’impression', () => {
    const m = MENUS.find((x) => x.label === 'Implantation')!;
    expect(m.module).toBe('metier');
    const labels = m.items.filter((x) => x !== '-').map((x) => (x as { label: string }).label);
    expect(labels[0]).toMatch(/Guide/);
    expect(labels.findIndex((l) => /Lire le plan/.test(l))).toBeLessThan(labels.findIndex((l) => /Imprimer/.test(l)));
  });

  it('le guide va jusqu’à la présentation et la vérifie', () => {
    const app = new AppHost(registerAll);
    app.set('metier', true);
    const t = tutorialById('plan-implantation')!;
    const i = t.steps.findIndex((s) => s.title === 'Mettre en page');
    expect(i).toBeGreaterThan(0);
    expect(t.steps.some((s) => s.cmds.includes('IMPRIMERPRES'))).toBe(true);
    expect(tutorialStates(app, t)[i]).toEqual({ done: false, info: 'Pas encore de présentation.' });
  });

  it('IMPLANTATION G écrit le guide sans fenêtre', async () => {
    const app = new AppHost(registerAll);
    app.set('metier', true);
    const rep = await runScript(app, 'IMPLANTATION G');
    expect(rep.errors, JSON.stringify(rep.lines)).toBe(0);
    expect(rep.lines[0]!.messages.join('\n')).toMatch(/Mettre en page[\s\S]*Imprimer ou exporter en PDF/);
  });
});
