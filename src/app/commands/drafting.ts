/**
 * Annotation de dessin technique : tolérances géométriques (TOLGEO), marques de centre et axes
 * (MARQUECENTRE, AXE), échelles d'annotation (ECHELLEANNOT, ANNOTATIF), coupure et espacement
 * des cotes (COUPURECOTE, ESPACECOTE).
 */
import type { Vec3 } from '../../core/commands';
import { annoScaleLabel, ANNO_SCALES, isAnnotative, parseAnnoScale, rescaleAnnotative } from '../../core/annotative';
import type { Entity } from '../../core/document/Document';
import { intersectionsWith } from '../../core/entities/edit';
import { entityBBox, getAnnotationScale } from '../../core/entities/geometry';
import { centerMark, GDT_LABELS, gdtEntities, type GdtKind } from '../../core/gdt';
import type { AppHost } from '../AppHost';
import { createGroup } from './groups';
import { cmd, fmt, getDistance, getKeyword, getPoint, getString, kw, pickRequired, selectObjects } from './helpers';

type Dim = Extract<Entity, { type: 'DIMENSION' }>;
type Line = Extract<Entity, { type: 'LINE' }>;

// ---------------------------------------------------------------------------------------------
// TOLGEO
// ---------------------------------------------------------------------------------------------

const GDT_KW: [GdtKind, string, string][] = [
  ['position', 'Localisation', 'LO'],
  ['flatness', 'Planeite', 'PL'],
  ['straightness', 'Rectitude', 'RE'],
  ['circularity', 'Circularite', 'CI'],
  ['cylindricity', 'Cylindricite', 'CY'],
  ['profileLine', 'FormeLigne', 'FL'],
  ['profileSurface', 'FormeSurface', 'FS'],
  ['perpendicularity', 'Perpendicularite', 'PE'],
  ['parallelism', 'Parallelisme', 'PA'],
  ['angularity', 'Inclinaison', 'IN'],
  ['concentricity', 'Coaxialite', 'CO'],
  ['symmetry', 'Symetrie', 'SY'],
  ['runout', 'Battement', 'BA'],
  ['totalRunout', 'BattementTotal', 'BT'],
];

const gdt = cmd('GEOMTOL', 'TOLGEO', ['GDT', 'TOLERANCEGEO', 'CADRETOL'], 'Tolérance géométrique : cadre avec symbole (planéité, perpendicularité, localisation…), valeur, Ø, modificateur Ⓜ/Ⓛ et références', async (ctx, app) => {
  const k = await getKeyword(ctx, 'Caractéristique', GDT_KW.map(([g, l, a]) => kw(g, l, a, GDT_LABELS[g])), 'position');
  const kind = k as GdtKind;
  const diameter = kind === 'position' || kind === 'concentricity' || kind === 'straightness' ? (await getKeyword(ctx, 'Zone cylindrique (Ø) ?', [kw('Yes', 'Oui', 'O'), kw('No', 'Non', 'N')], kind === 'straightness' ? 'No' : 'Yes')) === 'Yes' : false;
  const tol = await getString(ctx, 'Tolérance', '0,05');
  if (!tol) return;
  const mod = await getKeyword(ctx, 'Modificateur', [kw('None', 'Aucun', 'A'), kw('M', 'MaxMatiere', 'M', 'Maximum de matière'), kw('L', 'MinMatiere', 'L', 'Minimum de matière')], 'None');
  const datums = ['position', 'perpendicularity', 'parallelism', 'angularity', 'concentricity', 'symmetry', 'runout', 'totalRunout', 'profileLine', 'profileSurface'].includes(kind)
    ? ((await getString(ctx, 'Références (ex. A B C, Entrée : aucune)', kind === 'position' ? 'A B C' : 'A')) ?? '').split(/[\s,;]+/).filter(Boolean).slice(0, 3)
    : [];
  const h = (app.sysvars.DIMTXT || 2.5) * 2 * (app.doc.sysvars.ANNOAUTO ? getAnnotationScale() : 1);
  const frame = { kind, tolerance: tol, diameter, modifier: mod === 'None' ? undefined : (mod as 'M' | 'L'), datums };
  const probe = gdtEntities(frame, { x: 0, y: 0, z: 0 }, h);
  const w = Math.max(...probe.flatMap((e) => (e.type === 'LINE' ? [e.start.x, e.end.x] : [0])));
  const o = await getPoint(ctx, 'Point d’insertion (coin bas gauche)', { noRubberBand: true, preview: (p) => [[p, { x: p.x + w, y: p.y, z: p.z }, { x: p.x + w, y: p.y + h, z: p.z }, { x: p.x, y: p.y + h, z: p.z }, p]] });
  app.doc.transaction('Tolérance géométrique', () => {
    const hs = gdtEntities(frame, o, h).map((e) => app.addEntity(e));
    let i = 1;
    while (app.doc.groups.some((g) => g.name === `Tolérance${i}`)) i++;
    createGroup(app, `Tolérance${i}`, hs, `${GDT_LABELS[kind]} ${diameter ? 'Ø' : ''}${tol}${datums.length ? ` | ${datums.join(' | ')}` : ''}`);
  });
  ctx.print(`${GDT_LABELS[kind]} ${diameter ? 'Ø' : ''}${tol}${frame.modifier ? ` (${frame.modifier})` : ''}${datums.length ? ` | ${datums.join(' | ')}` : ''}.`);
});

