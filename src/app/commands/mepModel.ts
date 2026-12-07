/**
 * Module métier — MAQUETTE3D : volumes 3D des objets métier, régénérés à la demande.
 *   Murs : contour extrudé sur la hauteur, ouvertures soustraites (allège, hauteur).
 *   Tuyaux : tubes au diamètre extérieur, rotules aux coudes, couleur du réseau.
 *   Chemins de câbles : profil en U sur la hauteur d'aile.
 */
import type { CommandContext, Vec3 } from '../../core/commands';
import type { NewEntity } from '../../core/document/Document';
import { frame, ribbonAxis, ribbonOutline, wallPoint } from '../../core/mep/building';
import { NETWORKS } from '../../core/mep/pipes';
import type { SolidResult } from '../../kernel/protocol';
import type { AppHost } from '../AppHost';
import { attachOpenings, fromMm, layer, LAYERS, mepCmd, mepObjects } from './mepCommon';

/** Maillage d'un tube (axe polyligne, rayon r) : cylindres ouverts, sphères aux sommets intérieurs, disques aux bouts. */
export function tubeMesh(points: Vec3[], r: number, sides = 16): { positions: Float64Array; indices: Uint32Array } {
  const pos: number[] = [];
  const idx: number[] = [];
  const v = (p: Vec3) => (pos.push(p.x, p.y, p.z), pos.length / 3 - 1);
  const basis = (d: Vec3) => {
    const l = Math.hypot(d.x, d.y, d.z) || 1;
    const z = { x: d.x / l, y: d.y / l, z: d.z / l };
    const a = Math.abs(z.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
    let u = { x: a.y * z.z - a.z * z.y, y: a.z * z.x - a.x * z.z, z: a.x * z.y - a.y * z.x };
    const lu = Math.hypot(u.x, u.y, u.z);
    u = { x: u.x / lu, y: u.y / lu, z: u.z / lu };
    const w = { x: z.y * u.z - z.z * u.y, y: z.z * u.x - z.x * u.z, z: z.x * u.y - z.y * u.x };
    return { z, u, w };
  };
  const ring = (c: Vec3, b: ReturnType<typeof basis>) =>
    Array.from({ length: sides }, (_, i) => {
      const t = (2 * Math.PI * i) / sides;
      const cs = Math.cos(t) * r, sn = Math.sin(t) * r;
      return v({ x: c.x + b.u.x * cs + b.w.x * sn, y: c.y + b.u.y * cs + b.w.y * sn, z: c.z + b.u.z * cs + b.w.z * sn });
    });
  const disc = (c: Vec3, rg: number[], flip: boolean) => {
    const ci = v(c);
    for (let i = 0; i < sides; i++) {
      const a = rg[i]!, b = rg[(i + 1) % sides]!;
      if (flip) idx.push(ci, b, a);
      else idx.push(ci, a, b);
    }
  };
  for (let s = 1; s < points.length; s++) {
    const a = points[s - 1]!, b = points[s]!;
    const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    if (Math.hypot(d.x, d.y, d.z) < 1e-9) continue;
    const bs = basis(d);
    const r0 = ring(a, bs), r1 = ring(b, bs);
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      idx.push(r0[i]!, r0[j]!, r1[j]!, r0[i]!, r1[j]!, r1[i]!);
    }
    if (s === 1) disc(a, r0, true);
    if (s === points.length - 1) disc(b, r1, false);
  }
  // rotules aux sommets intérieurs
  const lat = 8;
  for (let s = 1; s < points.length - 1; s++) {
    const c = points[s]!;
    const rows: number[][] = [];
    for (let i = 0; i <= lat; i++) {
      const phi = (Math.PI * i) / lat;
      const row: number[] = [];
      for (let j = 0; j < sides; j++) {
        const th = (2 * Math.PI * j) / sides;
        row.push(v({ x: c.x + r * Math.sin(phi) * Math.cos(th), y: c.y + r * Math.sin(phi) * Math.sin(th), z: c.z + r * Math.cos(phi) }));
      }
      rows.push(row);
    }
    for (let i = 0; i < lat; i++)
      for (let j = 0; j < sides; j++) {
        const k = (j + 1) % sides;
        idx.push(rows[i]![j]!, rows[i + 1]![j]!, rows[i + 1]![k]!, rows[i]![j]!, rows[i + 1]![k]!, rows[i]![k]!);
      }
  }
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) };
}

async function release(app: AppHost, ids: string[]): Promise<void> {
  if (ids.length) await app.kernel.call({ op: 'release', shapeIds: ids }).catch(() => undefined);
}

