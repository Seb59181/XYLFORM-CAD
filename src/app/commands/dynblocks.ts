/**
 * Blocs dynamiques : BLOCDYN pose un symbole paramétré (porte, fenêtre, table, lit, radiateur,
 * escalier, bouche de ventilation) ; MODIFDYN, le double-clic ou la palette Propriétés changent
 * ses paramètres (largeur, hauteur, variantes) sans le redessiner.
 */
import type { Vec3 } from '../../core/commands';
import { CommandCancelled } from '../../core/commands';
import type { Entity, NewEntity, UnderlayDef } from '../../core/document/Document';
import { DYN_FAMILIES, dynEntities, dynFamily, dynKey, dynParams, dynSummary, type DynRef } from '../../core/dynblocks';
import type { AppHost, FormField } from '../AppHost';
import { cmd, getKeyword, getNumber, getPointOrKeyword, kw, pickEntity } from './helpers';
import { MM_PER_UNIT, type LengthUnit } from '../../io/exporters/PrintPreparation';
import { drawingUnit } from '../printCheck';
import { boundsOf, underlayEntities } from '../../core/entities/underlay';
import { curvePoints } from '../../core/entities/geometry';

type Insert = Extract<Entity, { type: 'UNDERLAY' }>;

/** Unités du dessin par millimètre. */
const unitsPerMm = (app: AppHost) => 1 / (MM_PER_UNIT[drawingUnit(app.sysvars.INSUNITS) as LengthUnit] ?? 1);

/** Définition de bloc pour un jeu de paramètres : réutilisée si elle existe, créée sinon. */
export function dynDef(app: AppHost, r: DynRef): UnderlayDef {
  const f = dynFamily(r.family);
  if (!f) throw new Error(`Famille de bloc dynamique inconnue : ${r.family}`);
  const params = dynParams(f, r.params);
  const name = dynKey(r.family, params);
  const found = Object.values(app.doc.underlays).find((d) => d.kind === 'block' && d.dyn === r.family && d.name === name);
  if (found) return found;
  const entities = dynEntities({ family: r.family, params }, unitsPerMm(app));
  let i = 1;
  while (app.doc.underlays[`D${i}`]) i++;
  const def: UnderlayDef = { id: `D${i}`, name, kind: 'block', fileName: '', loaded: true, fade: 0, monochrome: false, entities, layers: [], bounds: boundsOf(entities), loadedAt: Date.now(), dyn: r.family };
  app.doc.setUnderlayDef(def, 'Bloc dynamique');
  return def;
}

/** Supprime les définitions dynamiques qui n'ont plus de copie. */
export function purgeDynDefs(app: AppHost): void {
  for (const d of Object.values(app.doc.underlays)) if (d.dyn && !app.doc.underlayInstances(d.id).length) app.doc.removeUnderlayDef(d.id);
}

/** Change les paramètres d'une copie (nouvelle définition au besoin). */
export function setDynParams(app: AppHost, handle: string, params: Record<string, number | string>): void {
  const e = app.doc.get(handle);
  if (e?.type !== 'UNDERLAY' || !e.dyn) return;
  const f = dynFamily(e.dyn.family);
  if (!f) return;
  const dyn: DynRef = { family: f.id, params: dynParams(f, { ...e.dyn.params, ...params }) };
  app.doc.transaction('Bloc dynamique', () => {
    const def = dynDef(app, dyn);
    app.doc.replaceEntity(handle, { ref: def.id, bounds: def.bounds, dyn } as Partial<NewEntity>);
    purgeDynDefs(app);
  });
}

/** Champs du formulaire d'une copie (palette Propriétés, MODIFDYN). */
export function dynFields(e: Entity): FormField[] | null {
  if (e.type !== 'UNDERLAY' || !e.dyn) return null;
  const f = dynFamily(e.dyn.family);
  if (!f) return null;
  const p = dynParams(f, e.dyn.params);
  return f.params.map((d) => (d.type === 'select' ? { key: d.key, label: d.label, type: 'select' as const, value: String(p[d.key]), options: d.options! } : { key: d.key, label: d.label, type: 'number' as const, value: Number(p[d.key]), min: d.min, max: d.max, step: d.step }));
}

/** Formulaire des paramètres d'une copie ; vrai si modifié. */
export async function editDyn(app: AppHost, e: Insert): Promise<boolean> {
  const fields = dynFields(e);
  if (!fields || !e.dyn) return false;
  const v = await app.ui.form({ title: `${dynFamily(e.dyn.family)?.label ?? 'Bloc dynamique'} — paramètres`, fields, ok: 'Appliquer' });
  if (!v) return false;
  setDynParams(app, e.handle, v as Record<string, number | string>);
  return true;
}

