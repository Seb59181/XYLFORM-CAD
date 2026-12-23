/**
 * Propriétés du dessin et champs (PROPSDESSIN, CHAMP), cartouche des présentations (CARTOUCHE),
 * gabarits de dessin (ENREGGABARIT, GABARITS).
 */
import type { CommandContext } from '../../core/commands';
import type { PrintLayout } from '../../core/document/Document';
import { attrDefs } from '../../core/entities/underlay';
import { AUTO_FIELDS, DRAWING_PROPS, expandFields, fieldCode, fieldKey, LAYOUT_FIELDS } from '../../core/fields';
import { baseName, saveFile } from '../../io/fileAccess';
import type { AppHost, FormField } from '../AppHost';
import { clearTitleBlock, layoutResolver, newLayout } from '../layouts';
import { applyTemplate, BLANK, defaultTemplate, fromBase64, putTemplate, readTemplates, removeTemplate, setDefaultTemplate, templateBytes, templateList, TEMPLATE_EXT, toBase64 } from '../templates';
import { TITLE_BLOCK_LAYER, TITLE_BLOCK_MODELS } from '../titleBlocks';
import { blockDefs, defineBlock } from './blocks';
import { cmd, getKeyword, getNumber, getPoint, kw } from './helpers';

// ---------------------------------------------------------------------------------------------
// Propriétés du dessin
// ---------------------------------------------------------------------------------------------

/** « NOM=valeur ; NOM2=valeur » ↔ propriétés personnalisées. */
const customText = (props: Record<string, string>) =>
  Object.entries(props)
    .filter(([k]) => !DRAWING_PROPS.some((p) => p.key === k))
    .map(([k, v]) => `${k}=${v}`)
    .join(' ; ');

function parseCustom(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of s.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const k = fieldKey(part.slice(0, i));
    if (k) out[k] = part.slice(i + 1).trim();
  }
  return out;
}

export async function editDrawingProps(app: AppHost): Promise<boolean> {
  const props = app.doc.props;
  const fields: FormField[] = DRAWING_PROPS.map((p) => ({ key: p.key, label: p.label, type: 'text', value: props[p.key] ?? '' }));
  fields.push({ key: '__custom', label: 'Autres champs', type: 'text', value: customText(props), hint: 'NOM=valeur ; NOM2=valeur… (utilisables par %<NOM>%)' });
  const v = await app.ui.form({
    title: 'Propriétés du dessin',
    intro: 'Ces valeurs remplissent les champs des textes, des attributs et du cartouche : %<TITRE>%, %<AUTEUR>%, %<INDICE>%… Elles sont enregistrées avec le dessin et gardées par les gabarits.',
    fields,
    ok: 'Enregistrer',
  });
  if (!v) return false;
  const next: Record<string, string> = {};
  for (const p of DRAWING_PROPS) {
    const s = String(v[p.key] ?? '').trim();
    if (s) next[p.key] = s;
  }
  Object.assign(next, parseCustom(String(v.__custom ?? '')));
  app.doc.setProps(next);
  return true;
}

const drawingProps = cmd('DWGPROPS', 'PROPSDESSIN', ['PROPRIETESDESSIN', 'PROPDESSIN', 'INFOSDESSIN'], 'Propriétés du dessin (titre, projet, client, auteur, indice…) : valeurs des champs du cartouche et des textes', async (ctx, app) => {
  if (await editDrawingProps(app)) ctx.print('Propriétés du dessin enregistrées ; champs et cartouches mis à jour.');
});

// ---------------------------------------------------------------------------------------------
// Champs
// ---------------------------------------------------------------------------------------------

