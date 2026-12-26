/**
 * Équipements de bassin génériques et paramétriques (catégorie « Bassin (aquatechnique) ») :
 * bonde de fond, skimmer, buse de refoulement, pompe, filtre, stérilisateur UV, diffuseur d'air,
 * pompe à air. Formes simplifiées mais aux cotes réglables, avec leurs points de raccordement
 * (diamètre, position, orientation) et leurs propriétés techniques (DN, débit, puissance) : ils
 * se raccordent entre eux et aux raccords PVC (RACCORDER, ASSEMBLERAUTO, RELIERTUYAU).
 * Repère local : axe Z vers le haut.
 */
import type { Vec3 } from '../core/commands';
import type { Port, TechProps } from '../core/components';
import type { KernelRequest, SolidResult } from '../kernel/protocol';
import type { PartDef, PartParam, PartValues } from './parts';

type Kernel = (req: KernelRequest) => Promise<SolidResult>;

const P = (x: number, y: number, z = 0): Vec3 => ({ x, y, z });
const num = (v: PartValues, k: string) => Number(v[k]);
const X = P(1, 0, 0), Y = P(0, 1, 0), Z = P(0, 0, 1);
const neg = (a: Vec3) => P(-a.x, -a.y, -a.z);
const along = (c: Vec3, d: Vec3, t: number) => P(c.x + d.x * t, c.y + d.y * t, c.z + d.z * t);

const cyl = (k: Kernel, r: number, c: Vec3, axis: Vec3, h: number) => k({ op: 'cylinder', center: c, radius: r, height: h, axis });
const box = (k: Kernel, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) =>
  k({ op: 'box', corner: P(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)), size: P(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)) });
const union = (k: Kernel, ...s: SolidResult[]) => k({ op: 'boolean', kind: 'union', targets: s.map((x) => x.shapeId), tools: [] });
const subtract = (k: Kernel, a: SolidResult, ...b: SolidResult[]) => k({ op: 'boolean', kind: 'subtract', targets: [a.shapeId], tools: b.map((x) => x.shapeId) });

/** Diamètres de tube usuels (Ø extérieur PVC pression / évacuation, mm). */
export const POOL_DN = [20, 25, 32, 40, 50, 63, 75, 90, 110, 125, 160];
const dnParam = (key: string, label: string, value: number): PartParam => ({
  key,
  label,
  value: String(value),
  options: POOL_DN.map((d) => ({ value: String(d), label: `Ø${d}` })),
  help: 'Diamètre extérieur du tube raccordé (PVC). Deux points se raccordent seulement à diamètres égaux.',
});
const AIR_DN: PartParam = {
  key: 'dna',
  label: 'Ø du tuyau d’air',
  value: '16',
  options: ['6', '8', '12', '16', '20', '25'].map((d) => ({ value: d, label: `Ø${d}` })),
};
const flowParam = (value: number, label = 'Débit nominal'): PartParam => ({ key: 'Q', label, value, min: 0, step: 0.5, unit: 'm³/h' });
const powerParam = (value: number): PartParam => ({ key: 'W', label: 'Puissance électrique', value, min: 0, unit: 'W' });

/** Embout de raccordement (manchon) creux d'axe `dir`, partant de `c`, de longueur `L`. */
async function socket(k: Kernel, dn: number, c: Vec3, dir: Vec3, L: number): Promise<{ body: SolidResult; bore: SolidResult }> {
  const e = Math.max(2, dn * 0.06);
  return { body: await cyl(k, dn / 2 + e, c, dir, L), bore: await cyl(k, dn / 2 - e, along(c, dir, -1), dir, L + 2) };
}

const port = (id: string, name: string, at: Vec3, dir: Vec3, dn: number, kind: Port['kind']): Port => ({ id, name, at, dir, dn, kind });

/** Pièce du catalogue bassin : ports et propriétés techniques en plus d'une pièce ordinaire. */
export interface PoolPartDef extends PartDef {
  /** Type d'équipement (identifiant de l'API : pompe, filtre…). */
  poolType: string;
  ports: (v: PartValues) => Port[];
  tech: (v: PartValues) => TechProps;
}

