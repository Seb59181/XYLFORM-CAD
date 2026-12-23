/**
 * Pièces 3D des bibliothèques, côté noyau : enregistrer des solides du dessin dans un symbole
 * (forme exacte ramenée au point de base) et les reposer en solides indépendants, repérés par
 * leur symbole d'origine (nomenclature, remplacement, sélection des copies).
 */
import type { CommandContext, Vec3 } from '../core/commands';
import { featureId, placeHistory, placePrimitive, type Entity, type NewEntity } from '../core/document/Document';
import type { BiblioSolid } from '../core/biblio/library';
import { fromBase64, solidEdges, edgesBox, toBase64 } from '../core/biblio/solids';
import { IDENTITY, multiply, scaling, translation } from '../core/math/affine';
import type { Affine, SolidResult } from '../kernel/protocol';
import type { AppHost } from './AppHost';
import { finalize } from '../io/meshImport';
import { meshDisplay, saveMeshBody } from '../kernel/MeshBodies';

export type Solid3D = Extract<Entity, { type: '3DSOLID' }>;

const isIdentity = (m: Affine) => m.every((v, i) => Math.abs(v - IDENTITY[i]!) < 1e-12);

/**
 * Solides du dessin → pièces de symbole : ramenés au point de base `base`, puis mis à l'échelle
 * `k` (unités du dessin → unités de la bibliothèque). Le dessin n'est pas modifié.
 */
export async function captureSolids(app: AppHost, ctx: CommandContext | undefined, solids: Pick<Solid3D, 'shapeId' | 'display' | 'name' | 'layer' | 'color' | 'material' | 'history' | 'primitive' | 'threadsReal'>[], base: Vec3, k = 1): Promise<BiblioSolid[]> {
  if (!solids.length) return [];
  await app.ensureKernel(ctx);
  const o = { x: 0, y: 0, z: 0 };
  const m = multiply(scaling(o, k), translation({ x: -base.x, y: -base.y, z: -base.z }));
  const out: BiblioSolid[] = [];
  for (const s of solids) {
    let id = s.shapeId;
    let temp: string | null = null;
    if (!isIdentity(m)) {
      const r = await app.kernel.solid({ op: 'transform', shapeId: s.shapeId, matrix: m, lazy: true });
      id = temp = r.shapeId;
    }
    try {
      const data = await app.kernel.call<Uint8Array>({ op: 'saveBrep', shapeId: id });
      const edges = solidEdges(s.display, m);
      out.push({
        name: s.name || 'Pièce',
        data: toBase64(data),
        layer: s.layer || '0',
        ...(s.color ? { color: s.color } : {}),
        ...(s.material ? { material: s.material } : {}),
        ...(s.history ? { history: placeHistory(s.history, m) } : {}),
        ...(s.primitive && placePrimitive(s.primitive, m) ? { primitive: placePrimitive(s.primitive, m) } : {}),
        ...(s.threadsReal ? { threadsReal: true } : {}),
        edges,
        bbox: edgesBox(edges),
      });
    } finally {
      if (temp) void app.kernel.call({ op: 'release', shapeIds: [temp] }).catch(() => undefined);
    }
  }
  return out;
}

/**
 * Formes des pièces lues une fois par pose (plusieurs copies : chacune est un déplacement de la
 * même forme). `release` libère ces formes de travail à la fin de la commande.
 */
export class SolidLoader {
  private loaded = new Map<BiblioSolid, string>();
  constructor(private app: AppHost, private ctx?: CommandContext) {}

  private async shape(s: BiblioSolid): Promise<string> {
    const hit = this.loaded.get(s);
    if (hit) return hit;
    await this.app.ensureKernel(this.ctx);
    const r = await this.app.kernel.call<SolidResult>({ op: 'loadBrep', data: fromBase64(s.data), display: false });
    this.loaded.set(s, r.shapeId);
    return r.shapeId;
  }

  /**
   * Solides d'une pose, prêts à ajouter au dessin (dans une transaction de l'appelant).
   * `layer` : calque de pose, sinon celui de la pièce.
   */
  async place(solids: BiblioSolid[], m: Affine, tag: { lib: string; family: string; block: string; counted: boolean }, layer?: (s: BiblioSolid) => string): Promise<NewEntity[]> {
    const copy = featureId();
    const out: NewEntity[] = [];
    for (const s of solids) {
      const r = await this.app.kernel.solid({ op: 'transform', shapeId: await this.shape(s), matrix: m });
      const primitive = placePrimitive(s.primitive, m);
      out.push({
        type: '3DSOLID',
        name: s.name,
        shapeId: r.shapeId,
        display: r.display,
        layer: layer ? layer(s) : s.layer,
        ...(s.color ? { color: s.color } : {}),
        ...(s.material ? { material: s.material } : {}),
        ...(s.history ? { history: placeHistory(s.history, m) } : {}),
        ...(primitive ? { primitive } : {}),
        ...(s.threadsReal ? { threadsReal: true } : {}),
        biblio: { ...tag, copy, matrix: m },
      } as NewEntity);
    }
    return out;
  }

  release(): void {
    const ids = [...this.loaded.values()];
    this.loaded.clear();
    if (ids.length) void this.app.kernel.call({ op: 'release', shapeIds: ids }).catch(() => undefined);
  }
}

/**
 * Volumes d'un bloc de DWG (maillages relus dans le fichier) → pièces 3D, sans le noyau : corps
 * maillés (comme un STL importé), soudés et réorientés. Un volume illisible est laissé de côté.
 */
export function volumesToSolids(volumes: NewEntity[], layer: string): BiblioSolid[] {
  const out: BiblioSolid[] = [];
  for (const e of volumes) {
    if (e.type !== '3DSOLID' || !e.display.indices.length) continue;
    try {
      const m = finalize(e.name, { positions: Float64Array.from(e.display.positions), indices: e.display.indices }, 1);
      const body = { mesh: m.mesh, closed: m.closed };
      const edges = solidEdges(meshDisplay(body), IDENTITY, 1200);
      out.push({ name: e.name, data: toBase64(saveMeshBody(body)), layer: !e.layer || e.layer === '0' ? layer : e.layer, ...(e.color ? { color: e.color } : {}), edges, bbox: edgesBox(edges) });
    } catch {
      /* volume sans triangle valide */
    }
  }
  return out;
}
