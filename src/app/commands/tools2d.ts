/**
 * Outils 2D : EDITPOLY, MODIFLONG, ALIGNER, MESURER, CONTOUR, REGION, MULTILIGNE, NUAGE.
 */
import type { CommandContext, Vec3 } from '../../core/commands';
import type { Entity, NewEntity } from '../../core/document/Document';
import { detectBoundary, joinEntities } from '../../core/entities/edit';
import { nearestOnPolylines } from '../../core/entities/geometry';
import { closedLoop, curvePoints, isClosedProfile, profileOf } from '../../core/entities/geometry';
import { insertVertex, lengthen, lengthOf, measurePoints, multiline, nearestVertex, removeVertex, revisionCloud, reversePolyline } from '../../core/entities/tools2d';
import { angleXY, apply, dist, multiply, rotationZ, scaling, translation, type Affine } from '../../core/math/affine';
import type { AppHost } from '../AppHost';
import { blockDefs } from './blocks';
import { cmd, DEG, fmt, getDistance, getKeyword, getNumber, getPoint, getPointOrKeyword, is, kw, outlines, pickEntity, pickRequired, selectObjects } from './helpers';

type Poly = Extract<Entity, { type: 'POLYLINE' }>;

const transformed = (polys: Vec3[][], m: Affine) => polys.map((pl) => pl.map((p) => apply(m, p)));

// ---------------------------------------------------------------------------------------------
// EDITPOLY
// ---------------------------------------------------------------------------------------------

/** Ligne ou arc → polyligne équivalente. */
function toPolyline(e: Entity): NewEntity | null {
  if (e.type === 'LINE') return { type: 'POLYLINE', points: [e.start, e.end], closed: false, layer: e.layer, color: e.color };
  if (e.type === 'ARC') {
    let sw = e.endAngle - e.startAngle;
    while (sw <= 0) sw += 2 * Math.PI;
    const a = { x: e.center.x + e.radius * Math.cos(e.startAngle), y: e.center.y + e.radius * Math.sin(e.startAngle), z: e.center.z };
    const b = { x: e.center.x + e.radius * Math.cos(e.endAngle), y: e.center.y + e.radius * Math.sin(e.endAngle), z: e.center.z };
    // renflement > 0 = arc trigonométrique
    return { type: 'POLYLINE', points: [a, b], bulges: [Math.tan(sw / 4), 0], closed: false, layer: e.layer, color: e.color };
  }
  return null;
}

async function vertexEdit(ctx: CommandContext, app: AppHost, h: string): Promise<void> {
  for (;;) {
    const e = app.doc.get(h) as Poly;
    const k = await getKeyword(ctx, `Sommets (${e.points.length})`, [kw('Add', 'Ajouter', 'A'), kw('Delete', 'Supprimer', 'S'), kw('Move', 'Déplacer', 'D'), kw('Exit', 'Sortir', 'X')], 'Exit');
    if (k === 'Exit') return;
    if (k === 'Add') {
      const p = await getPoint(ctx, 'Point du nouveau sommet (sur un segment)');
      const near = nearestOnPolylines(e.points.length ? [e.closed ? [...e.points, e.points[0]!] : e.points] : [], p);
      if (!near) continue;
      app.doc.replaceEntity(h, insertVertex(e, near.seg, p));
    } else if (k === 'Delete') {
      const p = await getPoint(ctx, 'Sommet à supprimer');
      const r = removeVertex(e, nearestVertex(e, p));
      if (!r) ctx.print('Pas assez de sommets.');
      else app.doc.replaceEntity(h, r);
    } else {
      const p = await getPoint(ctx, 'Sommet à déplacer');
      const i = nearestVertex(e, p);
      const q = await getPoint(ctx, 'Nouvelle position', { basePoint: e.points[i] });
      app.doc.replaceEntity(h, { points: e.points.map((x, j) => (j === i ? q : x)) });
    }
  }
}