const CAT = 'Bassin (aquatechnique)';

const outline = (pts: Vec3[][]) => pts;
const square = (x0: number, y0: number, x1: number, y1: number, z: number): Vec3[] => [P(x0, y0, z), P(x1, y0, z), P(x1, y1, z), P(x0, y1, z), P(x0, y0, z)];
const circle = (c: Vec3, r: number, n = 32): Vec3[] => Array.from({ length: n + 1 }, (_, i) => P(c.x + r * Math.cos((2 * Math.PI * i) / n), c.y + r * Math.sin((2 * Math.PI * i) / n), c.z));

// ---------------------------------------------------------------------------

const drain: PoolPartDef = {
  id: 'bassin-bonde',
  poolType: 'bonde',
  name: 'Bonde de fond',
  category: CAT,
  description: 'Bonde de fond à grille, sortie latérale à coller (posée au fond, grille en z = 0)',
  icon: 'part-washer',
  params: [
    { key: 'G', label: 'Ø de la grille', value: 250, min: 60, unit: 'mm' },
    { key: 'H', label: 'Hauteur du corps', value: 140, min: 40, unit: 'mm' },
    { key: 'Ls', label: 'Longueur de la sortie', value: 90, min: 20, unit: 'mm' },
    dnParam('dn', 'Sortie', 110),
  ],
  title: (v) => `Bonde de fond Ø${v.G} DN${v.dn}`,
  preview: (v) => outline([circle(P(0, 0, 0), num(v, 'G') / 2), circle(P(0, 0, -num(v, 'H')), num(v, 'G') * 0.35)]),
  build: async (k, v) => {
    const G = num(v, 'G'), H = num(v, 'H'), dn = num(v, 'dn'), Ls = num(v, 'Ls');
    const rb = Math.max(G * 0.35, dn / 2 + 8);
    const zc = -Math.max(H / 2, dn / 2 + 12);
    const grid = await cyl(k, G / 2, P(0, 0, -10), Z, 10);
    const body = await cyl(k, rb, P(0, 0, -H), Z, H - 10);
    const out = await socket(k, dn, P(rb - 2, 0, zc), X, Ls + 2);
    let s = await union(k, grid, body, out.body);
    const holes: SolidResult[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      holes.push(await cyl(k, G * 0.06, P(Math.cos(a) * G * 0.25, Math.sin(a) * G * 0.25, -11), Z, 12));
    }
    s = await subtract(k, s, out.bore, await cyl(k, rb - 6, P(0, 0, -H + 6), Z, H - 16), await cyl(k, dn / 2 - 2, P(0, 0, -11), Z, 12), ...holes);
    return [{ result: s }];
  },
  ports: (v) => {
    const G = num(v, 'G'), H = num(v, 'H'), dn = num(v, 'dn'), Ls = num(v, 'Ls');
    const rb = Math.max(G * 0.35, dn / 2 + 8), zc = -Math.max(H / 2, dn / 2 + 12);
    return [port('sortie', 'Sortie', P(rb + Ls, 0, zc), X, dn, 'sortie'), port('prise', 'Grille', P(0, 0, 0), Z, dn, 'prise')];
  },
  tech: (v) => ({ dn: num(v, 'dn') }),
};