/** Tous les champs disponibles, avec la valeur actuelle. */
export function availableFields(app: AppHost): { key: string; label: string; value: string }[] {
  const custom = Object.keys(app.doc.props)
    .filter((k) => !DRAWING_PROPS.some((p) => p.key === k))
    .map((k) => ({ key: k, label: k }));
  const layout = app.layoutOpen ? app.doc.printLayout(app.layoutOpen) : app.doc.layouts[0];
  const res = layout ? layoutResolver(app, layout, `1/${app.doc.layouts.length}`) : null;
  const val = (k: string) => (res ? res(k) : undefined) ?? expandFields(fieldCode(k));
  const list = [...DRAWING_PROPS, ...custom, ...AUTO_FIELDS, ...LAYOUT_FIELDS];
  return list.map((f) => ({ ...f, value: val(f.key) ?? '' }));
}

const field = cmd('FIELD', 'CHAMP', ['INSERERCHAMP', 'CHAMPS'], 'Texte à champ : titre, auteur, indice, date, nom du fichier… mis à jour tout seul (code %<NOM>% aussi utilisable dans tout texte)', async (ctx, app) => {
  const list = availableFields(app);
  const v = await app.ui.form({
    title: 'Insérer un champ',
    intro: 'Le texte posé affiche la valeur actuelle du champ et suit ses changements (PROPSDESSIN). Dans l’éditeur de texte, tapez %<NOM>% pour mêler texte et champs.',
    fields: [
      { key: 'field', label: 'Champ', type: 'select', value: list[0]!.key, options: list.map((f) => ({ value: f.key, label: `${f.label}${f.value ? ` — « ${f.value.length > 30 ? f.value.slice(0, 30) + '…' : f.value} »` : ''}` })) },
      { key: 'prefix', label: 'Texte avant (facultatif)', type: 'text', value: '' },
      { key: 'height', label: 'Hauteur du texte', type: 'number', value: app.sysvars.TEXTSIZE, min: 0.01 },
    ],
    ok: 'Placer',
  });
  if (!v) return;
  const key = String(v.field);
  const text = `${String(v.prefix ?? '')}${fieldCode(key)}`;
  const height = Number(v.height) > 0 ? Number(v.height) : app.sysvars.TEXTSIZE;
  const p = await getPoint(ctx, 'Point de départ du texte');
  app.addEntity({ type: 'TEXT', position: p, height, text, rotation: 0 });
  ctx.print(`Champ ${fieldCode(key)} posé : « ${expandFields(text)} ».`);
});

// ---------------------------------------------------------------------------------------------
// Cartouche des présentations
// ---------------------------------------------------------------------------------------------

/** Présentations concernées : celle qui est ouverte, sinon toutes. */
function targetLayouts(app: AppHost): PrintLayout[] {
  const open = app.layoutOpen ? app.doc.printLayout(app.layoutOpen) : undefined;
  return open ? [open] : app.doc.layouts;
}

function setTitleBlock(app: AppHost, layouts: PrintLayout[], id: string | undefined): void {
  app.doc.transaction('Cartouche', () => {
    for (const l of layouts) {
      const { titleBlock: _t, ...rest } = l;
      app.doc.putLayout(clearTitleBlock(app, { ...rest, frame: true, ...(id ? { titleBlock: id } : {}) }));
    }
  });
}

/** Crée (ou recrée) un cartouche modèle dans le dessin. */
export function createTitleBlock(app: AppHost, model = TITLE_BLOCK_MODELS[0]!): string {
  if (!app.doc.layer(TITLE_BLOCK_LAYER.name)) app.doc.layers = [...app.doc.layers, { ...TITLE_BLOCK_LAYER }];
  const existing = blockDefs(app).find((d) => d.name.toLowerCase() === model.name.toLowerCase());
  if (existing) return existing.id;
  return defineBlock(app, model.name, model.make()).id;
}

