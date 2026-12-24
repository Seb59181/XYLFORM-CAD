/**
 * 1.32.0 : lecture d'un plan d'architecte (DETECTERPLAN : murs, portes, fenêtres, pièces nommées,
 * unité devinée) et implantation automatique (IMPLANTERAUTO).
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { createDetected, familyFor, implantAuto, readPlan } from '../src/app/commands/mepDetect';
import { layoutText } from '../src/app/commands/mepLayout';
import { mepObjects } from '../src/app/commands/mepCommon';
import { runScript } from '../src/app/commands/script';
import { resetBiblioCache, saveLibrary } from '../src/app/biblio';
import { areaOf, bulgeArc, detectPlan, detectPlanAuto, layerRole, planarFaces, planSourceOf, polyArc, roomUsageOf } from '../src/core/mep/planDetect';
import { roomPoses } from '../src/core/mep/autoLayout';
import { roomRules } from '../src/core/mep/layoutRules';
import type { Entity, NewEntity } from '../src/core/document/Document';
import type { BiblioLibrary } from '../src/core/biblio/library';
import type { KernelClient } from '../src/kernel/KernelClient';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

const kernel = { status: 'idle', busy: 0, generation: 0, onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const P = (x: number, y: number) => ({ x, y, z: 0 });

/**
 * Petit logement dessiné comme un plan d'architecte (mm × k) : murs en traits doubles sur le calque
 * MURS (extérieurs 200, cloisons 70), portes = arc + vantail sur PORTES, fenêtres = traits dans la
 * baie sur FENETRES, noms et aires des pièces en textes.
 *
 *   y 6000 ┌──────────────┬──────────┐
 *          │ Séjour       │ Chambre 1│
 *   y 3000 ├────── ┐ ┌────┴──── ┐ ┌──┤   (portes dans les cloisons)
 *          │ Cuisine│ │ Dégt     │ SDB│
 *   y 0    └────────┴─┴──────────┴───┘
 *          x 0    3000 4000     7000 9000
 */
function flat(k = 1): NewEntity[] {
  const out: NewEntity[] = [];
  const L = (x0: number, y0: number, x1: number, y1: number, layer = 'MURS') => out.push({ type: 'LINE', start: P(x0 * k, y0 * k), end: P(x1 * k, y1 * k), layer } as NewEntity);
  const T = (x: number, y: number, text: string) => out.push({ type: 'TEXT', position: P(x * k, y * k), height: 150 * k, text, rotation: 0, layer: 'TEXTES' } as NewEntity);
  const e = 200, c = 70;
  // contour extérieur (nu extérieur 0..9000 × 0..6000, nu intérieur décalé de 200), fenêtres au nord
  L(-e, -e, 9000 + e, -e);
  L(9000 + e, -e, 9000 + e, 6000 + e);
  L(-e, 6000 + e, -e, -e);
  L(0, 0, 9000, 0);
  L(9000, 0, 9000, 6000);
  L(0, 6000, 0, 0);
  // façade nord avec deux fenêtres (1500..2700 dans le séjour, 6500..7700 dans la chambre)
  for (const [a, b] of [[-e, 1500], [2700, 6500], [7700, 9000 + e]] as [number, number][]) L(a, 6000 + e, b, 6000 + e);
  for (const [a, b] of [[0, 1500], [2700, 6500], [7700, 9000]] as [number, number][]) L(a, 6000, b, 6000);
  for (const x of [1500, 2700, 6500, 7700]) L(x, 6000, x, 6000 + e);
  for (const [a, b] of [[1500, 2700], [6500, 7700]] as [number, number][]) {
    L(a, 6000 + e / 2 - 20, b, 6000 + e / 2 - 20, 'FENETRES');
    L(a, 6000 + e / 2 + 20, b, 6000 + e / 2 + 20, 'FENETRES');
  }
  // cloison horizontale y = 3000 (épaisseur 70), avec portes : cuisine/dégt 3000..3800 ? non : séjour→dégt 3100..3900, chambre→dégt 6000..6800
  const yh = 3000;
  for (const [a, b] of [[0, 3100], [3900, 6000], [6800, 9000]] as [number, number][]) {
    L(a, yh, b, yh);
    L(a, yh + c, b, yh + c);
  }
  for (const x of [3100, 3900, 6000, 6800]) L(x, yh, x, yh + c);
  // vantaux et arcs (ouverture vers le haut, charnière à gauche)
  const door = (x0: number, w: number, y: number, up: boolean) => {
    const yy = up ? y + c : y;
    out.push({ type: 'ARC', center: P(x0 * k, yy * k), radius: w * k, startAngle: up ? 0 : -Math.PI / 2, endAngle: up ? Math.PI / 2 : 0, layer: 'PORTES' } as NewEntity);
    L(x0, yy, x0, yy + (up ? w : -w), 'PORTES');
  };
  door(3100, 800, yh, true);
  door(6000, 800, yh, true);
  // cloisons verticales du bas : x = 3000 (cuisine | dégt) avec porte 1000..1800 ; x = 7000 (dégt | SDB) avec porte 1000..1800
  for (const xv of [3000, 7000]) {
    for (const [a, b] of [[0, 1000], [1800, 3000]] as [number, number][]) {
      L(xv, a, xv, b);
      L(xv + c, a, xv + c, b);
    }
    L(xv, 1000, xv + c, 1000);
    L(xv, 1800, xv + c, 1800);
  }
  out.push({ type: 'ARC', center: P((3000 + c) * k, 1000 * k), radius: 800 * k, startAngle: 0, endAngle: Math.PI / 2, layer: 'PORTES' } as NewEntity);
  out.push({ type: 'ARC', center: P(7000 * k, 1000 * k), radius: 800 * k, startAngle: Math.PI / 2, endAngle: Math.PI, layer: 'PORTES' } as NewEntity);
  // cloison verticale du haut : x = 6000 (séjour | chambre), pleine
  L(6000, yh + c, 6000, 6000);
  L(6000 + c, yh + c, 6000 + c, 6000);
  // noms et aires
  T(1500, 4500, 'Séjour');
  T(1500, 4300, '17,79 m²');
  T(7500, 4500, 'Chambre 1');
  T(1500, 1500, 'Cuisine');
  T(5000, 1500, 'Dégagement');
  T(8000, 1500, 'SDB');
  T(9000 + 2000, 3000, 'Notes : plan indicatif');
  // annotations (ignorées) : cote et hachure de mur
  L(0, -800, 9000, -800, 'COTATIONS');
  return out;
}