// ---------------------------------------------------------------------------------------------
// MARQUECENTRE, AXE
// ---------------------------------------------------------------------------------------------

const centerSettings = { mark: 0, ext: 3 };

/** Calque « Axes » en trait mixte (créé au besoin). */
export function axesLayer(app: AppHost): string {
  const name = 'Axes';
  if (!app.doc.layer(name)) {
    app.doc.addLayer(name, '#e06c75');
    app.doc.updateLayer(name, { lineweight: 0.18, linetype: 'CENTER' });
  }
  return name;
}

const centerMarkCmd = cmd('CENTERMARK', 'MARQUECENTRE', ['CM', 'MARQUECENTRES', 'CENTRE'], 'Marque de centre des cercles et arcs : petite croix et axes en trait mixte dépassant du cercle', async (ctx, app) => {
  const hs = await selectObjects(ctx, 'Cercles et arcs', (e) => e.type === 'CIRCLE' || e.type === 'ARC');
  if (!hs.length) return;
  const ext = (await getDistance(ctx, 'Dépassement des axes (0 = croix seule)', { defaultValue: centerSettings.ext, allowZero: true })) as number;
  centerSettings.ext = ext;
  let n = 0;
  const layer = axesLayer(app);
  app.doc.transaction('Marques de centre', () => {
    for (const h of hs) {
      const e = app.doc.get(h);
      if (e?.type !== 'CIRCLE' && e?.type !== 'ARC') continue;
      const mark = centerSettings.mark || Math.max(e.radius * 0.15, 0.5);
      for (const x of centerMark(e.center, e.radius, mark, ext)) app.addEntity({ ...x, layer });
      n++;
    }
  });
  ctx.print(`${n} marque(s) de centre.`);
});

