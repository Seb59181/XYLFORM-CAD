/**
 * Format natif `.xcad` (anciennement `.sebcad`, toujours lu) : archive ZIP contenant `document.json` (entités, calques, contraintes,
 * paramètres, variables) et un fichier B-rep binaire OpenCascade par solide (`solids/<handle>.brep`).
 * Une copie du maillage d'affichage de chaque solide (`meshes/<handle>.bin`, Xylform CAD ≥ 1.8)
 * évite de remailler à l'ouverture ; absente ou abîmée, le solide est remaillé.
 * Les fonds de plan sont embarqués (`underlays/<id>.json` ou image) : le dessin reste lisible
 * même si le fichier source a été déplacé.
 */
import type { NamedUcs, UcsFrame } from '../core/ucs';
import type { PlotStyle } from '../core/plotStyles';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import type { Entity, NewEntity, DimStyleDef, DrawingSheet, PageSetup, PrintLayout, Joint, NamedGroup, NamedView, LayerDef, SectionPlaneDef, UnderlayDef } from '../core/document/Document';
import type { CategoryDef } from '../core/components';
import type { Constraint } from '../core/constraints/types';
import type { AppHost } from '../app/AppHost';
import type { DisplayMesh, SolidResult } from '../kernel/protocol';
import { hasRealThread } from '../app/history';
import { transformEntity, underlayMatrix } from '../core/entities/geometry';
import { multiply, type Affine } from '../core/math/affine';
import { decodeDisplay, encodeDisplay, hasMesh } from './meshCache';
import { sanitizeEnv, sanitizeLight, type LightDef, type RenderEnvironment, type TextureDef } from '../core/render';

interface ProjectJson {
  format: 'xcad' | 'sebcad' | 'novacad';
  version: 1;
  /** Filetages réels en aperçu cosmétique possible (SebCad ≥ 1.10, Xylform CAD). */
  threadPreview?: boolean;
  fileName: string;
  /** `mesh` (Xylform CAD ≥ 1.8) : copie du maillage d'affichage, `meshes/<handle>.bin`. */
  entities: (Entity | StoredSolid)[];
  layers: LayerDef[];
  currentLayer: string;
  constraints: Constraint[];
  layerStates: Record<string, LayerDef[]>;
  parameters: Record<string, string>;
  /** Propriétés du dessin / valeurs des champs (Xylform CAD ≥ 1.10). */
  props?: Record<string, string>;
  /** Catégories personnalisées des composants (Xylform CAD ≥ 1.37). */
  categories?: CategoryDef[];
  /** Groupes nommés (Xylform CAD ≥ 1.10). */
  groups?: NamedGroup[];
  sysvars: Record<string, unknown>;
  underlays?: StoredUnderlay[];
  joints?: Joint[];
  sheets?: DrawingSheet[];
  /** Présentations (Xylform CAD ≥ 1.9.1). */
  layouts?: PrintLayout[];
  /** Mises en page nommées (Xylform CAD ≥ 1.16). */
  pageSetups?: PageSetup[];
  namedViews?: NamedView[];
  /** SCU nommés et SCU courant (Xylform CAD ≥ 1.10). */
  namedUcs?: NamedUcs[];
  ucs?: UcsFrame | null;
  /** Styles de tracé (Xylform CAD ≥ 1.10). */
  plotStyles?: Record<string, PlotStyle>;
  sectionPlanes?: SectionPlaneDef[];
  activeSection?: string | null;
  dimStyles?: Record<string, DimStyleDef>;
  currentDimStyle?: string;
  /** Rendu réaliste (Xylform CAD ≥ 1.4) : lumières, ambiance, textures (`textures/<id>.<ext>`). */
  lights?: LightDef[];
  renderEnv?: RenderEnvironment;
  textures?: (Omit<TextureDef, 'data'> & { content: string })[];
}

type StoredSolid = Omit<Extract<Entity, { type: '3DSOLID' }>, 'display' | 'shapeId'> & { brep: string; mesh?: string };

/** Solides envoyés au noyau par paquets : peu d'allers-retours, progression régulière. */
const LOAD_BATCH = 24;

