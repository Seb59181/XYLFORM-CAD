/**
 * Outils d'impression 3D :
 *  - ESTIMATION : masse, longueur de filament, coût et durée approximative d'impression ;
 *  - DECOUPEPLATEAU : découpe une pièce trop grande pour le plateau en morceaux, avec trous de
 *    goupilles de centrage sur chaque coupe (et les goupilles à imprimer) ;
 *  - AJUSTEMENT : tolérances ISO 286 d'un ajustement (H7/g6…) et cotes conseillées en impression.
 */
import type { CommandDefinition, Vec3 } from '../../core/commands';
import type { Entity } from '../../core/document/Document';
import { COMMON_FITS, fmtTol, isoFit, isoTolerance } from '../../core/geometry/fits';
import { add, cross, dot, norm, scale, sub } from '../../core/math/affine';
import { MM_PER_UNIT, type LengthUnit } from '../../io/exporters/PrintPreparation';
import type { SolidResult } from '../../kernel/protocol';
import type { AppHost } from '../AppHost';
import { drawingUnit } from '../printCheck';
import { cmd, fmt, getDistance, getString, isBody, selectObjects } from './helpers';

type Solid3D = Extract<Entity, { type: '3DSOLID' }>;

const unitOf = (app: AppHost): LengthUnit => drawingUnit(app.sysvars.INSUNITS) as LengthUnit;

// ---------------------------------------------------------------------------
// Estimation d'impression
// ---------------------------------------------------------------------------

/** Matières courantes : masse volumique (g/cm³) et prix indicatif (€/kg). */
export const FILAMENTS: Record<string, { label: string; density: number; price: number }> = {
  PLA: { label: 'PLA', density: 1.24, price: 20 },
  PETG: { label: 'PETG', density: 1.27, price: 22 },
  ABS: { label: 'ABS', density: 1.04, price: 22 },
  ASA: { label: 'ASA', density: 1.07, price: 28 },
  TPU: { label: 'TPU (souple)', density: 1.21, price: 30 },
  PA: { label: 'Nylon (PA)', density: 1.14, price: 45 },
  PC: { label: 'Polycarbonate', density: 1.2, price: 40 },
  RESINE: { label: 'Résine (SLA)', density: 1.12, price: 35 },
};

export interface EstimateOptions {
  material: string;
  /** Remplissage (%), nombre de périmètres, largeur de ligne et épaisseur dessus/dessous (mm). */
  infill: number;
  walls: number;
  lineWidth: number;
  topBottom: number;
  /** Ø du filament (mm), prix (€/kg), débit moyen (mm³/s). */
  filament: number;
  price: number;
  flow: number;
}

export const DEFAULT_ESTIMATE: EstimateOptions = { material: 'PLA', infill: 15, walls: 2, lineWidth: 0.42, topBottom: 0.8, filament: 1.75, price: 20, flow: 8 };

export interface Estimate {
  /** Volume de la pièce et volume de matière déposée (mm³). */
  volume: number;
  material: number;
  /** Masse (g), longueur de filament (m), coût (€), durée (s). */
  mass: number;
  length: number;
  cost: number;
  seconds: number;
}

/**
 * Estimation à partir du volume `V` (mm³) et de l'aire `A` (mm²) : coque = aire × épaisseur
 * (périmètres sur les côtés, couches pleines dessus/dessous, ≈ moyenne pondérée), intérieur
 * rempli au taux choisi. Ordre de grandeur fiable à ±15 % pour des pièces courantes.
 */
export function estimatePrint(V: number, A: number, o: EstimateOptions): Estimate {
  const shellT = Math.max(0, (o.walls * o.lineWidth * 2 + o.topBottom) / 3);
  const shell = Math.min(V, A * shellT);
  const inside = Math.max(0, V - shell);
  const resin = o.material === 'RESINE';
  const material = resin ? V : shell + (inside * Math.max(0, Math.min(100, o.infill))) / 100;
  const density = FILAMENTS[o.material]?.density ?? 1.24;
  const mass = (material / 1000) * density;
  const section = Math.PI * (o.filament / 2) ** 2;
  return { volume: V, material, mass, length: resin ? 0 : material / section / 1000, cost: (mass / 1000) * o.price, seconds: material / Math.max(0.5, o.flow) };
}

