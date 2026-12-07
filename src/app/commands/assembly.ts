/**
 * Contraintes d'assemblage : CONTRAINTE3D place une pièce contre une autre (faces plaquées ou
 * alignées, axes confondus, insertion vis/trou). La pièce désignée en premier bouge (avec son
 * groupe), la seconde reste fixe. Une insertion peut créer une liaison pivot.
 */
import type { CommandContext } from '../../core/commands';
import type { Entity } from '../../core/document/Document';
import { axisMatrix, cylinderInfo, insertMatrix, planeMatrix, type Axis, type Plane } from '../../core/geometry/assembly';
import { faceInfo } from '../../core/geometry/faces';
import type { Affine } from '../../core/math/affine';
import type { AppHost } from '../AppHost';
import { cmd, fmt, getDistance, getKeyword, isBody, kw, pickEntity } from './helpers';

type Solid3D = Extract<Entity, { type: '3DSOLID' }>;

async function pickFace(ctx: CommandContext, app: AppHost, message: string, kind: 'plane' | 'cylinder', exclude?: string): Promise<{ handle: string; plane?: Plane; axis?: Axis } | null> {
  for (;;) {
    const r = await pickEntity(ctx, message, { filter: (e) => isBody(e) && e.handle !== exclude, pickMode: 'face', allowNone: true });
    if (!r || typeof r === 'string') return null;
    const e = app.doc.get(r.handle) as Solid3D | undefined;
    if (!e || r.sub === undefined) continue;
    if (kind === 'plane') {
      const f = faceInfo(e.display, r.sub);
      if (f?.planar) return { handle: e.handle, plane: { point: f.centroid, normal: f.normal } };
      ctx.print('Choisissez une face plane.');
    } else {
      const a = cylinderInfo(e.display, r.sub);
      if (a) return { handle: e.handle, axis: a };
      ctx.print('Choisissez une face cylindrique (trou, axe, alésage).');
    }
  }
}

const mate = cmd('MATE', 'CONTRAINTE3D', ['ASSEMBLAGE', 'COAXIAL', 'CONTRAINDRE3D', 'POSITIONNER'], 'Contraintes d’assemblage : plaquer deux faces, les aligner, mettre deux axes en coïncidence ou insérer (axe + appui) ; la première pièce désignée se déplace', async (ctx, app) => {
  const mode = await getKeyword(ctx, 'Contrainte', [
    kw('Mate', 'Plaquer', 'P', 'Faces l’une contre l’autre'),
    kw('Flush', 'Aligner', 'A', 'Faces dans le même plan, même sens'),
    kw('Axis', 'Axe', 'X', 'Axes de deux cylindres confondus'),
    kw('Insert', 'Inserer', 'I', 'Axe + appui : vis dans un trou, axe dans un palier'),
  ], 'Mate');
  let m: Affine;
  let moving: string;
  let fixedAxis: Axis | undefined;
  if (mode === 'Mate' || mode === 'Flush') {
    const a = await pickFace(ctx, app, 'Face de la pièce à déplacer', 'plane');
    if (!a) return;
    const b = await pickFace(ctx, app, 'Face de la pièce fixe', 'plane', a.handle);
    if (!b) return;
    const off = (await getDistance(ctx, 'Décalage (jeu entre les faces)', { defaultValue: 0, allowZero: true, allowNegative: true })) as number;
    m = planeMatrix(b.plane!, a.plane!, mode === 'Mate' ? 'mate' : 'flush', off);
    moving = a.handle;
  } else {
    const a = await pickFace(ctx, app, 'Face cylindrique de la pièce à déplacer', 'cylinder');
    if (!a) return;
    const b = await pickFace(ctx, app, 'Face cylindrique de la pièce fixe', 'cylinder', a.handle);
    if (!b) return;
    moving = a.handle;
    fixedAxis = b.axis;
    if (mode === 'Axis') {
      const flip = (await getKeyword(ctx, 'Sens', [kw('Keep', 'Garder', 'G'), kw('Flip', 'Inverser', 'I')], 'Keep')) === 'Flip';
      m = axisMatrix(b.axis!, a.axis!, flip);
    } else {
      const pa = await pickFace(ctx, app, 'Face d’appui de la pièce à déplacer (dessous de tête…)', 'plane');
      if (!pa) return;
      const pb = await pickFace(ctx, app, 'Face d’appui de la pièce fixe', 'plane', pa.handle);
      if (!pb) return;
      const off = (await getDistance(ctx, 'Décalage le long de l’axe', { defaultValue: 0, allowZero: true, allowNegative: true })) as number;
      m = insertMatrix(b.axis!, a.axis!, pb.plane!, pa.plane!, off);
    }
    const ra = a.axis!.radius ?? 0, rb = b.axis!.radius ?? 0;
    ctx.print(`Ø ${fmt(2 * ra, 2)} dans Ø ${fmt(2 * rb, 2)}${ra > rb + 1e-6 ? ' : attention, la pièce est plus grosse que le logement.' : ''}`);
  }
  const movers = app.doc.expandGroups([moving]);
  await app.transformEntities(movers, m, { label: 'Contrainte d’assemblage', ctx });
  if (fixedAxis && mode !== 'Axis') {
    const j = (await getKeyword(ctx, 'Créer une liaison pivot sur cet axe ?', [kw('Yes', 'Oui', 'O'), kw('No', 'Non', 'N')], 'No')) === 'Yes';
    if (j) {
      const n = app.doc.joints.filter((x) => x.type === 'revolute').length + 1;
      app.doc.addJoint({ name: `Pivot ${n}`, type: 'revolute', parts: movers, origin: fixedAxis.point, axis: fixedAxis.dir, value: 0, min: 0, max: 360 });
      ctx.print(`Liaison « Pivot ${n} » créée : PILOTER pour la faire tourner.`);
    }
  }
  ctx.print(`${movers.length} corps positionné(s).`);
});

export const assemblyCommands = [mate];
