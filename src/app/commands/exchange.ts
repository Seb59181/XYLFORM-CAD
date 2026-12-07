/**
 * Échanges : export OBJ et glTF (.glb) des volumes, paquet de transmission (dessin, DXF, PDF des
 * présentations, images des fonds, rapport), comparaison avec une autre version du dessin.
 */
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import type { CommandContext } from '../../core/commands';
import type { Entity } from '../../core/document/Document';
import { readDxf } from '../../io/dxf';
import { writeDxf2000 } from '../../io/dxf2000';
import { exportGlb, exportObj, type SceneObject } from '../../io/exporters/SceneExporters';
import { baseName, extension, saveFile } from '../../io/fileAccess';
import { writePdf } from '../../io/pdf';
import { saveProject } from '../../io/project';
import { cadText } from '../../io/underlays';
import type { AppHost } from '../AppHost';
import { mmPerUnit } from '../layouts';
import { cadExport } from './files';
import { cmd, exportSet, fmt, getKeyword, kw } from './helpers';
import { renderLayouts } from './layouts';

type Solid3D = Extract<Entity, { type: '3DSOLID' }>;

// ---------------------------------------------------------------------------------------------
// EXPORTOBJ, EXPORTGLTF
// ---------------------------------------------------------------------------------------------

function sceneObjects(app: AppHost): SceneObject[] {
  const es = exportSet(app, (e) => e.type === '3DSOLID') as Solid3D[];
  return es.map((e) => ({ name: e.name || `Corps ${e.handle}`, positions: e.display.positions, indices: e.display.indices, color: app.doc.colorOf(e) }));
}

const exportObjCmd = cmd('EXPORTOBJ', 'EXPORTOBJ', ['OBJOUT', 'EOBJ'], 'Exporte les volumes en OBJ (un objet par corps, couleurs par sommet), lu par les logiciels de rendu et de modélisation', async (ctx, app) => {
  const objs = sceneObjects(app);
  if (!objs.length) return ctx.print('Aucun volume 3D à exporter.');
  const text = exportObj(objs, `Xylform CAD — ${app.doc.fileName}`);
  const f = await saveFile(text, { name: `${baseName(app.doc.fileName)}.obj`, mime: 'model/obj', description: 'Maillage OBJ', extensions: ['.obj'] });
  if (f) ctx.print(`${objs.length} corps exporté(s) dans ${f.name} (${fmt(text.length / 1024, 1)} Ko, unités du dessin).`);
});

const exportGltfCmd = cmd('EXPORTGLTF', 'EXPORTGLTF', ['GLTFOUT', 'EGLTF', 'EXPORTGLB'], 'Exporte les volumes en glTF binaire (.glb) avec leurs couleurs : visionneuses web, réalité augmentée, moteurs 3D', async (ctx, app) => {
  const objs = sceneObjects(app);
  if (!objs.length) return ctx.print('Aucun volume 3D à exporter.');
  const data = exportGlb(objs, mmPerUnit(app) / 1000);
  const f = await saveFile(data, { name: `${baseName(app.doc.fileName)}.glb`, mime: 'model/gltf-binary', description: 'glTF binaire', extensions: ['.glb'] });
  if (f) ctx.print(`${objs.length} corps exporté(s) dans ${f.name} (${fmt(data.length / 1024, 1)} Ko, mètres).`);
});

// ---------------------------------------------------------------------------------------------
// PAQUET
// ---------------------------------------------------------------------------------------------

const IMG_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, '_');

