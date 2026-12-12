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
import { scaling, translation } from '../../core/math/affine';
import { addTab, parseTags, placeLibrary } from '../../core/biblio/tabs';
import { seriesPoints, segmentsOf, wallFit, type Seg } from '../../core/biblio/place';
import { bomCells, buildBom, type BomGroup } from '../../core/biblio/bom';
import { emptyTable, fitColumns, tableToCsv, type TableData } from '../../core/tables';
import { placeTable } from './tables';
import { tradeLabel, TRADES, type Classification, type TradeId } from '../../core/biblio/classify';
import { buildLibrary, symbolCount, symbolFor, type BiblioFamily, type BiblioLibrary } from '../../core/biblio/library';
import type { DeviceInfo } from '../../core/mep/types';
import { DEVICES } from '../../core/mep/elec';
import { readDxf, readDxfLibrary } from '../../io/dxf';
import { cadText } from '../../io/underlays';
import { baseName, saveFile } from '../../io/fileAccess';
import { addFamilies, backupDate, familyByName, mergeTabs, setWallMode, wallMode, backupFileName, deleteLibrary, exportXlib, getBackup, importXlib, libraries, libraryId, loadBackups, loadLibraries, mergeFavorites, PERSO_LIB_ID, PERSO_LIB_NAME, pushRecent, readTabs, restoreBackup, saveLibrary, updateTabs, type BackupReason, type PlacementSettings } from '../biblio';
import type { AppHost } from '../AppHost';
import { blockDefs, defineBlock } from './blocks';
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
  const hs = app.selection.list().filter((h) => {
    const e = app.doc.get(h);
    if (e?.type !== 'UNDERLAY' || app.doc.underlays[e.ref]?.kind !== 'block' || app.doc.layer(e.layer)?.locked) return false;
    // sans le module métier : seulement les symboles venus des bibliothèques
    return !!app.settings.metier || !!familyOfInsert(app, e);
  });
  if (!hs.length) return false;
  app.doc.transaction('Rotation 90°', () => {
    for (const h of hs) {
      const e = app.doc.get(h) as Insert;
      app.doc.replaceEntity(h, { rotation: normAngle(e.rotation + Math.PI / 2) } as Partial<NewEntity>);
    }
  });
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

const placeCmd = cmd('BIBLIOPLACE', 'BIBLIOPOSER', [], 'Pose le symbole choisi dans la palette Bibliothèques (accrochages aux objets, hauteur Z, Tab = rotation de 90°, Mur = collé au mur, Série = le long d’une ligne ; Entrée pour terminer)', async (ctx, app) => {
  const req = pending;
  pending = null;
  await loadLibraries();
  const lib = req && libraries()?.find((l) => l.id === req.lib);
  const family = lib?.families.find((f) => f.id === req!.family);
  if (!req || !lib || !family) return ctx.print('Choisissez un symbole dans la palette Bibliothèques (commande BIBLIO).');
  const s: PlacementSettings = { ...req.settings, variant: { ...req.settings.variant } };
  const sym = symbolFor(family, s.variant);
  const unit = unitScale(lib.units, app.sysvars.INSUNITS);
  const def = blockFor(app, lib, sym.block, sym.entities);
  const tabLayer = req.tab ? readTabs().tabs.find((t) => t.id === req.tab)?.layer : undefined;
  const layerName = req.layer?.trim() || tabLayer || sym.layer;
  let rotation = s.rotation * DEG;
  let count = 0;
  let wall = wallMode();
  let segs: Seg[] | null = null;
  // distance de capture d'un mur : deux fois la taille du symbole, au moins 30 cm
  const reach = () => {
    const b = def.bounds;
    const size = b ? Math.max(b.max.x - b.min.x, b.max.y - b.min.y) * s.scale * unit : 0;
    return Math.max(size * 2, fromMm(app, 300));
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
  const layerFor = () => (app.doc.layer(layerName) ? layerName : app.doc.addLayer(layerName, lib.layers.find((l) => l.name === layerName)?.color ?? '#ffffff'));
  const add = (at: Vec3, rot: number) => {
    // appareil compté par les calculs électriques : seulement avec le module métier
    const mep: DeviceInfo | undefined = family.device && app.settings.metier ? { kind: 'device', device: family.device, circuit: '', power: DEVICES[family.device].power } : undefined;
    const h = app.addEntity({ type: 'UNDERLAY', ref: def.id, position: lift(at), scale: s.scale * unit, rotation: rot, bounds: def.bounds, layer: layerFor(), ...(mep ? { mep } : {}) } as NewEntity);
    if (mep) updateDeviceLabel(app, app.doc.get(h) as Insert);
    count++;
  };
  const put = (p: Vec3) => {
    const f = fit(p);
    app.doc.transaction('Symbole', () => add(f.at, f.rot));
  };
  if (req.at) {
    put(req.at);
    active = null;
    pushRecent(lib.id, family, { ...s, rotation: rotation / DEG });
    return ctx.print(`${family.name} posé${fitted ? ' (collé au mur)' : wall ? ' (aucun mur assez proche : pose libre)' : ''}.`);
  }
  try {
    for (;;) {
      const r = await getPointOrKeyword(ctx, `Point d’insertion de « ${family.name} » (Tab = +90°, Z = ${s.heightMm} mm, mur : ${wall ? 'oui' : 'non'})${count ? ', Entrée pour terminer' : ''}`, {
        noRubberBand: true,
        allowNone: count > 0,
        keywords: [kw('Rotate', 'Rotation', 'R'), kw('Height', 'HauteurZ', 'H'), kw('Scale', 'Échelle', 'E'), kw('Wall', 'Mur', 'M'), kw('Series', 'Série', 'S')],
        preview: (p: Vec3) => {
          const f = fit(p);
          return ghost(def, lift(f.at), s.scale * unit, f.rot);
        },
      });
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
        await series(ctx, app, { fit, add, rotation: () => rotation, wall: () => wall, name: family.name });
        continue;
      }
      if (!r.point) break;
      put(r.point);
    }
  } finally {
    active = null;
  }
  if (count) pushRecent(lib.id, family, { ...s, rotation: rotation / DEG });
  ctx.print(count ? `${count} × ${family.name}.` : 'Aucun symbole posé.');
});