const skimmer: PoolPartDef = {
  id: 'bassin-skimmer',
  poolType: 'skimmer',
  name: 'Skimmer',
  category: CAT,
  description: 'Skimmer de paroi : bouche vers −Y (côté bassin, haut de bouche en z = 0), sortie au fond',
  icon: 'part-box',
  params: [
    { key: 'L', label: 'Largeur de la bouche', value: 250, min: 80, unit: 'mm' },
    { key: 'P', label: 'Profondeur du corps', value: 300, min: 80, unit: 'mm' },
    { key: 'H', label: 'Hauteur du corps', value: 400, min: 100, unit: 'mm' },
    { key: 'hb', label: 'Hauteur de la bouche', value: 150, min: 30, unit: 'mm' },
    dnParam('dn', 'Sortie', 50),
  ],
  title: (v) => `Skimmer ${v.L}×${v.P} DN${v.dn}`,
  preview: (v) => [square(-num(v, 'L') / 2 - 20, 0, num(v, 'L') / 2 + 20, num(v, 'P'), 30), square(-num(v, 'L') / 2 - 20, 0, num(v, 'L') / 2 + 20, num(v, 'P'), 30 - num(v, 'H'))],
  build: async (k, v) => {
    const L = num(v, 'L'), Pp = num(v, 'P'), H = num(v, 'H'), hb = num(v, 'hb'), dn = num(v, 'dn');
    const W = L + 40, t = 8, top = 30;
    const outer = await box(k, -W / 2, 0, top - H, W / 2, Pp, top);
    const inner = await box(k, -W / 2 + t, t, top - H + t, W / 2 - t, Pp - t, top + 1);
    const mouth = await box(k, -L / 2, -1, -hb, L / 2, t + 1, 0);
    const out = await socket(k, dn, P(0, Pp / 2, top - H + 2), neg(Z), 62);
    const s = await subtract(k, await union(k, await subtract(k, outer, inner, mouth), out.body), out.bore);
    return [{ result: s }];
  },
  ports: (v) => {
    const Pp = num(v, 'P'), H = num(v, 'H'), dn = num(v, 'dn'), hb = num(v, 'hb');
    return [port('sortie', 'Sortie', P(0, Pp / 2, 30 - H - 60), neg(Z), dn, 'sortie'), port('prise', 'Bouche', P(0, 0, -hb / 2), neg(Y), dn, 'prise')];
  },
  tech: (v) => ({ dn: num(v, 'dn') }),
};

const nozzle: PoolPartDef = {
  id: 'bassin-buse',
  poolType: 'buse',
  name: 'Buse de refoulement',
  category: CAT,
  description: 'Traversée de paroi à rotule orientable : jet vers +X (côté bassin), entrée vers −X',
  icon: 'part-tube',
  params: [
    { key: 'L', label: 'Longueur de la traversée', value: 200, min: 40, unit: 'mm' },
    { key: 'F', label: 'Ø de la collerette', value: 110, min: 30, unit: 'mm' },
    { key: 'j', label: 'Ø du jet', value: 20, min: 4, unit: 'mm' },
    dnParam('dn', 'Entrée', 50),
    flowParam(6),
  ],
  title: (v) => `Buse de refoulement DN${v.dn} jet Ø${v.j}`,
  preview: (v) => [square(-num(v, 'L'), -num(v, 'dn') / 2, 0, num(v, 'dn') / 2, 0)],
  build: async (k, v) => {
    const L = num(v, 'L'), F = num(v, 'F'), j = num(v, 'j'), dn = num(v, 'dn');
    const rs = Math.max(F * 0.28, j / 2 + 6);
    const flange = await cyl(k, F / 2, P(0, 0, 0), X, 10);
    const body = await socket(k, dn, P(-L, 0, 0), X, L + 1);
    const ball = await k({ op: 'sphere', center: P(10, 0, 0), radius: rs });
    const s = await subtract(k, await union(k, flange, body.body, ball), body.bore, await cyl(k, j / 2, P(-2, 0, 0), X, rs + 14));
    return [{ result: s }];
  },
  ports: (v) => {
    const L = num(v, 'L'), F = num(v, 'F'), j = num(v, 'j'), dn = num(v, 'dn');
    return [port('entree', 'Entrée', P(-L, 0, 0), neg(X), dn, 'entree'), port('jet', 'Jet', P(10 + Math.max(F * 0.28, j / 2 + 6), 0, 0), X, j, 'rejet')];
  },
  tech: (v) => ({ dn: num(v, 'dn'), flow: num(v, 'Q') }),
};

/** Hauteur de l'axe de la pompe : le corps et le moteur reposent sur le socle (15 mm). */
const pumpAxis = (v: PartValues) => Math.max(num(v, 'Dv'), num(v, 'Dm')) / 2 + 12;