function newApp(ents: NewEntity[], insunits = 4): AppHost {
  const app = new AppHost(registerAll, kernel);
  app.set('metier', true);
  app.doc.transaction('plan', () => {
    for (const l of new Set(ents.map((e) => e.layer ?? '0'))) if (!app.doc.layer(l)) app.doc.addLayer(l, '#ffffff');
    for (const e of ents) app.addEntity(e);
  });
  app.sysvars.INSUNITS = insunits;
  return app;
}

beforeEach(async () => {
  store.clear();
  resetBiblioCache();
  await new Promise<void>((res) => {
    const r = indexedDB.deleteDatabase('xylform-biblio');
    r.onsuccess = r.onerror = r.onblocked = () => res();
  });
  resetBiblioCache();
});

describe('noms, calques et géométrie', () => {
  it('rôle des calques et usages des pièces', () => {
    expect(['MURS', 'A-WALL-MCUT', 'Cloisons', 'Maçonnerie', 'I-WALL-____-MCUT'].map(layerRole)).toEqual(['wall', 'wall', 'wall', 'wall', 'wall']);
    expect(['PORTES', 'A-DOOR-FRAM', 'Fenêtres', 'A-GLAZ-MCUT', 'Menuiseries'].map(layerRole)).toEqual(['door', 'door', 'window', 'window', 'window']);
    expect(['A-WALL-PATT', 'Hachures murs', 'COTATIONS', 'A-AREA-IDEN', 'ELEC'].map(layerRole)).toEqual(['ignore', 'ignore', 'ignore', 'ignore', 'other']);
    expect(['Séjour', 'Chambre 2', 'CH.3', 'SDB', "Salle d'eau", 'W.C.', 'Dégagement', 'Rgt', 'Balcon', 'Séjour/Cuisine', 'Garage', '12,5 m²'].map(roomUsageOf)).toEqual(['sejour', 'chambre', 'chambre', 'sdb', 'sdb', 'wc', 'circulation', 'cellier', 'exterieur', 'sejourcuisine', 'garage', null]);
    expect([areaOf('12,5 m²'), areaOf('14.93'), areaOf('S = 9,80 m2'), areaOf('Chambre')]).toEqual([12.5, 14.93, 9.8, null]);
  });

  it('arcs des polylignes : renflement et facettes', () => {
    const a = bulgeArc({ x: 1, y: 0 }, { x: 0, y: 1 }, Math.tan(Math.PI / 8));
    expect(a.r).toBeCloseTo(1, 9);
    expect(Math.hypot(a.c.x, a.c.y)).toBeCloseTo(0, 9);
    expect(a.sweep).toBeCloseTo(Math.PI / 2, 9);
    const pts = Array.from({ length: 9 }, (_, i) => ({ x: 800 * Math.cos((i * Math.PI) / 16), y: 800 * Math.sin((i * Math.PI) / 16) }));
    const f = polyArc(pts)!;
    expect(f.r).toBeCloseTo(800, 6);
    expect(f.sweep).toBeCloseTo(Math.PI / 2, 6);
    expect(polyArc([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 4, y: 1 }])).toBeNull();
  });

  it('faces d’un réseau de traits : carré coupé en deux, traits qui dépassent et extrémités presque jointes', () => {
    const s: [{ x: number; y: number }, { x: number; y: number }][] = [
      [{ x: 0, y: 0 }, { x: 10, y: 0 }],
      [{ x: 10, y: 0 }, { x: 10, y: 10 }],
      [{ x: 10, y: 10.004 }, { x: 0, y: 10 }],
      [{ x: 0, y: 10 }, { x: 0, y: 0 }],
      [{ x: 5, y: -2 }, { x: 5, y: 12 }],
    ];
    const { faces } = planarFaces(s, 0.01);
    expect(faces.map((f) => Math.round(f.area)).sort()).toEqual([50, 50]);
  });
});

