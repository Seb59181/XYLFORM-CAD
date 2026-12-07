/**
 * Édition de faces de solides : supprimer (congé, trou, bossage), déplacer, tourner, décaler,
 * dépouille, copier. Chaque opération est une étape de l'historique du corps (cote modifiable
 * dans le Navigateur pour le décalage, la rotation et la dépouille).
 */
import type { CommandContext, Vec3 } from '../../core/commands';
import type { Entity } from '../../core/document/Document';
import type { KernelRequest } from '../../kernel/protocol';
import type { AppHost } from '../AppHost';
import { extend, modifyStep } from '../history';
import { cmd, DEG, fmt, getAngle, getDistance, getKeyword, getPoint, isSolid, kw, pickEntity } from './helpers';

type Solid3D = Extract<Entity, { type: '3DSOLID' }>;
type FaceEdit = Extract<KernelRequest, { op: 'faceEdit' }>;

/** Faces d'un même solide : clic pour ajouter ou retirer, Entrée pour valider. */
async function pickFaces(ctx: CommandContext, app: AppHost, verb: string): Promise<{ solid: Solid3D; faces: number[] } | null> {
  let solid: Solid3D | null = null;
  const faces: number[] = [];
  const show = () => solid && app.setSubHighlight({ handle: solid.handle, edges: [], faces });
  try {
    for (;;) {
      const r = await pickEntity(ctx, solid ? `${verb} : ${faces.length} face(s) choisie(s). Autre face (re-clic = retirer), Entrée pour valider` : `Choisissez une face à ${verb.toLowerCase()}`, {
        pickMode: 'face',
        filter: (e) => isSolid(e) && (!solid || e.handle === solid.handle),
        allowNone: !!solid,
      });
      if (r === null) break;
      if (typeof r === 'string' || r.sub === undefined) continue;
      const e = app.doc.get(r.handle);
      if (e?.type !== '3DSOLID') continue;
      if (e.display.meshTriangles !== undefined) {
        ctx.print('Corps maillé (STL/3MF) : ses faces ne se modifient pas. Convertissez-le d’abord en solide.');
        continue;
      }
      solid = e;
      const k = faces.indexOf(r.sub);
      if (k >= 0) faces.splice(k, 1);
      else faces.push(r.sub);
      show();
    }
  } finally {
    app.setSubHighlight(null);
  }
  return solid && faces.length ? { solid, faces } : null;
}

async function apply(ctx: CommandContext, app: AppHost, s: Solid3D, op: FaceEdit, name: string): Promise<void> {
  const res = await app.solid(ctx, op);
  app.doc.replaceEntity(s.handle, { shapeId: res.shapeId, display: res.display, history: extend(s.history, modifyStep(op, name)) });
}

const deleteFaces = cmd('DELETEFACE', 'SUPPRFACE', ['SUPPRIMERFACE', 'SUPPRFACES', 'EFFACERFACE', 'DEFEATURE'], 'Supprime des faces d’un solide (congé, chanfrein, trou, bossage, poche) : les faces voisines se prolongent pour refermer', async (ctx, app) => {
  const sel = await pickFaces(ctx, app, 'Supprimer');
  if (!sel) return;
  await apply(ctx, app, sel.solid, { op: 'faceEdit', shapeId: sel.solid.shapeId, faces: sel.faces, mode: 'delete' }, 'Faces supprimées');
  ctx.print(`${sel.faces.length} face(s) supprimée(s).`);
});

const moveFaces = cmd('MOVEFACE', 'DEPLACERFACE', ['DEPLACERFACES', 'DEPFACE'], 'Déplace des faces : un trou, une poche ou un bossage change de place ; une face plane avance le long de sa normale', async (ctx, app) => {
  const sel = await pickFaces(ctx, app, 'Déplacer');
  if (!sel) return;
  const a = await getPoint(ctx, 'Point de base');
  const b = await getPoint(ctx, 'Deuxième point (déplacement)', { basePoint: a });
  const v: Vec3 = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  await apply(ctx, app, sel.solid, { op: 'faceEdit', shapeId: sel.solid.shapeId, faces: sel.faces, mode: 'move', vector: v }, 'Faces déplacées');
  ctx.print(`Faces déplacées de ${fmt(Math.hypot(v.x, v.y, v.z))}.`);
});

