/**
 * SCU : système de coordonnées utilisateur. SCU change le repère courant (origine, 3 points,
 * face, objet, vue, rotations, axe Z, précédent, général), l'enregistre sous un nom ou le
 * restaure ; GESTSCU gère les SCU nommés ; PLAN regarde le plan XY du SCU de face.
 */
import type { CommandContext, Vec3 } from '../../core/commands';
import type { DrawingDocument, Entity } from '../../core/document/Document';
import { faceInfo } from '../../core/geometry/faces';
import { frameAngle, frameFrom3Points, frameFromNormal, isWorld, rotateFrame, toLocal, WORLD, type UcsFrame } from '../../core/ucs';
import type { AppHost } from '../AppHost';
import { cmd, DEG, fmt, getAngle, getKeyword, getPoint, getPointOrKeyword, getString, kw, pickEntity } from './helpers';

/** SCU précédents (SCU › Précédent), par dessin, non enregistrés. */
const previous = new WeakMap<DrawingDocument, (UcsFrame | null)[]>();

const current = (app: AppHost): UcsFrame => app.doc.ucs ?? WORLD;

function setUcs(app: AppHost, f: UcsFrame | null): void {
  const stack = previous.get(app.doc) ?? [];
  stack.push(app.doc.ucs);
  if (stack.length > 10) stack.shift();
  previous.set(app.doc, stack);
  app.setUcs(f);
}

const v3 = (p: Vec3) => `${fmt(p.x)}, ${fmt(p.y)}, ${fmt(p.z)}`;

/** Description courte d'un repère. */
export function describeUcs(f: UcsFrame | null): string {
  if (!f || isWorld(f)) return 'SCU général';
  const flat = Math.abs(f.n.z - 1) < 1e-9;
  return flat ? `origine ${v3(f.origin)}, X à ${fmt(frameAngle(f) / DEG)}°` : `origine ${v3(f.origin)}, Z vers (${fmt(f.n.x)}, ${fmt(f.n.y)}, ${fmt(f.n.z)})`;
}

/** Repère porté par un objet : ligne (X le long), polyligne (1er segment), cercle/arc (centre), texte (position, rotation). */
function objectFrame(e: Entity): UcsFrame | null {
  const flatAt = (o: Vec3, a: number) => rotateFrame({ ...WORLD, origin: o }, 'Z', a);
  switch (e.type) {
    case 'LINE':
      return frameFrom3Points(e.start, e.end);
    case 'POLYLINE':
      return e.points.length >= 2 ? frameFrom3Points(e.points[0]!, e.points[1]!, e.points[2]) : null;
    case 'CIRCLE':
      return flatAt(e.center, 0);
    case 'ARC':
      return flatAt(e.center, e.startAngle);
    case 'TEXT':
      return flatAt(e.position, e.rotation);
    case 'UNDERLAY':
      return flatAt(e.position, e.rotation);
    default:
      return null;
  }
}

async function namedMenu(ctx: CommandContext, app: AppHost): Promise<void> {
  const k = await getKeyword(ctx, 'SCU nommés', [kw('Save', 'Enregistrer', 'E'), kw('Restore', 'Restaurer', 'R'), kw('Delete', 'Supprimer', 'S'), kw('List', 'Liste', 'L')], 'Restore');
  const list = app.doc.namedUcs;
  if (k === 'List' || (k !== 'Save' && !list.length)) {
    if (!list.length) return ctx.print('Aucun SCU nommé. SCU › Nommé › Enregistrer pour garder le SCU courant.');
    for (const u of list) ctx.print(`  ${u.name} : ${describeUcs(u)}`);
    return;
  }
  if (k === 'Save') {
    if (!app.doc.ucs) return ctx.print('Le SCU courant est le SCU général : choisissez d’abord un autre repère.');
    const name = (await getString(ctx, 'Nom du SCU', `SCU${list.length + 1}`))?.trim();
    if (!name) return;
    app.doc.namedUcs = [...list.filter((u) => u.name.toLowerCase() !== name.toLowerCase()), { name, ...app.doc.ucs }];
    app.doc.dirty = true;
    ctx.print(`SCU « ${name} » enregistré (${describeUcs(app.doc.ucs)}).`);
    return;
  }
  const name = (await getString(ctx, `Nom du SCU (${list.map((u) => u.name).join(', ')})`, list[list.length - 1]!.name))?.trim().toLowerCase();
  const u = list.find((x) => x.name.toLowerCase() === name);
  if (!u) return ctx.print('SCU nommé introuvable.');
  if (k === 'Delete') {
    app.doc.namedUcs = list.filter((x) => x !== u);
    app.doc.dirty = true;
    return ctx.print(`SCU « ${u.name} » supprimé.`);
  }
  const { name: _n, ...f } = u;
  setUcs(app, f);
  ctx.print(`SCU « ${u.name} » restauré.`);
}

