/**
 * Module métier — MAQUETTE3D : volumes 3D des objets métier, régénérés à la demande.
 *   Murs : contour extrudé sur la hauteur, ouvertures soustraites (allège, hauteur).
 *   Tuyaux : tubes au diamètre extérieur, rotules aux coudes, couleur du réseau.
 *   Gaines : tubes ronds ou caissons rectangulaires, réductions et transitions aux jonctions.
 *   Chemins de câbles : profil en U sur la hauteur d'aile.
 */
import type { CommandContext, Vec3 } from '../../core/commands';
import type { NewEntity } from '../../core/document/Document';
import { frame, wallPoint } from '../../core/mep/building';
import { detectTrayFittings, planStations, riserStations, sheetTrayMesh, trayAxis, trayFittingLabel, trayGauge, trayLabel, trayOutline, wireTrayMesh, type Station, type TrayFamily } from '../../core/mep/trays';
import { NETWORKS } from '../../core/mep/pipes';
import { detectDuctFittings, DUCT_NETWORKS, sectionLabel } from '../../core/mep/ducts';
import type { SolidResult } from '../../kernel/protocol';
import type { AppHost } from '../AppHost';
import { attachOpenings, fromMm, layer, LAYERS, mepCmd, mepObjects, trayRuns } from './mepCommon';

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

/** Repère d'un segment : axe z, largeur u (horizontale), hauteur w. */
function segBasis(d: Vec3) {
  const l = Math.hypot(d.x, d.y, d.z) || 1;
  const z = { x: d.x / l, y: d.y / l, z: d.z / l };
  let u = Math.abs(z.z) < 0.9 ? { x: -z.y, y: z.x, z: 0 } : { x: 1, y: 0, z: 0 };
  const lu = Math.hypot(u.x, u.y, u.z) || 1;
  u = { x: u.x / lu, y: u.y / lu, z: u.z / lu };
  const w = { x: z.y * u.z - z.z * u.y, y: z.z * u.x - z.x * u.z, z: z.x * u.y - z.y * u.x };
  return { z, u, w };
}

/** Point du contour d'une section (ronde ou rectangulaire) dans la direction θ. */
function sectionPoint(shape: 'round' | 'rect', w: number, h: number, t: number): [number, number] {
  const c = Math.cos(t), s = Math.sin(t);
  if (shape === 'round') return [(w / 2) * c, (w / 2) * s];
  const k = 1 / Math.max(Math.abs(c) / (w / 2), Math.abs(s) / (h / 2));
  return [k * c, k * s];
}

/**
 * Maillage d'une gaine : ronde = tube à rotules ; rectangulaire = caissons par tronçon, prolongés
 * d'une demi-section aux sommets intérieurs pour fermer les coudes.
 */
export function ductMesh(points: Vec3[], shape: 'round' | 'rect', w: number, h: number): { positions: Float64Array; indices: Uint32Array } {
  if (shape === 'round') return tubeMesh(points, w / 2, 20);
  const pos: number[] = [];
  const idx: number[] = [];
  const ext = Math.max(w, h) / 2;
  for (let s = 1; s < points.length; s++) {
    const a0 = points[s - 1]!, b0 = points[s]!;
    const d = { x: b0.x - a0.x, y: b0.y - a0.y, z: b0.z - a0.z };
    const L = Math.hypot(d.x, d.y, d.z);
    if (L < 1e-9) continue;
    const B = segBasis(d);
    const ea = s > 1 ? ext : 0, eb = s < points.length - 1 ? ext : 0;
    const a = { x: a0.x - B.z.x * ea, y: a0.y - B.z.y * ea, z: a0.z - B.z.z * ea };
    const b = { x: b0.x + B.z.x * eb, y: b0.y + B.z.y * eb, z: b0.z + B.z.z * eb };
    const base = pos.length / 3;
    for (const c of [a, b])
      for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const x = (i * w) / 2, y = (j * h) / 2;
        pos.push(c.x + B.u.x * x + B.w.x * y, c.y + B.u.y * x + B.w.y * y, c.z + B.u.z * x + B.w.z * y);
      }
    const q = (p0: number, p1: number, p2: number, p3: number) => idx.push(base + p0, base + p1, base + p2, base + p0, base + p2, base + p3);
    q(0, 3, 2, 1);
    q(4, 5, 6, 7);
    q(0, 1, 5, 4);
    q(1, 2, 6, 5);
    q(2, 3, 7, 6);
    q(3, 0, 4, 7);
  }
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) };
}