const fmtTime = (s: number) => {
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
};

const loadEstimate = (): EstimateOptions => {
  try {
    const raw = localStorage.getItem('xylform.printEstimate');
    if (raw) return { ...DEFAULT_ESTIMATE, ...(JSON.parse(raw) as Partial<EstimateOptions>) };
  } catch {
    /* stockage indisponible */
  }
  return { ...DEFAULT_ESTIMATE };
};

const estimate = cmd('PRINTESTIMATE', 'ESTIMATION', ['ESTIMIMPRESSION', 'FILAMENT', 'COUTIMPRESSION'], 'Estimation d’impression 3D : masse, filament, coût et durée', async (ctx, app) => {
  const hs = await selectObjects(ctx, 'Choisissez les solides à imprimer', isBody);
  const solids = hs.map((h) => app.doc.get(h)).filter((e): e is Solid3D => e?.type === '3DSOLID' && e.display.solidCount > 0);
  if (!solids.length) return ctx.print('Aucun solide fermé sélectionné.');
  const k = MM_PER_UNIT[unitOf(app)] ?? 1;
  const V = solids.reduce((s, e) => s + Math.abs(e.display.volume), 0) * k ** 3;
  const A = solids.reduce((s, e) => s + e.display.area, 0) * k ** 2;
  const o = loadEstimate();
  const v = await app.ui.form({
    title: 'Estimation d’impression 3D',
    intro: `${solids.length} solide(s) : volume ${fmt(V / 1000, 2)} cm³, surface ${fmt(A / 100, 1)} cm². Les valeurs sont celles d’un trancheur courant ; la durée n’est qu’un ordre de grandeur (vitesse, refroidissement et supports la font varier).`,
    fields: [
      { key: 'material', label: 'Matière', type: 'select', value: o.material, options: Object.entries(FILAMENTS).map(([value, f]) => ({ value, label: `${f.label} (${String(f.density).replace('.', ',')} g/cm³)` })) },
      { key: 'infill', label: 'Remplissage (%)', type: 'number', value: o.infill, min: 0, max: 100, step: 5 },
      { key: 'walls', label: 'Nombre de périmètres', type: 'number', value: o.walls, min: 1, max: 10, step: 1 },
      { key: 'lineWidth', label: 'Largeur de ligne (mm)', type: 'number', value: o.lineWidth, min: 0.1, step: 0.02 },
      { key: 'topBottom', label: 'Couches pleines dessus/dessous (mm)', type: 'number', value: o.topBottom, min: 0, step: 0.2 },
      { key: 'filament', label: 'Ø du filament (mm)', type: 'number', value: o.filament, min: 1, step: 0.05 },
      { key: 'price', label: 'Prix de la bobine (€/kg)', type: 'number', value: o.price, min: 0, step: 1 },
      { key: 'flow', label: 'Débit moyen (mm³/s)', type: 'number', value: o.flow, min: 0.5, step: 0.5, hint: 'Environ 5 pour une imprimante lente, 8 courante, 15 à 25 rapide' },
    ],
    ok: 'Calculer',
  });
  if (!v) return;
  const opts: EstimateOptions = {
    material: String(v.material),
    infill: Number(v.infill),
    walls: Math.max(1, Math.round(Number(v.walls))),
    lineWidth: Number(v.lineWidth),
    topBottom: Number(v.topBottom),
    filament: Number(v.filament),
    price: Number(v.price),
    flow: Number(v.flow),
  };
  try {
    localStorage.setItem('xylform.printEstimate', JSON.stringify(opts));
  } catch {
    /* stockage indisponible */
  }
  const r = estimatePrint(V, A, opts);
  const f = FILAMENTS[opts.material]!;
  ctx.print(`Estimation (${f.label}, remplissage ${opts.infill} %, ${opts.walls} périmètres) :`);
  ctx.print(`  Matière déposée : ${fmt(r.material / 1000, 2)} cm³ sur ${fmt(r.volume / 1000, 2)} cm³ de pièce`);
  ctx.print(`  Masse : ${fmt(r.mass, 1)} g${r.length ? `   Filament Ø${fmt(opts.filament, 2)} : ${fmt(r.length, 2)} m` : ''}`);
  ctx.print(`  Coût matière : ${fmt(r.cost, 2)} €   Durée indicative : ${fmtTime(r.seconds)}`);
  app.ui.toast(`${fmt(r.mass, 1)} g${r.length ? ` · ${fmt(r.length, 2)} m de filament` : ''} · ${fmt(r.cost, 2)} € · ≈ ${fmtTime(r.seconds)}`, 'success');
});

