/**
 * Bibliothèques métier (module métier) : BIBLIO ouvre la palette, BIBLIOIMPORT lit une bibliothèque
 * de blocs DWG/DXF (ou un fichier .xlib) et la garde sur l'ordinateur, BIBLIOEXPORT la partage,
 * BIBLIOPOSER pose le symbole choisi dans la palette : pose libre avec les accrochages aux objets,
 * hauteur Z, Tab = rotation de 90° (pendant la pose, ou sur les symboles sélectionnés).
 * BIBLIORETIRER retire une bibliothèque après confirmation ; chaque suppression (et chaque
 * remplacement) laisse une sauvegarde datée que BIBLIORESTAURER remet en place.
 */
import type { CommandContext, Vec3 } from '../../core/commands';
import type { Entity, NewEntity, UnderlayDef } from '../../core/document/Document';
import { curvePoints } from '../../core/entities/geometry';
import { boundsOf, underlayEntities, unitScale } from '../../core/entities/underlay';
import { transformEntity } from '../../core/entities/geometry';
import { apply, dist, rotationZ, scaleFactor, scaling, translation } from '../../core/math/affine';
import type { Affine } from '../../kernel/protocol';
import { addTab, parseTags, placeLibrary } from '../../core/biblio/tabs';
import { seriesPoints, segmentsOf, wallFit, type Seg } from '../../core/biblio/place';
import { bomCells, buildBom, type BomGroup } from '../../core/biblio/bom';
import { emptyTable, fitColumns, tableToCsv, type TableData } from '../../core/tables';
import { placeTable } from './tables';
import { tradeLabel, TRADES, type Classification, type TradeId } from '../../core/biblio/classify';
import { buildLibrary, symbolCount, symbolFor, type BiblioFamily, type BiblioLibrary, type BiblioSolid, type BiblioSymbol } from '../../core/biblio/library';
import type { DeviceInfo } from '../../core/mep/types';
import { DEVICES } from '../../core/mep/elec';
import { readDxf, readDxfLibrary } from '../../io/dxf';
import { cadText } from '../../io/underlays';
import { baseName, saveFile } from '../../io/fileAccess';
import { addFamilies, backupDate, defaultSettings, findSymbol, mergeTabs, setWallMode, wallMode, backupFileName, deleteLibrary, exportXlib, getBackup, importXlib, libraries, libraryId, loadBackups, loadLibraries, mergeFavorites, PERSO_LIB_ID, PERSO_LIB_NAME, pushRecent, readTabs, restoreBackup, saveLibrary, updateTabs, type BackupReason, type PlacementSettings } from '../biblio';
import type { AppHost } from '../AppHost';
import { blockDefs, defineBlock } from './blocks';
import { captureSolids, SolidLoader, volumesToSolids, type Solid3D } from '../biblioSolids';
import type { SabMesh } from '../../io/dwg3d/sab';
import { has3d, placedEdges, placementMatrix } from '../../core/biblio/solids';
import { cmd, fmt, getNumber, getPoint, getPointOrKeyword, getString, kw, selectObjects } from './helpers';
import { fromMm, updateDeviceLabel, type Insert } from './mepCommon';

const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------
// Demande de pose venue de la palette
// ---------------------------------------------------------------------------

interface PlaceRequest {
  lib: string;
  family: string;
  settings: PlacementSettings;
  /** Calque imposé (sinon celui de l'onglet, sinon celui du symbole dans la bibliothèque). */
  layer?: string;
  /** Onglet d'où vient la pose (son calque de pose s'applique). */
  tab?: string;
  /** Pose unique à ce point (symbole lâché sur le dessin) au lieu de la pose au clic. */
  at?: Vec3;
}

let pending: PlaceRequest | null = null;

/** Pose depuis la palette : la commande en cours est remplacée. */
export function requestPlacement(app: AppHost, req: PlaceRequest): void {
  pending = req;
  app.run('BIBLIOPOSER');
}

/** Pose en cours (rotation par Tab). */
let active: { rotate: () => void } | null = null;

/**
 * Touche Tab : +90° sur le symbole en cours de pose, sinon sur les symboles (copies de blocs)
 * sélectionnés, autour de leur point d'insertion. Vrai si la touche a servi.
 */
export function biblioTab(app: AppHost): boolean {
  if (active) {
    active.rotate();
    return true;
  }
  if (!app.processor.isIdle || !app.selection.size) return false;
  // pièces 3D posées depuis une bibliothèque : chaque pose tourne autour de son point d'insertion
  const poses = solidCopies(app, app.selection.list().filter((h) => !app.doc.layer(app.doc.get(h)?.layer ?? '')?.locked));
  if (poses.size) {
    void (async () => {
      for (const list of poses.values()) await app.transformEntities(list.map((x) => x.handle), rotationZ(copyOrigin(list[0]!.biblio!.matrix), Math.PI / 2), { label: 'Rotation 90°' });
      app.log(`${poses.size} pièce(s) 3D tournée(s) de 90°.`);
    })().catch((err: Error) => app.log(err.message));
  }
  const hs = app.selection.list().filter((h) => {
    const e = app.doc.get(h);
    if (e?.type !== 'UNDERLAY' || app.doc.underlays[e.ref]?.kind !== 'block' || app.doc.layer(e.layer)?.locked) return false;
    // sans le module métier : seulement les symboles venus des bibliothèques
    return !!app.settings.metier || !!familyOfInsert(app, e);
  });
  if (!hs.length) return poses.size > 0;
  // symbole 2D + 3D : ses pièces 3D tournent avec la copie de bloc
  const linked = hs.map((h) => ({ at: (app.doc.get(h) as Insert).position, solids: solidsWithInsert(app, app.doc.get(h) as Insert).filter((x) => !poses.has(x.biblio!.copy)) })).filter((x) => x.solids.length);
  app.doc.transaction('Rotation 90°', () => {
    for (const h of hs) {
      const e = app.doc.get(h) as Insert;
      app.doc.replaceEntity(h, { rotation: normAngle(e.rotation + Math.PI / 2) } as Partial<NewEntity>);
    }
  });
  if (linked.length) void (async () => {
    for (const l of linked) await app.transformEntities(l.solids.map((x) => x.handle), rotationZ(l.at, Math.PI / 2), { label: 'Rotation 90°' });
  })().catch((err: Error) => app.log(err.message));
  app.log(`${hs.length} symbole(s) tourné(s) de 90°.`);
  return true;
}

const normAngle = (a: number) => {
  const t = a % (2 * Math.PI);
  const r = t < 0 ? t + 2 * Math.PI : t;
  return Math.abs(r - 2 * Math.PI) < 1e-9 ? 0 : r;
};

// ---------------------------------------------------------------------------
// Pose
// ---------------------------------------------------------------------------

/** Bloc du dessin pour un symbole : défini à la première pose, sous le nom d'origine. */
function blockFor(app: AppHost, lib: BiblioLibrary, block: string, entities: NewEntity[]): UnderlayDef {
  const found = blockDefs(app).find((d) => d.name.toLowerCase() === block.toLowerCase());
  if (found) return found;
  const used = new Set(entities.map((e) => e.layer ?? '0'));
  for (const name of used) if (name !== '0' && !app.doc.layer(name)) app.doc.addLayer(name, lib.layers.find((l) => l.name === name)?.color ?? '#ffffff');
  return defineBlock(app, block, entities);
}

const ghost = (def: UnderlayDef, position: Vec3, scale: number, rotation: number) =>
  underlayEntities({ type: 'UNDERLAY', handle: '', layer: '', ref: def.id, position, scale, rotation, bounds: def.bounds }, def).flatMap((e) => {
    try {
      return curvePoints(e);
    } catch {
      return [];
    }
  });

/** Contours des objets visibles du dessin, en segments (murs pour « Coller au mur »). */
function wallSegments(app: AppHost): Seg[] {
  const polys: Vec3[][] = [];
  for (const e of app.doc.all()) {
    if (e.type === 'UNDERLAY' || e.type === '3DSOLID' || e.type === 'TEXT' || e.type === 'HATCH' || e.type === 'DIMENSION' || e.type === 'POINT') continue;
    if (!app.doc.isVisible(e)) continue;
    try {
      polys.push(...curvePoints(e));
    } catch {
      /* objet sans tracé */
    }
  }
  return segmentsOf(polys);
}

const placeCmd = cmd('BIBLIOPLACE', 'BIBLIOPOSER', [], 'Pose un symbole de la bibliothèque : celui choisi dans la palette, ou son nom tapé (accrochages aux objets, hauteur Z, Tab = rotation de 90°, Variante, Mur = collé au mur, Série = le long d’une ligne ; Entrée pour terminer) ; les pièces 3D deviennent des solides indépendants', async (ctx, app) => {
  const req = pending;
  pending = null;
  await loadLibraries();
  const lib = req && libraries()?.find((l) => l.id === req.lib);
  const family = lib?.families.find((f) => f.id === req!.family);
  if (req && lib && family) return placeSymbol(ctx, app, req, lib, family);
  const r = await askSymbol(ctx);
  return placeSymbol(ctx, app, { lib: r.lib.id, family: r.family.id, settings: r.settings }, r.lib, r.family);
});