/** Réduction ou transition : tronc de la section A (en `at`) à la section B, longueur L le long de `dir`. */
export function transitionMesh(at: Vec3, dir: Vec3, A: { shape: 'round' | 'rect'; w: number; h: number }, Bs: { shape: 'round' | 'rect'; w: number; h: number }, L: number, n = 24): { positions: Float64Array; indices: Uint32Array } {
  const B = segBasis(dir);
  const pos: number[] = [];
  const idx: number[] = [];
  const ring = (c: Vec3, s: typeof A) => {
    for (let i = 0; i < n; i++) {
      const [x, y] = sectionPoint(s.shape, s.w, s.h, (2 * Math.PI * i) / n + Math.PI / n);
      pos.push(c.x + B.u.x * x + B.w.x * y, c.y + B.u.y * x + B.w.y * y, c.z + B.u.z * x + B.w.z * y);
    }
  };
  ring(at, A);
  ring({ x: at.x + B.z.x * L, y: at.y + B.z.y * L, z: at.z + B.z.z * L }, Bs);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    idx.push(i, j, n + j, i, n + j, n + i);
  }
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) };
}

async function release(app: AppHost, ids: string[]): Promise<void> {
  if (ids.length) await app.kernel.call({ op: 'release', shapeIds: ids }).catch(() => undefined);
}

