/**
 * 3D : polyligne 3D (POLY3D), maillages de subdivision (LISSERMAILLAGE), surface de raccord
 * entre deux arêtes (SURFRACCORD), réparation de surfaces (SURFREPARER), caméras (CAMERA) et
 * animation le long d'un chemin (ANIMCHEMIN, aperçu, vidéo ou GIF).
 */
import type { CommandContext, Vec3 } from '../../core/commands';
import type { Entity } from '../../core/document/Document';
import { curvePoints } from '../../core/entities/geometry';
import { subdivide, weld } from '../../core/geometry/subdivide';
import { add, dist, lerp, norm, scale, sub } from '../../core/math/affine';
import type { SolidResult } from '../../kernel/protocol';
import { baseName, saveFile } from '../../io/fileAccess';
import type { AppHost } from '../AppHost';
import { recordGif, recordVideo, videoMime } from '../presentation';
import { cmd, fmt, getDistance, getKeyword, getNumber, getPoint, getPointOrKeyword, getString, isBody, kw, pickEntity, pickRequired, selectObjects } from './helpers';

type Solid3D = Extract<Entity, { type: '3DSOLID' }>;

// ---------------------------------------------------------------------------------------------
// POLY3D
// ---------------------------------------------------------------------------------------------

const poly3d = cmd('3DPOLY', 'POLY3D', ['P3D', 'POLYLIGNE3D'], 'Polyligne 3D : segments droits entre des points quelconques de l’espace (tuyauteries, chemins de balayage, trajectoires de caméra)', async (ctx, app) => {
  const pts: Vec3[] = [];
  for (;;) {
    const r = await getPointOrKeyword(ctx, pts.length ? 'Point suivant' : 'Premier point', {
      basePoint: pts[pts.length - 1],
      keywords: pts.length >= 2 ? [kw('Close', 'Clore', 'C'), kw('Undo', 'Annuler', 'U')] : pts.length ? [kw('Undo', 'Annuler', 'U')] : [],
      allowNone: pts.length > 0,
      preview: pts.length ? (p) => [[...pts, p]] : undefined,
    });
    if (r.keyword === 'Undo') {
      pts.pop();
      continue;
    }
    if (r.point) {
      pts.push(r.point);
      continue;
    }
    if (pts.length >= 2) {
      app.addEntity({ type: 'POLYLINE', points: pts, closed: r.keyword === 'Close' && pts.length > 2 });
      let L = 0;
      for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1]!, pts[i]!);
      ctx.print(`Polyligne 3D : ${pts.length} sommets, longueur ${fmt(L)}.`);
    }
    return;
  }
});

// ---------------------------------------------------------------------------------------------
// LISSERMAILLAGE
// ---------------------------------------------------------------------------------------------

const meshSmooth = cmd('MESHSMOOTH', 'LISSERMAILLAGE', ['SUBDIVISION', 'MAILLAGELISSE', 'LISSER3D'], 'Maillage de subdivision : arrondit un solide ou un corps maillé (formes organiques, poignées, galets) ; option conversion en solide', async (ctx, app) => {
  const hs = await selectObjects(ctx, 'Solides ou corps maillés à lisser', isBody);
  if (!hs.length) return;
  const level = Math.round((await getNumber(ctx, 'Niveau de lissage (1 à 4)', { defaultValue: 2, integer: true, allowZero: false })) as number);
  const lv = Math.max(1, Math.min(4, level));
  const solid = (await getKeyword(ctx, 'Résultat', [kw('Mesh', 'Maillage', 'M', 'Corps maillé léger'), kw('Solid', 'Solide', 'S', 'Solide B-rep (plus lourd, booléens exacts)')], 'Mesh')) === 'Solid';
  await app.ensureKernel(ctx);
  let n = 0;
  for (const h of hs) {
    const e = app.doc.get(h) as Solid3D | undefined;
    if (!e) continue;
    const base = weld(e.display.positions, e.display.indices);
    const tris = (base.indices.length / 3) * 4 ** lv;
    if (tris > 2_000_000) {
      ctx.print(`${e.name ?? 'Corps'} : ${tris.toLocaleString('fr')} triangles, trop lourd ; choisissez un niveau plus faible.`);
      continue;
    }
    const m = subdivide(base, lv);
    const closed = e.display.solidCount > 0;
    const r = await app.kernel.call<SolidResult>(solid ? { op: 'meshToSolid', positions: m.positions, indices: m.indices, closed, merge: false } : { op: 'meshBody', positions: m.positions, indices: m.indices, closed });
    app.doc.transaction('Lisser le maillage', () => {
      app.addSolid(r, `${e.name ?? 'Corps'} lissé`, e, ctx);
      app.doc.removeEntity(h);
    });
    ctx.print(`${e.name ?? 'Corps'} : ${(m.indices.length / 3).toLocaleString('fr')} triangles${closed ? `, volume ${fmt(r.display.volume, 1)}` : ''}.`);
    n++;
  }
  if (n) ctx.print('Plus de niveaux = plus rond et plus lourd. Annulez (Ctrl+Z) pour revenir à la forme d’origine.');
});