const rotateFaces = cmd('ROTATEFACE', 'ROTATIONFACE', ['TOURNERFACE', 'ROTFACE'], 'Tourne des faces (trou oblong, bossage, poche) autour d’un axe', async (ctx, app) => {
  const sel = await pickFaces(ctx, app, 'Tourner');
  if (!sel) return;
  const ax = await getKeyword(ctx, 'Axe de rotation', [kw('X', 'X'), kw('Y', 'Y'), kw('Z', 'Z'), kw('2Points', '2Points', '2')], 'Z');
  let o: Vec3;
  let dir: Vec3;
  if (ax === '2Points') {
    o = await getPoint(ctx, 'Premier point de l’axe');
    const p2 = await getPoint(ctx, 'Deuxième point de l’axe', { basePoint: o });
    dir = { x: p2.x - o.x, y: p2.y - o.y, z: p2.z - o.z };
  } else {
    o = await getPoint(ctx, 'Point de l’axe');
    dir = ax === 'X' ? { x: 1, y: 0, z: 0 } : ax === 'Y' ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };
  }
  const a = await getAngle(ctx, 'Angle de rotation', { defaultValue: 90 * DEG });
  if (typeof a !== 'number') return;
  await apply(ctx, app, sel.solid, { op: 'faceEdit', shapeId: sel.solid.shapeId, faces: sel.faces, mode: 'rotate', origin: o, dir, angleDeg: a / DEG }, 'Faces tournées');
  ctx.print(`Faces tournées de ${fmt(a / DEG)}°.`);
});

const offsetFaces = cmd('OFFSETFACE', 'DECALERFACE', ['DECALERFACES', 'DECFACE'], 'Décale des faces planes le long de leur normale (positif : vers l’extérieur, la matière grandit)', async (ctx, app) => {
  const sel = await pickFaces(ctx, app, 'Décaler');
  if (!sel) return;
  const d = (await getDistance(ctx, 'Distance de décalage (négatif : vers l’intérieur)', { defaultValue: 1, allowZero: false, allowNegative: true })) as number;
  await apply(ctx, app, sel.solid, { op: 'faceEdit', shapeId: sel.solid.shapeId, faces: sel.faces, mode: 'offset', distance: d }, 'Décalage de faces');
  ctx.print(`${sel.faces.length} face(s) décalée(s) de ${fmt(d)}.`);
});

const taperFaces = cmd('TAPERFACE', 'DEPOUILLE', ['DEPOUILLEFACE', 'INCLINERFACE'], 'Dépouille : incline des faces d’un angle par rapport à la direction de démoulage (pièces moulées, imprimées)', async (ctx, app) => {
  const sel = await pickFaces(ctx, app, 'Incliner');
  if (!sel) return;
  const o = await getPoint(ctx, 'Point de base (plan neutre, la face y reste en place)');
  const p2 = await getPoint(ctx, 'Point le long de la direction de démoulage', { basePoint: o });
  const dir = { x: p2.x - o.x, y: p2.y - o.y, z: p2.z - o.z };
  if (Math.hypot(dir.x, dir.y, dir.z) < 1e-12) return ctx.print('Direction nulle.');
  const a = await getAngle(ctx, 'Angle de dépouille', { defaultValue: 3 * DEG });
  if (typeof a !== 'number') return;
  await apply(ctx, app, sel.solid, { op: 'faceEdit', shapeId: sel.solid.shapeId, faces: sel.faces, mode: 'taper', origin: o, dir, angleDeg: a / DEG }, 'Dépouille');
  ctx.print(`Dépouille de ${fmt(a / DEG)}° sur ${sel.faces.length} face(s).`);
});

const copyFaces = cmd('COPYFACE', 'COPIERFACE', ['COPIERFACES', 'EXTRAIREFACE'], 'Copie des faces d’un solide en surface (pour une esquisse, un gabarit, une découpe)', async (ctx, app) => {
  const sel = await pickFaces(ctx, app, 'Copier');
  if (!sel) return;
  const a = await getPoint(ctx, 'Point de base');
  const b = await getPoint(ctx, 'Deuxième point (Entrée = sur place)', { basePoint: a, defaultValue: a });
  const res = await app.solid(ctx, { op: 'copyFaces', shapeId: sel.solid.shapeId, faces: sel.faces, vector: { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z } });
  app.addSolid(res, 'Surface copiée', sel.solid, ctx);
  ctx.print(`${sel.faces.length} face(s) copiée(s) en surface.`);
});

const solidEdit = cmd('SOLIDEDIT', 'EDITSOLIDE', ['MODIFFACES', 'EDITFACES'], 'Édition de faces : supprimer, déplacer, tourner, décaler, dépouille, copier', async (ctx, app) => {
  const k = await getKeyword(
    ctx,
    'Édition de faces',
    [kw('Delete', 'Supprimer', 'S'), kw('Move', 'Déplacer', 'D'), kw('Rotate', 'Tourner', 'T'), kw('Offset', 'Décaler', 'E'), kw('Taper', 'Dépouille', 'P'), kw('Copy', 'Copier', 'C')],
    'Delete',
  );
  const map: Record<string, string> = { Delete: 'SUPPRFACE', Move: 'DEPLACERFACE', Rotate: 'ROTATIONFACE', Offset: 'DECALERFACE', Taper: 'DEPOUILLE', Copy: 'COPIERFACE' };
  const def = [deleteFaces, moveFaces, rotateFaces, offsetFaces, taperFaces, copyFaces].find((d) => d.localName === map[k]);
  if (def) await def.run(ctx);
});

export const faceEditCommands = [deleteFaces, moveFaces, rotateFaces, offsetFaces, taperFaces, copyFaces, solidEdit];