async function buildModel(ctx: CommandContext, app: AppHost): Promise<{ walls: number; pipes: number; ducts: number; trays: number; failed: number }> {
  const o = mepObjects(app);
  const ops = attachOpenings(o.walls, o.openings);
  const lay = layer(app, LAYERS.model);
  const made: { r: SolidResult; name: string; patch: Partial<NewEntity> }[] = [];
  let failed = 0;
  const task = app.beginTask('Maquette 3D…');
  try {
    let i = 0;
    const total = o.walls.length + o.pipes.length + o.ducts.length + o.trays.length;
    for (const w of o.walls) {
      task.progress(i++ / total);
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
      task.progress(i++ / total);
      try {
        const m = tubeMesh(p.points, fromMm(app, p.info.de / 2));
        const r = await app.solid(ctx, { op: 'meshBody', positions: m.positions, indices: m.indices, closed: false });
        made.push({ r, name: `Tuyau ${p.info.network} Ø${p.info.de}`, patch: { layer: lay, color: NETWORKS[p.info.network].color, mep: { kind: 'model3d', source: p.handle } } as Partial<NewEntity> });
      } catch (err) {
        failed++;
        ctx.print(`Tuyau ignoré : ${(err as Error).message}`);
      }
    }
    for (const d of o.ducts) {
      task.progress(i++ / total);
      try {
        const m = ductMesh(d.points, d.info.shape, fromMm(app, d.info.w), fromMm(app, d.info.h));
        const r = await app.solid(ctx, { op: 'meshBody', positions: m.positions, indices: m.indices, closed: d.info.shape === 'rect' && d.points.length === 2 });
        made.push({ r, name: `Gaine ${d.info.network} ${sectionLabel(d.info)}`, patch: { layer: lay, color: DUCT_NETWORKS[d.info.network].color, mep: { kind: 'model3d', source: d.handle } } as Partial<NewEntity> });
      } catch (err) {
        failed++;
        ctx.print(`Gaine ignorée : ${(err as Error).message}`);
      }
    }
    // réductions et transitions entre gaines raccordées bout à bout
    for (const f of detectDuctFittings(o.ducts, Math.max(fromMm(app, 5), 1e-6))) {
      if (f.type !== 'reduction' && f.type !== 'transition') continue;
      const big = f.sections[0]!, small = f.sections[f.sections.length - 1]!;
      const target = f.ducts.map((h) => o.ducts.find((d) => d.handle === h)!).find((d) => d && d.info.w === small.w && d.info.h === small.h && d.info.shape === small.shape);
      if (!target) continue;
      const near = Math.hypot(target.points[0]!.x - f.at.x, target.points[0]!.y - f.at.y, target.points[0]!.z - f.at.z) < Math.hypot(target.points[target.points.length - 1]!.x - f.at.x, target.points[target.points.length - 1]!.y - f.at.y, target.points[target.points.length - 1]!.z - f.at.z);
      const p0 = near ? target.points[0]! : target.points[target.points.length - 1]!;
      const p1 = near ? target.points[1]! : target.points[target.points.length - 2]!;
      const dir = { x: p1.x - p0.x, y: p1.y - p0.y, z: p1.z - p0.z };
      const L = fromMm(app, Math.max(100, 1.5 * Math.abs(Math.max(big.w, big.h) - Math.max(small.w, small.h))));
      try {
        const m = transitionMesh(f.at, dir, { shape: big.shape, w: fromMm(app, big.w), h: fromMm(app, big.h) }, { shape: small.shape, w: fromMm(app, small.w), h: fromMm(app, small.h) }, L);
        const r = await app.solid(ctx, { op: 'meshBody', positions: m.positions, indices: m.indices, closed: false });
        made.push({ r, name: `${f.type === 'transition' ? 'Transition' : 'Réduction'} ${sectionLabel(big)}/${sectionLabel(small)}`, patch: { layer: lay, color: DUCT_NETWORKS[f.network].color, mep: { kind: 'model3d', source: target.handle } } as Partial<NewEntity> });
      } catch {
        failed++;
      }
    }
    const runs = trayRuns(app, o.trays);
    const mm = fromMm(app, 1);
    const trayBody = async (st: Station[], fam: TrayFamily | undefined, w: number, h: number) => {
      if (fam === 'fil') {
        const m = wireTrayMesh(st, w, h, fromMm(app, trayGauge('fil', w / mm)), mm);
        return app.solid(ctx, { op: 'meshBody', positions: m.positions, indices: m.indices, closed: false });
      }
      const m = sheetTrayMesh(st, w, h, fromMm(app, fam === 'dalle' ? 1 : 1.5));
      return app.solid(ctx, { op: 'meshBody', positions: m.positions, indices: m.indices, closed: true });
    };
    for (const t of runs) {
      task.progress(i++ / total);
      try {
        // angles vifs des anciens chemins : petit arrondi pour un balayage propre
        const r0 = Math.max(t.axis.rInt, t.info.radius ?? 0, fromMm(app, 2));
        const o = trayOutline(t.axis.corners, t.axis.width, r0);
        const ax = trayAxis(o.points, o.bulges) ?? t.axis;
        const r = await trayBody(planStations(ax.path), t.family, t.axis.width, t.height);
        made.push({ r, name: trayLabel(t.family, t.wMm, t.hMm), patch: { layer: lay, color: t.family === 'fil' ? '#d9dde3' : '#c9ced6', mep: { kind: 'model3d', source: t.e.handle } } as Partial<NewEntity> });
      } catch (err) {
        failed++;
        ctx.print(`Chemin de câbles ignoré : ${(err as Error).message}`);
      }
    }
    // changements de niveau : pièce verticale entre les deux chemins
    for (const f of detectTrayFittings(runs, Math.max(fromMm(app, 5), 1e-6))) {
      if (f.type !== 'niveau') continue;
      const a = runs.find((r) => r.handle === f.handles[0]);
      if (!a) continue;
      const pts = a.axis.path.points;
      const atEnd = Math.hypot(pts[pts.length - 1]!.x - f.at.x, pts[pts.length - 1]!.y - f.at.y) < Math.hypot(pts[0]!.x - f.at.x, pts[0]!.y - f.at.y);
      const st = planStations(a.axis.path);
      const s0 = atEnd ? st[st.length - 1]! : st[0]!;
      const d = atEnd ? { x: s0.t.x, y: s0.t.y } : { x: -s0.t.x, y: -s0.t.y };
      try {
        const r = await trayBody(riserStations(f.at, d, f.at.z + (f.dz ?? 0), a.height), a.family, a.axis.width, a.height);
        made.push({ r, name: trayFittingLabel(f), patch: { layer: lay, color: a.family === 'fil' ? '#d9dde3' : '#c9ced6', mep: { kind: 'model3d', source: a.e.handle } } as Partial<NewEntity> });
      } catch {
        failed++;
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
  return { walls: o.walls.length, pipes: o.pipes.length, ducts: o.ducts.length, trays: o.trays.length, failed };
}

const model3d = mepCmd('MEPMODEL3D', 'MAQUETTE3D', ['MAQUETTE', 'MODELE3DMETIER'], 'Volumes 3D des murs (ouvertures soustraites), des tuyaux, des gaines (coudes, réductions et transitions compris) et des chemins de câbles, sur le calque Métier-3D ; relancer la commande les régénère', async (ctx, app) => {
  const s = await buildModel(ctx, app);
  if (!s.walls && !s.pipes && !s.ducts && !s.trays) throw new Error('Aucun mur, tuyau, gaine ni chemin de câbles dans le dessin.');
  ctx.print(`Maquette 3D : ${s.walls} mur(s), ${s.pipes} tuyau(x), ${s.ducts} gaine(s), ${s.trays} chemin(s) de câbles${s.failed ? `, ${s.failed} en échec` : ''}. Passez en espace 3D pour la voir.`);
});

export const mepModelCommands = [model3d];