// ---------------------------------------------------------------------------------------------
// SURFRACCORD, SURFREPARER
// ---------------------------------------------------------------------------------------------

/** Points d'une arête de solide (polyligne d'affichage) ou d'une courbe 2D/3D. */
function edgePoints(e: Entity, sub?: number): Vec3[] | null {
  if (e.type === '3DSOLID') {
    if (sub === undefined) return null;
    const d = e.display;
    const s = d.edgeOffsets[sub], t = sub + 1 < d.edgeOffsets.length ? d.edgeOffsets[sub + 1]! : d.edgePoints.length / 3;
    if (s === undefined) return null;
    const out: Vec3[] = [];
    for (let i = s; i < t; i++) out.push({ x: d.edgePoints[3 * i]!, y: d.edgePoints[3 * i + 1]!, z: d.edgePoints[3 * i + 2]! });
    return out.length >= 2 ? out : null;
  }
  return curvePoints(e)[0] ?? null;
}

async function pickEdge(ctx: CommandContext, app: AppHost, message: string): Promise<Vec3[] | null> {
  for (;;) {
    const r = await pickEntity(ctx, message, { pickMode: 'edge', allowNone: true, filter: (e) => e.type === '3DSOLID' || ['LINE', 'ARC', 'POLYLINE', 'SPLINE', 'ELLIPSE', 'CIRCLE'].includes(e.type) });
    if (!r || typeof r === 'string') return null;
    const e = app.doc.get(r.handle);
    const pts = e && edgePoints(e, r.sub);
    if (pts) return pts;
    ctx.print('Choisissez une arête ou une courbe.');
  }
}

/** Simplifie une polyligne d'arête (limite le nombre de points envoyés au noyau). */
const thin = (pts: Vec3[], max = 64) => (pts.length <= max ? pts : Array.from({ length: max }, (_, i) => pts[Math.round((i * (pts.length - 1)) / (max - 1))]!));

const blendSurf = cmd('SURFBLEND', 'SURFRACCORD', ['RACCORDSURF', 'SURFACERACCORD'], 'Surface de raccord entre deux arêtes ou courbes (combler l’espace entre deux surfaces, transition de forme)', async (ctx, app) => {
  let a = await pickEdge(ctx, app, 'Première arête ou courbe');
  if (!a) return;
  let b = await pickEdge(ctx, app, 'Deuxième arête ou courbe');
  if (!b) return;
  a = thin(a);
  b = thin(b);
  const closedA = dist(a[0]!, a[a.length - 1]!) < 1e-6, closedB = dist(b[0]!, b[b.length - 1]!) < 1e-6;
  // même sens de parcours (sinon la surface se vrille)
  if (!closedA && dist(a[0]!, b[0]!) + dist(a[a.length - 1]!, b[b.length - 1]!) > dist(a[0]!, b[b.length - 1]!) + dist(a[a.length - 1]!, b[0]!)) b = [...b].reverse();
  const sec = (p: Vec3[], closed: boolean) => ({ kind: 'poly' as const, points: closed ? p.slice(0, -1) : p, closed });
  const res = await app.solid(ctx, { op: 'loft', sections: [sec(a, closedA), sec(b, closedB)], ruled: false, surface: true });
  app.addSolid(res, 'Surface de raccord', undefined, ctx);
  ctx.print('Surface de raccord créée. SURFREPARER la coud aux surfaces voisines.');
});