const lastParams: Record<string, Record<string, number | string>> = {};
let lastFamily = 'porte';
let rotation = 0;

const FAMILY_KW = DYN_FAMILIES.map((f, i) => kw(f.id, f.label.split(' ')[0]!.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), ['PO', 'FE', 'TA', 'LI', 'RA', 'ES', 'BO'][i] ?? f.id.toUpperCase(), f.hint));

const place = cmd('DYNBLOCK', 'BLOCDYN', ['BLOCSDYNAMIQUES', 'BLOCDYNAMIQUE', 'SYMBOLEPARAMETRE'], 'Blocs dynamiques : porte, fenêtre, table et chaises, lit, radiateur, escalier, bouche de ventilation ; largeur, hauteur et variantes réglables à la pose puis à tout moment (Propriétés, double-clic, MODIFDYN)', async (ctx, app) => {
  const id = await getKeyword(ctx, 'Famille', FAMILY_KW, lastFamily);
  const f = dynFamily(id)!;
  lastFamily = f.id;
  const p0 = dynParams(f, lastParams[f.id]);
  const v = await app.ui.form({ title: `${f.label} — paramètres`, intro: `${f.hint}. Les valeurs restent modifiables après la pose (palette Propriétés ou double-clic).`, fields: f.params.map((d) => (d.type === 'select' ? { key: d.key, label: d.label, type: 'select' as const, value: String(p0[d.key]), options: d.options! } : { key: d.key, label: d.label, type: 'number' as const, value: Number(p0[d.key]), min: d.min, max: d.max, step: d.step })), ok: 'Poser' });
  if (!v) throw new CommandCancelled();
  const params = dynParams(f, v as Record<string, number | string>);
  lastParams[f.id] = params;
  const def = dynDef(app, { family: f.id, params });
  const outline = (p: Vec3) =>
    underlayEntities({ type: 'UNDERLAY', handle: '', layer: '', ref: def.id, position: p, scale: 1, rotation, bounds: def.bounds }, def).flatMap((e) => {
      try {
        return curvePoints(e);
      } catch {
        return [];
      }
    });
  let n = 0;
  for (;;) {
    const r = await getPointOrKeyword(ctx, `${dynSummary({ family: f.id, params })} : point d’insertion, Entrée pour terminer`, { keywords: [kw('Rotation', 'Rotation', 'R', 'Angle de pose')], allowNone: true, preview: outline });
    if (r.keyword === 'Rotation') {
      const a = await getNumber(ctx, 'Rotation (°)', { defaultValue: (rotation * 180) / Math.PI, allowZero: true, allowNegative: true });
      if (typeof a === 'number') rotation = (a * Math.PI) / 180;
      continue;
    }
    if (!r.point) break;
    app.addEntity({ type: 'UNDERLAY', ref: def.id, position: r.point, scale: 1, rotation, bounds: def.bounds, dyn: { family: f.id, params } } as NewEntity);
    n++;
  }
  if (n) ctx.print(`${n} ${f.label.toLowerCase()}(s) posée(s). Sélectionnez-en une pour changer ses dimensions dans les Propriétés.`);
});

const edit = cmd('DYNEDIT', 'MODIFDYN', ['MODIFBLOCDYN', 'PARAMDYN'], 'Change les paramètres d’un bloc dynamique posé (largeur, hauteur, variante) ; les copies choisies passent toutes aux nouvelles valeurs', async (ctx, app) => {
  const pre = app.takePreselection((h) => !!dynFields(app.doc.get(h)!));
  let targets = pre.map((h) => app.doc.get(h)).filter((e): e is Insert => e?.type === 'UNDERLAY' && !!e.dyn);
  if (!targets.length) {
    const r = await pickEntity(ctx, 'Choisissez un bloc dynamique', { filter: (x) => !!dynFields(x) });
    if (!r || typeof r !== 'object') throw new CommandCancelled();
    const e = app.doc.get(r.handle);
    if (e?.type === 'UNDERLAY' && e.dyn) targets = [e];
  }
  if (!targets.length) return;
  const first = targets[0]!;
  const same = targets.filter((t) => t.dyn!.family === first.dyn!.family);
  const fields = dynFields(first)!;
  const v = await app.ui.form({ title: `${dynFamily(first.dyn!.family)?.label} — ${same.length > 1 ? `${same.length} copies` : 'paramètres'}`, fields, ok: 'Appliquer' });
  if (!v) return;
  app.doc.transaction('Bloc dynamique', () => {
    for (const t of same) setDynParams(app, t.handle, v as Record<string, number | string>);
  });
  ctx.print(`${same.length} bloc(s) dynamique(s) modifié(s).`);
});

export const dynBlockCommands = [place, edit];