const pump: PoolPartDef = {
  id: 'bassin-pompe',
  poolType: 'pompe',
  name: 'Pompe',
  category: CAT,
  description: 'Pompe centrifuge sur socle : aspiration dans l’axe (+X), refoulement vers le haut',
  icon: 'part-tube',
  params: [
    { key: 'Lm', label: 'Longueur du moteur', value: 300, min: 50, unit: 'mm' },
    { key: 'Dm', label: 'Ø du moteur', value: 160, min: 40, unit: 'mm' },
    { key: 'Dv', label: 'Ø du corps de pompe', value: 220, min: 50, unit: 'mm' },
    dnParam('dna', 'Aspiration', 63),
    dnParam('dnr', 'Refoulement', 50),
    flowParam(12),
    powerParam(550),
  ],
  title: (v) => `Pompe ${v.Q} m³/h ${v.W} W`,
  preview: (v) => [square(-num(v, 'Lm'), -num(v, 'Dv') / 2, 150, num(v, 'Dv') / 2, 0)],
  build: async (k, v) => {
    const Lm = num(v, 'Lm'), Dm = num(v, 'Dm'), Dv = num(v, 'Dv'), dna = num(v, 'dna'), dnr = num(v, 'dnr');
    const zc = pumpAxis(v), wv = Math.max(80, dna * 1.2);
    const base = await box(k, -Lm - 10, -Dv / 2, 0, wv + 10, Dv / 2, 15);
    const foot = await box(k, -Lm * 0.8, -Dm / 3, 5, -Lm * 0.2, Dm / 3, zc);
    const motor = await cyl(k, Dm / 2, P(-Lm, 0, zc), X, Lm);
    const volute = await cyl(k, Dv / 2, P(0, 0, zc), X, wv);
    const asp = await socket(k, dna, P(wv - 1, 0, zc), X, 61);
    const ref = await socket(k, dnr, P(wv / 2, 0, zc + Dv / 2 - 10), Z, 70);
    let s = await union(k, base, foot, motor, volute, asp.body, ref.body);
    s = await subtract(k, s, asp.bore, ref.bore);
    return [{ result: s }];
  },
  ports: (v) => {
    const Dv = num(v, 'Dv'), dna = num(v, 'dna'), dnr = num(v, 'dnr');
    const zc = pumpAxis(v), wv = Math.max(80, dna * 1.2);
    return [port('aspiration', 'Aspiration', P(wv + 60, 0, zc), X, dna, 'entree'), port('refoulement', 'Refoulement', P(wv / 2, 0, zc + Dv / 2 + 60), Z, dnr, 'sortie')];
  },
  tech: (v) => ({ dn: num(v, 'dna'), flow: num(v, 'Q'), power: num(v, 'W') }),
};