/** Symbole tapé au clavier (nom, nom de bloc ou mots cherchés) ; erreur s'il est introuvable ou ambigu. */
export async function askSymbol(ctx: CommandContext, given?: string | null): Promise<{ lib: BiblioLibrary; family: BiblioFamily; settings: PlacementSettings }> {
  await loadLibraries();
  const name = (given ?? (await getString(ctx, 'Symbole (nom dans la bibliothèque, nom de bloc ou mots cherchés)')))?.trim();
  if (!name) throw new Error('Aucun symbole choisi.');
  const r = findSymbol(name);
  if ('error' in r) throw new Error(r.error);
  const settings = defaultSettings(r.family);
  if (r.symbol) settings.variant = { ...r.symbol.variant };
  return { lib: r.lib, family: r.family, settings };
}

/** Pose d'un symbole trouvé par askSymbol (INSERERSYMBOLE). */
export const placeSymbolCmd = (ctx: CommandContext, app: AppHost, r: { lib: BiblioLibrary; family: BiblioFamily; settings: PlacementSettings }): Promise<void> =>
  placeSymbol(ctx, app, { lib: r.lib.id, family: r.family.id, settings: r.settings }, r.lib, r.family);

/**
 * Pose d'un symbole : au clic (ou point tapé), plusieurs fois, avec les options Rotation, HauteurZ,
 * Échelle, Variante, Mur et Série ; Entrée pour terminer.
 */
async function placeSymbol(ctx: CommandContext, app: AppHost, req: PlaceRequest, lib: BiblioLibrary, family: BiblioFamily): Promise<void> {
  const s: PlacementSettings = { ...req.settings, variant: { ...req.settings.variant } };
  let sym = symbolFor(family, s.variant);
  const unit = unitScale(lib.units, app.sysvars.INSUNITS);
  let solids = sym.solids ?? [];
  // symbole 3D seul : pas de bloc 2D dans le dessin
  const defOf = () => (sym.entities.length || !solids.length ? blockFor(app, lib, sym.block, sym.entities) : null);
  let def = defOf();
  const tabLayer = req.tab ? readTabs().tabs.find((t) => t.id === req.tab)?.layer : undefined;
  const forced = req.layer?.trim() || tabLayer;
  let layerName = forced || sym.layer;
  let rotation = s.rotation * DEG;
  let count = 0;
  let wall = wallMode();
  let segs: Seg[] | null = null;
  const loader = new SolidLoader(app, ctx);
  // distance de capture d'un mur : deux fois la taille du symbole, au moins 30 cm
  const reach = () => {
    const b = def?.bounds;
    let size = b ? Math.max(b.max.x - b.min.x, b.max.y - b.min.y) : 0;
    for (const p of solids) size = Math.max(size, p.bbox.max.x - p.bbox.min.x, p.bbox.max.y - p.bbox.min.y);
    return Math.max(size * s.scale * unit * 2, fromMm(app, 300));
  };
  let fitted = false;
  /** Point et angle de pose : collés au mur le plus proche en mode Mur, sinon tels quels. */
  const fit = (p: Vec3): { at: Vec3; rot: number } => {
    if (wall) {
      segs ??= wallSegments(app);
      const w = wallFit(p, segs, reach());
      fitted = !!w;
      if (w) return { at: w.point, rot: normAngle(w.angle + rotation) };
    }
    fitted = false;
    return { at: p, rot: rotation };
  };
  active = {
    rotate: () => {
      rotation = normAngle(rotation + Math.PI / 2);
      app.emit('prompt');
    },
  };
  const lift = (p: Vec3): Vec3 => ({ ...p, z: p.z + fromMm(app, s.heightMm) });
  const ensureLayer = (name: string) => (app.doc.layer(name) ? name : app.doc.addLayer(name, lib.layers.find((l) => l.name === name)?.color ?? '#ffffff'));
  /** Objets d'une pose : copie du bloc 2D et/ou pièces 3D (calculées par le noyau avant l'ajout). */
  const build = async (at: Vec3, rot: number): Promise<NewEntity[]> => {
    const p = lift(at);
    const out: NewEntity[] = [];
    if (def) {
      // appareil compté par les calculs électriques : seulement avec le module métier
      const mep: DeviceInfo | undefined = family.device && app.settings.metier ? { kind: 'device', device: family.device, circuit: '', power: DEVICES[family.device].power } : undefined;
      out.push({ type: 'UNDERLAY', ref: def.id, position: p, scale: s.scale * unit, rotation: rot, bounds: def.bounds, layer: layerName, ...(mep ? { mep } : {}) } as NewEntity);
    }
    if (solids.length) out.push(...(await loader.place(solids, placementMatrix(p, rot, s.scale * unit), { lib: lib.id, family: family.id, block: sym.block, counted: !def }, (q) => forced || q.layer)));
    return out;
  };
  /** Ajoute des poses au dessin, en une seule étape d'annulation. */
  const commit = (label: string, poses: NewEntity[][]) =>
    app.doc.transaction(label, () => {
      for (const pose of poses) {
        for (const e of pose) {
          const h = app.addEntity({ ...e, layer: ensureLayer(e.layer ?? layerName) } as NewEntity);
          if (e.type === 'UNDERLAY' && e.mep) updateDeviceLabel(app, app.doc.get(h) as Insert);
        }
        count++;
      }
    });
  const put = async (p: Vec3) => {
    const f = fit(p);
    const pose = await build(f.at, f.rot);
    commit(solids.length && !def ? 'Pièce 3D' : 'Symbole', [pose]);
  };
  const preview = (p: Vec3) => {
    const f = fit(p);
    const at = lift(f.at);
    return [...(def ? ghost(def, at, s.scale * unit, f.rot) : []), ...(solids.length ? placedEdges(solids, placementMatrix(at, f.rot, s.scale * unit)) : [])];
  };
  try {
    if (req.at) {
      await put(req.at);
      pushRecent(lib.id, family, { ...s, rotation: rotation / DEG });
      return ctx.print(`${family.name} posé${fitted ? ' (collé au mur)' : wall ? ' (aucun mur assez proche : pose libre)' : ''}.`);
    }
    for (;;) {
      const r = await getPointOrKeyword(ctx, `Point d’insertion de « ${family.name} » (Tab = +90°, Z = ${s.heightMm} mm, mur : ${wall ? 'oui' : 'non'})${count ? ', Entrée pour terminer' : ''}`, {
        noRubberBand: true,
        allowNone: count > 0,
        keywords: [kw('Rotate', 'Rotation', 'R'), kw('Height', 'HauteurZ', 'H'), kw('Scale', 'Échelle', 'E'), ...(family.symbols.length > 1 ? [kw('Variant', 'Variante', 'V')] : []), kw('Wall', 'Mur', 'M'), kw('Series', 'Série', 'S')],
        preview,
      });
      if (r.keyword === 'Variant') {
        ctx.print(`Variantes de « ${family.name} » : ${family.symbols.map((x) => variantText(family, x)).join(' ; ')}`);
        const v = await getString(ctx, 'Variante (valeurs séparées par des virgules, ou nom du bloc)', variantText(family, sym));
        if (!v?.trim()) continue;
        const next = pickVariant(family, v);
        if (!next) throw new Error(`Variante « ${v} » introuvable pour « ${family.name} ».`);
        sym = next;
        s.variant = { ...next.variant };
        solids = sym.solids ?? [];
        def = defOf();
        if (!forced) layerName = sym.layer;
        ctx.print(`Variante : ${variantText(family, sym)}.`);
        continue;
      }
      if (r.keyword === 'Rotate') {
        const v = await getNumber(ctx, wall ? 'Rotation ajoutée à celle du mur (°)' : 'Rotation (°)', { defaultValue: rotation / DEG });
        if (typeof v === 'number') rotation = normAngle(v * DEG);
        continue;
      }
      if (r.keyword === 'Height') {
        const v = await getNumber(ctx, 'Hauteur Z au-dessus du point cliqué (mm)', { defaultValue: s.heightMm, allowZero: true });
        if (typeof v === 'number') s.heightMm = v;
        continue;
      }
      if (r.keyword === 'Scale') {
        const v = await getNumber(ctx, 'Échelle', { defaultValue: s.scale, allowZero: false });
        if (typeof v === 'number' && v > 0) s.scale = v;
        continue;
      }
      if (r.keyword === 'Wall') {
        wall = !wall;
        setWallMode(wall);
        segs = null;
        ctx.print(wall ? 'Coller au mur : le symbole se pose sur la ligne la plus proche, tourné face à elle.' : 'Coller au mur désactivé.');
        continue;
      }
      if (r.keyword === 'Series') {
        await series(ctx, app, { fit, build, commit, rotation: () => rotation, wall: () => wall, name: family.name });
        continue;
      }
      if (!r.point) break;
      await put(r.point);
    }
  } finally {
    active = null;
    loader.release();
  }
  if (count) pushRecent(lib.id, family, { ...s, rotation: rotation / DEG });
  ctx.print(count ? `${count} × ${family.name}${solids.length ? ' (pièces 3D indépendantes, modifiables)' : ''}.` : 'Aucun symbole posé.');
}

/**
 * Poses calculées (implantation automatique) : copies du bloc 2D du symbole, sans saisie, avec
 * l'appareil électrique compté par les calculs. Les volumes 3D du symbole ne sont pas posés.
 * Renvoie les poignées créées (à appeler dans une transaction).
 */