/** Pose en série de deux points : par nombre ou par pas, orientés le long de la ligne ou collés au mur. */
async function series(
  ctx: CommandContext,
  app: AppHost,
  p: { fit: (q: Vec3) => { at: Vec3; rot: number }; add: (at: Vec3, rot: number) => void; rotation: () => number; wall: () => boolean; name: string },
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
  app.doc.transaction('Pose en série', () => {
    for (const q of pts) {
      const f = p.fit(q);
      p.add(f.at, p.wall() || v.orient !== true ? f.rot : normAngle(along + p.rotation()));
    }
  });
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
    read = readDxfLibrary(text);
    busy('ok', `${read.blocks.length} blocs lus`);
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
    intro: `${first.report.kept} symboles retenus sur ${first.report.read} blocs posés (${first.report.merged} copies d’export fusionnées, ${first.report.ignored.length} écartés : débris, exemples, volumes sans dessin 2D). Les symboles restent identiques à ceux du fichier.`,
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
  const { library, report } = buildLibrary(input, { id: libraryId(name), name, source: file.name }, (_l, cls) => remap(cls));
  const replaced = !!(await saveLibrary(library));
  const where = storeInTab(String(v.tab ?? 'auto'), library, name);
  ctx.print(`Bibliothèque « ${name} » ${replaced ? 'mise à jour (ancienne version sauvegardée)' : 'ajoutée'} : ${library.families.length} familles, ${report.kept} symboles (${where ?? [...new Set(library.families.map((f) => tradeLabel(f.trade)))].join(', ')}).`);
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
  if (lib && lib !== 'extra') await removeLibraryConfirmed(app, lib);
});

/** Remet une sauvegarde en place (après confirmation si elle remplace une bibliothèque installée). */
export async function restoreBackupConfirmed(app: AppHost, id: string): Promise<boolean> {
  const all = await loadBackups();
  const b = all.find((x) => x.id === id);
  if (!b) return false;
  const libs = await loadLibraries();
  const current = libs.find((l) => l.id === b.libId);
  if (current && !(await app.ui.confirm(`La bibliothèque « ${current.name} » est installée. La remplacer par la sauvegarde du ${backupDate(b.at)} ?\n\nLa version installée est sauvegardée d’abord : rien n’est perdu.`, 'Restaurer une bibliothèque', { ok: 'Restaurer', cancel: 'Annuler' })))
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
  await restoreBackupConfirmed(app, b.id);
});