/** Avancement de l'ouverture : `done` sur `total` solides chargés. */
export type LoadProgress = (done: number, total: number) => void;

type StoredUnderlay = Omit<UnderlayDef, 'entities' | 'layers' | 'image'> & {
  /** Contenu vectoriel (entités + calques) ou image. */
  content?: string;
  image?: Omit<NonNullable<UnderlayDef['image']>, 'data'>;
};

const IMAGE_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/vnd.radiance': 'hdr', 'image/x-exr': 'exr' };

/** `doc` : dessin à écrire (par défaut le dessin actif ; la sauvegarde automatique écrit aussi les autres onglets). */
export async function saveProject(app: AppHost, doc: AppHost['doc'] = app.doc): Promise<Uint8Array> {
  const files: Zippable = {};
  const entities: ProjectJson['entities'] = [];
  for (const e of doc.all()) {
    if (e.type === '3DSOLID') {
      await app.ensureKernel();
      // copie de secours déjà prête (tâche de fond), sinon demandée au noyau
      const data = app.brepCache?.get(e.shapeId) ?? (await app.kernel.call<Uint8Array>({ op: 'saveBrep', shapeId: e.shapeId }));
      const path = `solids/${e.handle}.brep`;
      files[path] = data;
      const { display, shapeId: _s, ...rest } = e;
      // maillage d'affichage : ouverture rapide (compression légère, ce sont des nombres)
      let mesh: string | undefined;
      if (hasMesh(display)) {
        mesh = `meshes/${e.handle}.bin`;
        files[mesh] = [encodeDisplay(display), { level: 1 }];
      }
      entities.push({ ...rest, brep: path, ...(mesh ? { mesh } : {}) });
    } else entities.push(e);
  }
  const json: ProjectJson = {
    format: 'xcad',
    version: 1,
    threadPreview: true,
    fileName: doc.fileName,
    entities,
    layers: doc.layers,
    currentLayer: doc.currentLayer,
    constraints: doc.constraints,
    layerStates: doc.layerStates,
    parameters: doc.parameters,
    ...(Object.keys(doc.props).length ? { props: doc.props } : {}),
    ...(doc.categories.length ? { categories: doc.categories } : {}),
    ...(doc.groups.length ? { groups: doc.groups.map((g) => ({ ...g, handles: g.handles.filter((h) => !!doc.get(h)) })).filter((g) => g.handles.length) } : {}),
    sysvars: { ...doc.sysvars },
    ...(doc.joints.length ? { joints: doc.joints } : {}),
    ...(doc.sheets.length ? { sheets: doc.sheets } : {}),
    ...(doc.layouts.length ? { layouts: doc.layouts } : {}),
    ...(doc.pageSetups.length ? { pageSetups: doc.pageSetups } : {}),
    ...(doc.namedViews.length ? { namedViews: doc.namedViews } : {}),
    ...(doc.namedUcs.length ? { namedUcs: doc.namedUcs } : {}),
    ...(doc.ucs ? { ucs: doc.ucs } : {}),
    ...(Object.keys(doc.plotStyles).length ? { plotStyles: doc.plotStyles } : {}),
    ...(doc.sectionPlanes.length ? { sectionPlanes: doc.sectionPlanes, activeSection: doc.activeSection } : {}),
    dimStyles: doc.dimStyles,
    currentDimStyle: doc.currentDimStyle,
    ...(doc.lights.length ? { lights: doc.lights } : {}),
    renderEnv: doc.renderEnv,
  };
  const textures = Object.values(doc.usedTextures());
  if (textures.length) {
    json.textures = textures.map(({ data, ...meta }) => {
      const content = `textures/${meta.id}.${IMAGE_EXT[meta.mime] ?? 'bin'}`;
      files[content] = [data, { level: 0 }];
      return { ...meta, content };
    });
  }
  const underlays = Object.values(doc.underlays);
  if (underlays.length) {
    json.underlays = underlays.map((u) => {
      const { entities: ents, layers, image, ...meta } = u;
      const out: StoredUnderlay = { ...meta };
      if (image) {
        const { data, ...rest } = image;
        out.content = `underlays/${u.id}.${IMAGE_EXT[image.mime] ?? 'bin'}`;
        out.image = rest;
        files[out.content] = [data, { level: 0 }]; // déjà compressée
      } else if (ents) {
        out.content = `underlays/${u.id}.json`;
        files[out.content] = strToU8(JSON.stringify({ entities: ents, layers: layers ?? [] }));
      }
      return out;
    });
  }
  files['document.json'] = strToU8(JSON.stringify(json));
  return zipSync(files, { level: 6 });
}