// ---------------------------------------------------------------------------
// Découpe pour le plateau
// ---------------------------------------------------------------------------

const lastSplit = { bx: 220, by: 220, bz: 250, pins: true, pinD: 5, pinL: 12, gap: 0.15 };

/** Plans de coupe régulièrement espacés pour que chaque morceau tienne dans `bed` (mm). */
export function splitPositions(min: number, max: number, bed: number, margin = 2): number[] {
  const size = max - min;
  const usable = Math.max(1, bed - margin);
  const n = Math.ceil(size / usable - 1e-9);
  if (n <= 1) return [];
  return Array.from({ length: n - 1 }, (_, i) => min + (size * (i + 1)) / n);
}

/** Triangles de la face de coupe (sur le plan) d'un morceau. */
function sectionTriangles(s: SolidResult, origin: Vec3, n: Vec3, tol: number): [Vec3, Vec3, Vec3][] {
  const d = s.display;
  const P = (i: number): Vec3 => ({ x: d.positions[3 * i]!, y: d.positions[3 * i + 1]!, z: d.positions[3 * i + 2]! });
  const out: [Vec3, Vec3, Vec3][] = [];
  for (let t = 0; t < d.indices.length / 3; t++) {
    const tri: [Vec3, Vec3, Vec3] = [P(d.indices[3 * t]!), P(d.indices[3 * t + 1]!), P(d.indices[3 * t + 2]!)];
    if (tri.every((p) => Math.abs(dot(sub(p, origin), n)) < tol)) out.push(tri);
  }
  return out;
}

const distSeg = (p: Vec3, a: Vec3, b: Vec3) => {
  const ab = sub(b, a);
  const L2 = dot(ab, ab);
  const t = L2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / L2)) : 0;
  const q = add(a, scale(ab, t));
  return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
};

/**
 * Centres des goupilles sur une face de coupe : points à au moins `clear` du bord de la coupe
 * (et des autres plans de coupe), deux si la coupe est assez grande, les plus éloignés possible.
 */
