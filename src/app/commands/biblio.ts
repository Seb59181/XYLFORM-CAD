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
import { underlayEntities, unitScale } from '../../core/entities/underlay';
import { tradeLabel, TRADES, type Classification, type TradeId } from '../../core/biblio/classify';
import { buildLibrary, symbolCount, symbolFor, type BiblioFamily, type BiblioLibrary } from '../../core/biblio/library';
import type { DeviceInfo } from '../../core/mep/types';
import { DEVICES } from '../../core/mep/elec';
import { readDxfLibrary } from '../../io/dxf';
import { cadText } from '../../io/underlays';
import { saveFile } from '../../io/fileAccess';
import { backupDate, backupFileName, deleteLibrary, exportXlib, getBackup, importXlib, libraries, libraryId, loadBackups, loadLibraries, mergeFavorites, pushRecent, restoreBackup, saveLibrary, type BackupReason, type PlacementSettings } from '../biblio';
import type { AppHost } from '../AppHost';
import { blockDefs, defineBlock } from './blocks';
import { getNumber, getPointOrKeyword, getString, kw } from './helpers';
import { fromMm, mepCmd, updateDeviceLabel, type Insert } from './mepCommon';

const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------
// Demande de pose venue de la palette
// ---------------------------------------------------------------------------

interface PlaceRequest {
  lib: string;
  family: string;
  settings: PlacementSettings;
  /** Calque imposé (sinon celui du symbole dans la bibliothèque). */
  layer?: string;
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
  if (!app.settings.metier) return false;
  if (active) {
    active.rotate();
    return true;
  }
  if (!app.processor.isIdle || !app.selection.size) return false;
  const hs = app.selection.list().filter((h) => {
    const e = app.doc.get(h);
    return e?.type === 'UNDERLAY' && app.doc.underlays[e.ref]?.kind === 'block' && !app.doc.layer(e.layer)?.locked;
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

const placeCmd = mepCmd('BIBLIOPLACE', 'BIBLIOPOSER', [], 'Pose le symbole choisi dans la palette Bibliothèques (accrochages aux objets, hauteur Z, Tab = rotation de 90° ; Entrée pour terminer)', async (ctx, app) => {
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
  const layerName = req.layer?.trim() || sym.layer;
  let rotation = s.rotation * DEG;
  let count = 0;
  active = {
    rotate: () => {
      rotation = normAngle(rotation + Math.PI / 2);
      app.emit('prompt');
    },
  };
  const lift = (p: Vec3): Vec3 => ({ ...p, z: p.z + fromMm(app, s.heightMm) });
  try {
    for (;;) {
      const r = await getPointOrKeyword(ctx, `Point d’insertion de « ${family.name} » (Tab = +90°, Z = ${s.heightMm} mm)${count ? ', Entrée pour terminer' : ''}`, {
        noRubberBand: true,
        allowNone: count > 0,
        keywords: [kw('Rotate', 'Rotation', 'R'), kw('Height', 'HauteurZ', 'H'), kw('Scale', 'Échelle', 'E')],
        preview: (p: Vec3) => ghost(def, lift(p), s.scale * unit, rotation),
      });
      if (r.keyword === 'Rotate') {
        const v = await getNumber(ctx, 'Rotation (°)', { defaultValue: rotation / DEG });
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
      if (!r.point) break;
      const position = lift(r.point);
      app.doc.transaction('Symbole', () => {
        const layer = app.doc.layer(layerName) ? layerName : app.doc.addLayer(layerName, lib.layers.find((l) => l.name === layerName)?.color ?? '#ffffff');
        const mep: DeviceInfo | undefined = family.device ? { kind: 'device', device: family.device, circuit: '', power: DEVICES[family.device].power } : undefined;
        const h = app.addEntity({ type: 'UNDERLAY', ref: def.id, position, scale: s.scale * unit, rotation, bounds: def.bounds, layer, ...(mep ? { mep } : {}) } as NewEntity);
        if (mep) updateDeviceLabel(app, app.doc.get(h) as Insert);
      });
      count++;
    }
  } finally {
    active = null;
  }
  if (count) pushRecent(lib.id, family, { ...s, rotation: rotation / DEG });
  ctx.print(count ? `${count} × ${family.name}.` : 'Aucun symbole posé.');
});

// ---------------------------------------------------------------------------
// Palette, import, export
// ---------------------------------------------------------------------------

const biblio = mepCmd('LIBRARY', 'BIBLIO', ['BIBLIOTHEQUE', 'BIBLIOTHEQUES'], 'Palette Bibliothèques métier : symboles électricité et CVC classés par métier puis par type, variantes, favoris', async (_ctx, app) => {
  if (app.settings.panel !== 'biblio') app.showPanel('biblio');
});

const ext = (name: string) => name.toLowerCase().split('.').pop() ?? '';

/** Lit un fichier de bibliothèque (DWG, DXF ou .xlib) et la garde sur l'ordinateur. */
export async function importLibraryFile(ctx: CommandContext, app: AppHost, file: File): Promise<BiblioLibrary | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = ext(file.name);
  if (kind === 'xlib') {
    const { libraries: libs, favorites } = await importXlib(bytes);
    for (const lib of libs) {
      const bak = await saveLibrary(lib);
      ctx.print(`Bibliothèque « ${lib.name} » ${bak ? 'mise à jour (ancienne version sauvegardée)' : 'ajoutée'} : ${lib.families.length} familles, ${symbolCount(lib)} symboles.`);
    }
    const n = mergeFavorites(favorites);
    if (n) ctx.print(`${n} favori(s) ajouté(s).`);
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
  ctx.print(`Bibliothèque « ${name} » ${replaced ? 'mise à jour (ancienne version sauvegardée)' : 'ajoutée'} : ${library.families.length} familles, ${report.kept} symboles (${[...new Set(library.families.map((f) => tradeLabel(f.trade)))].join(', ')}).`);
  return library;
}

const importCmd = mepCmd('LIBRARYIMPORT', 'BIBLIOIMPORT', ['IMPORTBIBLIO'], 'Ajoute une bibliothèque de symboles : blocs d’un DWG/DXF classés par métier et par type (ou fichier .xlib) ; gardée sur cet ordinateur', async (ctx, app) => {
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

const exportCmd = mepCmd('LIBRARYEXPORT', 'BIBLIOEXPORT', ['EXPORTBIBLIO'], 'Enregistre une bibliothèque, ou toutes, en fichier .xlib avec leurs favoris (copie de sécurité, partage avec un autre poste)', async (ctx, app) => {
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

const removeCmd = mepCmd('LIBRARYREMOVE', 'BIBLIORETIRER', ['BIBLIOSUPPRIMER'], 'Supprime une bibliothèque de cet ordinateur, après confirmation ; une sauvegarde datée est gardée pour la restaurer', async (ctx, app) => {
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

const restoreCmd = mepCmd('LIBRARYRESTORE', 'BIBLIORESTAURER', ['BIBLIOSAUVEGARDES'], 'Liste les sauvegardes datées des bibliothèques (faites à chaque suppression ou remplacement) et en restaure une', async (ctx, app) => {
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

export const biblioCommands = [biblio, importCmd, exportCmd, removeCmd, restoreCmd, placeCmd];