const filter: PoolPartDef = {
  id: 'bassin-filtre',
  poolType: 'filtre',
  name: 'Filtre',
  category: CAT,
  description: 'Filtre vertical (cuve cylindrique) : entrée en haut vers +X, sortie en bas vers −X',
  icon: 'part-tube',
  params: [
    { key: 'D', label: 'Ø de la cuve', value: 500, min: 100, unit: 'mm' },
    { key: 'H', label: 'Hauteur de la cuve', value: 800, min: 150, unit: 'mm' },
    {
      key: 'kind',
      label: 'Type',
      value: 'sable',
      options: [
        { value: 'sable', label: 'À sable / verre' },
        { value: 'billes', label: 'À billes (bead)' },
        { value: 'tambour', label: 'À tambour' },
        { value: 'cartouche', label: 'À cartouche' },
      ],
    },
    dnParam('dn', 'Entrée et sortie', 50),
    flowParam(14, 'Débit maximal'),
  ],
  title: (v) => `Filtre ${String(v.kind)} Ø${v.D}×${v.H}`,
  preview: (v) => [circle(P(0, 0, 0), num(v, 'D') / 2), circle(P(0, 0, num(v, 'H')), num(v, 'D') / 2)],
  build: async (k, v) => {
    const D = num(v, 'D'), H = num(v, 'H'), dn = num(v, 'dn');
    const tank = await cyl(k, D / 2, P(0, 0, 0), Z, H);
    const cap = await k({ op: 'sphere', center: P(0, 0, H - D * 0.2), radius: D / 2 });
    const capped = await k({ op: 'boolean', kind: 'intersect', targets: [cap.shapeId], tools: [(await box(k, -D, -D, H - 1, D, D, H + D * 0.35)).shapeId] });
    const inlet = await socket(k, dn, P(D / 2 - 10, 0, H * 0.8), X, 90);
    const outlet = await socket(k, dn, P(-D / 2 + 10, 0, H * 0.2), neg(X), 90);
    let s = await union(k, tank, capped, inlet.body, outlet.body);
    s = await subtract(k, s, inlet.bore, outlet.bore);
    return [{ result: s }];
  },
  ports: (v) => {
    const D = num(v, 'D'), H = num(v, 'H'), dn = num(v, 'dn');
    return [port('entree', 'Entrée', P(D / 2 + 80, 0, H * 0.8), X, dn, 'entree'), port('sortie', 'Sortie', P(-D / 2 - 80, 0, H * 0.2), neg(X), dn, 'sortie')];
  },
  tech: (v) => ({ dn: num(v, 'dn'), flow: num(v, 'Q') }),
};

const uv: PoolPartDef = {
  id: 'bassin-uv',
  poolType: 'uv',
  name: 'Stérilisateur UV',
  category: CAT,
  description: 'Stérilisateur / clarificateur UV en ligne : entrée vers −X, sortie vers +X',
  icon: 'part-tube',
  params: [
    { key: 'L', label: 'Longueur du corps', value: 600, min: 100, unit: 'mm' },
    { key: 'D', label: 'Ø du corps', value: 100, min: 30, unit: 'mm' },
    dnParam('dn', 'Entrée et sortie', 50),
    powerParam(36),
    flowParam(10, 'Débit maximal'),
  ],
  title: (v) => `Stérilisateur UV ${v.W} W`,
  preview: (v) => [square(-num(v, 'L') / 2 - 60, -num(v, 'D') / 2, num(v, 'L') / 2 + 60, num(v, 'D') / 2, 0)],
  build: async (k, v) => {
    const L = num(v, 'L'), D = Math.max(num(v, 'D'), num(v, 'dn') + 12), dn = num(v, 'dn');
    const body = await cyl(k, D / 2, P(-L / 2, 0, 0), X, L);
    const a = await socket(k, dn, P(-L / 2 + 1, 0, 0), neg(X), 61);
    const b = await socket(k, dn, P(L / 2 - 1, 0, 0), X, 61);
    const lamp = await cyl(k, D * 0.2, P(L / 2, 0, 0), X, 1);
    return [{ result: await subtract(k, await union(k, body, a.body, b.body, lamp), a.bore, b.bore) }];
  },
  ports: (v) => {
    const L = num(v, 'L'), dn = num(v, 'dn');
    return [port('entree', 'Entrée', P(-L / 2 - 60, 0, 0), neg(X), dn, 'entree'), port('sortie', 'Sortie', P(L / 2 + 60, 0, 0), X, dn, 'sortie')];
  },
  tech: (v) => ({ dn: num(v, 'dn'), power: num(v, 'W'), flow: num(v, 'Q') }),
};