const ucs = cmd(
  'UCS',
  'SCU',
  ['SCUCOURANT', 'SYSCOORD'],
  'Système de coordonnées utilisateur : origine, 3 points, face, objet, vue, rotations X/Y/Z, axe Z, précédent, général ; SCU nommés. Les coordonnées tapées, la grille, l’ortho et le polaire suivent le SCU (« * » devant des coordonnées = repère du dessin)',
  async (ctx, app) => {
    ctx.print(`SCU courant : ${describeUcs(app.doc.ucs)}.`);
    const r = await getPointOrKeyword(ctx, 'Origine du SCU', {
      keywords: [
        kw('World', 'Général', 'G', 'Repère du dessin'),
        kw('Face', 'Face', 'F', 'Face plane d’un solide'),
        kw('Object', 'Objet', 'O', 'Ligne, polyligne, cercle, arc, texte, bloc'),
        kw('View', 'Vue', 'V', 'Plan XY parallèle à l’écran'),
        kw('X', 'X', 'X', 'Rotation autour de X'),
        kw('Y', 'Y', 'Y', 'Rotation autour de Y'),
        kw('Z', 'Z', 'Z', 'Rotation autour de Z'),
        kw('ZAxis', 'AxeZ', 'AZ', 'Origine et direction de Z'),
        kw('Previous', 'Précédent', 'P'),
        kw('Named', 'Nommé', 'N', 'Enregistrer, restaurer, supprimer'),
      ],
      defaultValue: 'World',
    });
    const f0 = current(app);
    if (r.point) {
      // origine, puis éventuellement un point sur X et un point du plan XY (3 points)
      const o = r.point;
      const px = await getPointOrKeyword(ctx, 'Point sur l’axe X positif ou <Accepter>', { basePoint: o, allowNone: true });
      if (!px.point) {
        setUcs(app, { ...f0, origin: o });
        return ctx.print(`Origine du SCU déplacée en ${v3(o)}.`);
      }
      const py = await getPointOrKeyword(ctx, 'Point du côté Y positif du plan XY ou <Accepter>', { basePoint: o, allowNone: true });
      const f = frameFrom3Points(o, px.point, py.point);
      if (!f) return ctx.print('Points alignés : SCU inchangé.');
      setUcs(app, f);
      return ctx.print(`Nouveau SCU : ${describeUcs(f)}.`);
    }
    switch (r.keyword) {
      case 'World':
        setUcs(app, null);
        return ctx.print('SCU général.');
      case 'Previous': {
        const stack = previous.get(app.doc);
        if (!stack?.length) return ctx.print('Pas de SCU précédent.');
        app.setUcs(stack.pop()!);
        return ctx.print(`SCU précédent : ${describeUcs(app.doc.ucs)}.`);
      }
      case 'Named':
        return namedMenu(ctx, app);
      case 'X':
      case 'Y':
      case 'Z': {
        const a = await getAngle(ctx, `Rotation autour de l’axe ${r.keyword} (°)`, { defaultValue: 90 * DEG });
        if (typeof a !== 'number') return;
        const f = rotateFrame(f0, r.keyword, a);
        setUcs(app, f);
        return ctx.print(`Nouveau SCU : ${describeUcs(f)}.`);
      }
      case 'ZAxis': {
        const o = await getPoint(ctx, 'Nouvelle origine');
        const z = await getPoint(ctx, 'Point sur l’axe Z positif', { basePoint: o });
        const f = frameFromNormal(o, { x: z.x - o.x, y: z.y - o.y, z: z.z - o.z });
        if (!f) return ctx.print('Points confondus : SCU inchangé.');
        setUcs(app, f);
        return ctx.print(`Nouveau SCU : ${describeUcs(f)}.`);
      }
      case 'View': {
        const d = app.viewport?.viewDirection?.();
        if (!d) return ctx.print('Vue indisponible.');
        const f = frameFromNormal(f0.origin, d);
        if (!f) return;
        setUcs(app, f);
        return ctx.print('Plan XY du SCU parallèle à l’écran.');
      }
      case 'Face': {
        const p = await pickEntity(ctx, 'Choisissez une face plane d’un solide', { pickMode: 'face', filter: (e) => e.type === '3DSOLID' });
        if (!p || typeof p === 'string') return;
        const e = app.doc.get(p.handle);
        if (e?.type !== '3DSOLID' || p.sub === undefined) return;
        const info = faceInfo(e.display, p.sub);
        if (!info?.planar) return ctx.print('Cette face n’est pas plane.');
        const f = frameFromNormal(p.point ?? info.centroid, info.normal);
        if (!f) return;
        setUcs(app, f);
        return ctx.print(`SCU sur la face : ${describeUcs(f)}.`);
      }
      case 'Object': {
        const p = await pickEntity(ctx, 'Choisissez un objet (ligne, polyligne, cercle, arc, texte, bloc)');
        if (!p || typeof p === 'string') return;
        const e = app.doc.get(p.handle);
        const f = e && objectFrame(e);
        if (!f) return ctx.print('Cet objet ne donne pas de repère.');
        setUcs(app, f);
        return ctx.print(`SCU aligné sur l’objet : ${describeUcs(f)}.`);
      }
    }
  },
);