const editPoly = cmd('PEDIT', 'EDITPOLY', ['PE', 'MODIFPOLY', 'EDITERPOLY'], 'Modifie une polyligne : ouvrir/fermer, joindre, lisser en spline, délisser, inverser, sommets (ajouter, supprimer, déplacer) ; convertit lignes et arcs', async (ctx, app) => {
  const { e: picked } = await pickRequired(ctx, 'Choisissez une polyligne (ou une ligne, un arc)', is('POLYLINE', 'LINE', 'ARC'));
  let h = picked.handle;
  if (picked.type !== 'POLYLINE') {
    const yes = await getKeyword(ctx, 'L’objet n’est pas une polyligne. Le convertir ?', [kw('Yes', 'Oui', 'O'), kw('No', 'Non', 'N')], 'Yes');
    if (yes !== 'Yes') return;
    const ne = toPolyline(picked)!;
    app.doc.transaction('Convertir en polyligne', () => {
      app.doc.removeEntity(picked.handle);
      h = app.addEntity(ne);
    });
  }
  app.doc.beginGroup('Modifier la polyligne');
  try {
    for (;;) {
      const e = app.doc.get(h) as Poly | undefined;
      if (!e || e.type !== 'POLYLINE') return;
      const k = await getKeyword(
        ctx,
        'Option',
        [
          kw(e.closed ? 'Open' : 'Close', e.closed ? 'Ouvrir' : 'Fermer', e.closed ? 'O' : 'F'),
          kw('Join', 'Joindre', 'J'),
          kw('Fit', 'Lisser', 'L', 'Spline passant par les sommets'),
          kw('Decurve', 'Délisser', 'D', 'Segments droits'),
          kw('Reverse', 'Inverser', 'I'),
          kw('Vertex', 'Sommets', 'S'),
          kw('Exit', 'Terminer', 'T'),
        ],
        'Exit',
      );
      if (k === 'Exit') return;
      if (k === 'Close' || k === 'Open') app.doc.replaceEntity(h, { closed: k === 'Close' });
      else if (k === 'Reverse') app.doc.replaceEntity(h, reversePolyline(e));
      else if (k === 'Decurve') app.doc.replaceEntity(h, { bulges: undefined });
      else if (k === 'Fit') {
        const pts = e.points;
        app.doc.transaction('Lisser', () => {
          app.doc.removeEntity(h);
          app.addEntity({ type: 'SPLINE', fitPoints: pts, closed: e.closed, layer: e.layer, color: e.color });
        });
        ctx.print('Polyligne lissée en spline.');
        return;
      } else if (k === 'Join') {
        const hs = await selectObjects(ctx, 'Objets à joindre', is('LINE', 'ARC', 'POLYLINE'));
        const { result, consumed } = joinEntities([e, ...hs.filter((x) => x !== h).map((x) => app.doc.get(x)!)], 1e-6);
        if (!result.length || !consumed.includes(h)) {
          ctx.print('Aucun objet joint : les extrémités doivent coïncider.');
          continue;
        }
        app.doc.transaction('Joindre', () => {
          consumed.forEach((x) => app.doc.removeEntity(x));
          const ids = result.map((r) => app.addEntity({ ...r, layer: e.layer }));
          h = ids[0]!;
        });
        ctx.print(`${consumed.length - 1} objet(s) joint(s).`);
      } else if (k === 'Vertex') await vertexEdit(ctx, app, h);
    }
  } finally {
    app.doc.endGroup();
  }
});

// ---------------------------------------------------------------------------------------------
// MODIFLONG
// ---------------------------------------------------------------------------------------------