export function placeFamilyAt(app: AppHost, lib: BiblioLibrary, family: BiblioFamily, poses: { at: Vec3; rot: number }[], layer?: string): string[] {
  const sym = symbolFor(family, defaultSettings(family).variant);
  if (!sym.entities.length) return [];
  const def = blockFor(app, lib, sym.block, sym.entities);
  const unit = unitScale(lib.units, app.sysvars.INSUNITS);
  const layerName = layer?.trim() || sym.layer;
  if (!app.doc.layer(layerName)) app.doc.addLayer(layerName, lib.layers.find((l) => l.name === layerName)?.color ?? '#ffffff');
  const out: string[] = [];
  for (const p of poses) {
    const mep: DeviceInfo | undefined = family.device && app.settings.metier ? { kind: 'device', device: family.device, circuit: '', power: DEVICES[family.device].power } : undefined;
    const h = app.addEntity({ type: 'UNDERLAY', ref: def.id, position: p.at, scale: unit, rotation: normAngle(p.rot), bounds: def.bounds, layer: layerName, ...(mep ? { mep } : {}) } as NewEntity);
    out.push(h);
  }
  return out;
}

/** Texte d'une variante : ses valeurs (ou le nom du bloc s'il n'y en a pas). */
export function variantText(family: BiblioFamily, sym: BiblioSymbol): string {
  const vals = family.params.map((p) => sym.variant[p.label]).filter(Boolean);
  return vals.length ? vals.join(', ') : sym.block;
}

/** Variante désignée par ses valeurs (« 230V, HB ») ou par son nom de bloc. */
export function pickVariant(family: BiblioFamily, text: string): BiblioSymbol | null {
  const f = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const t = f(text);
  const byBlock = family.symbols.find((x) => f(x.block) === t);
  if (byBlock) return byBlock;
  const want = t.split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
  const hits = family.symbols.filter((x) => want.every((w) => Object.values(x.variant).some((v) => f(v) === w)));
  if (hits.length) return hits[0]!;
  const loose = family.symbols.filter((x) => want.every((w) => Object.values(x.variant).some((v) => f(v).includes(w))));
  return loose[0] ?? null;
}

/** Pose en série de deux points : par nombre ou par pas, orientés le long de la ligne ou collés au mur. */
async function series(
  ctx: CommandContext,
  app: AppHost,
  p: { fit: (q: Vec3) => { at: Vec3; rot: number }; build: (at: Vec3, rot: number) => Promise<NewEntity[]>; commit: (label: string, poses: NewEntity[][]) => void; rotation: () => number; wall: () => boolean; name: string },
): Promise<void> {
  const a = await getPoint(ctx, 'Série : premier point');
  const b = await getPoint(ctx, 'Série : dernier point', { basePoint: a });
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  const v = await app.ui.form({
    title: `Pose en série — ${p.name}`,
    intro: `Longueur ${fmt(L)}. ${p.wall() ? 'Chaque symbole est collé au mur le plus proche.' : ''}`,
    fields: [
      { key: 'mode', label: 'Répartition', type: 'select', value: 'count', options: [{ value: 'count', label: 'Nombre de symboles (extrémités comprises)' }, { value: 'pitch', label: 'Pas entre symboles (depuis le premier point)' }] },
      { key: 'count', label: 'Nombre', type: 'number', value: 3, min: 1, step: 1 },
      { key: 'pitch', label: 'Pas', type: 'number', value: Math.max(1, Math.round(L / 4)), min: 0 },
      { key: 'orient', label: 'Orientés le long de la ligne', type: 'checkbox', value: !p.wall() },
    ],
    ok: 'Poser',
  });
  if (!v) return;
  const pts = seriesPoints(a, b, v.mode === 'pitch' ? { pitch: Number(v.pitch) } : { count: Number(v.count) });
  const along = Math.atan2(b.y - a.y, b.x - a.x);
  const poses: NewEntity[][] = [];
  for (const q of pts) {
    const f = p.fit(q);
    poses.push(await p.build(f.at, p.wall() || v.orient !== true ? f.rot : normAngle(along + p.rotation())));
  }
  p.commit('Pose en série', poses);
  ctx.print(`${pts.length} × ${p.name} en série (un seul Ctrl+Z pour les retirer).`);
}

// ---------------------------------------------------------------------------
// Palette, import, export
// ---------------------------------------------------------------------------

const biblio = cmd('LIBRARY', 'BIBLIO', ['BIBLIOTHEQUES', 'PALETTEBIBLIO'], 'Palette Bibliothèques : vos symboles rangés dans vos onglets (électricité, CVC, symboles à vous…), variantes, favoris, récents, glisser-déposer sur le dessin', async (_ctx, app) => {
  if (app.settings.panel !== 'biblio') app.showPanel('biblio');
});

const ext = (name: string) => name.toLowerCase().split('.').pop() ?? '';

/** Lit un fichier de bibliothèque (DWG, DXF ou .xlib) et la garde sur l'ordinateur. */
export async function importLibraryFile(ctx: CommandContext, app: AppHost, file: File): Promise<BiblioLibrary | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = ext(file.name);
  if (kind === 'xlib') {
    const { libraries: libs, favorites, tabs, placed } = await importXlib(bytes);
    for (const lib of libs) {
      const bak = await saveLibrary(lib);
      ctx.print(`Bibliothèque « ${lib.name} » ${bak ? 'mise à jour (ancienne version sauvegardée)' : 'ajoutée'} : ${lib.families.length} familles, ${symbolCount(lib)} symboles.`);
    }
    const n = mergeFavorites(favorites);
    if (n) ctx.print(`${n} favori(s) ajouté(s).`);
    const t = mergeTabs(tabs, placed);
    if (t) ctx.print(`${t} onglet(s) ajouté(s) à la palette.`);
    return libs[0] ?? null;
  }
  if (kind !== 'dwg' && kind !== 'dxf') {
    ctx.print('Choisissez un fichier DWG, DXF ou .xlib.');
    return null;
  }
  const busy = app.beginTask(`Lecture de ${file.name}…`);
  let read: ReturnType<typeof readDxfLibrary>;
  try {
    const text = await cadText(bytes, kind, (m) => busy.progress(null, m));
    busy.progress(null, 'Lecture des blocs…');
    await new Promise((r) => setTimeout(r, 0));
    // DWG 2013+ : volumes 3D des blocs relus dans le magasin de données du fichier
    let solids: Map<string, SabMesh> | undefined;
    if (kind === 'dwg') {
      busy.progress(null, 'Lecture des volumes 3D…');
      await new Promise((r) => setTimeout(r, 0));
      try {
        const { readDwgSolids } = await import('../../io/dwg3d/dwgSolids');
        solids = readDwgSolids(bytes)?.meshes;
      } catch (e) {
        ctx.print(`Volumes 3D du DWG non lus : ${(e as Error).message}`);
      }
    }
    read = readDxfLibrary(text, solids?.size ? solids : undefined);
    busy('ok', `${read.blocks.length} blocs lus${solids?.size ? `, ${solids.size} volumes 3D` : ''}`);
  } catch (err) {
    busy('error');
    throw err;
  }
  const input = { blocks: read.blocks.map((b) => ({ name: b.name, entities: b.entities, layer: b.layer, uses: b.uses })), layers: read.layers.map((l) => ({ name: l.name, color: l.color })), units: read.insunits };
  const base = file.name.replace(/\.[^.]+$/, '').replace(/^_+/, '').replace(/_/g, ' ').trim();
  const first = buildLibrary(input, { id: libraryId(base), name: base, source: file.name });
  if (!first.library.families.length) {
    ctx.print('Aucun symbole trouvé : la bibliothèque doit contenir des blocs posés dans l’espace objet.');
    return null;
  }
  // vérification : métier proposé pour chaque groupe trouvé (garder, changer, ignorer)
  const counts = new Map<TradeId, number>();
  for (const f of first.library.families) counts.set(f.trade, (counts.get(f.trade) ?? 0) + f.symbols.length);
  const options = [...TRADES.map((t) => ({ value: t.id, label: t.label })), { value: 'skip', label: 'Ne pas importer' }];
  const v = await app.ui.form({
    title: 'Importer une bibliothèque',
    intro: `${first.report.kept} symboles retenus sur ${first.report.read} blocs posés (${first.report.merged} copies d’export fusionnées, ${first.report.ignored.length} écartés : débris, exemples, blocs vides). ${first.report.volumes ? `${first.report.volumes} ont des volumes 3D : ils se poseront aussi en 3D (solides indépendants). ` : ''}Les symboles restent identiques à ceux du fichier.`,
    fields: [
      { key: 'name', label: 'Nom de la bibliothèque', type: 'text', value: base },
      ...[...counts].map(([t, n]) => ({ key: `t_${t}`, label: `${tradeLabel(t)} (${n} symboles)`, type: 'select' as const, value: t, options })),
      { key: 'tab', label: 'Ranger dans', type: 'select' as const, value: 'auto', options: tabTargets(base) },
    ],
    ok: 'Importer',
  });
  if (!v) return null;
  const name = String(v.name ?? '').trim() || base;
  const remap = (cls: Classification): Classification | null => {
    const to = String(v[`t_${cls.trade}`] ?? cls.trade);
    return to === 'skip' ? null : { ...cls, trade: to as TradeId };
  };
  const conv = app.beginTask(first.report.volumes ? 'Conversion des volumes 3D…' : 'Classement des symboles…');
  let built: ReturnType<typeof buildLibrary>;
  try {
    await new Promise((r) => setTimeout(r, 0));
    built = buildLibrary(input, { id: libraryId(name), name, source: file.name }, (_l, cls) => remap(cls), volumesToSolids);
    conv('ok', `${built.report.kept} symboles`);
  } catch (err) {
    conv('error');
    throw err;
  }
  const { library, report } = built;
  const replaced = !!(await saveLibrary(library));
  const where = storeInTab(String(v.tab ?? 'auto'), library, name);
  ctx.print(`Bibliothèque « ${name} » ${replaced ? 'mise à jour (ancienne version sauvegardée)' : 'ajoutée'} : ${library.families.length} familles, ${report.kept} symboles${report.volumes ? ` dont ${report.volumes} avec volumes 3D` : ''} (${where ?? [...new Set(library.families.map((f) => tradeLabel(f.trade)))].join(', ')}).`);
  return library;
}