const centerLine = cmd('CENTERLINE', 'AXE', ['AXESYM', 'LIGNEAXE'], 'Axe de symétrie entre deux lignes (trait mixte, dépassant de 3 mm) : perçages vus de côté, pièces de révolution', async (ctx, app) => {
  const { e: a } = await pickRequired(ctx, 'Première ligne', (e) => e.type === 'LINE');
  const { e: b } = await pickRequired(ctx, 'Deuxième ligne', (e) => e.type === 'LINE' && e.handle !== a.handle);
  const la = a as Line;
  let lb = b as Line;
  // même sens de parcours
  const d = (p: Vec3, q: Vec3) => Math.hypot(p.x - q.x, p.y - q.y);
  if (d(la.start, lb.start) + d(la.end, lb.end) > d(la.start, lb.end) + d(la.end, lb.start)) lb = { ...lb, start: lb.end, end: lb.start };
  const m = (p: Vec3, q: Vec3): Vec3 => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 });
  const s = m(la.start, lb.start), t = m(la.end, lb.end);
  const L = d(s, t);
  if (L < 1e-9) return ctx.print('Lignes trop courtes.');
  const ext = (await getDistance(ctx, 'Dépassement', { defaultValue: centerSettings.ext, allowZero: true })) as number;
  const u = { x: (t.x - s.x) / L, y: (t.y - s.y) / L };
  app.addEntity({ type: 'LINE', start: { x: s.x - u.x * ext, y: s.y - u.y * ext, z: s.z }, end: { x: t.x + u.x * ext, y: t.y + u.y * ext, z: t.z }, layer: axesLayer(app) });
  ctx.print(`Axe de ${fmt(L + 2 * ext)}.`);
});

// ---------------------------------------------------------------------------------------------
// ECHELLEANNOT, ANNOTATIF
// ---------------------------------------------------------------------------------------------

/** Change l'échelle d'annotation : textes annotatifs redimensionnés, cotes redessinées. */
export function setAnnoScale(app: AppHost, k: number): number {
  const from = app.doc.sysvars.ANNOSCALE || 1;
  let n = 0;
  app.doc.transaction('Échelle d’annotation', () => {
    for (const e of app.doc.all()) {
      if (!isAnnotative(e)) continue;
      if (e.type === 'TEXT') app.doc.replaceEntity(e.handle, rescaleAnnotative(e, from, k));
      else app.doc.replaceEntity(e.handle, { annotative: true });
      n++;
    }
    app.doc.sysvars.ANNOSCALE = k;
  });
  return n;
}

const annoScale = cmd('ANNOSCALE', 'ECHELLEANNOT', ['ECHELLEANNOTATION', 'CANNOSCALE'], 'Échelle d’annotation (1:50, 1:100…) : textes et cotes annotatifs gardent la même taille sur le papier ; les présentations les adaptent à l’échelle de chaque fenêtre', async (ctx, app) => {
  const cur = app.doc.sysvars.ANNOSCALE || 1;
  ctx.print(`Échelle d’annotation : ${annoScaleLabel(cur)}. Échelles courantes : ${ANNO_SCALES.map(([l]) => l).join(', ')}.`);
  const s = await getString(ctx, 'Nouvelle échelle (ex. 1:50)', annoScaleLabel(cur));
  if (s === null) return;
  const k = parseAnnoScale(s);
  if (!k) return ctx.print('Échelle non reconnue (ex. 1:50, 1:100, 2:1).');
  const n = setAnnoScale(app, k);
  ctx.print(`Échelle d’annotation ${annoScaleLabel(k)} : ${n} objet(s) annotatif(s) mis à l’échelle.`);
});

const annotative = cmd('ANNOTATIVE', 'ANNOTATIF', ['ANNOT'], 'Rend des textes et cotes annotatifs (ou non), ou les nouveaux textes et cotes automatiquement annotatifs', async (ctx, app) => {
  const mode = await getKeyword(ctx, 'Annotatif', [kw('Yes', 'Oui', 'O', 'Les objets choisis deviennent annotatifs'), kw('No', 'Non', 'N', 'Les objets choisis ne sont plus annotatifs'), kw('Auto', 'Nouveaux', 'NO', 'Nouveaux textes et cotes annotatifs (oui/non)')], 'Yes');
  if (mode === 'Auto') {
    const on = (await getKeyword(ctx, 'Nouveaux textes et cotes annotatifs ?', [kw('Yes', 'Oui', 'O'), kw('No', 'Non', 'N')], app.doc.sysvars.ANNOAUTO ? 'Yes' : 'No')) === 'Yes';
    app.doc.sysvars.ANNOAUTO = on ? 1 : 0;
    ctx.print(on ? `Nouveaux textes et cotes annotatifs : la hauteur saisie est la hauteur sur le papier (échelle ${annoScaleLabel(app.doc.sysvars.ANNOSCALE || 1)}).` : 'Nouveaux textes et cotes non annotatifs.');
    return;
  }
  const hs = await selectObjects(ctx, 'Textes et cotes', (e) => e.type === 'TEXT' || e.type === 'DIMENSION');
  const on = mode === 'Yes';
  let n = 0;
  app.doc.transaction(on ? 'Annotatif' : 'Non annotatif', () => {
    for (const h of hs) {
      const e = app.doc.get(h);
      if (!e || (e.type !== 'TEXT' && e.type !== 'DIMENSION') || !!e.annotative === on) continue;
      app.doc.replaceEntity(h, { annotative: on || undefined } as Partial<Entity>);
      n++;
    }
  });
  ctx.print(`${n} objet(s) ${on ? 'annotatif(s)' : 'non annotatif(s)'} (échelle ${annoScaleLabel(app.doc.sysvars.ANNOSCALE || 1)}).`);
});