const lengthenCmd = cmd('LENGTHEN', 'MODIFLONG', ['LEN', 'ALLONGER'], 'Allonge ou raccourcit lignes, arcs et polylignes ouvertes : de, en pourcentage, longueur totale, ou à la souris', async (ctx, app) => {
  let mode: 'Delta' | 'Percent' | 'Total' | 'Dynamic' = 'Delta';
  let value = 10;
  for (;;) {
    const r = await pickEntity(ctx, `Choisissez l’extrémité à modifier (${mode === 'Delta' ? `de ${fmt(value)}` : mode === 'Percent' ? `${fmt(value)} %` : mode === 'Total' ? `total ${fmt(value)}` : 'à la souris'})`, {
      filter: is('LINE', 'ARC', 'POLYLINE'),
      keywords: [kw('Delta', 'De', 'DE'), kw('Percent', 'Pourcentage', 'P'), kw('Total', 'Total', 'T'), kw('Dynamic', 'Dynamique', 'DY')],
      allowNone: true,
    });
    if (r === null) return;
    if (typeof r === 'string') {
      mode = r as typeof mode;
      if (mode === 'Delta') value = (await getDistance(ctx, 'Longueur à ajouter (négatif = raccourcir)', { defaultValue: value, allowNegative: true, allowZero: false })) as number;
      else if (mode === 'Percent') value = (await getNumber(ctx, 'Pourcentage de la longueur actuelle', { defaultValue: 100, allowZero: false })) as number;
      else if (mode === 'Total') value = (await getDistance(ctx, 'Longueur totale', { defaultValue: value, allowZero: false })) as number;
      continue;
    }
    const e = app.doc.get(r.handle);
    if (!e) continue;
    const L = lengthOf(e);
    if (L === null) {
      ctx.print('Objet non pris en charge (polyligne fermée ?).');
      continue;
    }
    // extrémité la plus proche du point de désignation
    const pts = curvePoints(e)[0] ?? [];
    const atEnd = pts.length > 1 && dist(r.point ?? pts[0]!, pts[pts.length - 1]!) < dist(r.point ?? pts[0]!, pts[0]!);
    let delta: number;
    if (mode === 'Delta') delta = value;
    else if (mode === 'Percent') delta = (L * value) / 100 - L;
    else if (mode === 'Total') delta = value - L;
    else {
      const end = atEnd ? pts[pts.length - 1]! : pts[0]!;
      const q = await getPoint(ctx, 'Nouvelle extrémité', { basePoint: end });
      const dir = atEnd ? pts[pts.length - 2]! : pts[1]!;
      // projection sur la direction de l'extrémité
      const ux = end.x - dir.x, uy = end.y - dir.y, ul = Math.hypot(ux, uy) || 1;
      delta = ((q.x - end.x) * ux + (q.y - end.y) * uy) / ul;
    }
    const res = lengthen(e, atEnd, delta);
    if (typeof res === 'string') ctx.print(res);
    else {
      app.doc.replaceEntity(e.handle, res);
      ctx.print(`Longueur : ${fmt(L)} → ${fmt(lengthOf(app.doc.get(e.handle)!) ?? 0)}.`);
    }
  }
});

// ---------------------------------------------------------------------------------------------
// ALIGNER
// ---------------------------------------------------------------------------------------------

const align = cmd('ALIGN', 'ALIGNER', ['AL'], 'Aligne des objets : un point source sur un point de destination, puis une direction sur une autre (mise à l’échelle en option)', async (ctx, app) => {
  const hs = await selectObjects(ctx);
  if (!hs.length) return;
  const polys = outlines(app, hs);
  const s1 = await getPoint(ctx, 'Premier point source');
  const d1 = await getPoint(ctx, 'Premier point de destination', { basePoint: s1, preview: (p) => transformed(polys, translation({ x: p.x - s1.x, y: p.y - s1.y, z: p.z - s1.z })) });
  const t = translation({ x: d1.x - s1.x, y: d1.y - s1.y, z: d1.z - s1.z });
  const r2 = await getPointOrKeyword(ctx, 'Deuxième point source ou <Entrée : déplacer seulement>', { allowNone: true });
  if (!r2.point) {
    await app.transformEntities(hs, t, { label: 'Aligner', ctx });
    return;
  }
  const s2 = r2.point;
  const d2 = await getPoint(ctx, 'Deuxième point de destination', {
    basePoint: d1,
    preview: (p) => transformed(polys, multiply(rotationZ(d1, angleXY(d1, p) - angleXY(s1, s2)), t)),
  });
  const ang = angleXY(d1, d2) - angleXY(s1, s2);
  let m = multiply(rotationZ(d1, ang), t);
  const sc = await getKeyword(ctx, 'Mettre à l’échelle d’après les points d’alignement ?', [kw('Yes', 'Oui', 'O'), kw('No', 'Non', 'N')], 'No');
  if (sc === 'Yes') {
    const ls = dist(s1, s2), ld = dist(d1, d2);
    if (ls > 1e-12) m = multiply(scaling(d1, ld / ls), m);
  }
  await app.transformEntities(hs, m, { label: 'Aligner', ctx });
  ctx.print(`Objets alignés (rotation ${fmt(ang / DEG)}°${sc === 'Yes' ? `, échelle ${fmt(dist(d1, d2) / dist(s1, s2))}` : ''}).`);
});

