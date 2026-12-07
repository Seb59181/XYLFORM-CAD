/**
 * Tableaux : TABLEAU (vide, depuis un CSV ou depuis les attributs des blocs), MODIFTABLEAU
 * (cellules, lignes, colonnes, largeurs, titre, export CSV).
 */
import type { CommandContext, Vec3 } from '../../core/commands';
import type { Entity, NamedGroup } from '../../core/document/Document';
import { cellAt, cellValue, emptyTable, fitColumns, parseCsv, tableEntities, tableToCsv, type TableData, type TableRef } from '../../core/tables';
import { baseName, saveFile } from '../../io/fileAccess';
import { extractAttributes } from '../attributes';
import type { AppHost } from '../AppHost';
import { cmd, fmt, getDistance, getKeyword, getNumber, getPoint, getPointOrKeyword, getString, kw, pickRequired } from './helpers';

type Insert = Extract<Entity, { type: 'UNDERLAY' }>;

const tableSize = (d: TableData) => ({ w: d.colWidths.reduce((a, b) => a + b, 0), h: (d.cells.length + (d.title ? 1 : 0)) * d.rowHeight });

function freeTableName(app: AppHost): string {
  let i = 1;
  while (app.doc.groups.some((g) => g.name.toLocaleLowerCase('fr') === `tableau${i}`)) i++;
  return `Tableau${i}`;
}

/** Dessine un tableau et crée son groupe ; renvoie le nom du groupe. */
export function placeTable(app: AppHost, data: TableData, origin: Vec3, name = freeTableName(app)): string {
  const table: TableRef = { data, origin };
  app.doc.transaction('Tableau', () => {
    const handles = tableEntities(data, origin).map((e) => app.addEntity(e));
    app.doc.setGroups([...app.doc.groups, { name, handles, selectable: true, table }], 'Tableau');
  });
  return name;
}

/** Redessine le tableau du groupe avec de nouvelles données. */
export function rebuildTable(app: AppHost, g: NamedGroup, data: TableData): NamedGroup {
  const table: TableRef = { data, origin: g.table!.origin };
  let out = g;
  app.doc.transaction('Modifier le tableau', () => {
    const layer = app.doc.get(g.handles[0] ?? '')?.layer;
    for (const h of g.handles) app.doc.removeEntity(h);
    const handles = tableEntities(data, table.origin, layer).map((e) => app.addEntity(e));
    out = { ...g, handles, table };
    app.doc.setGroups(app.doc.groups.map((x) => (x.name === g.name ? out : x)), 'Modifier le tableau');
  });
  return out;
}

/** Groupe du tableau contenant l'objet ; le coin haut gauche suit le tableau s'il a été déplacé. */
export function tableOf(app: AppHost, handle: string): NamedGroup | undefined {
  const g = app.doc.groups.find((x) => x.table && x.handles.includes(handle));
  if (!g) return undefined;
  let x = Infinity, y = -Infinity, z = g.table!.origin.z;
  for (const h of g.handles) {
    const e = app.doc.get(h);
    if (e?.type !== 'LINE') continue;
    for (const p of [e.start, e.end]) (x = Math.min(x, p.x)), (y = Math.max(y, p.y)), (z = p.z);
  }
  return Number.isFinite(x) && Number.isFinite(y) ? { ...g, table: { ...g.table!, origin: { x, y, z } } } : g;
}

const toCells = (columns: string[], rows: (string | number)[][]) => [columns, ...rows.map((r) => r.map((v) => (typeof v === 'number' ? String(v).replace('.', ',') : v)))];

const table = cmd('TABLE', 'TABLEAU', ['TB', 'TABLEAUX'], 'Tableau dans le dessin : vide, depuis un fichier CSV (tableur) ou depuis les attributs des blocs (nomenclature) ; formules =SOMME, =NB, =MOYENNE', async (ctx, app) => {
  const src = await getKeyword(ctx, 'Contenu', [kw('Empty', 'Vide', 'V'), kw('Csv', 'Csv', 'C', 'Fichier CSV d’un tableur'), kw('Attributes', 'Attributs', 'A', 'Nomenclature des blocs et de leurs attributs')], 'Empty');
  const th = app.sysvars.TEXTSIZE > 0 ? app.sysvars.TEXTSIZE : 2.5;
  let data: TableData;
  if (src === 'Empty') {
    const rows = (await getNumber(ctx, 'Nombre de lignes (en-tête compris)', { defaultValue: 5, integer: true, allowZero: false })) as number;
    const cols = (await getNumber(ctx, 'Nombre de colonnes', { defaultValue: 4, integer: true, allowZero: false })) as number;
    data = emptyTable(Math.min(500, rows), Math.min(60, cols), th, th * 12);
  } else if (src === 'Csv') {
    const f = await app.ui.openFile('.csv,.txt,.tsv');
    if (!f) return;
    const cells = parseCsv(await f.text());
    if (!cells.length) return ctx.print('Fichier vide.');
    data = { ...emptyTable(cells.length, cells[0]!.length, th), cells };
    data.colWidths = fitColumns(data);
  } else {
    const isIns = (e: Entity) => e.type === 'UNDERLAY' && app.doc.underlays[e.ref]?.kind === 'block';
    const inserts = app.doc.all().filter(isIns) as Insert[];
    if (!inserts.length) return ctx.print('Aucune copie de bloc dans le dessin.');
    const t = extractAttributes(inserts, app.doc.underlays, 'comptage');
    data = { ...emptyTable(1, t.columns.length, th), cells: toCells(t.columns, t.rows) };
    data.cells.push([...Array(t.columns.length - 1).fill(''), '=SOMME']);
    data.cells[data.cells.length - 1]![0] = 'Total';
    data.colWidths = fitColumns(data);
  }
  const title = await getString(ctx, 'Titre (Entrée : sans titre)', src === 'Attributes' ? 'Nomenclature' : '');
  if (title) data.title = title;
  const { w, h } = tableSize(data);
  const o = await getPoint(ctx, 'Coin haut gauche du tableau', {
    noRubberBand: true,
    preview: (p) => [[p, { x: p.x + w, y: p.y, z: p.z }, { x: p.x + w, y: p.y - h, z: p.z }, { x: p.x, y: p.y - h, z: p.z }, p]],
  });
  const name = placeTable(app, data, o);
  ctx.print(`${name} : ${data.cells.length} ligne(s) × ${data.colWidths.length} colonne(s). MODIFTABLEAU pour le modifier.`);
});