describe('lecture du plan', () => {
  it('murs, portes, fenêtres et pièces nommées ; aire lue sur le plan', () => {
    const app = newApp(flat());
    const r = readPlan(app);
    expect(r.mmPerUnit).toBe(1);
    const byName = Object.fromEntries(r.rooms.map((x) => [x.name, x]));
    expect(Object.keys(byName).sort()).toEqual(['Chambre 1', 'Cuisine', 'Dégagement', 'SDB', 'Séjour']);
    expect(byName['Séjour']!.usage).toBe('sejour');
    expect(byName['Séjour']!.areaM2).toBeCloseTo(6 * 2.93, 1);
    expect(byName['Séjour']!.areaText).toBe(17.79);
    expect(byName['SDB']!.areaM2).toBeCloseTo((2 - 0.07) * 3, 1);
    expect(r.areaMatches).toBe(1);
    expect(r.openings.filter((o) => o.type === 'door').length).toBe(4);
    expect(r.openings.filter((o) => o.type === 'window').length).toBe(2);
    for (const o of r.openings.filter((x) => x.type === 'door')) expect(o.width).toBeCloseTo(800, 0);
    // murs extérieurs (200) et cloisons (70) reconnus, côté juste
    const ext = r.walls.filter((w) => w.side === 'ext');
    expect(ext.length).toBeGreaterThanOrEqual(4);
    for (const w of ext) expect(w.thickness).toBeCloseTo(200, 0);
    expect(r.walls.filter((w) => w.side === 'int').every((w) => Math.abs(w.thickness - 70) < 1)).toBe(true);
    expect(r.wallLayers).toEqual(['MURS']);
  });

  it('unité devinée : le même plan en cm, fichier sans unité ou annoncé en mm', () => {
    const src = planSourceOf(flat(0.1).map((e, i) => ({ ...e, handle: String(i) }) as Entity));
    const auto = detectPlanAuto(src, 1);
    expect(auto.mmPerUnit).toBe(10);
    expect(auto.rooms.filter((x) => !x.unnamed).length).toBe(5);
    // lu à tort en mm : les murs de 2 cm et 7 mm ne sont pas des murs
    expect(detectPlan(src, { mmPerUnit: 1 }).rooms.length).toBeLessThan(auto.rooms.length);
  });

  it('DETECTERPLAN par script : objets métier colorés, unités du dessin réglées, Annuler retire tout', async () => {
    const app = newApp(flat(0.1), 4);
    const n0 = app.doc.all().length;
    const rep = await runScript(app, 'DETECTERPLAN "" G');
    expect(rep.errors, JSON.stringify(rep.lines)).toBe(0);
    expect(app.sysvars.INSUNITS).toBe(5);
    const o = mepObjects(app);
    expect(o.rooms.map((x) => x.info.name).sort()).toEqual(['Chambre 1', 'Cuisine', 'Dégagement', 'SDB', 'Séjour']);
    expect(o.rooms.every((x) => x.info.auto)).toBe(true);
    expect(o.openings.length).toBe(6);
    expect(o.walls.length).toBeGreaterThan(5);
    // étiquette avec l'aire en m² (unités du dessin réglées en cm)
    const label = app.doc.all().find((e) => e.type === 'TEXT' && e.mep?.kind === 'label' && e.text.includes('Séjour'));
    expect(label && label.type === 'TEXT' && label.text).toContain('17,58 m²');
    // seconde lecture : remplace la première, puis Annuler
    await runScript(app, 'DETECTERPLAN "" O A');
    expect(app.doc.all().length).toBe(n0);
  });
});