const importCmd = cmd('LIBRARYIMPORT', 'BIBLIOIMPORT', ['IMPORTBIBLIO'], 'Ajoute une bibliothèque de symboles : blocs d’un DWG/DXF classés par métier et par type (ou fichier .xlib) ; gardée sur cet ordinateur', async (ctx, app) => {
  const file = await app.ui.openFile('.dwg,.dxf,.xlib');
  if (!file) return;
  await loadLibraries();
  const lib = await importLibraryFile(ctx, app, file);
  if (lib && app.settings.panel !== 'biblio') app.showPanel('biblio');
});

/** Choix d'une bibliothèque installée par son nom (ou une partie), au clavier. */
async function pickLibrary(ctx: CommandContext, libs: BiblioLibrary[], prompt: string, extra?: string): Promise<BiblioLibrary | 'extra' | null> {
  if (libs.length === 1 && !extra) return libs[0]!;
  const names = [...(extra ? [extra] : []), ...libs.map((l) => l.name)].join(', ');
  const name = (await getString(ctx, `${prompt} (${names})`, extra ?? libs[0]!.name))?.trim().toLowerCase();
  if (!name) return null;
  if (extra && extra.toLowerCase().startsWith(name)) return 'extra';
  const found = libs.find((l) => l.name.toLowerCase() === name) ?? libs.find((l) => l.name.toLowerCase().includes(name));
  if (!found) ctx.print('Bibliothèque introuvable.');
  return found ?? null;
}

const exportCmd = cmd('LIBRARYEXPORT', 'BIBLIOEXPORT', ['EXPORTBIBLIO'], 'Enregistre une bibliothèque, ou toutes, en fichier .xlib avec leurs favoris (copie de sécurité, partage avec un autre poste)', async (ctx, app) => {
  const libs = await loadLibraries();
  if (!libs.length) return ctx.print('Aucune bibliothèque : ajoutez-en une avec BIBLIOIMPORT.');
  const lib = libs.length > 1 ? await pickLibrary(ctx, libs, 'Bibliothèque à exporter', 'Toutes') : libs[0]!;
  if (!lib) return;
  await exportBiblio(app, lib === 'extra' ? libs : lib);
});

/** Enregistre une ou plusieurs bibliothèques (avec leurs favoris) en fichier .xlib. */
export async function exportBiblio(app: AppHost, lib: BiblioLibrary | BiblioLibrary[]): Promise<void> {
  const list = Array.isArray(lib) ? lib : [lib];
  const data = await exportXlib(list);
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const name = list.length === 1 ? `${list[0]!.name}.xlib` : `Bibliothèques Xylform ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.xlib`;
  await saveFile(data, { name, mime: 'application/octet-stream', description: 'Bibliothèque Xylform', extensions: ['.xlib'] });
}

/** Enregistre une sauvegarde datée en fichier .xlib. */
export async function exportBackup(id: string): Promise<void> {
  const b = await getBackup(id);
  if (!b) throw new Error('Sauvegarde introuvable.');
  const data = await exportXlib(b.library, b.favorites);
  await saveFile(data, { name: backupFileName({ name: b.library.name, at: b.at }), mime: 'application/octet-stream', description: 'Bibliothèque Xylform', extensions: ['.xlib'] });
}

const REASON: Record<BackupReason, string> = { suppression: 'supprimée', remplacement: 'remplacée', restauration: 'remplacée par une restauration' };
export const backupReasonLabel = (r: BackupReason): string => REASON[r];

/** Demande confirmation, puis retire la bibliothèque en gardant une sauvegarde datée. */
export async function removeLibraryConfirmed(app: AppHost, lib: BiblioLibrary): Promise<boolean> {
  const ok = await app.ui.confirm(
    `Supprimer la bibliothèque « ${lib.name} » et ses favoris de cet ordinateur ?\n\nUne sauvegarde datée est gardée : vous pourrez la restaurer à tout moment (palette Bibliothèques › ⚙ › Sauvegardes, ou BIBLIORESTAURER). Les symboles déjà posés restent dans les dessins.`,
    'Supprimer une bibliothèque',
    { ok: 'Supprimer', cancel: 'Annuler' },
    { destructive: true },
  );
  if (!ok) return false;
  const bak = await deleteLibrary(lib.id);
  app.log(`Bibliothèque « ${lib.name} » supprimée${bak ? ` — sauvegarde du ${backupDate(bak.at)} gardée (BIBLIORESTAURER)` : ''}.`);
  return true;
}

const removeCmd = cmd('LIBRARYREMOVE', 'BIBLIORETIRER', ['BIBLIOSUPPRIMER'], 'Supprime une bibliothèque de cet ordinateur, après confirmation ; une sauvegarde datée est gardée pour la restaurer', async (ctx, app) => {
  const libs = await loadLibraries();
  if (!libs.length) return ctx.print('Aucune bibliothèque installée.');
  const lib = await pickLibrary(ctx, libs, 'Bibliothèque à supprimer');
  if (lib && lib !== 'extra' && !(await removeLibraryConfirmed(app, lib))) ctx.print(`Bibliothèque « ${lib.name} » gardée.`);
});

/** Remet une sauvegarde en place (après confirmation si elle remplace une bibliothèque installée). */
export async function restoreBackupConfirmed(app: AppHost, id: string): Promise<boolean> {
  const all = await loadBackups();
  const b = all.find((x) => x.id === id);
  if (!b) return false;
  const libs = await loadLibraries();
  const current = libs.find((l) => l.id === b.libId);
  if (current && !(await app.ui.confirm(`La bibliothèque « ${current.name} » est installée. La remplacer par la sauvegarde du ${backupDate(b.at)} ?\n\nLa version installée est sauvegardée d’abord : rien n’est perdu.`, 'Restaurer une bibliothèque', { ok: 'Restaurer', cancel: 'Annuler' }, { destructive: true })))
    return false;
  const lib = await restoreBackup(id);
  app.log(`Bibliothèque « ${lib.name} » restaurée (sauvegarde du ${backupDate(b.at)}).`);
  return true;
}

const restoreCmd = cmd('LIBRARYRESTORE', 'BIBLIORESTAURER', ['BIBLIOSAUVEGARDES'], 'Liste les sauvegardes datées des bibliothèques (faites à chaque suppression ou remplacement) et en restaure une', async (ctx, app) => {
  const all = await loadBackups();
  if (!all.length) return ctx.print('Aucune sauvegarde : elles sont faites à chaque suppression ou remplacement d’une bibliothèque.');
  all.slice(0, 30).forEach((b, i) => ctx.print(`${i + 1}. ${b.name} — ${backupDate(b.at)} (${backupReasonLabel(b.reason)}) : ${b.families} familles, ${b.symbols} symboles, ${b.favorites} favori(s)`));
  if (all.length > 30) ctx.print(`… ${all.length - 30} plus anciennes : voir la palette Bibliothèques › ⚙ › Sauvegardes.`);
  const n = await getNumber(ctx, 'Numéro de la sauvegarde à restaurer', { defaultValue: 1 });
  if (typeof n !== 'number') return;
  const b = all[Math.round(n) - 1];
  if (!b) return ctx.print('Numéro inconnu.');
  if (!(await restoreBackupConfirmed(app, b.id))) ctx.print('Restauration annulée : rien n’a changé.');
});

/** Famille et réglages d'un symbole posé (pour la palette : « Reprendre ce symbole »). */
export function familyOfInsert(app: AppHost, e: Entity): { lib: BiblioLibrary; family: BiblioFamily } | null {
  if (isBiblioSolid(e)) {
    const b = e.biblio!;
    const lib = libraries()?.find((l) => l.id === b.lib);
    const family = lib?.families.find((f) => f.id === b.family);
    if (lib && family) return { lib, family };
    for (const l of libraries() ?? []) for (const f of l.families) if (f.symbols.some((s) => s.block.toLowerCase() === b.block.toLowerCase())) return { lib: l, family: f };
    return null;
  }
  if (e.type !== 'UNDERLAY') return null;
  const name = app.doc.underlays[e.ref]?.name.toLowerCase();
  for (const lib of libraries() ?? []) for (const family of lib.families) if (family.symbols.some((s) => s.block.toLowerCase() === name)) return { lib, family };
  return null;
}

// ---------------------------------------------------------------------------
// Onglet de rangement, symboles à soi (depuis le dessin ou un dossier de fichiers)
// ---------------------------------------------------------------------------

/** Choix « Ranger dans » : onglets par métier, nouvel onglet, ou un onglet existant. */
export function tabTargets(newName: string): { value: string; label: string }[] {
  return [
    { value: 'auto', label: 'Onglets par métier (Électricité, CVC, Commun…)' },
    { value: 'new', label: `Nouvel onglet « ${newName} »` },
    ...readTabs().tabs.map((t) => ({ value: t.id, label: `Onglet « ${t.name} »` })),
  ];
}