/** Valeurs du cartouche propres à une feuille (formulaire) ; false si annulé. */
export async function editLayoutFields(app: AppHost, l: PrintLayout): Promise<boolean> {
  const def = l.titleBlock ? app.doc.underlays[l.titleBlock] : undefined;
  const defs = attrDefs(def).filter((a) => !a.constant);
  if (!defs.length) return editDrawingProps(app);
  const res = layoutResolver(app, l);
  const v = await app.ui.form({
    title: `Cartouche — ${l.name}`,
    intro: 'Laissez vide pour reprendre la valeur du champ (propriétés du dessin, échelle, feuille…). Une valeur saisie ici ne vaut que pour cette feuille.',
    fields: defs.map((a) => ({ key: a.tag, label: a.prompt || a.tag, type: 'text' as const, value: l.fields?.[a.tag] ?? '', hint: `Par défaut : ${expandFields(res(a.tag) ?? a.value ?? '', res) || '(vide)'}` })),
    ok: 'Enregistrer',
  });
  if (!v) return false;
  const fields: Record<string, string> = {};
  for (const a of defs) {
    const s = String(v[a.tag] ?? '').trim();
    if (s) fields[a.tag] = s;
  }
  const cur = app.doc.printLayout(l.id) ?? l;
  app.doc.putLayout({ ...cur, fields }, 'Valeurs du cartouche');
  return true;
}

const titleBlock = cmd('TITLEBLOCK', 'CARTOUCHE', ['CARTOUCHES', 'CADRE'], 'Cartouche des présentations : modèle à champs (modifiable par MODIFBLOC), bloc du dessin au choix, valeurs par feuille', async (ctx, app) => {
  let layouts = targetLayouts(app);
  if (!layouts.length) {
    const l = newLayout(app, {});
    app.doc.putLayout(l, 'Présentation');
    layouts = [l];
    ctx.print(`Présentation « ${l.name} » créée.`);
  }
  const scope = layouts.length === 1 ? `« ${layouts[0]!.name} »` : `les ${layouts.length} présentations`;
  const choice = await getKeyword(
    ctx,
    `Cartouche pour ${scope}`,
    [kw('Model', 'Modèle', 'M', 'Cartouche à champs prêt à l’emploi (bloc modifiable)'), kw('Block', 'Bloc', 'B', 'Un bloc du dessin (point de base = coin bas droit du cadre)'), kw('Standard', 'Standard', 'S', 'Cartouche simple intégré'), kw('Fill', 'Remplir', 'R', 'Valeurs propres à une feuille'), kw('Props', 'Propriétés', 'P', 'Propriétés du dessin (PROPSDESSIN)')],
    'Model',
  );
  if (choice === 'Props') {
    await editDrawingProps(app);
    return;
  }
  if (choice === 'Standard') {
    setTitleBlock(app, layouts, undefined);
    ctx.print(`Cartouche standard pour ${scope}.`);
    return;
  }
  if (choice === 'Fill') {
    let l = layouts[0]!;
    if (layouts.length > 1) {
      const n = await getNumber(ctx, `N° de la présentation (1 à ${layouts.length})`, { integer: true, defaultValue: 1 });
      if (typeof n === 'number') l = layouts[Math.min(layouts.length, Math.max(1, n)) - 1]!;
    }
    if (await editLayoutFields(app, l)) ctx.print(`Cartouche de « ${l.name} » mis à jour.`);
    return;
  }
  if (choice === 'Model') {
    const v = await app.ui.form({
      title: 'Cartouche à champs',
      intro: 'Le cartouche est un bloc du dessin : modifiez-le avec MODIFBLOC (logo, cases, textes), ses attributs se remplissent avec les propriétés du dessin et de chaque feuille.',
      fields: [{ key: 'model', label: 'Modèle', type: 'select', value: TITLE_BLOCK_MODELS[0]!.name, options: TITLE_BLOCK_MODELS.map((m) => ({ value: m.name, label: m.label })) }],
      ok: 'Appliquer',
    });
    if (!v) return;
    const model = TITLE_BLOCK_MODELS.find((m) => m.name === v.model) ?? TITLE_BLOCK_MODELS[0]!;
    const id = createTitleBlock(app, model);
    setTitleBlock(app, layouts, id);
    ctx.print(`Cartouche « ${app.doc.underlays[id]?.name} » appliqué à ${scope}. PROPSDESSIN pour le remplir, MODIFBLOC pour le personnaliser.`);
    return;
  }
  const blocks = blockDefs(app);
  if (!blocks.length) return ctx.print('Aucun bloc dans le dessin : dessinez le cartouche en mm, coin bas droit au point de base, puis BLOC.');
  const v = await app.ui.form({
    title: 'Bloc cartouche',
    intro: 'Le bloc est dessiné en millimètres papier ; son point de base est posé au coin bas droit du cadre. Ses attributs dont l’étiquette est un champ (TITRE, ECHELLE, FEUILLE…) se remplissent seuls.',
    fields: [{ key: 'block', label: 'Bloc', type: 'select', value: blocks[0]!.id, options: blocks.map((b) => ({ value: b.id, label: b.name })) }],
    ok: 'Appliquer',
  });
  if (!v) return;
  setTitleBlock(app, layouts, String(v.block));
  ctx.print(`Cartouche « ${app.doc.underlays[String(v.block)]?.name} » appliqué à ${scope}.`);
});