const transmit = cmd('ETRANSMIT', 'PAQUET', ['PAQUETTRANSMISSION', 'TRANSMETTRE'], 'Paquet de transmission : un ZIP avec le dessin, une copie DXF, le PDF des présentations, les images des fonds de plan et un rapport', async (ctx, app) => {
  const name = baseName(app.doc.fileName);
  const files: Zippable = {};
  ctx.print('Préparation du paquet…');
  files[`${name}.xcad`] = await saveProject(app);
  const input = cadExport(app);
  if (input) files[`${name}.dxf`] = strToU8(writeDxf2000(input));
  let pdfPages = 0;
  if (app.doc.layouts.length) {
    const withPdf = (await getKeyword(ctx, `Joindre le PDF des ${app.doc.layouts.length} présentation(s) ?`, [kw('Yes', 'Oui', 'O'), kw('No', 'Non', 'N')], 'Yes')) === 'Yes';
    if (withPdf) {
      const pages = await renderLayouts(app, app.doc.layouts);
      if (pages?.length) {
        files[`${name}.pdf`] = writePdf(pages, name);
        pdfPages = pages.length;
      }
    }
  }
  const underlays = Object.values(app.doc.underlays).filter((u) => u.kind !== 'block');
  for (const u of underlays) if (u.image) files[`Fonds de plan/${safe(u.name)}.${IMG_EXT[u.image.mime] ?? 'img'}`] = u.image.data;
  const all = app.doc.all();
  const count = new Map<string, number>();
  for (const e of all) count.set(e.type, (count.get(e.type) ?? 0) + 1);
  const now = new Date();
  const report = [
    `Paquet de transmission — ${app.doc.fileName}`,
    `Créé le ${now.toLocaleDateString('fr-FR')} à ${now.toLocaleTimeString('fr-FR')} avec Xylform CAD.`,
    '',
    'Contenu :',
    `  ${name}.xcad : dessin complet (ouvrir avec Xylform CAD)`,
    ...(input ? [`  ${name}.dxf : copie DXF 2000 (${input.entities.length} objets) pour les autres logiciels`] : []),
    ...(pdfPages ? [`  ${name}.pdf : ${pdfPages} page(s) des présentations`] : []),
    ...underlays.filter((u) => u.image).map((u) => `  Fonds de plan/${safe(u.name)} : image d’origine`),
    '',
    `Objets : ${all.length} (${[...count].map(([t, n]) => `${t} ${n}`).join(', ')})`,
    `Calques : ${app.doc.layers.length} — ${app.doc.layers.map((l) => l.name).join(', ')}`,
    `Fonds de plan : ${underlays.length ? underlays.map((u) => `${u.name} (${u.kind}, ${u.fileName})`).join(', ') : 'aucun'}`,
    `Blocs : ${Object.values(app.doc.underlays).filter((u) => u.kind === 'block').length}`,
    `Présentations : ${app.doc.layouts.map((l) => l.name).join(', ') || 'aucune'}`,
    ...(Object.keys(app.doc.props).length ? ['', 'Propriétés du dessin :', ...Object.entries(app.doc.props).map(([k, v]) => `  ${k} : ${v}`)] : []),
  ].join('\r\n');
  files['LISEZMOI.txt'] = strToU8('﻿' + report + '\r\n');
  const zip = zipSync(files, { level: 6 });
  const f = await saveFile(zip, { name: `${name}-paquet.zip`, mime: 'application/zip', description: 'Paquet ZIP', extensions: ['.zip'] });
  if (f) ctx.print(`Paquet ${f.name} : ${Object.keys(files).length} fichier(s), ${fmt(zip.length / 1024, 1)} Ko.`);
});

// ---------------------------------------------------------------------------------------------
// COMPARER
// ---------------------------------------------------------------------------------------------

const round = (v: unknown): unknown => {
  if (typeof v === 'number') return Math.round(v * 1e4) / 1e4;
  if (Array.isArray(v)) return v.map(round);
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) {
      if (k === 'handle' || k === 'display' || k === 'shapeId' || k === 'brep' || k === 'mesh' || k === 'assoc') continue;
      o[k] = round((v as Record<string, unknown>)[k]);
    }
    return o;
  }
  return v;
};

/** Empreinte d'un objet indépendante de son identifiant (géométrie, calque, propriétés). */
export function entitySignature(e: object): string {
  const x = e as Entity;
  // une ligne parcourue à l'envers reste la même ligne
  if (x.type === 'LINE') {
    const [a, b] = [x.start, x.end].map((p) => JSON.stringify(round(p))).sort();
    return JSON.stringify(round({ ...x, start: a, end: b }));
  }
  return JSON.stringify(round(e));
}