export async function loadProject(app: AppHost, data: Uint8Array, fileName: string, log: (m: string) => void = () => undefined, progress?: LoadProgress): Promise<void> {
  const files = unzipSync(data);
  const raw = files['document.json'];
  if (!raw) throw new Error('Fichier de dessin invalide (document.json absent).');
  const json = JSON.parse(strFromU8(raw)) as ProjectJson;
  if (!['xcad', 'sebcad', 'novacad'].includes(json.format)) throw new Error('Ce fichier n’est pas un dessin Xylform CAD.');
  const solids = json.entities.filter((e): e is StoredSolid => 'brep' in e);
  const loaded = new Map<string, Entity>();
  if (solids.length) {
    log(`Chargement de ${solids.length} solide(s)…`);
    progress?.(0, solids.length);
    await app.ensureKernel();
    const present: { e: StoredSolid; bin: Uint8Array; display: DisplayMesh | null }[] = [];
    for (const e of solids) {
      const bin = files[e.brep];
      if (!bin) {
        log(`Solide ${e.handle} : données B-rep absentes, ignoré.`);
        continue;
      }
      const cached = e.mesh && files[e.mesh] ? decodeDisplay(files[e.mesh]!) : null;
      present.push({ e, bin, display: cached });
    }
    const accept = (p: (typeof present)[number], r: SolidResult) => {
      app.brepCache?.set(r.shapeId, p.bin);
      const { brep: _b, mesh: _m, ...rest } = p.e;
      // dessins antérieurs à la 1.10 : les filetages réels étaient toujours construits exacts
      const old = !json.threadPreview && hasRealThread(rest.history) ? { threadsReal: true } : {};
      const display = p.display && !r.display.positions.length ? p.display : (r.display as DisplayMesh);
      loaded.set(p.e.handle, { ...rest, ...old, type: '3DSOLID', shapeId: r.shapeId, display } as Entity);
    };
    let done = solids.length - present.length;
    for (let i = 0; i < present.length; i += LOAD_BATCH) {
      const chunk = present.slice(i, i + LOAD_BATCH);
      const items = chunk.map((p) => ({ data: p.bin, display: !p.display }));
      try {
        const rs = await app.kernel.call<SolidResult[]>({ op: 'loadBreps', items });
        chunk.forEach((p, j) => accept(p, rs[j]!));
      } catch {
        // un solide illisible ne doit pas empêcher d'ouvrir les autres
        for (const p of chunk) {
          try {
            accept(p, await app.kernel.call<SolidResult>({ op: 'loadBrep', data: p.bin, display: !p.display }));
          } catch (e) {
            log(`Solide ${p.e.name || p.e.handle} : illisible (${(e as Error).message}), ignoré.`);
          }
        }
      }
      done += chunk.length;
      progress?.(done, solids.length);
    }
  }
  const entities: Entity[] = [];
  for (const e of json.entities) {
    if ('brep' in e) {
      const s = loaded.get(e.handle);
      if (s) entities.push(s);
    } else entities.push(e as Entity);
  }
  const underlays: Record<string, UnderlayDef> = {};
  for (const u of json.underlays ?? []) {
    const { content, image, ...meta } = u;
    const def: UnderlayDef = { ...meta };
    const bin = content ? files[content] : undefined;
    if (image && bin) def.image = { ...image, data: bin };
    else if (bin) Object.assign(def, JSON.parse(strFromU8(bin)) as Pick<UnderlayDef, 'entities' | 'layers'>);
    else {
      log(`Fond de plan « ${u.name} » : contenu absent, à recharger.`);
      def.loaded = false;
    }
    underlays[def.id] = def;
  }
  const textures: Record<string, TextureDef> = {};
  for (const t of json.textures ?? []) {
    const { content, ...meta } = t;
    const bin = files[content];
    if (bin) textures[meta.id] = { ...meta, data: bin };
    else log(`Texture « ${meta.name} » : image absente du fichier.`);
  }
  Object.assign(app.doc.sysvars, json.sysvars ?? {});
  app.doc.load({
    entities,
    layers: json.layers,
    constraints: json.constraints ?? [],
    currentLayer: json.currentLayer,
    fileName,
    layerStates: json.layerStates,
    parameters: json.parameters,
    props: json.props,
    categories: json.categories,
    groups: json.groups,
    underlays,
    joints: json.joints,
    sheets: json.sheets,
    layouts: Array.isArray(json.layouts) ? json.layouts : undefined,
    pageSetups: Array.isArray(json.pageSetups) ? json.pageSetups : undefined,
    namedViews: json.namedViews,
    namedUcs: json.namedUcs,
    ucs: json.ucs,
    plotStyles: json.plotStyles,
    sectionPlanes: json.sectionPlanes,
    activeSection: json.activeSection,
    dimStyles: json.dimStyles,
    currentDimStyle: json.currentDimStyle,
    lights: (json.lights ?? []).map(sanitizeLight),
    textures,
    renderEnv: sanitizeEnv(json.renderEnv),
  });
  app.applyUcs?.();
}