// ---------------------------------------------------------------------------------------------
// Gabarits
// ---------------------------------------------------------------------------------------------

const saveTemplate = cmd('SAVETEMPLATE', 'ENREGGABARIT', ['ENREGISTRERGABARIT', 'SAVEASTEMPLATE', 'NOUVEAUGABARIT'], 'Enregistre le dessin actif comme gabarit (calques, styles, cartouche, présentations, propriétés), proposé par NOUVEAU et GABARITS', async (ctx, app) => {
  const v = await app.ui.form({
    title: 'Enregistrer comme gabarit',
    intro: 'Le gabarit garde les calques, styles de cote, variables, blocs (cartouche), présentations et propriétés du dessin. Il est rangé sur cet ordinateur ; GABARITS l’exporte en fichier .xtpl pour le partager.',
    fields: [
      { key: 'name', label: 'Nom du gabarit', type: 'text', value: baseName(app.doc.fileName) },
      { key: 'description', label: 'Description', type: 'text', value: '' },
      { key: 'objects', label: 'Garder aussi les objets dessinés', type: 'checkbox', value: false },
      { key: 'default', label: 'Gabarit par défaut de NOUVEAU', type: 'checkbox', value: false },
    ],
    ok: 'Enregistrer',
  });
  if (!v) return;
  const name = String(v.name ?? '').trim();
  if (!name) return ctx.print('Nom vide : gabarit non enregistré.');
  if (name.toLowerCase() === BLANK.toLowerCase()) return ctx.print(`« ${BLANK} » est réservé.`);
  const data = await templateBytes(app, v.objects === true);
  const ok = putTemplate({ name, description: String(v.description ?? '').trim() || undefined, data: toBase64(data), savedAt: Date.now() });
  if (!ok) return ctx.print('Gabarit trop volumineux pour être gardé ici : décochez « Garder aussi les objets dessinés ».');
  if (v.default === true) setDefaultTemplate(name);
  ctx.print(`Gabarit « ${name} » enregistré (${Math.ceil(data.length / 1024)} Ko)${v.default === true ? ', par défaut pour NOUVEAU' : ''}.`);
});

/** Nouveau dessin (onglet) à partir d'un gabarit. */
export async function newFromTemplate(ctx: CommandContext, app: AppHost, name: string): Promise<void> {
  const reuse = app.isBlank() && !app.doc.layouts.length;
  if (!reuse) app.newTab();
  app.showStart(false);
  if (name === BLANK) {
    ctx.print(`Nouveau dessin : ${app.doc.fileName}`);
    return;
  }
  if (await applyTemplate(app, name)) {
    app.emit('tabs');
    ctx.print(`Nouveau dessin : ${app.doc.fileName} (gabarit « ${name} »).`);
  } else ctx.print(`Gabarit « ${name} » introuvable : dessin vierge.`);
}