/** Objets ajoutés (dans `current` seulement) et retirés (dans `other` seulement). */
export function compareEntities(current: object[], other: object[]): { added: number[]; removed: number[]; same: number } {
  const bag = new Map<string, number[]>();
  other.forEach((e, i) => {
    const s = entitySignature(e);
    const l = bag.get(s);
    if (l) l.push(i);
    else bag.set(s, [i]);
  });
  const added: number[] = [];
  let same = 0;
  current.forEach((e, i) => {
    const l = bag.get(entitySignature(e));
    if (l?.length) l.pop(), same++;
    else added.push(i);
  });
  const removed = [...bag.values()].flat().sort((a, b) => a - b);
  return { added, removed, same };
}

async function readOther(ctx: CommandContext, app: AppHost): Promise<{ name: string; entities: object[] } | null> {
  const file = await app.ui.openFile('.xcad,.dxf,.dwg');
  if (!file) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = extension(file.name);
  if (ext === 'xcad' || ext === 'sebcad' || ext === 'ncad') {
    const json = JSON.parse(strFromU8(unzipSync(bytes)['document.json']!)) as { entities: object[] };
    return { name: file.name, entities: json.entities };
  }
  const text = await cadText(bytes, ext, (m) => ctx.print(m));
  return { name: file.name, entities: readDxf(text).entities };
}

const LAYER_REMOVED = 'COMPARER-Retirés';

const compare = cmd('DWGCOMPARE', 'COMPARER', ['COMPARAISON', 'COMPAREDESSINS', 'DIFF'], 'Compare le dessin à une autre version (.xcad, .dxf, .dwg) : objets ajoutés sélectionnés, objets retirés recopiés en rouge sur un calque à part', async (ctx, app) => {
  const other = await readOther(ctx, app);
  if (!other) return;
  const mine = app.doc.all();
  const ext = extension(other.name);
  // un DXF/DWG relu n'a pas les mêmes noms de calques ni propriétés : comparaison sur la géométrie seule
  const geomOnly = ext === 'dxf' || ext === 'dwg';
  const strip = (e: object) => (geomOnly ? (({ layer: _l, color: _c, lineweight: _w, linetype: _t, ...r }) => r)(e as Record<string, unknown>) : e);
  const cur = mine.filter((e) => e.type !== '3DSOLID' || !geomOnly);
  const oth = other.entities.filter((e) => (e as Entity).type !== '3DSOLID' || !geomOnly);
  const r = compareEntities(cur.map(strip), oth.map(strip));
  const removed = r.removed.map((i) => oth[i] as Entity).filter((e) => e.type !== '3DSOLID' && (e.type !== 'UNDERLAY' || !!app.doc.underlays[e.ref]));
  app.doc.transaction('Comparer', () => {
    if (removed.length && !app.doc.layer(LAYER_REMOVED)) app.doc.addLayer(LAYER_REMOVED, '#ff4d4f');
    for (const e of removed) {
      const { handle: _h, ...rest } = e as Entity & Record<string, unknown>;
      app.addEntity({ ...(rest as object), layer: LAYER_REMOVED, color: '#ff4d4f' } as never);
    }
  });
  app.selection.set(r.added.map((i) => cur[i]!.handle));
  ctx.print(`Comparaison avec ${other.name} : ${r.same} identique(s), ${r.added.length} ajouté(s) ou modifié(s) (sélectionnés), ${r.removed.length} retiré(s)${removed.length ? ` (recopiés en rouge sur le calque « ${LAYER_REMOVED} »)` : ''}.`);
  if (r.removed.length > removed.length) ctx.print(`${r.removed.length - removed.length} volume(s) 3D retiré(s) non recopié(s).`);
  ctx.print('Ctrl+Z retire les copies rouges.');
});

export const exchangeCommands = [exportObjCmd, exportGltfCmd, transmit, compare];