// ---------------------------------------------------------------------------------------------
// COUPURECOTE, ESPACECOTE
// ---------------------------------------------------------------------------------------------

const isDim = (e: Entity) => e.type === 'DIMENSION' && e.dimType !== 'leader';

/** Points de coupure automatiques : croisements des traits de la cote avec les autres objets. */
export function autoBreaks(app: AppHost, d: Dim): Vec3[] {
  const bare = { ...d, breaks: undefined } as Dim;
  const bb = entityBBox(bare);
  const others = app.visible().filter((o) => {
    if (o.handle === d.handle || o.type === 'TEXT' || o.type === 'HATCH' || o.type === 'UNDERLAY' || o.type === '3DSOLID') return false;
    const b = entityBBox(o);
    return !bb || !b || (b.max.x >= bb.min.x && b.min.x <= bb.max.x && b.max.y >= bb.min.y && b.min.y <= bb.max.y);
  });
  const pts = intersectionsWith(bare, others);
  // sans les extrémités mesurées (points d'attache)
  return pts.filter((p) => Math.hypot(p.x - d.p1.x, p.y - d.p1.y) > 1e-6 && Math.hypot(p.x - d.p2.x, p.y - d.p2.y) > 1e-6);
}

const dimBreak = cmd('DIMBREAK', 'COUPURECOTE', ['COUPECOTE'], 'Interrompt les lignes de cote et d’attache là où elles croisent d’autres objets (automatique ou point par point), ou retire les coupures', async (ctx, app) => {
  const mode = await getKeyword(ctx, 'Coupure', [kw('Auto', 'Auto', 'A', 'À chaque croisement'), kw('Manual', 'Manuel', 'M', 'Points cliqués sur la cote'), kw('Remove', 'Supprimer', 'S')], 'Auto');
  if (mode === 'Manual') {
    const { e } = await pickRequired(ctx, 'Cote à couper', isDim);
    const d = e as Dim;
    const p = await getPoint(ctx, 'Point de coupure sur un trait de la cote');
    // point projeté sur le trait le plus proche
    const { dimensionGeometry } = await import('../../core/entities/geometry');
    let best: Vec3 | null = null, bd = Infinity;
    for (const l of dimensionGeometry({ ...d, breaks: undefined } as Dim).lines) {
      if (l.length !== 2) continue;
      const [a, b] = l as [Vec3, Vec3];
      const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
      const q = { x: a.x + dx * t, y: a.y + dy * t, z: a.z + (b.z - a.z) * t };
      const dd = Math.hypot(q.x - p.x, q.y - p.y);
      if (dd < bd) (bd = dd), (best = q);
    }
    if (best) app.doc.replaceEntity(d.handle, { breaks: [...(d.breaks ?? []), best] });
    return;
  }
  const hs = await selectObjects(ctx, 'Cotes', isDim);
  let n = 0;
  let size = 3;
  if (mode === 'Auto') size = (await getDistance(ctx, 'Largeur de la coupure (mm papier)', { defaultValue: 3, allowZero: false })) as number;
  app.doc.transaction('Coupure de cote', () => {
    for (const h of hs) {
      const d = app.doc.get(h) as Dim;
      if (mode === 'Remove') {
        if (d.breaks) app.doc.replaceEntity(h, { breaks: undefined, breakSize: undefined }), n++;
        continue;
      }
      const pts = autoBreaks(app, d);
      if (pts.length) app.doc.replaceEntity(h, { breaks: pts, breakSize: size }), (n += pts.length);
    }
  });
  ctx.print(mode === 'Remove' ? `Coupures retirées sur ${n} cote(s).` : `${n} coupure(s).`);
});