/** Famille et réglages d'un symbole posé (pour la palette : « Reprendre ce symbole »). */
export function familyOfInsert(app: AppHost, e: Entity): { lib: BiblioLibrary; family: BiblioFamily } | null {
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

const addCmd = cmd('LIBRARYADD', 'BIBLIOAJOUTER', ['BIBLIONOUVEAU', 'NOUVEAUSYMBOLEBIBLIO'], 'Crée un symbole de bibliothèque à partir d’objets du dessin (point de base, nom, onglet, mots-clés) ; gardé sur cet ordinateur', async (ctx, app) => {
  const tab0 = pendingTab;
  pendingTab = null;
  const hs = await selectObjects(ctx, 'Choisissez les objets du symbole', (e) => e.type !== '3DSOLID');
  if (!hs.length) return ctx.print('Aucun objet choisi.');
  const base = await getPoint(ctx, 'Point de base (point d’insertion du symbole)');
  const entities = symbolEntities(app, hs, base);
  if (!entities.length) return ctx.print('Aucun objet 2D dans la sélection (les solides 3D ne vont pas dans un symbole).');
  await loadLibraries();
  const tabs = readTabs().tabs;
  const v = await app.ui.form({
    title: 'Nouveau symbole de bibliothèque',
    intro: `${entities.length} objet(s). Le symbole est gardé sur cet ordinateur, dans « ${PERSO_LIB_NAME} », et rangé dans l’onglet choisi.`,
    fields: [
      { key: 'name', label: 'Nom', type: 'text', value: '' },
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
  const used = new Set(entities.map((e) => e.layer ?? '0'));
  const layers = app.doc.layers.filter((l) => used.has(l.name)).map((l) => ({ name: l.name, color: l.color }));
  const { library, added } = await addFamilies(
    [{ name, type: String(v.group ?? ''), entities, layer: mostUsedLayer(entities), heightMm: Number(v.height) || 0, tags: parseTags(String(v.tags ?? '')) }],
    { id: PERSO_LIB_ID, name: PERSO_LIB_NAME, units: app.sysvars.INSUNITS, layers },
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

const folderCmd = cmd('LIBRARYFOLDER', 'BIBLIODOSSIER', ['BIBLIOFICHIERS'], 'Ajoute un dossier de fichiers DWG/DXF à la bibliothèque : chaque fichier devient un symbole, les sous-dossiers des groupes, rangés dans un onglet', async (ctx, app) => {
  const pick = app.ui.openFiles ? await app.ui.openFiles('.dwg,.dxf', { directory: true }) : [];
  const files = pick.filter((f) => ['dwg', 'dxf'].includes(ext(f.name)));
  if (!files.length) return ctx.print(pick.length ? 'Aucun fichier DWG ou DXF dans ce dossier.' : 'Aucun dossier choisi.');
  const rel = (f: File) => ((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name).split('/');
  const folder = rel(files[0]!).length > 1 ? rel(files[0]!)[0]! : 'Mes fichiers';
  await loadLibraries();
  const v = await app.ui.form({
    title: 'Ajouter un dossier de symboles',
    intro: `${files.length} fichier(s) DWG/DXF : chacun devient un symbole (son nom de fichier), les sous-dossiers deviennent des groupes. Les fichiers restent sur cet ordinateur.`,
    fields: [
      { key: 'name', label: 'Nom de la bibliothèque', type: 'text', value: folder },
      { key: 'tab', label: 'Ranger dans', type: 'select', value: 'new', options: tabTargets(folder).filter((o) => o.value !== 'auto') },
    ],
    ok: 'Ajouter',
  });
  if (!v) return;
  const name = String(v.name ?? '').trim() || folder;
  const busy = app.beginTask(`Lecture de ${files.length} fichier(s)…`);
  const add: Parameters<typeof addFamilies>[0] = [];
  const layers = new Map<string, string>();
  const failed: string[] = [];
  let units = app.sysvars.INSUNITS;
  try {
    for (const [i, f] of files.entries()) {
      busy.progress(i / files.length, f.name);
      try {
        const text = await cadText(new Uint8Array(await f.arrayBuffer()), ext(f.name), () => undefined);
        const r = readDxf(text);
        const entities = fileSymbol(r.entities);
        if (!entities.length) {
          failed.push(`${f.name} (sans dessin 2D)`);
          continue;
        }
        if (i === 0 && r.insunits) units = r.insunits;
        for (const l of r.layers) if (!layers.has(l.name)) layers.set(l.name, l.color);
        const parts = rel(f);
        const group = parts.length > 2 ? parts.slice(1, -1).join(' › ') : name;
        add.push({ name: f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim(), type: group, entities, layer: mostUsedLayer(entities) });
      } catch {
        failed.push(f.name);
      }
      await new Promise((res) => setTimeout(res, 0));
    }
    busy('ok', `${add.length} symbole(s)`);
  } catch (err) {
    busy('error');
    throw err;
  }
  if (!add.length) return ctx.print(`Aucun symbole lu${failed.length ? ` (${failed.join(', ')})` : ''}.`);
  const { library, added } = await addFamilies(add, { id: libraryId(name), name, source: folder, units, layers: [...layers].map(([n, c]) => ({ name: n, color: c })) });
  const where = storeInTab(String(v.tab ?? 'new'), { ...library, families: added }, name);
  ctx.print(`${added.length} symbole(s) ajouté(s) à « ${library.name} »${where ? `, ${where}` : ''}.${failed.length ? ` Non lus : ${failed.join(', ')}.` : ''}`);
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
    .filter((e) => e.type === 'UNDERLAY' && app.doc.underlays[e.ref]?.kind === 'block' && names.has(app.doc.underlays[e.ref]!.name.toLowerCase()))
    .map((e) => e.handle);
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
  const todo = family.symbols.filter((s) => defs.some((d) => d.name.toLowerCase() === s.block.toLowerCase()));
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
  const found = name ? familyByName(name) : null;
  if (!found) ctx.print(name ? `Symbole « ${name} » introuvable dans les bibliothèques.` : 'Aucun symbole choisi.');
  return found;
}

const isBlockInsert = (app: AppHost) => (e: Entity) => e.type === 'UNDERLAY' && app.doc.underlays[e.ref]?.kind === 'block';

const replaceCmd = cmd('LIBRARYREPLACE', 'BIBLIOREMPLACER', ['REMPLACERSYMBOLE'], 'Remplace des symboles posés par un autre symbole de la bibliothèque (position, rotation, calque gardés)', async (ctx, app) => {
  const pre = app.takePreselection().filter((h) => isBlockInsert(app)(app.doc.get(h)!));
  const r = await takeRef(ctx, 'Nouveau symbole (nom dans la bibliothèque)');
  if (!r) return;
  const hs = pre.length ? pre : await selectObjects(ctx, `Symboles à remplacer par « ${r.family.name} »`, isBlockInsert(app));
  const n = replaceInserts(app, hs, r.lib, r.family, r.variant);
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
async function setSymbolEntities(lib: BiblioLibrary, family: BiblioFamily, block: string, entities: NewEntity[]): Promise<BiblioLibrary> {
  const next: BiblioLibrary = {
    ...lib,
    families: lib.families.map((f) => (f.id !== family.id ? f : { ...f, symbols: f.symbols.map((s) => (s.block === block ? { ...s, entities } : s)) })),
  };
  await saveLibrary(next, { backupReason: 'remplacement' });
  return next;
}

const redefineCmd = cmd('LIBRARYREDEFINE', 'BIBLIOREDEFINIR', ['REDEFINIRSYMBOLE'], 'Redessine un symbole de la bibliothèque à partir d’objets du dessin, puis met à jour ses copies (version précédente sauvegardée)', async (ctx, app) => {
  const r = await takeRef(ctx, 'Symbole à redéfinir (nom dans la bibliothèque)');
  if (!r) return;
  const block = r.block ?? r.family.symbols[0]!.block;
  const hs = await selectObjects(ctx, `Nouveaux objets de « ${r.family.name} »`, (e) => e.type !== '3DSOLID');
  if (!hs.length) return ctx.print('Aucun objet choisi : symbole inchangé.');
  const base = await getPoint(ctx, 'Point de base (point d’insertion du symbole)');
  const entities = toLibUnits(app, r.lib, symbolEntities(app, hs, base));
  if (!entities.length) return ctx.print('Aucun objet 2D : symbole inchangé.');
  const lib = await setSymbolEntities(r.lib, r.family, block, entities);
  const fam = lib.families.find((f) => f.id === r.family.id)!;
  const n = updateCopies(app, lib, fam);
  ctx.print(`« ${fam.name} » redéfini dans « ${lib.name} » (ancienne version sauvegardée)${n ? ` ; ${n} copie(s) du dessin mise(s) à jour` : ''}.`);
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
  const pre = app.takePreselection().filter((h) => isIns(app.doc.get(h)!));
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
  const inserts = (pre.length ? pre.map((h) => app.doc.get(h)!) : app.doc.all().filter(isIns)) as Insert[];
  const group = String(v.group) as BomGroup;
  const rows = buildBom(inserts.map((e) => app.doc.underlays[e.ref]!.name), libraries() ?? [], readTabs(), { group, others: v.others === true });
  if (!rows.length) return ctx.print(inserts.length ? 'Aucun symbole venu des bibliothèques (cochez « blocs hors bibliothèques » pour compter les autres).' : 'Aucun symbole posé.');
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