const healSurf = cmd('SURFHEAL', 'SURFREPARER', ['REPARERSURF', 'COUDRE', 'SURFCOUDRE'], 'Coud des surfaces voisines (tolérance réglable), corrige les défauts et ferme en solide si plus aucun bord n’est ouvert', async (ctx, app) => {
  const hs = await selectObjects(ctx, 'Surfaces ou solides à coudre et réparer', (e) => e.type === '3DSOLID');
  if (!hs.length) return;
  const tol = (await getDistance(ctx, 'Tolérance de couture', { defaultValue: 0.01, allowZero: false })) as number;
  const ents = hs.map((h) => app.doc.get(h) as Solid3D).filter(Boolean);
  const res = await app.solid(ctx, { op: 'heal', shapeIds: ents.map((e) => e.shapeId), tolerance: tol });
  app.doc.transaction('Réparer les surfaces', () => {
    app.addSolid(res, res.display.solidCount > 0 ? 'Solide cousu' : 'Surface cousue', ents[0], ctx);
    for (const h of hs) app.doc.removeEntity(h);
  });
  ctx.print(res.display.solidCount > 0 ? `Solide fermé : volume ${fmt(res.display.volume, 2)}.` : `${res.display.faceCount} face(s) cousue(s).`);
});

// ---------------------------------------------------------------------------------------------
// CAMERA, ANIMCHEMIN
// ---------------------------------------------------------------------------------------------

const camera = cmd('CAMERA', 'CAMERA', ['CAM', 'POINTDEVUE'], 'Caméra : position de l’œil et point visé, enregistrée comme vue nommée (scène) en perspective', async (ctx, app) => {
  const eye = await getPoint(ctx, 'Position de la caméra');
  const h = (await getDistance(ctx, 'Hauteur de l’œil au-dessus du point', { defaultValue: 0, allowZero: true, allowNegative: true })) as number;
  const pos = { ...eye, z: eye.z + h };
  const target = await getPoint(ctx, 'Point visé', { basePoint: pos });
  const n = app.doc.namedViews.filter((v) => v.name.startsWith('Caméra')).length + 1;
  const name = ((await getString(ctx, 'Nom de la caméra', `Caméra ${n}`)) ?? '').trim() || `Caméra ${n}`;
  const D = dist(pos, target);
  if (D < 1e-9) return ctx.print('La caméra et le point visé sont confondus.');
  const view = { projection: 'perspective' as const, position: pos, target, up: { x: 0, y: 0, z: 1 }, halfHeight: D * Math.tan((25 * Math.PI) / 180) };
  app.doc.putNamedView({ name, view, style: app.settings.visualStyle, workspace: '3d' });
  if (app.settings.workspace === '2d') app.set('workspace', '3d');
  app.viewport?.setViewState(view);
  ctx.print(`« ${name} » enregistrée : VUESNOMMEES pour y revenir, PRESENTATION pour enchaîner les scènes.`);
});

/** Position le long d'une polyligne échantillonnée, à l'abscisse curviligne `s`. */
function along(pts: Vec3[], cum: number[], s: number): Vec3 {
  const L = cum[cum.length - 1]!;
  const x = Math.max(0, Math.min(L, s));
  let i = 1;
  while (i < cum.length - 1 && cum[i]! < x) i++;
  const seg = cum[i]! - cum[i - 1]! || 1;
  return lerp(pts[i - 1]!, pts[i]!, (x - cum[i - 1]!) / seg);
}

const anim = { seconds: 10, height: 1600 };