/** Range une bibliothèque dans l'onglet choisi ; renvoie « onglet X » ou null (onglets par métier). */
export function storeInTab(target: string, lib: BiblioLibrary, newName: string): string | null {
  if (target === 'auto') return null;
  let tabName = '';
  updateTabs((cfg0) => {
    let cfg = cfg0;
    let id = target;
    if (target === 'new' || !cfg.tabs.some((t) => t.id === target)) {
      const r = addTab(cfg, newName);
      cfg = r.cfg;
      id = r.tab.id;
    }
    tabName = cfg.tabs.find((t) => t.id === id)!.name;
    return placeLibrary(cfg, id, lib);
  });
  return `onglet « ${tabName} »`;
}

/** Onglet proposé par la palette pour le prochain ajout (BIBLIOAJOUTER). */
let pendingTab: string | null = null;
export function requestAddToTab(app: AppHost, tab: string | null): void {
  pendingTab = tab;
  app.run('BIBLIOAJOUTER');
}

/** Objets 2D d'un symbole (les copies de blocs sont éclatées), ramenés au point de base. */
function symbolEntities(app: AppHost, hs: string[], base: Vec3): NewEntity[] {
  const back = translation({ x: -base.x, y: -base.y, z: -base.z });
  const out: NewEntity[] = [];
  for (const h of hs) {
    const e = app.doc.get(h);
    if (!e || e.type === '3DSOLID' || (e.type === 'LINE' && e.guide)) continue;
    const parts: Entity[] = e.type === 'UNDERLAY' ? (app.doc.underlays[e.ref]?.kind === 'block' ? underlayEntities(e, app.doc.underlays[e.ref]!) : []) : [e];
    for (const p of parts) {
      const { handle: _h, ...rest } = p;
      out.push({ ...rest, ...transformEntity(p, back), layer: p.layer || '0' } as NewEntity);
    }
  }
  return out;
}