const templates = cmd('TEMPLATES', 'GABARITS', ['GABARIT', 'NOUVEAUDEPUIS', 'NEWFROMTEMPLATE'], 'Gabarits de dessin : nouveau dessin à partir d’un gabarit, gabarit par défaut, importer / exporter (.xtpl), supprimer', async (ctx, app) => {
  const list = templateList();
  const def = defaultTemplate();
  const v = await app.ui.form({
    title: 'Gabarits de dessin',
    intro: 'Un gabarit est un dessin de départ : calques, styles, cartouche, présentations et propriétés.',
    fields: [
      { key: 'name', label: 'Gabarit', type: 'select', value: list.some((t) => t.name === def) ? def : BLANK, options: list.map((t) => ({ value: t.name, label: `${t.name}${t.name === def ? ' (par défaut)' : ''}${t.builtin ? '' : ' — personnel'}` })) },
      {
        key: 'action',
        label: 'Action',
        type: 'select',
        value: 'new',
        options: [
          { value: 'new', label: 'Nouveau dessin à partir de ce gabarit' },
          { value: 'default', label: 'En faire le gabarit par défaut de NOUVEAU' },
          { value: 'export', label: 'Exporter ce gabarit (.xtpl)' },
          { value: 'import', label: 'Importer un gabarit (.xtpl ou .xcad)' },
          { value: 'delete', label: 'Supprimer ce gabarit personnel' },
        ],
      },
    ],
    ok: 'Valider',
  });
  if (!v) return;
  const name = String(v.name);
  switch (v.action) {
    case 'new':
      return newFromTemplate(ctx, app, name);
    case 'default':
      setDefaultTemplate(name);
      return ctx.print(`NOUVEAU part maintenant du gabarit « ${name} ».`);
    case 'export': {
      const own = readTemplates().find((t) => t.name === name);
      if (!own) return ctx.print('Seuls les gabarits personnels s’exportent : créez-en un avec ENREGGABARIT.');
      const f = await saveFile(fromBase64(own.data), { name: `${name}${TEMPLATE_EXT}`, mime: 'application/zip', description: 'Gabarit Xylform CAD', extensions: [TEMPLATE_EXT] });
      return ctx.print(f ? `Gabarit exporté : ${f.name}` : 'Export annulé.');
    }
    case 'import': {
      const file = await app.ui.openFile(`${TEMPLATE_EXT},.xcad`);
      if (!file) return;
      const data = new Uint8Array(await file.arrayBuffer());
      const tname = baseName(file.name);
      if (!putTemplate({ name: tname, data: toBase64(data), savedAt: Date.now() })) return ctx.print('Gabarit trop volumineux pour être gardé ici.');
      return ctx.print(`Gabarit « ${tname} » importé.`);
    }
    case 'delete': {
      if (!readTemplates().some((t) => t.name === name)) return ctx.print('Les gabarits fournis ne se suppriment pas.');
      if (!(await app.ui.confirm(`Supprimer le gabarit « ${name} » de cet ordinateur ?\n\nExportez-le d’abord (option Exporter) pour en garder une copie.`, 'Supprimer un gabarit', { ok: 'Supprimer', cancel: 'Annuler' }, { destructive: true })))
        return ctx.print('Gabarit gardé.');
      removeTemplate(name);
      return ctx.print(`Gabarit « ${name} » supprimé.`);
    }
  }
});

// ---------------------------------------------------------------------------------------------
// Indices de révision
// ---------------------------------------------------------------------------------------------

/** Indice suivant : A → B … Z → AA ; 0 → 1 ; vide → A. */
export function nextIndex(prev: string | undefined): string {
  const p = (prev ?? '').trim().toUpperCase();
  if (!p) return 'A';
  if (/^\d+$/.test(p)) return String(Number(p) + 1);
  const chars = p.split('');
  for (let i = chars.length - 1; i >= 0; i--) {
    const c = chars[i]!;
    if (c >= 'A' && c < 'Z') {
      chars[i] = String.fromCharCode(c.charCodeAt(0) + 1);
      return chars.join('');
    }
    if (c === 'Z') chars[i] = 'A';
    else return p + 'A';
  }
  return 'A' + chars.join('');
}