describe('implantation automatique', () => {
  it('emplacements : commande près de la porte, émetteur sous la fenêtre, lumière au centre', () => {
    const room = { pts: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }], doors: [{ c: { x: 1000, y: 0 }, w: 800 }], windows: [{ c: { x: 2000, y: 3000 }, w: 1200 }] };
    const poses = roomPoses(room, roomRules('chambre', 12).map((r) => ({ kind: r.kind, count: r.count, ...(r.heightMm !== undefined ? { heightMm: r.heightMm } : {}) })), 1);
    const sw = poses.find((p) => p.kind === 'switch')!;
    expect(Math.abs(sw.at.y - 120)).toBeLessThan(1);
    expect(Math.min(Math.abs(sw.at.x - 1600), Math.abs(sw.at.x - 400))).toBeLessThan(1);
    const em = poses.find((p) => p.kind === 'emitter')!;
    expect(em.at.x).toBeCloseTo(2000, 0);
    expect(em.at.y).toBeCloseTo(2880, 0);
    // le haut du symbole regarde la pièce (mur nord : rotation de 180°)
    expect(Math.abs(Math.cos(em.rot) + 1)).toBeLessThan(1e-9);
    const light = poses.find((p) => p.kind === 'light')!;
    expect(light.ceiling).toBe(true);
    expect(poses.filter((p) => p.kind === 'socket').length).toBe(3);
    // prises hors de la porte
    for (const p of poses.filter((x) => x.kind === 'socket')) expect(p.at.y > 200 || p.at.x < 450 || p.at.x > 1550).toBe(true);
  });

  it('IMPLANTERAUTO : symboles des bibliothèques sinon du module métier, plan complet au contrôle', async () => {
    const square = { type: 'POLYLINE', points: [P(-50, -50), P(50, -50), P(50, 50), P(-50, 50)], closed: true, layer: 'SYM' } as NewEntity;
    const fam = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, trade: 'elec', type: 'Prises', heightMm: 300, params: [], symbols: [{ block: id, variant: {}, layer: 'E', entities: [square] }], ...extra });
    await saveLibrary({ id: 'eq', name: 'Équipements', source: 'eq.dwg', importedAt: 0, units: 4, layers: [{ name: 'E', color: '#ff0000' }], families: [fam('pc', 'Prise de courant 2P+T', { device: 'socket' }), fam('bh', 'Bouche hygro cuisine', { trade: 'ventilation', type: 'Bouches' })] } as unknown as BiblioLibrary);
    expect(familyFor('socket')?.family.name).toBe('Prise de courant 2P+T');
    expect(familyFor('worktopSocket')?.family.name).toBe('Prise de courant 2P+T');
    expect(familyFor('extract')?.family.name).toBe('Bouche hygro cuisine');
    expect(familyFor('daaf')).toBeNull();
    const app = newApp(flat());
    createDetected(app, readPlan(app));
    expect(layoutText(app, { controleSeul: true }).text).toMatch(/point\(s\) à compléter/);
    const rep = await runScript(app, 'IMPLANTERAUTO T');
    expect(rep.errors, JSON.stringify(rep.lines)).toBe(0);
    const t = layoutText(app, { controleSeul: true }).text;
    expect(t).not.toMatch(/À compléter/);
    expect(t).toContain('Plan complet pour les règles contrôlées.');
    // prises = copies du symbole de la bibliothèque (comptées par les calculs électriques)
    const inserts = app.doc.all().filter((e) => e.type === 'UNDERLAY');
    expect(inserts.some((e) => e.mep?.kind === 'device')).toBe(true);
    // DAAF absent des bibliothèques : repère d'équipement du module métier
    expect(app.doc.all().some((e) => e.mep?.kind === 'equipment' && e.mep.layout === 'daaf')).toBe(true);
    // relancée : plus rien à poser
    const n = app.doc.all().length;
    implantAuto(app, new Set(['socket', 'light']));
    expect(app.doc.all().length).toBe(n);
  });
});