// ---------------------------------------------------------------------------------------------
// MESURER
// ---------------------------------------------------------------------------------------------

const measure = cmd('MEASURE', 'MESURER', ['ME', 'MESURE'], 'Place des points ou des copies d’un bloc à intervalle régulier le long d’un objet', async (ctx, app) => {
  const { e } = await pickRequired(ctx, 'Choisissez l’objet à mesurer', is('LINE', 'ARC', 'CIRCLE', 'POLYLINE', 'ELLIPSE', 'SPLINE'));
  let block: string | null = null;
  let aligned = true;
  const r = await getDistance(ctx, 'Longueur des segments', { keywords: [kw('Block', 'Bloc', 'B')], allowZero: false });
  let step: number;
  if (r === 'Block') {
    const defs = blockDefs(app);
    if (!defs.length) return ctx.print('Aucun bloc dans le dessin.');
    const name = await getKeyword(ctx, 'Bloc', defs.slice(0, 20).map((d, i) => kw(`B${i}`, d.name.replace(/\s+/g, '_'), String(i + 1))), 'B0');
    block = defs[Number(name.slice(1))]!.id;
    aligned = (await getKeyword(ctx, 'Aligner le bloc sur l’objet ?', [kw('Yes', 'Oui', 'O'), kw('No', 'Non', 'N')], 'Yes')) === 'Yes';
    step = (await getDistance(ctx, 'Longueur des segments', { allowZero: false })) as number;
  } else step = r as number;
  const pts = measurePoints(e, step);
  if (!pts.length) return ctx.print('Objet plus court que la longueur demandée.');
  const def = block ? app.doc.underlays[block]! : null;
  app.doc.transaction('Mesurer', () => {
    for (const p of pts) {
      if (def) app.addEntity({ type: 'UNDERLAY', ref: def.id, position: p.point, scale: 1, rotation: aligned ? p.angle : 0, bounds: def.bounds, layer: e.layer });
      else app.addEntity({ type: 'POINT', position: p.point, layer: e.layer });
    }
  });
  ctx.print(`${pts.length} ${def ? `copie(s) de « ${def.name} »` : 'point(s)'} placé(s) tous les ${fmt(step)}.`);
});

// ---------------------------------------------------------------------------------------------
// CONTOUR / REGION
// ---------------------------------------------------------------------------------------------

const boundary = cmd('BOUNDARY', 'CONTOUR', ['CONTOURS', 'POLYCONTOUR'], 'Polyligne fermée du contour entourant un point (îlots en option) : surface d’une pièce, zone à hachurer, profil à extruder', async (ctx, app) => {
  let islands = true;
  let n = 0;
  for (;;) {
    const r = await getPointOrKeyword(ctx, `Cliquez à l’intérieur d’une zone fermée (îlots : ${islands ? 'oui' : 'non'}), Entrée pour terminer`, { keywords: [kw('Islands', 'Îlots', 'I')], allowNone: true });
    if (r.keyword === 'Islands') {
      islands = !islands;
      continue;
    }
    if (!r.point) break;
    const loops = detectBoundary(r.point, app.visible());
    if (!loops?.length) {
      ctx.print('Aucun contour fermé autour de ce point.');
      continue;
    }
    app.doc.transaction('Contour', () => {
      for (const loop of islands ? loops : loops.slice(0, 1)) {
        const pts = dist(loop[0]!, loop[loop.length - 1]!) < 1e-9 ? loop.slice(0, -1) : loop;
        app.addEntity({ type: 'POLYLINE', points: pts, closed: true });
        n++;
      }
    });
  }
  if (n) ctx.print(`${n} contour(s) créé(s).`);
});