async function buildModel(ctx: CommandContext, app: AppHost): Promise<{ walls: number; pipes: number; trays: number; failed: number }> {
  const o = mepObjects(app);
  const ops = attachOpenings(o.walls, o.openings);
  const lay = layer(app, LAYERS.model);
  const made: { r: SolidResult; name: string; patch: Partial<NewEntity> }[] = [];
  let failed = 0;
  const task = app.beginTask('Maquette 3D…');
  try {
    let i = 0;
    for (const w of o.walls) {
      task.progress(i++ / (o.walls.length + o.pipes.length + o.trays.length));
      try {
        const z0 = w.geom.a.z;
        const mine = ops.filter((x) => x.wall === w.handle);
        const body = await app.solid(ctx, { op: 'extrudeRegions', regions: [{ outer: w.e.points.map((p) => ({ ...p, z: z0 })), holes: [] }], direction: { x: 0, y: 0, z: w.info.height }, lazy: mine.length > 0 });
        let r = body;
        const temp = [body.shapeId];
        if (mine.length) {
          const { n } = frame(w.geom.a, w.geom.b);
          const e = w.geom.thickness;
          const tools: string[] = [];
          for (const x of mine) {
            const zb = z0 + x.info.sill, zt = Math.min(z0 + w.info.height + e, zb + x.info.height);
            const P = (u: number, z: number) => ({ ...wallPoint(w.geom, u, -w.geom.thickness / 2 - e), z });
            const t = await app.solid(ctx, { op: 'extrudeRegions', regions: [{ outer: [P(x.at, zb), P(x.at + x.width, zb), P(x.at + x.width, zt), P(x.at, zt)], holes: [] }], direction: { x: n.x * 3 * e, y: n.y * 3 * e, z: 0 }, lazy: true });
            tools.push(t.shapeId);
          }
          temp.push(...tools);
          r = await app.solid(ctx, { op: 'boolean', kind: 'subtract', targets: [body.shapeId], tools });
        }
        await release(app, temp.filter((id) => id !== r.shapeId));
        made.push({ r, name: w.info.compo ? `Mur — ${w.info.compo}` : 'Mur', patch: { layer: lay, color: '#b8bfc8', mep: { kind: 'model3d', source: w.handle }, bim: { cls: 'IfcWall' } } as Partial<NewEntity> });
      } catch (err) {
        failed++;
        ctx.print(`Mur ignoré : ${(err as Error).message}`);
      }
    }
    for (const p of o.pipes) {
      task.progress(i++ / (o.walls.length + o.pipes.length + o.trays.length));
      try {
        const m = tubeMesh(p.points, fromMm(app, p.info.de / 2));
        const r = await app.solid(ctx, { op: 'meshBody', positions: m.positions, indices: m.indices, closed: false });
        made.push({ r, name: `Tuyau ${p.info.network} Ø${p.info.de}`, patch: { layer: lay, color: NETWORKS[p.info.network].color, mep: { kind: 'model3d', source: p.handle } } as Partial<NewEntity> });
      } catch (err) {
        failed++;
        ctx.print(`Tuyau ignoré : ${(err as Error).message}`);
      }
    }
    for (const t of o.trays) {
      task.progress(i++ / (o.walls.length + o.pipes.length + o.trays.length));
      try {
        const ax = ribbonAxis(t.e.points);
        if (!ax) continue;
        const z0 = ax.axis[0]!.z;
        const ep = fromMm(app, 1.5);
        const outer = await app.solid(ctx, { op: 'extrudeRegions', regions: [{ outer: t.e.points.map((q) => ({ ...q, z: z0 })), holes: [] }], direction: { x: 0, y: 0, z: t.info.height }, lazy: true });
        const inner = await app.solid(ctx, { op: 'extrudeRegions', regions: [{ outer: ribbonOutline(ax.axis.map((q) => ({ ...q, z: z0 + ep })), ax.width - 2 * ep).map((q) => ({ ...q, z: z0 + ep })), holes: [] }], direction: { x: 0, y: 0, z: t.info.height }, lazy: true });
        const r = await app.solid(ctx, { op: 'boolean', kind: 'subtract', targets: [outer.shapeId], tools: [inner.shapeId] });
        await release(app, [outer.shapeId, inner.shapeId].filter((id) => id !== r.shapeId));
        made.push({ r, name: 'Chemin de câbles', patch: { layer: lay, color: '#c9ced6', mep: { kind: 'model3d', source: t.e.handle } } as Partial<NewEntity> });
      } catch (err) {
        failed++;
        ctx.print(`Chemin de câbles ignoré : ${(err as Error).message}`);
      }
    }
    task('ok');
  } catch (err) {
    task('error');
    throw err;
  }
  app.doc.transaction('Maquette 3D', () => {
    for (const e of app.doc.all()) if (e.mep?.kind === 'model3d') app.doc.removeEntity(e.handle);
    for (const m of made) {
      const h = app.addSolid({ ...m.r, warnings: m.r.warnings ?? [] }, m.name, undefined, ctx);
      app.doc.replaceEntity(h, m.patch);
    }
  });
  return { walls: o.walls.length, pipes: o.pipes.length, trays: o.trays.length, failed };
}

const model3d = mepCmd('MEPMODEL3D', 'MAQUETTE3D', ['MAQUETTE', 'MODELE3DMETIER'], 'Volumes 3D des murs (ouvertures soustraites), des tuyaux et des chemins de câbles, sur le calque Métier-3D ; relancer la commande les régénère', async (ctx, app) => {
  const s = await buildModel(ctx, app);
  if (!s.walls && !s.pipes && !s.trays) throw new Error('Aucun mur, tuyau ni chemin de câbles dans le dessin.');
  ctx.print(`Maquette 3D : ${s.walls} mur(s), ${s.pipes} tuyau(x), ${s.trays} chemin(s) de câbles${s.failed ? `, ${s.failed} en échec` : ''}. Passez en espace 3D pour la voir.`);
});

export const mepModelCommands = [model3d];