/** Direction de la ligne d'une cote linéaire ou alignée (null pour les autres). */
function dimAxis(d: Dim): { x: number; y: number } | null {
  if (d.dim3d || (d.dimType && d.dimType !== 'linear' && d.dimType !== 'aligned')) return null;
  if (d.dimType === 'linear' || d.rotation !== undefined) return { x: Math.cos(d.rotation ?? 0), y: Math.sin(d.rotation ?? 0) };
  const L = Math.hypot(d.p2.x - d.p1.x, d.p2.y - d.p1.y);
  return L > 1e-12 ? { x: (d.p2.x - d.p1.x) / L, y: (d.p2.y - d.p1.y) / L } : null;
}

/** Espace régulièrement des cotes parallèles à partir de la cote de base. */
export function spaceDimensions(app: AppHost, base: Dim, others: Dim[], gap: number): number {
  const u = dimAxis(base);
  if (!u) return 0;
  const n = { x: -u.y, y: u.x };
  const at = (d: Dim) => d.offsetPoint.x * n.x + d.offsetPoint.y * n.y;
  const ref = (d: Dim) => ((d.p1.x + d.p2.x) / 2) * n.x + ((d.p1.y + d.p2.y) / 2) * n.y;
  const s0 = at(base);
  const side = Math.sign(s0 - ref(base)) || 1;
  const list = others.filter((d) => {
    const v = dimAxis(d);
    return d.handle !== base.handle && v && Math.abs(v.x * n.x + v.y * n.y) < 1e-6;
  });
  list.sort((a, b) => side * (at(a) - at(b)));
  app.doc.transaction('Espacer les cotes', () => {
    list.forEach((d, i) => {
      const target = s0 + side * gap * (i + 1);
      const dv = target - at(d);
      app.doc.replaceEntity(d.handle, { offsetPoint: { x: d.offsetPoint.x + n.x * dv, y: d.offsetPoint.y + n.y * dv, z: d.offsetPoint.z } });
    });
  });
  return list.length;
}

const dimSpace = cmd('DIMSPACE', 'ESPACECOTE', ['ESPACERCOTES', 'ALIGNERCOTES'], 'Espace régulièrement des cotes parallèles à partir d’une cote de base (0 = alignées sur la même ligne)', async (ctx, app) => {
  const { e } = await pickRequired(ctx, 'Cote de base', (x) => isDim(x) && !!dimAxis(x as Dim));
  const hs = await selectObjects(ctx, 'Cotes à espacer', (x) => isDim(x) && x.handle !== e.handle);
  if (!hs.length) return;
  const th = ((e as Dim).textHeight ?? (app.sysvars.DIMTXT || 2.5)) * ((e as Dim).annotative ? getAnnotationScale() : (e as Dim).dimScale ?? 1);
  const gap = (await getDistance(ctx, 'Espacement (0 = alignées)', { defaultValue: app.sysvars.DIMDLI || th * 3, allowZero: true })) as number;
  const n = spaceDimensions(app, e as Dim, hs.map((h) => app.doc.get(h) as Dim), gap);
  ctx.print(n ? `${n} cote(s) espacée(s) de ${fmt(gap)}.` : 'Aucune cote parallèle à la cote de base.');
});

export const draftingCommands = [gdt, centerMarkCmd, centerLine, annoScale, annotative, dimBreak, dimSpace];