const region = cmd('REGION', 'REGION', ['REG', 'SURFACE2D'], 'Transforme des contours fermés en régions (surfaces planes) : aire, centre de gravité, booléens, extrusion', async (ctx, app) => {
  const hs = await selectObjects(ctx, 'Choisissez les contours fermés', (e) => isClosedProfile(e) || !!closedLoop(e));
  if (!hs.length) return;
  const keep = (await getKeyword(ctx, 'Garder les contours d’origine ?', [kw('Yes', 'Oui', 'O'), kw('No', 'Non', 'N')], 'No')) === 'Yes';
  let n = 0;
  for (const h of hs) {
    const e = app.doc.get(h);
    const p = e && profileOf(e);
    if (!e || !p) continue;
    try {
      const res = await app.solid(ctx, { op: 'planeSurface', profile: p });
      app.doc.transaction('Région', () => {
        app.addSolid(res, 'Région', e, ctx);
        if (!keep) app.doc.removeEntity(h);
      });
      n++;
    } catch (err) {
      ctx.print(`Contour ignoré : ${(err as Error).message}`);
    }
  }
  ctx.print(`${n} région(s) créée(s). PROPMASSE donne l’aire et le centre de gravité ; UNION/SOUSTRACTION les combinent.`);
});

// ---------------------------------------------------------------------------------------------
// MULTILIGNE
// ---------------------------------------------------------------------------------------------

const settings = { width: 200, just: 'zero' as 'top' | 'zero' | 'bottom', caps: true };

const mline = cmd('MLINE', 'MULTILIGNE', ['ML', 'MUR', 'MURS', 'DOUBLELIGNE'], 'Murs, cloisons, gaines : deux traits parallèles d’épaisseur donnée (calage haut, centre, bas ; extrémités fermées)', async (ctx, app) => {
  const pts: Vec3[] = [];
  const preview = (p: Vec3) => {
    const all = [...pts, p];
    return all.length < 2 ? [] : multiline(all, false, settings.width, settings.just, settings.caps).flatMap((x) => curvePoints({ ...x, handle: '', layer: '' } as Entity));
  };
  for (;;) {
    const label = `Épaisseur ${fmt(settings.width)}, calage ${settings.just === 'top' ? 'haut' : settings.just === 'bottom' ? 'bas' : 'centre'}`;
    const r = await getPointOrKeyword(ctx, pts.length ? `Point suivant (${label})` : `Point de départ (${label})`, {
      keywords: pts.length >= 2 ? [kw('Close', 'Clore', 'C'), kw('Undo', 'Annuler', 'U')] : [kw('Width', 'Épaisseur', 'E'), kw('Justify', 'Calage', 'CA'), kw('Caps', 'Extrémités', 'X')],
      basePoint: pts[pts.length - 1],
      preview: pts.length ? preview : undefined,
      allowNone: pts.length > 0,
    });
    if (r.keyword === 'Width') settings.width = (await getDistance(ctx, 'Épaisseur', { defaultValue: settings.width, allowZero: false })) as number;
    else if (r.keyword === 'Justify') settings.just = ({ Top: 'top', Zero: 'zero', Bottom: 'bottom' } as const)[(await getKeyword(ctx, 'Calage', [kw('Top', 'Haut', 'H'), kw('Zero', 'Centre', 'C'), kw('Bottom', 'Bas', 'B')], 'Zero')) as 'Top' | 'Zero' | 'Bottom'];
    else if (r.keyword === 'Caps') settings.caps = (await getKeyword(ctx, 'Fermer les extrémités ?', [kw('Yes', 'Oui', 'O'), kw('No', 'Non', 'N')], settings.caps ? 'Yes' : 'No')) === 'Yes';
    else if (r.keyword === 'Undo') pts.pop();
    else if (r.keyword === 'Close' || !r.point) {
      if (pts.length < 2) return;
      const ents = multiline(pts, r.keyword === 'Close', settings.width, settings.just, settings.caps);
      app.doc.transaction('Multiligne', () => ents.forEach((x) => app.addEntity(x)));
      ctx.print(`Multiligne de ${pts.length - (r.keyword === 'Close' ? 0 : 1)} segment(s), épaisseur ${fmt(settings.width)}.`);
      return;
    } else if (r.point) pts.push(r.point);
  }
});