const diffuser: PoolPartDef = {
  id: 'bassin-diffuseur',
  poolType: 'diffuseur',
  name: 'Diffuseur d’air',
  category: CAT,
  description: 'Diffuseur à membrane posé au fond (bulles vers le haut), arrivée d’air vers +X',
  icon: 'part-washer',
  params: [
    { key: 'D', label: 'Ø du disque', value: 230, min: 30, unit: 'mm' },
    { key: 'h', label: 'Épaisseur', value: 35, min: 8, unit: 'mm' },
    AIR_DN,
    { key: 'air', label: 'Débit d’air', value: 40, min: 0, unit: 'L/min' },
  ],
  title: (v) => `Diffuseur d’air Ø${v.D}`,
  preview: (v) => [circle(P(0, 0, 0), num(v, 'D') / 2), circle(P(0, 0, num(v, 'h')), num(v, 'D') / 2)],
  build: async (k, v) => {
    const D = num(v, 'D'), h = num(v, 'h'), dna = num(v, 'dna');
    const disc = await cyl(k, D / 2, P(0, 0, 0), Z, h);
    const nip = await cyl(k, dna / 2, P(D / 2 - 2, 0, h / 2), X, 42);
    const bore = await cyl(k, Math.max(1, dna / 2 - 2), P(D / 2 - 6, 0, h / 2), X, 50);
    return [{ result: await subtract(k, await union(k, disc, nip), bore) }];
  },
  ports: (v) => {
    const D = num(v, 'D'), h = num(v, 'h'), dna = num(v, 'dna');
    return [port('air', 'Arrivée d’air', P(D / 2 + 40, 0, h / 2), X, dna, 'air'), port('bulles', 'Bulles', P(0, 0, h), Z, D, 'bulles')];
  },
  tech: (v) => ({ dn: num(v, 'dna') }),
};

const airPump: PoolPartDef = {
  id: 'bassin-pompe-air',
  poolType: 'pompe-air',
  name: 'Pompe à air',
  category: CAT,
  description: 'Pompe à air (compresseur) : sortie d’air vers +X',
  icon: 'part-box',
  params: [
    { key: 'L', label: 'Longueur', value: 300, min: 50, unit: 'mm' },
    { key: 'l', label: 'Largeur', value: 200, min: 50, unit: 'mm' },
    { key: 'H', label: 'Hauteur', value: 180, min: 40, unit: 'mm' },
    AIR_DN,
    { key: 'air', label: 'Débit d’air', value: 60, min: 0, unit: 'L/min' },
    powerParam(45),
  ],
  title: (v) => `Pompe à air ${v.air} L/min`,
  preview: (v) => [square(-num(v, 'L') / 2, -num(v, 'l') / 2, num(v, 'L') / 2, num(v, 'l') / 2, 0)],
  build: async (k, v) => {
    const L = num(v, 'L'), l = num(v, 'l'), H = num(v, 'H'), dna = num(v, 'dna');
    const b = await box(k, -L / 2, -l / 2, 0, L / 2, l / 2, H);
    const nip = await cyl(k, dna / 2, P(L / 2 - 2, 0, H / 2), X, 42);
    return [{ result: await subtract(k, await union(k, b, nip), await cyl(k, Math.max(1, dna / 2 - 2), P(L / 2 - 6, 0, H / 2), X, 50)) }];
  },
  ports: (v) => [port('air', 'Sortie d’air', P(num(v, 'L') / 2 + 40, 0, num(v, 'H') / 2), X, num(v, 'dna'), 'air')],
  tech: (v) => ({ dn: num(v, 'dna'), power: num(v, 'W') }),
};

export const POOL_PARTS: PoolPartDef[] = [drain, skimmer, nozzle, pump, filter, uv, diffuser, airPump];

export const isPoolPart = (d: PartDef): d is PoolPartDef => 'poolType' in d;

/** Pièce du catalogue bassin par type d'API (pompe, filtre…) ou identifiant. */
export const poolPartByType = (t: string): PoolPartDef | undefined => {
  const s = t.trim().toLowerCase().replace(/^bassin-/, '');
  return POOL_PARTS.find((p) => p.poolType === s || p.id === `bassin-${s}`);
};

/** Champs libres ajoutés par le catalogue (débit d'air…). */
export function poolFields(def: PartDef, v: PartValues): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  if (v.air !== undefined) out['Débit d’air (L/min)'] = String(v.air);
  if (def.id === 'bassin-filtre') out.Type = String(def.params.find((p) => p.key === 'kind')?.options?.find((o) => o.value === v.kind)?.label ?? v.kind);
  return Object.keys(out).length ? out : undefined;
}