const mostUsedLayer = (entities: NewEntity[]): string => {
  const n = new Map<string, number>();
  for (const e of entities) n.set(e.layer ?? '0', (n.get(e.layer ?? '0') ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '0';
};

const addCmd = cmd('LIBRARYADD', 'BIBLIOAJOUTER', ['BIBLIONOUVEAU', 'NOUVEAUSYMBOLEBIBLIO', 'BIBLIOPIECE'], 'Crée un symbole de bibliothèque à partir d’objets du dessin : dessin 2D et/ou pièces 3D (solides, corps STL/3MF), point de base, nom, onglet, mots-clés ; gardé sur cet ordinateur', async (ctx, app) => {
  const tab0 = pendingTab;
  pendingTab = null;
  const hs = await selectObjects(ctx, 'Choisissez les objets du symbole (dessin 2D, solides 3D)');
  if (!hs.length) return ctx.print('Aucun objet choisi.');
  const base = await getPoint(ctx, 'Point de base (point d’insertion du symbole)');
  const entities = symbolEntities(app, hs, base);
  const bodies = hs.map((h) => app.doc.get(h)).filter((e): e is Solid3D => e?.type === '3DSOLID');
  if (!entities.length && !bodies.length) return ctx.print('Aucun objet utilisable dans la sélection.');
  await loadLibraries();
  // pièces 3D enregistrées dans les unités de la bibliothèque « Mes symboles »
  const libUnits = libraries()?.find((l) => l.id === PERSO_LIB_ID)?.units || app.sysvars.INSUNITS;
  const solids = await captureSolids(app, ctx, bodies, base, unitScale(app.sysvars.INSUNITS, libUnits));
  const tabs = readTabs().tabs;
  const v = await app.ui.form({
    title: 'Nouveau symbole de bibliothèque',
    intro: `${[entities.length ? `${entities.length} objet(s) 2D` : '', solids.length ? `${solids.length} pièce(s) 3D (posées ensuite en solides indépendants)` : ''].filter(Boolean).join(', ')}. Le symbole est gardé sur cet ordinateur, dans « ${PERSO_LIB_NAME} », et rangé dans l’onglet choisi.`,
    fields: [
      { key: 'name', label: 'Nom', type: 'text', value: bodies.length === 1 && !entities.length ? bodies[0]!.name : '' },
      { key: 'tab', label: 'Onglet', type: 'select', value: tab0 && tabs.some((t) => t.id === tab0) ? tab0 : 'new', options: [...tabs.map((t) => ({ value: t.id, label: t.name })), { value: 'new', label: 'Nouvel onglet…' }] },
      { key: 'newTab', label: 'Nom du nouvel onglet', type: 'text', value: PERSO_LIB_NAME },
      { key: 'group', label: 'Groupe dans l’onglet', type: 'text', value: PERSO_LIB_NAME },
      { key: 'tags', label: 'Mots-clés (séparés par des virgules)', type: 'text', value: '' },
      { key: 'height', label: 'Hauteur Z de pose (mm)', type: 'number', value: 0 },
    ],
    ok: 'Créer',
  });
  if (!v) return ctx.print('Symbole non créé.');
  const name = String(v.name ?? '').trim();
  if (!name) return ctx.print('Symbole non créé (nom vide).');
  const used = new Set([...entities.map((e) => e.layer ?? '0'), ...solids.map((p) => p.layer)]);
  const layers = app.doc.layers.filter((l) => used.has(l.name)).map((l) => ({ name: l.name, color: l.color }));
  const { library, added } = await addFamilies(
    [{ name, type: String(v.group ?? ''), entities, layer: entities.length ? mostUsedLayer(entities) : (solids[0]?.layer ?? '0'), heightMm: Number(v.height) || 0, tags: parseTags(String(v.tags ?? '')), solids }],
    { id: PERSO_LIB_ID, name: PERSO_LIB_NAME, units: libUnits, layers },
  );
  const fam = added[0]!;
  let tabName = '';
  updateTabs((cfg0) => {
    let cfg = cfg0;
    let id = String(v.tab ?? 'new');
    if (!cfg.tabs.some((t) => t.id === id)) {
      const r = addTab(cfg, String(v.newTab ?? '').trim() || PERSO_LIB_NAME);
      cfg = r.cfg;
      id = r.tab.id;
    }
    tabName = cfg.tabs.find((t) => t.id === id)!.name;
    cfg = { ...cfg, placedLibs: [...new Set([...cfg.placedLibs, library.id])] };
    return { ...cfg, tabs: cfg.tabs.map((t) => (t.id === id ? { ...t, items: [...t.items, { lib: library.id, family: fam.id }] } : t)) };
  });
  ctx.print(`Symbole « ${fam.name} » créé dans l’onglet « ${tabName} ».`);
  if (app.settings.panel !== 'biblio') app.showPanel('biblio');
});

/** Symbole d'un fichier DWG/DXF entier (un fichier = un symbole) : objets 2D, point de base au centre sauf si l'origine est dans le dessin. */
export function fileSymbol(entities: NewEntity[]): NewEntity[] {
  const flat = entities.filter((e) => e.type !== '3DSOLID' && e.type !== 'UNDERLAY' && e.type !== 'POINT');
  if (!flat.length) return [];
  const b = boundsOf(flat);
  if (!b) return flat;
  const pad = Math.max(b.max.x - b.min.x, b.max.y - b.min.y) * 0.1;
  const originInside = b.min.x - pad <= 0 && b.max.x + pad >= 0 && b.min.y - pad <= 0 && b.max.y + pad >= 0;
  if (originInside) return flat;
  const back = translation({ x: -(b.min.x + b.max.x) / 2, y: -(b.min.y + b.max.y) / 2, z: 0 });
  return flat.map((e) => ({ ...e, ...transformEntity({ ...e, handle: '', layer: e.layer ?? '0' } as Entity, back) }) as NewEntity);
}

/** Fichiers d'un dossier de symboles : dessins 2D (et volumes des DWG), pièces 3D. */
const FOLDER_2D = ['dwg', 'dxf'];
const FOLDER_3D = ['step', 'stp', 'iges', 'igs', 'stl', '3mf', 'obj'];

/**
 * Point de base d'un fichier entier : l'origine du fichier si elle est dans (ou près de) son emprise
 * en plan, sinon le centre de l'emprise ; pour les pièces 3D, posé sur le dessous de la pièce.
 */
export function fileBase(flat: NewEntity[], solids: { display: { bbox: { min: Vec3; max: Vec3 } } }[]): Vec3 {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, z0 = Infinity;
  const b2 = flat.length ? boundsOf(flat) : null;
  if (b2 && Number.isFinite(b2.min.x)) (x0 = b2.min.x), (y0 = b2.min.y), (x1 = b2.max.x), (y1 = b2.max.y);
  for (const s of solids) {
    const b = s.display.bbox;
    x0 = Math.min(x0, b.min.x), y0 = Math.min(y0, b.min.y), x1 = Math.max(x1, b.max.x), y1 = Math.max(y1, b.max.y), z0 = Math.min(z0, b.min.z);
  }
  if (!Number.isFinite(x0)) return { x: 0, y: 0, z: 0 };
  const pad = Math.max(x1 - x0, y1 - y0) * 0.1;
  const originInside = x0 - pad <= 0 && x1 + pad >= 0 && y0 - pad <= 0 && y1 + pad >= 0;
  const z = solids.length && Number.isFinite(z0) && !originInside ? z0 : 0;
  return originInside ? { x: 0, y: 0, z: 0 } : { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z };
}

const folderCmd = cmd('LIBRARYFOLDER', 'BIBLIODOSSIER', ['BIBLIOFICHIERS'], 'Ajoute un dossier de fichiers à la bibliothèque : DWG/DXF (dessin 2D et volumes) et pièces 3D STEP, IGES, STL, 3MF, OBJ ; chaque fichier devient un symbole, les sous-dossiers des groupes, rangés dans un onglet', async (ctx, app) => {
  const accept = [...FOLDER_2D, ...FOLDER_3D].map((e) => `.${e}`).join(',');
  const pick = app.ui.openFiles ? await app.ui.openFiles(accept, { directory: true }) : [];
  const files = pick.filter((f) => FOLDER_2D.includes(ext(f.name)) || FOLDER_3D.includes(ext(f.name)));
  if (!files.length) return ctx.print(pick.length ? 'Aucun fichier DWG, DXF, STEP, IGES, STL, 3MF ou OBJ dans ce dossier.' : 'Aucun dossier choisi.');
  const rel = (f: File) => ((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name).split('/');
  const folder = rel(files[0]!).length > 1 ? rel(files[0]!)[0]! : 'Mes fichiers';
  const unitless = files.some((f) => ['stl', 'obj'].includes(ext(f.name)));
  const n3d = files.filter((f) => FOLDER_3D.includes(ext(f.name))).length;
  await loadLibraries();
  const v = await app.ui.form({
    title: 'Ajouter un dossier de symboles',
    intro: `${files.length} fichier(s)${n3d ? `, dont ${n3d} pièce(s) 3D` : ''} : chacun devient un symbole (son nom de fichier), les sous-dossiers deviennent des groupes. Les pièces 3D se posent ensuite en solides indépendants. Les fichiers restent sur cet ordinateur.`,
    fields: [
      { key: 'name', label: 'Nom de la bibliothèque', type: 'text', value: folder },
      { key: 'tab', label: 'Ranger dans', type: 'select', value: 'new', options: tabTargets(folder).filter((o) => o.value !== 'auto') },
      ...(unitless
        ? [{ key: 'meshUnit', label: 'Unités des fichiers STL / OBJ', type: 'select' as const, value: 'Millimeters', options: [{ value: 'Millimeters', label: 'Millimètres' }, { value: 'Centimeters', label: 'Centimètres' }, { value: 'Meters', label: 'Mètres' }, { value: 'Inches', label: 'Pouces' }] }]
        : []),
    ],
    ok: 'Ajouter',
  });
  if (!v) return;
  const name = String(v.name ?? '').trim() || folder;
  const { readForeign, STL_UNITS } = await import('./files');
  const meshScale = STL_UNITS[String(v.meshUnit ?? 'Millimeters')] ?? 1;
  const busy = app.beginTask(`Lecture de ${files.length} fichier(s)…`);
  const add: Parameters<typeof addFamilies>[0] = [];
  const layers = new Map<string, string>();
  const failed: string[] = [];
  // unités de la bibliothèque : celles du premier dessin DWG/DXF, sinon le millimètre (pièces 3D)
  let units = 0;
  const quiet: CommandContext = { ...ctx, print: () => undefined };
  try {
    for (const [i, f] of files.entries()) {
      busy.progress(i / files.length, f.name);
      let made: Solid3D[] = [];
      try {
        const r = await readForeign(app, quiet, f, { meshScale });
        made = r.entities.filter((e): e is Solid3D => e.type === '3DSOLID' && !!e.shapeId) as Solid3D[];
        const is3d = FOLDER_3D.includes(ext(f.name));
        // STEP, IGES, STL… sont lus en millimètres ; un DWG/DXF garde ses unités
        const fileUnits = is3d ? 4 : r.insunits || app.sysvars.INSUNITS;
        if (!units) units = fileUnits;
        const flat = r.entities.filter((e) => e.type !== '3DSOLID' && e.type !== 'UNDERLAY' && e.type !== 'POINT');
        if (!flat.length && !made.length) {
          failed.push(`${f.name} (vide)`);
          continue;
        }
        const base = fileBase(flat, made);
        const back = translation({ x: -base.x, y: -base.y, z: -base.z });
        const entities = flat.map((e) => ({ ...e, ...transformEntity({ ...e, handle: '', layer: e.layer ?? '0' } as Entity, back) }) as NewEntity);
        const solids = await captureSolids(app, quiet, made, base, unitScale(fileUnits, units));
        for (const l of r.layers) if (!layers.has(l.name)) layers.set(l.name, l.color);
        for (const p of solids) if (!layers.has(p.layer)) layers.set(p.layer, '#ffffff');
        const parts = rel(f);
        const group = parts.length > 2 ? parts.slice(1, -1).join(' › ') : name;
        const layer = entities.length ? mostUsedLayer(entities) : (solids[0]?.layer ?? '0');
        add.push({ name: f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim(), type: group, entities, layer, ...(solids.length ? { solids } : {}) });
      } catch {
        failed.push(f.name);
      } finally {
        // formes lues : gardées dans la bibliothèque, plus utiles dans le noyau
        if (made.length) void app.kernel.call({ op: 'release', shapeIds: made.map((m) => m.shapeId) }).catch(() => undefined);
      }
      await new Promise((res) => setTimeout(res, 0));
    }
    busy('ok', `${add.length} symbole(s)`);
  } catch (err) {
    busy('error');
    throw err;
  }
  if (!add.length) return ctx.print(`Aucun symbole lu${failed.length ? ` (${failed.join(', ')})` : ''}.`);
  const { library, added } = await addFamilies(add, { id: libraryId(name), name, source: folder, units: units || app.sysvars.INSUNITS, layers: [...layers].map(([n, c]) => ({ name: n, color: c })) });
  const where = storeInTab(String(v.tab ?? 'new'), { ...library, families: added }, name);
  const n3 = added.filter((f) => f.symbols.some(has3d)).length;
  ctx.print(`${added.length} symbole(s) ajouté(s) à « ${library.name} »${n3 ? ` (dont ${n3} avec pièces 3D)` : ''}${where ? `, ${where}` : ''}.${failed.length ? ` Non lus : ${failed.join(', ')}.` : ''}`);
  if (app.settings.panel !== 'biblio') app.showPanel('biblio');
});

// ---------------------------------------------------------------------------
// Copies posées : sélectionner, remplacer, mettre à jour, redéfinir (1.18.0)
// ---------------------------------------------------------------------------

/** Copies d'un symbole posées dans le dessin (toutes ses variantes). */
export function copiesOf(app: AppHost, family: BiblioFamily): string[] {
  const names = new Set(family.symbols.map((s) => s.block.toLowerCase()));
  return app.doc
    .all()
    .filter((e) => (e.type === 'UNDERLAY' && app.doc.underlays[e.ref]?.kind === 'block' && names.has(app.doc.underlays[e.ref]!.name.toLowerCase())) || (e.type === '3DSOLID' && !!e.biblio && names.has(e.biblio.block.toLowerCase())))
    .map((e) => e.handle);
}

/** Pièce 3D posée depuis une bibliothèque. */
export const isBiblioSolid = (e: Entity | undefined): e is Solid3D => e?.type === '3DSOLID' && !!e.biblio;

/** Poses 3D (solides d'une même pose regroupés) des solides donnés : tous les solides de chaque pose. */
export function solidCopies(app: AppHost, handles: string[]): Map<string, Solid3D[]> {
  const ids = new Set(handles.map((h) => app.doc.get(h)).filter(isBiblioSolid).map((e) => e.biblio!.copy));
  const out = new Map<string, Solid3D[]>();
  if (!ids.size) return out;
  for (const e of app.doc.all()) if (isBiblioSolid(e) && ids.has(e.biblio!.copy)) out.set(e.biblio!.copy, [...(out.get(e.biblio!.copy) ?? []), e]);
  return out;
}

/** Point d'insertion d'une pose 3D (son point de base dans le dessin). */
const copyOrigin = (m: Affine): Vec3 => apply(m, { x: 0, y: 0, z: 0 });

/** Pièces 3D posées avec une copie de bloc (symbole 2D + 3D) : même symbole, même point d'insertion. */
function solidsWithInsert(app: AppHost, e: Insert): Solid3D[] {
  const name = app.doc.underlays[e.ref]?.name.toLowerCase();
  const tol = Math.max(1e-6, Math.abs(e.scale) * 1e-6);
  return app.doc.all().filter((x): x is Solid3D => isBiblioSolid(x) && x.biblio!.counted === false && x.biblio!.block.toLowerCase() === name && dist(copyOrigin(x.biblio!.matrix), e.position) <= tol);
}

/** Sélectionne toutes les copies d'un symbole ; renvoie leur nombre. */
export function selectCopies(app: AppHost, family: BiblioFamily): number {
  const hs = copiesOf(app, family);
  app.selection.set(hs);
  app.log(hs.length ? `${hs.length} copie(s) de « ${family.name} » sélectionnée(s).` : `Aucune copie de « ${family.name} » dans ce dessin.`);
  return hs.length;
}

/**
 * Remet les copies du dessin à jour d'après la bibliothèque (symbole modifié depuis la pose) :
 * le bloc est redéfini, toutes ses copies suivent. Renvoie le nombre de copies concernées.
 */
export function updateCopies(app: AppHost, lib: BiblioLibrary, family: BiblioFamily): number {
  const defs = blockDefs(app);
  const n = copiesOf(app, family).length;
  const todo = family.symbols.filter((s) => s.entities.length && defs.some((d) => d.name.toLowerCase() === s.block.toLowerCase()));
  if (!todo.length) return 0;
  app.doc.transaction('Mettre à jour les copies', () => {
    for (const s of todo) {
      for (const name of new Set(s.entities.map((e) => e.layer ?? '0'))) if (name !== '0' && !app.doc.layer(name)) app.doc.addLayer(name, lib.layers.find((l) => l.name === name)?.color ?? '#ffffff');
      const def = defineBlock(app, defs.find((d) => d.name.toLowerCase() === s.block.toLowerCase())!.name, s.entities);
      // emprise des copies : celle du bloc redéfini
      for (const e of app.doc.all()) if (e.type === 'UNDERLAY' && e.ref === def.id) app.doc.replaceEntity(e.handle, { bounds: def.bounds } as Partial<NewEntity>);
    }
  });
  return n;
}

/** Bibliothèque d'un bloc du dessin (symbole posé depuis une bibliothèque), sinon null. */
function libOfInsert(app: AppHost, e: Insert): BiblioLibrary | null {
  return familyOfInsert(app, e)?.lib ?? null;
}

/**
 * Remplace des copies posées par un autre symbole : position, rotation, calque et échelle choisie
 * gardés ; l'échelle d'unités suit la bibliothèque du nouveau symbole. Renvoie le nombre remplacé.
 */
export function replaceInserts(app: AppHost, handles: string[], lib: BiblioLibrary, family: BiblioFamily, variant?: Record<string, string>): number {
  const sym = symbolFor(family, variant ?? family.symbols[0]!.variant);
  const ins = handles.map((h) => app.doc.get(h)).filter((e): e is Insert => e?.type === 'UNDERLAY' && app.doc.underlays[e.ref]?.kind === 'block' && !app.doc.layer(e.layer)?.locked);
  if (!ins.length) return 0;
  const host = app.sysvars.INSUNITS;
  app.doc.transaction('Remplacer le symbole', () => {
    const def = blockFor(app, lib, sym.block, sym.entities);
    for (const e of ins) {
      const old = libOfInsert(app, e);
      const userScale = e.scale / (old ? unitScale(old.units, host) : 1);
      const mep: DeviceInfo | undefined = family.device && app.settings.metier ? { kind: 'device', device: family.device, circuit: '', power: DEVICES[family.device].power } : undefined;
      app.doc.replaceEntity(e.handle, { ref: def.id, bounds: def.bounds, scale: userScale * unitScale(lib.units, host), mep } as Partial<NewEntity>);
      if (mep) updateDeviceLabel(app, app.doc.get(e.handle) as Insert);
    }
  });
  return ins.length;
}

/** Symbole choisi dans la palette pour BIBLIOREMPLACER ou BIBLIOREDEFINIR. */
let pendingSymbolRef: { lib: string; family: string; block?: string; variant?: Record<string, string> } | null = null;

export function requestReplace(app: AppHost, ref: { lib: string; family: string; variant?: Record<string, string> }): void {
  pendingSymbolRef = ref;
  app.run('BIBLIOREMPLACER');
}

export function requestRedefine(app: AppHost, ref: { lib: string; family: string; block: string }): void {
  pendingSymbolRef = ref;
  app.run('BIBLIOREDEFINIR');
}

async function takeRef(ctx: CommandContext, prompt: string): Promise<{ lib: BiblioLibrary; family: BiblioFamily; block?: string; variant?: Record<string, string> } | null> {
  const ref = pendingSymbolRef;
  pendingSymbolRef = null;
  await loadLibraries();
  if (ref) {
    const lib = libraries()?.find((l) => l.id === ref.lib);
    const family = lib?.families.find((f) => f.id === ref.family);
    if (lib && family) return { lib, family, ...(ref.block ? { block: ref.block } : {}), ...(ref.variant ? { variant: ref.variant } : {}) };
  }
  const name = (await getString(ctx, prompt))?.trim();
  if (!name) {
    ctx.print('Aucun symbole choisi.');
    return null;
  }
  const r = findSymbol(name);
  if ('error' in r) throw new Error(r.error);
  return { lib: r.lib, family: r.family, ...(r.symbol ? { block: r.symbol.block, variant: r.symbol.variant } : {}) };
}

const isBlockInsert = (app: AppHost) => (e: Entity) => e.type === 'UNDERLAY' && app.doc.underlays[e.ref]?.kind === 'block';

/**
 * Remplace des symboles posés (copies de blocs et/ou pièces 3D) par un autre symbole : même point
 * d'insertion, rotation, calque et échelle choisie ; l'échelle d'unités suit la nouvelle
 * bibliothèque. Une pose 3D est remplacée en entier (tous ses solides). Renvoie le nombre de poses.
 */
export async function replaceCopies(app: AppHost, ctx: CommandContext | undefined, handles: string[], lib: BiblioLibrary, family: BiblioFamily, variant?: Record<string, string>): Promise<number> {
  const sym = symbolFor(family, variant ?? family.symbols[0]!.variant);
  const solids = sym.solids ?? [];
  const host = app.sysvars.INSUNITS;
  const unit = unitScale(lib.units, host);
  const unlocked = (e: Entity) => !app.doc.layer(e.layer)?.locked;
  const inserts = handles.map((h) => app.doc.get(h)).filter((e): e is Insert => e?.type === 'UNDERLAY' && app.doc.underlays[e.ref]?.kind === 'block' && unlocked(e));
  const poses = solidCopies(app, handles);
  // poses 3D d'un symbole 2D + 3D : remplacées avec leur copie de bloc
  const withIns = new Map(inserts.map((e) => [e.handle, solidsWithInsert(app, e)]));
  for (const list of withIns.values()) for (const x of list) poses.delete(x.biblio!.copy);
  for (const [k, list] of poses) if (!list.every(unlocked)) poses.delete(k);
  if (!inserts.length && !poses.size) return 0;
  /** Une pose à refaire : où, comment, sur quel calque, et ce qu'elle remplace. */
  type Job = { at: Vec3; rot: number; userScale: number; layer: string; insert?: Insert; old: string[] };
  const jobs: Job[] = [];
  for (const e of inserts) {
    const old = libOfInsert(app, e);
    jobs.push({ at: e.position, rot: e.rotation, userScale: e.scale / (old ? unitScale(old.units, host) : 1), layer: e.layer, insert: e, old: (withIns.get(e.handle) ?? []).map((x) => x.handle) });
  }
  for (const list of poses.values()) {
    const b = list[0]!.biblio!;
    const oldLib = libraries()?.find((l) => l.id === b.lib);
    const k = scaleFactor(b.matrix);
    jobs.push({ at: copyOrigin(b.matrix), rot: Math.atan2(b.matrix[4], b.matrix[0]), userScale: k / (oldLib ? unitScale(oldLib.units, host) : 1), layer: list[0]!.layer, old: list.map((x) => x.handle) });
  }
  const loader = new SolidLoader(app, ctx);
  try {
    // pièces 3D calculées d'abord, puis tout remplacé en une seule étape d'annulation
    const made = new Map<Job, NewEntity[]>();
    for (const j of jobs) if (solids.length) made.set(j, await loader.place(solids, placementMatrix(j.at, j.rot, j.userScale * unit), { lib: lib.id, family: family.id, block: sym.block, counted: !sym.entities.length }, () => j.layer));
    const mep: DeviceInfo | undefined = family.device && app.settings.metier ? { kind: 'device', device: family.device, circuit: '', power: DEVICES[family.device].power } : undefined;
    app.doc.transaction('Remplacer le symbole', () => {
      const def = sym.entities.length ? blockFor(app, lib, sym.block, sym.entities) : null;
      for (const j of jobs) {
        for (const h of j.old) app.doc.removeEntity(h);
        if (def && j.insert) {
          app.doc.replaceEntity(j.insert.handle, { ref: def.id, bounds: def.bounds, scale: j.userScale * unit, mep } as Partial<NewEntity>);
          if (mep) updateDeviceLabel(app, app.doc.get(j.insert.handle) as Insert);
        } else if (def) {
          const h = app.addEntity({ type: 'UNDERLAY', ref: def.id, position: j.at, scale: j.userScale * unit, rotation: j.rot, bounds: def.bounds, layer: j.layer, ...(mep ? { mep } : {}) } as NewEntity);
          if (mep) updateDeviceLabel(app, app.doc.get(h) as Insert);
        } else if (j.insert) app.doc.removeEntity(j.insert.handle);
        for (const e of made.get(j) ?? []) app.addEntity(e);
      }
    });
  } finally {
    loader.release();
  }
  return jobs.length;
}

const replaceable = (app: AppHost) => (e: Entity) => isBlockInsert(app)(e) || isBiblioSolid(e);

const replaceCmd = cmd('LIBRARYREPLACE', 'BIBLIOREMPLACER', ['REMPLACERSYMBOLE'], 'Remplace des symboles ou pièces 3D posés par un autre symbole de la bibliothèque (position, rotation, calque gardés)', async (ctx, app) => {
  const pre = app.takePreselection().filter((h) => replaceable(app)(app.doc.get(h)!));
  const r = await takeRef(ctx, 'Nouveau symbole (nom dans la bibliothèque)');
  if (!r) return;
  const hs = pre.length ? pre : await selectObjects(ctx, `Symboles ou pièces 3D à remplacer par « ${r.family.name} »`, replaceable(app));
  const n = await replaceCopies(app, ctx, hs, r.lib, r.family, r.variant);
  ctx.print(n ? `${n} symbole(s) remplacé(s) par « ${r.family.name} » (Ctrl+Z pour revenir).` : 'Aucun symbole posé choisi.');
});

/** Objets du dessin → unités de la bibliothèque (une bibliothèque sans unité garde les cotes telles quelles). */
const toLibUnits = (app: AppHost, lib: BiblioLibrary, entities: NewEntity[]): NewEntity[] => {
  const k = lib.units ? unitScale(app.sysvars.INSUNITS, lib.units) : 1;
  if (Math.abs(k - 1) < 1e-12) return entities;
  const m = scaling({ x: 0, y: 0, z: 0 }, k);
  return entities.map((e) => ({ ...e, ...transformEntity({ ...e, handle: '', layer: e.layer ?? '0' } as Entity, m) }) as NewEntity);
};

/** Remplace le dessin d'un symbole de la bibliothèque (sauvegarde datée de la version précédente). */
async function setSymbolEntities(lib: BiblioLibrary, family: BiblioFamily, block: string, entities: NewEntity[], solids?: BiblioSolid[]): Promise<BiblioLibrary> {
  const content = (s: BiblioSymbol): BiblioSymbol => {
    if (!solids) return { ...s, entities };
    const { solids: _old, ...rest } = s;
    return { ...rest, entities, ...(solids.length ? { solids } : {}) };
  };
  const next: BiblioLibrary = {
    ...lib,
    families: lib.families.map((f) => (f.id !== family.id ? f : { ...f, symbols: f.symbols.map((s) => (s.block === block ? content(s) : s)) })),
  };
  await saveLibrary(next, { backupReason: 'remplacement' });
  return next;
}

const redefineCmd = cmd('LIBRARYREDEFINE', 'BIBLIOREDEFINIR', ['REDEFINIRSYMBOLE'], 'Redessine un symbole de la bibliothèque à partir d’objets du dessin, puis met à jour ses copies (version précédente sauvegardée)', async (ctx, app) => {
  const r = await takeRef(ctx, 'Symbole à redéfinir (nom dans la bibliothèque)');
  if (!r) return;
  const block = r.block ?? r.family.symbols[0]!.block;
  const hs = await selectObjects(ctx, `Nouveaux objets de « ${r.family.name} » (dessin 2D, solides 3D)`);
  if (!hs.length) return ctx.print('Aucun objet choisi : symbole inchangé.');
  const base = await getPoint(ctx, 'Point de base (point d’insertion du symbole)');
  const entities = toLibUnits(app, r.lib, symbolEntities(app, hs, base));
  const bodies = hs.map((h) => app.doc.get(h)).filter((e): e is Solid3D => e?.type === '3DSOLID');
  if (!entities.length && !bodies.length) return ctx.print('Aucun objet utilisable : symbole inchangé.');
  const solids = await captureSolids(app, ctx, bodies, base, r.lib.units ? unitScale(app.sysvars.INSUNITS, r.lib.units) : 1);
  const lib = await setSymbolEntities(r.lib, r.family, block, entities, solids);
  const fam = lib.families.find((f) => f.id === r.family.id)!;
  const n = entities.length ? updateCopies(app, lib, fam) : 0;
  const n3 = copiesOf(app, fam).filter((h) => isBiblioSolid(app.doc.get(h))).length;
  ctx.print(`« ${fam.name} » redéfini dans « ${lib.name} » (ancienne version sauvegardée)${n ? ` ; ${n} copie(s) du dessin mise(s) à jour` : ''}${n3 ? ` ; les pièces 3D déjà posées restent telles quelles (copies indépendantes : BIBLIOREMPLACER pour les refaire)` : ''}.`);
});

/** Reprend dans la bibliothèque la version du bloc modifiée dans le dessin (MODIFBLOC). Renvoie vrai si fait. */
export async function takeFromDrawing(app: AppHost, lib: BiblioLibrary, family: BiblioFamily): Promise<boolean> {
  const defs = blockDefs(app);
  let next = lib;
  let done = 0;
  for (const s of family.symbols) {
    const d = defs.find((x) => x.name.toLowerCase() === s.block.toLowerCase());
    if (!d?.entities?.length) continue;
    const fam = next.families.find((f) => f.id === family.id)!;
    next = await setSymbolEntities(next, fam, s.block, d.entities.map((e) => ({ ...e })));
    done++;
  }
  if (done) app.log(`« ${family.name} » repris du dessin dans « ${lib.name} » (ancienne version sauvegardée).`);
  return done > 0;
}

// ---------------------------------------------------------------------------
// Nomenclature des symboles posés (1.20.0)
// ---------------------------------------------------------------------------

const bomCmd = cmd('LIBRARYBOM', 'BIBLIONOMENCLATURE', ['NOMENCLATURESYMBOLES', 'BIBLIOCOMPTER', 'COMPTERSYMBOLES'], 'Nomenclature des symboles posés : quantités par symbole et variante, par onglet ou par bibliothèque ; tableau dans le dessin et/ou fichier CSV', async (ctx, app) => {
  await loadLibraries();
  const isIns = isBlockInsert(app);
  const counts3d = (e: Entity) => isBiblioSolid(e) && e.biblio!.counted !== false;
  const pre = app.takePreselection().filter((h) => isIns(app.doc.get(h)!) || counts3d(app.doc.get(h)!));
  const v = await app.ui.form({
    title: 'Nomenclature des symboles',
    intro: pre.length ? `${pre.length} symbole(s) sélectionné(s).` : 'Tous les symboles posés dans le dessin (sélectionnez-en d’abord pour n’en compter qu’une partie).',
    fields: [
      { key: 'group', label: 'Regrouper par', type: 'select', value: 'tab', options: [{ value: 'tab', label: 'Onglet de la palette' }, { value: 'library', label: 'Bibliothèque' }, { value: 'none', label: 'Sans regroupement' }] },
      { key: 'others', label: 'Compter aussi les blocs hors bibliothèques', type: 'checkbox', value: false },
      { key: 'out', label: 'Résultat', type: 'select', value: 'table', options: [{ value: 'table', label: 'Tableau dans le dessin' }, { value: 'csv', label: 'Fichier CSV (tableur)' }, { value: 'both', label: 'Les deux' }] },
      { key: 'title', label: 'Titre', type: 'text', value: 'Nomenclature des symboles' },
    ],
    ok: 'Compter',
  });
  if (!v) return;
  const chosen = pre.length ? pre.map((h) => app.doc.get(h)!) : app.doc.all();
  const inserts = chosen.filter(isIns) as Insert[];
  // pièces 3D : une pose compte une fois, quel que soit son nombre de solides
  const poses3d = new Map<string, string>();
  for (const e of chosen) if (counts3d(e)) poses3d.set((e as Solid3D).biblio!.copy, (e as Solid3D).biblio!.block);
  const group = String(v.group) as BomGroup;
  const rows = buildBom([...inserts.map((e) => app.doc.underlays[e.ref]!.name), ...poses3d.values()], libraries() ?? [], readTabs(), { group, others: v.others === true });
  if (!rows.length) return ctx.print(inserts.length || poses3d.size ? 'Aucun symbole venu des bibliothèques (cochez « blocs hors bibliothèques » pour compter les autres).' : 'Aucun symbole posé.');
  const cells = bomCells(rows, group);
  const total = rows.reduce((n, r) => n + r.count, 0);
  for (const r of rows) ctx.print(`  ${r.group ? `${r.group} › ` : ''}${r.name}${r.variant ? ` (${r.variant})` : ''} : ${r.count}`);
  const title = String(v.title ?? '').trim();
  if (v.out !== 'table') {
    const csv = tableToCsv({ ...emptyTable(1, 1), cells, ...(title ? { title } : {}) });
    const f = await saveFile(csv, { name: `${baseName(app.doc.fileName)}-symboles.csv`, mime: 'text/csv', description: 'Tableau CSV', extensions: ['.csv'] });
    if (f) ctx.print(`Nomenclature enregistrée dans ${f.name}.`);
  }
  if (v.out !== 'csv') {
    const th = app.sysvars.TEXTSIZE > 0 ? app.sysvars.TEXTSIZE : 2.5;
    const data: TableData = { ...emptyTable(cells.length, cells[0]!.length, th), cells, ...(title ? { title } : {}) };
    data.colWidths = fitColumns(data);
    const w = data.colWidths.reduce((a, b) => a + b, 0), h = (cells.length + (title ? 1 : 0)) * data.rowHeight;
    const o = await getPoint(ctx, 'Coin haut gauche du tableau', {
      noRubberBand: true,
      preview: (p) => [[p, { x: p.x + w, y: p.y, z: p.z }, { x: p.x + w, y: p.y - h, z: p.z }, { x: p.x, y: p.y - h, z: p.z }, p]],
    });
    const name = placeTable(app, data, o);
    ctx.print(`${name} : ${rows.length} ligne(s), ${total} symbole(s). MODIFTABLEAU pour le modifier.`);
  }
});

export const biblioCommands = [biblio, importCmd, exportCmd, removeCmd, restoreCmd, placeCmd, addCmd, folderCmd, replaceCmd, redefineCmd, bomCmd];