async function pickCell(ctx: CommandContext, app: AppHost, g: NamedGroup, message: string) {
  for (;;) {
    const p = await getPoint(ctx, message);
    const c = cellAt(g.table!, p);
    if (c) return c;
    ctx.print('Cliquez dans une cellule du tableau.');
  }
}

const tableEdit = cmd('TABLEDIT', 'MODIFTABLEAU', ['MODIFIERTABLEAU', 'EDITTABLEAU'], 'Modifie un tableau : texte des cellules, ajout et suppression de lignes et colonnes, largeurs, titre, export CSV', async (ctx, app) => {
  const { e } = await pickRequired(ctx, 'Choisissez un tableau', (x) => !!tableOf(app, x.handle));
  let g = tableOf(app, e.handle)!;
  for (;;) {
    const d = g.table!.data;
    const r = await getPointOrKeyword(ctx, 'Cliquez une cellule à modifier ou', {
      keywords: [
        kw('AddRow', 'AjoutLigne', 'AL', 'Ligne insérée sous la cellule cliquée'),
        kw('AddColumn', 'AjoutColonne', 'AC', 'Colonne insérée à droite de la cellule cliquée'),
        kw('DeleteRow', 'SupprLigne', 'SL'),
        kw('DeleteColumn', 'SupprColonne', 'SC'),
        kw('Width', 'Largeur', 'L', 'Largeur d’une colonne'),
        kw('Fit', 'Ajuster', 'AJ', 'Largeurs adaptées aux textes'),
        kw('Title', 'Titre', 'T'),
        kw('Csv', 'Csv', 'CSV', 'Enregistre le tableau en CSV'),
      ],
      allowNone: true,
    });
    if (!r.keyword && !r.point) return;
    const next: TableData = { ...d, cells: d.cells.map((row) => [...row]), colWidths: [...d.colWidths], ...(d.align ? { align: [...d.align] } : {}) };
    if (r.point) {
      const c = cellAt(g.table!, r.point);
      if (!c) {
        ctx.print('Cliquez dans une cellule du tableau.');
        continue;
      }
      if (c.row < 0) {
        const t = await getString(ctx, 'Titre', d.title ?? '');
        if (t === null) continue;
        next.title = t || undefined;
      } else {
        const t = await getString(ctx, `Cellule ${c.row + 1},${c.col + 1} (=SOMME, =NB, =MOYENNE : calcul sur la colonne au-dessus)`, d.cells[c.row]![c.col] ?? '');
        if (t === null) continue;
        next.cells[c.row]![c.col] = t;
      }
    } else if (r.keyword === 'AddRow' || r.keyword === 'DeleteRow' || r.keyword === 'AddColumn' || r.keyword === 'DeleteColumn' || r.keyword === 'Width') {
      const c = await pickCell(ctx, app, g, r.keyword === 'AddRow' ? 'Cellule au-dessus de la nouvelle ligne' : r.keyword === 'AddColumn' ? 'Cellule à gauche de la nouvelle colonne' : 'Cellule de la ligne ou colonne');
      const row = Math.max(0, c.row);
      if (r.keyword === 'AddRow') next.cells.splice(row + 1, 0, Array(d.colWidths.length).fill(''));
      else if (r.keyword === 'DeleteRow') {
        if (next.cells.length < 2) continue;
        next.cells.splice(row, 1);
      } else if (r.keyword === 'AddColumn') {
        next.cells.forEach((x) => x.splice(c.col + 1, 0, ''));
        next.colWidths.splice(c.col + 1, 0, d.colWidths[c.col]!);
        next.align?.splice(c.col + 1, 0, 'left');
      } else if (r.keyword === 'DeleteColumn') {
        if (next.colWidths.length < 2) continue;
        next.cells.forEach((x) => x.splice(c.col, 1));
        next.colWidths.splice(c.col, 1);
        next.align?.splice(c.col, 1);
      } else {
        const w = (await getDistance(ctx, `Largeur de la colonne ${c.col + 1}`, { defaultValue: d.colWidths[c.col], allowZero: false })) as number;
        next.colWidths[c.col] = w;
      }
    } else if (r.keyword === 'Fit') next.colWidths = fitColumns(d);
    else if (r.keyword === 'Title') {
      const t = await getString(ctx, 'Titre (vide : aucun)', d.title ?? '');
      if (t === null) continue;
      next.title = t || undefined;
    } else if (r.keyword === 'Csv') {
      const f = await saveFile(tableToCsv(d), { name: `${baseName(app.doc.fileName)}-${g.name}.csv`, mime: 'text/csv', description: 'Tableau CSV', extensions: ['.csv'] });
      if (f) ctx.print(`Tableau enregistré dans ${f.name}.`);
      continue;
    }
    g = rebuildTable(app, g, next);
    ctx.print(`${g.name} : ${next.cells.length} × ${next.colWidths.length}, largeur ${fmt(tableSize(next).w)}.`);
  }
});

export { cellValue };
export const tableCommands = [table, tableEdit];