// ---------------------------------------------------------------------------------------------
// NUAGE
// ---------------------------------------------------------------------------------------------

const cloud = cmd('REVCLOUD', 'NUAGE', ['NUAGEREVISION', 'REVISION'], 'Nuage de révision : entoure une modification d’arcs (rectangle, polygone, à main levée ou objet existant)', async (ctx, app) => {
  let arc = Math.max(1, app.sysvars.TEXTSIZE * 4);
  let style: 'normal' | 'calligraphy' = 'normal';
  for (;;) {
    const r = await getPointOrKeyword(ctx, `Premier coin (longueur d’arc ${fmt(arc)})`, {
      keywords: [kw('Arc', 'LongueurArc', 'L'), kw('Polygon', 'Polygonal', 'P'), kw('Object', 'Objet', 'O'), kw('Style', 'Style', 'S')],
    });
    if (r.keyword === 'Arc') {
      arc = (await getDistance(ctx, 'Longueur d’arc', { defaultValue: arc, allowZero: false })) as number;
      continue;
    }
    if (r.keyword === 'Style') {
      style = (await getKeyword(ctx, 'Style', [kw('Normal', 'Normal', 'N'), kw('Calligraphy', 'Calligraphie', 'C')], 'Normal')) === 'Calligraphy' ? 'calligraphy' : 'normal';
      continue;
    }
    let loop: Vec3[] | null = null;
    let replace: string | null = null;
    if (r.keyword === 'Object') {
      const { e } = await pickRequired(ctx, 'Objet fermé à transformer en nuage', (x) => !!closedLoop(x) || (x.type === 'POLYLINE' && x.closed));
      loop = closedLoop(e) ?? (e.type === 'POLYLINE' ? e.points : null);
      replace = e.handle;
    } else if (r.keyword === 'Polygon') {
      const pts: Vec3[] = [];
      for (;;) {
        const q = await getPointOrKeyword(ctx, pts.length ? 'Point suivant, Entrée pour fermer' : 'Premier point', { basePoint: pts[pts.length - 1], allowNone: pts.length >= 3 });
        if (!q.point) break;
        pts.push(q.point);
      }
      loop = pts;
    } else if (r.point) {
      const a = r.point;
      const b = await getPoint(ctx, 'Coin opposé', { basePoint: a, noRubberBand: true, preview: (p) => [[a, { x: p.x, y: a.y, z: a.z }, p, { x: a.x, y: p.y, z: a.z }, a]] });
      loop = [a, { x: b.x, y: a.y, z: a.z }, b, { x: a.x, y: b.y, z: a.z }];
    }
    if (!loop || loop.length < 3) return;
    const c = revisionCloud(loop, arc, style);
    app.doc.transaction('Nuage de révision', () => {
      if (replace) app.doc.removeEntity(replace);
      app.addEntity({ type: 'POLYLINE', closed: true, ...c });
    });
    ctx.print(`Nuage de révision : ${c.points.length} arcs.`);
    return;
  }
});

export const tools2dCommands = [editPoly, lengthenCmd, align, measure, boundary, region, mline, cloud];