const today = () => new Date().toLocaleDateString('fr-FR');

const revisions = cmd('REVISIONS', 'INDICES', ['INDICESREVISION', 'TABLEAUREVISIONS', 'TABLEAUINDICES'], 'Indices de révision du cartouche : ajouter un indice (A, B, C… avec date, modification, auteur), modifier ou supprimer le dernier ; tableau au-dessus du cartouche des présentations, champ INDICE mis à jour', async (ctx, app) => {
  let layouts = targetLayouts(app);
  if (!layouts.length) {
    const l = newLayout(app, {});
    app.doc.putLayout(l, 'Présentation');
    layouts = [l];
    ctx.print(`Présentation « ${l.name} » créée.`);
  }
  const scope = layouts.length === 1 ? `« ${layouts[0]!.name} »` : `les ${layouts.length} présentations`;
  const ref = layouts[0]!;
  const list = ref.revisions ?? [];
  for (const r of list) ctx.print(`Ind. ${r.index} — ${r.date} — ${r.description}${r.author ? ` (${r.author})` : ''}`);
  if (!list.length) ctx.print(`Aucun indice pour ${scope}.`);
  const k = await getKeyword(ctx, `Indices de ${scope}`, [kw('Add', 'Ajouter', 'A', 'Nouvel indice'), ...(list.length ? [kw('Edit', 'Modifier', 'M', 'Modifier le dernier indice'), kw('Delete', 'Supprimer', 'S', 'Supprimer le dernier indice')] : []), kw('Exit', 'Quitter', 'Q')], 'Add');
  if (k === 'Exit') return;
  const last = list[list.length - 1];
  if (k === 'Delete') {
    app.doc.transaction('Indices de révision', () => {
      for (const l of layouts) {
        const cur = app.doc.printLayout(l.id) ?? l;
        app.doc.putLayout({ ...cur, revisions: (cur.revisions ?? []).slice(0, -1) });
      }
    });
    ctx.print(`Indice ${last?.index} supprimé.`);
    return;
  }
  const edit = k === 'Edit';
  const v = await app.ui.form({
    title: edit ? `Indice ${last!.index}` : 'Nouvel indice de révision',
    intro: 'Le tableau des indices se place au-dessus du cartouche (8 derniers indices) ; le champ %<INDICE>% du cartouche prend le dernier indice.',
    fields: [
      { key: 'index', label: 'Indice', type: 'text', value: edit ? last!.index : nextIndex(last?.index) },
      { key: 'date', label: 'Date', type: 'text', value: edit ? last!.date : today() },
      { key: 'description', label: 'Modification', type: 'text', value: edit ? last!.description : list.length ? '' : 'Première diffusion' },
      { key: 'author', label: 'Par', type: 'text', value: edit ? (last!.author ?? '') : (app.doc.props.AUTEUR ?? '') },
    ],
    ok: edit ? 'Enregistrer' : 'Ajouter',
  });
  if (!v) return;
  const rev = { index: String(v.index ?? '').trim() || nextIndex(last?.index), date: String(v.date ?? '').trim() || today(), description: String(v.description ?? '').trim(), ...(String(v.author ?? '').trim() ? { author: String(v.author).trim() } : {}) };
  app.doc.transaction('Indices de révision', () => {
    for (const l of layouts) {
      const cur = app.doc.printLayout(l.id) ?? l;
      const revs = cur.revisions ?? [];
      const next = edit && revs.length ? [...revs.slice(0, -1), rev] : [...revs, rev];
      app.doc.putLayout(clearTitleBlock(app, { ...cur, frame: true, revisions: next }));
    }
  });
  ctx.print(`Indice ${rev.index} ${edit ? 'modifié' : 'ajouté'} pour ${scope}.`);
});

export const templateCommands = [drawingProps, field, titleBlock, revisions, saveTemplate, templates];