const ucsMan = cmd('UCSMAN', 'GESTSCU', ['SCUNOMME', 'SCUNOMMES', 'UC'], 'SCU nommés : restaurer, enregistrer le SCU courant, renommer, supprimer', async (ctx, app) => {
  const list = app.doc.namedUcs;
  const v = await app.ui.form({
    title: 'SCU nommés',
    intro: `SCU courant : ${describeUcs(app.doc.ucs)}.`,
    fields: [
      { key: 'name', label: 'SCU', type: 'select', value: list[0]?.name ?? '*', options: [{ value: '*', label: 'SCU général' }, ...list.map((u) => ({ value: u.name, label: `${u.name} — ${describeUcs(u)}` }))] },
      {
        key: 'action',
        label: 'Action',
        type: 'select',
        value: 'restore',
        options: [
          { value: 'restore', label: 'Rendre courant' },
          { value: 'save', label: 'Enregistrer le SCU courant sous le nom ci-dessous' },
          { value: 'rename', label: 'Renommer en' },
          { value: 'delete', label: 'Supprimer' },
        ],
      },
      { key: 'newName', label: 'Nom', type: 'text', value: '' },
    ],
    ok: 'Valider',
  });
  if (!v) return;
  const name = String(v.name);
  const u = list.find((x) => x.name === name);
  const newName = String(v.newName ?? '').trim();
  switch (v.action) {
    case 'restore':
      if (name === '*') setUcs(app, null);
      else if (u) {
        const { name: _n, ...f } = u;
        setUcs(app, f);
      }
      return ctx.print(`SCU courant : ${name === '*' ? 'SCU général' : name}.`);
    case 'save':
      if (!app.doc.ucs) return ctx.print('Le SCU courant est le SCU général.');
      if (!newName) return ctx.print('Donnez un nom.');
      app.doc.namedUcs = [...list.filter((x) => x.name.toLowerCase() !== newName.toLowerCase()), { name: newName, ...app.doc.ucs }];
      app.doc.dirty = true;
      return ctx.print(`SCU « ${newName} » enregistré.`);
    case 'rename':
      if (!u || !newName) return ctx.print('Choisissez un SCU nommé et un nouveau nom.');
      app.doc.namedUcs = list.map((x) => (x === u ? { ...x, name: newName } : x));
      app.doc.dirty = true;
      return ctx.print(`SCU « ${name} » renommé « ${newName} ».`);
    case 'delete':
      if (!u) return;
      app.doc.namedUcs = list.filter((x) => x !== u);
      app.doc.dirty = true;
      return ctx.print(`SCU « ${name} » supprimé.`);
  }
});

const plan = cmd('PLAN', 'PLAN', ['VUEPLAN', 'PLANSCU'], 'Vue de dessus du SCU courant : on regarde son plan XY de face', async (ctx, app) => {
  const f = app.doc.ucs;
  if (!f || Math.abs(f.n.z - 1) < 1e-9) {
    app.viewport?.setView('TOP');
    return ctx.print('Vue de dessus.');
  }
  app.viewport?.lookFrom?.(f.n, f.origin);
  ctx.print('Vue en plan du SCU courant.');
});

/** Coordonnées d'un point dans le SCU courant (pour ID et les infobulles). */
export const ucsCoords = (app: AppHost, p: Vec3): Vec3 => (app.doc.ucs ? toLocal(app.doc.ucs, p) : p);

export const ucsCommands = [ucs, ucsMan, plan];