/**
 * Dessin 2D d'un plan .xcad, sans le noyau 3D (fond de plan lié entre plans d'un projet) :
 * objets du dessin, fonds de plan et blocs qu'il contient mis à plat dans ses coordonnées.
 * Les solides et les fonds de plan en image ne sont pas repris.
 */
export function readPlanContent(data: Uint8Array): { entities: NewEntity[]; layers: { name: string; color: string; visible: boolean }[]; units?: number; skipped: number } {
  const files = unzipSync(data);
  const raw = files['document.json'];
  if (!raw) throw new Error('Plan invalide (document.json absent).');
  const json = JSON.parse(strFromU8(raw)) as ProjectJson;
  const defs = new Map<string, { entities?: NewEntity[]; layers?: { name: string; color: string; visible: boolean }[] }>();
  for (const u of json.underlays ?? []) {
    const bin = u.content && !u.image ? files[u.content] : undefined;
    if (bin) defs.set(u.id, JSON.parse(strFromU8(bin)) as { entities?: NewEntity[] });
    else defs.set(u.id, {});
  }
  const out: NewEntity[] = [];
  let skipped = 0;
  const layerNames = new Set<string>();
  const flatten = (list: (NewEntity | Entity)[], m: Affine | null, depth: number) => {
    for (const e of list) {
      if (e.type === '3DSOLID' || 'brep' in e) {
        skipped++;
        continue;
      }
      if (e.type === 'UNDERLAY') {
        const def = defs.get(e.ref);
        if (!def?.entities || depth > 6) {
          skipped++;
          continue;
        }
        const inner = underlayMatrix(e);
        flatten(def.entities, m ? multiply(m, inner) : inner, depth + 1);
        continue;
      }
      const { handle: _h, ...rest } = e as Entity;
      const placed = (m ? { ...rest, ...transformEntity({ ...rest, handle: '' } as Entity, m) } : rest) as NewEntity & { handle?: string };
      delete placed.handle;
      if (placed.layer) layerNames.add(placed.layer);
      out.push(placed as NewEntity);
    }
  };
  flatten(json.entities as (Entity | StoredSolid)[] as Entity[], null, 0);
  const layers = (json.layers ?? []).filter((l) => layerNames.has(l.name)).map((l) => ({ name: l.name, color: l.color, visible: l.visible && !l.frozen }));
  for (const n of layerNames) if (!layers.some((l) => l.name === n)) layers.push({ name: n, color: '#ffffff', visible: true });
  return { entities: out, layers, units: Number(json.sysvars?.INSUNITS) || undefined, skipped };
}