const pathAnim = cmd('ANIPATH', 'ANIMCHEMIN', ['ANIMATIONCHEMIN', 'VISITE', 'PARCOURS'], 'Animation de caméra le long d’un chemin (ligne, polyligne, polyligne 3D, spline, arc) : visite d’un bâtiment, tour d’un objet ; aperçu, vidéo WebM ou GIF', async (ctx, app) => {
  const { e } = await pickRequired(ctx, 'Chemin de la caméra', (x) => ['LINE', 'ARC', 'CIRCLE', 'POLYLINE', 'SPLINE', 'ELLIPSE', 'HELIX'].includes(x.type));
  const pts = curvePoints(e)[0] ?? [];
  if (pts.length < 2) return;
  anim.height = (await getDistance(ctx, 'Hauteur de l’œil au-dessus du chemin', { defaultValue: anim.height, allowZero: true, allowNegative: true })) as number;
  const r = await getPointOrKeyword(ctx, 'Point visé fixe ou', { keywords: [kw('Ahead', 'Devant', 'D', 'La caméra regarde devant elle')], defaultValue: 'Ahead' });
  const fixed = r.point ?? null;
  anim.seconds = (await getNumber(ctx, 'Durée (secondes)', { defaultValue: anim.seconds, allowZero: false })) as number;
  const out = await getKeyword(ctx, 'Sortie', [kw('Preview', 'Apercu', 'A'), ...(videoMime() ? [kw('Video', 'Video', 'V', 'WebM')] : []), kw('Gif', 'Gif', 'G')], 'Preview');
  const vp = app.viewport;
  if (!vp) return;
  if (app.settings.workspace === '2d') app.set('workspace', '3d');
  const up = { x: 0, y: 0, z: 1 };
  const P = pts.map((p) => ({ ...p, z: p.z + anim.height }));
  const cum = [0];
  for (let i = 1; i < P.length; i++) cum.push(cum[i - 1]! + dist(P[i - 1]!, P[i]!));
  const L = cum[cum.length - 1]!;
  const look = Math.max(L * 0.02, anim.height * 0.5, 1);
  const frame = (t: number) => {
    const s = t * L;
    const pos = along(P, cum, s);
    let target = fixed ?? along(P, cum, s + look);
    if (!fixed && dist(target, pos) < 1e-9) target = add(pos, scale(norm(sub(pos, along(P, cum, s - look))), look));
    vp.setViewState({ projection: 'perspective', position: pos, target, up, halfHeight: Math.max(dist(pos, target), 1) * Math.tan((30 * Math.PI) / 180) });
  };
  const signal = ctx.signal;
  const play = () =>
    new Promise<void>((resolve) => {
      const t0 = performance.now();
      const step = () => {
        const t = (performance.now() - t0) / (anim.seconds * 1000);
        frame(Math.min(1, t));
        vp.renderFrame();
        if (t >= 1 || signal.aborted) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  ctx.print(`Chemin de ${fmt(L)}, ${fmt(anim.seconds)} s (Échap pour arrêter).`);
  if (out === 'Preview') return play();
  const name = `${baseName(app.doc.fileName || 'visite')}-visite`;
  const opts = { transition: 0, dwell: 0 };
  if (out === 'Video') {
    const blob = await recordVideo(app, opts, signal, play);
    const f = await saveFile(blob, { name: `${name}.webm`, mime: 'video/webm', description: 'Vidéo WebM', extensions: ['.webm'] });
    if (f) ctx.print(`Vidéo enregistrée : ${f.name} (${(blob.size / 1e6).toFixed(1)} Mo).`);
    return;
  }
  const data = await recordGif(app, { ...opts, maxWidth: 640 }, signal, (m) => ctx.print(m), play);
  const f = await saveFile(data, { name: `${name}.gif`, mime: 'image/gif', description: 'GIF animé', extensions: ['.gif'] });
  if (f) ctx.print(`GIF enregistré : ${f.name} (${(data.length / 1e6).toFixed(1)} Mo).`);
});

export const surfaces3dCommands = [poly3d, meshSmooth, blendSurf, healSurf, camera, pathAnim];