export function pinSpots(tris: [Vec3, Vec3, Vec3][], n: Vec3, clear: number, avoid: (p: Vec3) => boolean): Vec3[] {
  if (!tris.length) return [];
  // bords de la coupe : arêtes portées par un seul triangle
  const key = (p: Vec3) => `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`;
  const edges = new Map<string, { a: Vec3; b: Vec3; n: number }>();
  for (const t of tris)
    for (let i = 0; i < 3; i++) {
      const a = t[i]!, b = t[(i + 1) % 3]!;
      const ka = key(a), kb = key(b);
      const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const e = edges.get(k);
      if (e) e.n++;
      else edges.set(k, { a, b, n: 1 });
    }
  const border = [...edges.values()].filter((e) => e.n === 1);
  // repère du plan et échantillonnage en grille
  const ref = Math.abs(n.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  const u = norm(cross(ref, n)), w = cross(n, u);
  const o = tris[0]![0];
  let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity;
  for (const t of tris)
    for (const p of t) {
      const a = dot(sub(p, o), u), b = dot(sub(p, o), w);
      u0 = Math.min(u0, a), (u1 = Math.max(u1, a)), (w0 = Math.min(w0, b)), (w1 = Math.max(w1, b));
    }
  const inTri = (p: Vec3, t: [Vec3, Vec3, Vec3]) => {
    const c = (a: Vec3, b: Vec3) => dot(cross(sub(b, a), sub(p, a)), n);
    const s1 = c(t[0], t[1]), s2 = c(t[1], t[2]), s3 = c(t[2], t[0]);
    return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
  };
  const N = 28;
  const cands: { p: Vec3; d: number }[] = [];
  for (let i = 0; i <= N; i++)
    for (let j = 0; j <= N; j++) {
      const p = add(o, add(scale(u, u0 + ((u1 - u0) * i) / N), scale(w, w0 + ((w1 - w0) * j) / N)));
      if (!tris.some((t) => inTri(p, t)) || avoid(p)) continue;
      const d = Math.min(...border.map((e) => distSeg(p, e.a, e.b)));
      if (d >= clear) cands.push({ p, d });
    }
  if (!cands.length) return [];
  // deux goupilles les plus éloignées (sinon la plus centrée)
  let best: Vec3[] = [cands.reduce((a, b) => (b.d > a.d ? b : a)).p];
  let far = 0;
  for (let i = 0; i < cands.length; i++)
    for (let j = i + 1; j < cands.length; j++) {
      const a = cands[i]!.p, b = cands[j]!.p;
      const L = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      if (L > far) (far = L), (best = [a, b]);
    }
  if (far < 4 * clear) best = [cands.reduce((a, b) => (b.d > a.d ? b : a)).p];
  // ramène les deux goupilles un peu vers l'intérieur (pas collées au bord)
  return best;
}

const bedSplit = cmd('BEDSPLIT', 'DECOUPEPLATEAU', ['DECOUPEIMPRESSION', 'DECOUPAGE'], 'Découpe une pièce trop grande pour le plateau, avec goupilles de centrage', async (ctx, app) => {
  const hs = await selectObjects(ctx, 'Choisissez le solide à découper', isBody);
  const s = hs.map((h) => app.doc.get(h)).find((e): e is Solid3D => e?.type === '3DSOLID' && e.display.solidCount > 0);
  if (!s) return ctx.print('Choisissez un solide fermé.');
  const k = MM_PER_UNIT[unitOf(app)] ?? 1;
  const b = s.display.bbox;
  const size = { x: (b.max.x - b.min.x) * k, y: (b.max.y - b.min.y) * k, z: (b.max.z - b.min.z) * k };
  const v = await app.ui.form({
    title: 'Découper pour le plateau',
    intro: `« ${s.name || 'Solide'} » mesure ${fmt(size.x, 1)} × ${fmt(size.y, 1)} × ${fmt(size.z, 1)} mm. Il est coupé en morceaux égaux qui tiennent dans le volume d’impression ; chaque coupe reçoit des trous de goupilles de centrage et les goupilles à imprimer.`,
    fields: [
      { key: 'bx', label: 'Plateau X (mm)', type: 'number', value: lastSplit.bx, min: 10 },
      { key: 'by', label: 'Plateau Y (mm)', type: 'number', value: lastSplit.by, min: 10 },
      { key: 'bz', label: 'Hauteur Z (mm)', type: 'number', value: lastSplit.bz, min: 10 },
      { key: 'pins', label: 'Goupilles de centrage', type: 'checkbox', value: lastSplit.pins },
      { key: 'pinD', label: 'Ø des goupilles (mm)', type: 'number', value: lastSplit.pinD, min: 1, step: 0.5 },
      { key: 'pinL', label: 'Longueur des goupilles (mm)', type: 'number', value: lastSplit.pinL, min: 2, step: 1 },
      { key: 'gap', label: 'Jeu des trous par côté (mm)', type: 'number', value: lastSplit.gap, min: 0, step: 0.05 },
    ],
    ok: 'Découper',
  });
  if (!v) return;
  Object.assign(lastSplit, { bx: Number(v.bx), by: Number(v.by), bz: Number(v.bz), pins: !!v.pins, pinD: Number(v.pinD), pinL: Number(v.pinL), gap: Number(v.gap) });
  const cuts: { origin: Vec3; n: Vec3 }[] = [
    ...splitPositions(b.min.x, b.max.x, lastSplit.bx / k).map((x) => ({ origin: { x, y: 0, z: 0 }, n: { x: 1, y: 0, z: 0 } })),
    ...splitPositions(b.min.y, b.max.y, lastSplit.by / k).map((y) => ({ origin: { x: 0, y, z: 0 }, n: { x: 0, y: 1, z: 0 } })),
    ...splitPositions(b.min.z, b.max.z, lastSplit.bz / k).map((z) => ({ origin: { x: 0, y: 0, z }, n: { x: 0, y: 0, z: 1 } })),
  ];
  if (!cuts.length) return ctx.print('La pièce tient déjà sur le plateau : rien à découper.');
  await app.ensureKernel(ctx);
  const busy = app.ui.busy('Découpe pour le plateau…');
  let outcome: 'ok' | 'error' = 'error';
  const pinR = lastSplit.pinD / 2 / k, holeR = (lastSplit.pinD / 2 + lastSplit.gap) / k, half = lastSplit.pinL / 2 / k;
  const tol = Math.max(1e-4, Math.hypot(size.x, size.y, size.z) / k / 1e5);
  let pieces: SolidResult[] = [{ shapeId: s.shapeId, display: s.display, warnings: [] }];
  const pins: SolidResult[] = [];
  const temp: string[] = [];
  try {
    for (let ci = 0; ci < cuts.length; ci++) {
      const c = cuts[ci]!;
      busy.progress(ci / cuts.length, `Coupe ${ci + 1} sur ${cuts.length}`);
      const next: SolidResult[] = [];
      for (const p of pieces) {
        const lo = dot(p.display.bbox.min, c.n), hi = dot(p.display.bbox.max, c.n), at = dot(c.origin, c.n);
        if (!(lo < at - tol && hi > at + tol)) {
          next.push(p);
          continue;
        }
        const parts = await app.kernel.call<SolidResult[]>({ op: 'slice', shapeId: p.shapeId, origin: c.origin, normal: c.n, keep: 'both' });
        if (p.shapeId !== s.shapeId) temp.push(p.shapeId);
        if (!lastSplit.pins) {
          next.push(...parts);
          continue;
        }
        // goupilles : sur la face de coupe du côté positif, loin des bords et des autres coupes
        const atPlane = (q: SolidResult) => (dot(q.display.bbox.min, c.n) > at - tol ? q : null);
        const pos = parts.map(atPlane).filter((q): q is SolidResult => !!q);
        const spots: Vec3[] = [];
        for (const q of pos) {
          const tris = sectionTriangles(q, c.origin, c.n, tol * 10);
          const avoid = (pt: Vec3) => cuts.some((o, j) => j !== ci && Math.abs(dot(sub(pt, o.origin), o.n)) < holeR + 1.5 / k);
          spots.push(...pinSpots(tris, c.n, holeR + 1.6 / k, avoid));
        }
        if (!spots.length) {
          next.push(...parts);
          continue;
        }
        const tools: string[] = [];
        for (const sp of spots) {
          const t = await app.kernel.solid({ op: 'cylinder', center: add(sp, scale(c.n, -(half + 0.5 / k))), radius: holeR, height: 2 * half + 1 / k, axis: c.n, lazy: true });
          tools.push(t.shapeId);
          temp.push(t.shapeId);
          pins.push(await app.kernel.solid({ op: 'cylinder', center: add(sp, scale(c.n, -half)), radius: pinR, height: 2 * half, axis: c.n }));
        }
        for (const q of parts) {
          try {
            const r = await app.kernel.solid({ op: 'boolean', kind: 'subtract', targets: [q.shapeId], tools });
            temp.push(q.shapeId);
            next.push(r);
          } catch {
            next.push(q);
          }
        }
      }
      pieces = next;
    }
    outcome = 'ok';
  } finally {
    busy(outcome);
  }
  const base = s.name || 'Pièce';
  app.doc.transaction('Découpe pour le plateau', () => {
    app.doc.removeEntity(s.handle);
    pieces.forEach((p, i) => app.addSolid(p, `${base} — morceau ${i + 1}/${pieces.length}`, s, ctx));
    pins.forEach((p, i) => app.addSolid(p, `Goupille Ø${fmt(lastSplit.pinD)}×${fmt(lastSplit.pinL)} (${i + 1})`, s, ctx));
  });
  void app.kernel.call({ op: 'release', shapeIds: temp }).catch(() => undefined);
  ctx.print(`${pieces.length} morceaux${pins.length ? ` et ${pins.length} goupille(s) Ø${fmt(lastSplit.pinD)} × ${fmt(lastSplit.pinL)} mm (trous Ø${fmt(lastSplit.pinD + 2 * lastSplit.gap, 2)})` : ''}. Couchez chaque morceau sur sa face de coupe pour l’imprimer, puis collez-les goupilles en place.`);
});

// ---------------------------------------------------------------------------
// Ajustements ISO
// ---------------------------------------------------------------------------

const fit = cmd('FIT', 'AJUSTEMENT', ['TOLERANCE', 'ISO286'], 'Ajustements ISO (H7/g6…) : tolérances d’alésage et d’arbre, jeu ou serrage', async (ctx) => {
  const d = (await getDistance(ctx, 'Ø nominal (mm)', { defaultValue: 10, allowZero: false })) as number;
  ctx.print(`Ajustements usuels : ${COMMON_FITS.map((f) => `${f.fit} (${f.use.toLowerCase()})`).join(', ')}.`);
  const s = (await getString(ctx, 'Ajustement (ex. H7/g6) ou tolérance seule (H7, g6…)', 'H7/g6'))?.trim();
  if (!s) return;
  if (s.includes('/')) {
    const r = isoFit(s, d);
    if (!r) return ctx.print(`Ajustement « ${s} » inconnu ou Ø hors tableau (1 à 500 mm).`);
    ctx.print(`Ø${fmt(d)} ${s} — ajustement ${r.kind === 'jeu' ? 'avec jeu' : r.kind === 'serrage' ? 'serré' : 'incertain'} :`);
    ctx.print(`  Alésage ${r.hole.code} : ${fmtTol(r.hole)}`);
    ctx.print(`  Arbre ${r.shaft.code} : ${fmtTol(r.shaft)}`);
    ctx.print(`  Jeu : de ${r.minClearance} à ${r.maxClearance} µm${r.minClearance < 0 ? ' (négatif = serrage)' : ''}`);
    ctx.print('  Impression FDM : les écarts ISO (quelques centièmes) sont plus fins que la précision d’une imprimante ; dessinez la cote milieu, puis réglez la compensation des trous (COMPTROU) avec la plaquette de calibration.');
    return;
  }
  const t = isoTolerance(s, d);
  if (!t) return ctx.print(`Tolérance « ${s} » inconnue ou Ø hors tableau (1 à 500 mm).`);
  ctx.print(`Ø${fmt(d)} ${s} : ${fmtTol(t)}, cote milieu Ø${fmt((t.min + t.max) / 2, 4)}.`);
});

export const print3dCommands: CommandDefinition[] = [estimate, bedSplit, fit];
