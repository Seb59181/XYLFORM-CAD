/**
 * STYLESTRACE : styles de tracé du dessin (couleurs, épaisseurs, tramage, calques non imprimés)
 * utilisés par les présentations, l'impression et l'export PDF.
 */
import { BUILTIN_PLOT_STYLES, findPlotStyle, plotStyleNames, type PlotLayerStyle, type PlotStyle } from '../../core/plotStyles';
import type { FormField } from '../AppHost';
import { cmd } from './helpers';

/** Règles proposées par calque. */
const RULES: { value: string; label: string; rule: PlotLayerStyle | null }[] = [
  { value: '', label: 'Comme le style', rule: null },
  { value: 'off', label: 'Ne pas imprimer', rule: { off: true } },
  { value: 'black', label: 'Noir', rule: { color: '#000000' } },
  { value: 's50', label: 'Tramé 50 % (gris moyen)', rule: { screen: 50 } },
  { value: 's30', label: 'Tramé 30 % (existant, fond)', rule: { screen: 30 } },
  { value: 'thick', label: 'Épais (0,50 mm)', rule: { weight: 0.5 } },
  { value: 'thin', label: 'Fin (0,13 mm)', rule: { weight: 0.13 } },
  { value: 'red', label: 'Rouge (modifications)', rule: { color: '#d0021b' } },
];

function ruleKey(r: PlotLayerStyle | undefined): string {
  if (!r) return '';
  const found = RULES.find((x) => x.rule && JSON.stringify(x.rule) === JSON.stringify(r));
  return found?.value ?? '';
}

const plotStyle = cmd('PLOTSTYLE', 'STYLESTRACE', ['STYLETRACE', 'STYLESIMPRESSION', 'CTB', 'STB'], 'Styles de tracé : noir et blanc, couleurs, niveaux de gris, ou vos styles (par calque : ne pas imprimer, tramé, noir, épaisseur)', async (ctx, app) => {
  const own = app.doc.plotStyles;
  const names = plotStyleNames(own);
  const open = app.layoutOpen ? app.doc.printLayout(app.layoutOpen) : undefined;
  const pick = await app.ui.form({
    title: 'Styles de tracé',
    intro: 'Un style décide de l’aspect sur papier : couleurs, épaisseurs, tramage. Les styles fournis ne se modifient pas : partez de l’un d’eux pour créer le vôtre.',
    fields: [
      { key: 'base', label: 'Style', type: 'select', value: open?.plotStyle ?? names[0]!, options: names.map((n) => ({ value: n, label: `${n}${own[n] ? '' : ' (fourni)'}` })) },
      { key: 'action', label: 'Action', type: 'select', value: 'edit', options: [{ value: 'edit', label: 'Modifier (ou créer à partir de celui-ci)' }, { value: 'delete', label: 'Supprimer ce style du dessin' }] },
    ],
    ok: 'Continuer',
  });
  if (!pick) return;
  const base = findPlotStyle(own, String(pick.base));
  if (pick.action === 'delete') {
    if (!own[base.name]) return ctx.print('Les styles fournis ne se suppriment pas.');
    const { [base.name]: _d, ...rest } = own;
    app.doc.plotStyles = rest;
    app.doc.dirty = true;
    return ctx.print(`Style « ${base.name} » supprimé.`);
  }
  const builtin = !own[base.name];
  const fields: FormField[] = [
    { key: 'name', label: 'Nom', type: 'text', value: builtin ? `${base.name} (perso)` : base.name },
    { key: 'mode', label: 'Couleurs', type: 'select', value: base.mode, options: [{ value: 'mono', label: 'Noir' }, { value: 'gray', label: 'Niveaux de gris' }, { value: 'color', label: 'Couleurs des calques' }] },
    { key: 'weightScale', label: 'Facteur d’épaisseur', type: 'number', value: base.weightScale ?? 1, min: 0.1, max: 5, step: 0.1 },
    { key: 'screen', label: 'Tramage général (%)', type: 'number', value: base.screen ?? 100, min: 5, max: 100, step: 5 },
    ...app.doc.layers.map((l) => ({ key: `L:${l.name}`, label: `Calque « ${l.name} »`, type: 'select' as const, value: ruleKey(base.layers?.[l.name]), options: RULES.map((r) => ({ value: r.value, label: r.label })) })),
  ];
  const v = await app.ui.form({ title: `Style de tracé — ${base.name}`, fields, ok: 'Enregistrer' });
  if (!v) return;
  const name = String(v.name ?? '').trim();
  if (!name) return ctx.print('Nom vide.');
  if (BUILTIN_PLOT_STYLES.some((b) => b.name.toLowerCase() === name.toLowerCase())) return ctx.print(`« ${name} » est un style fourni : choisissez un autre nom.`);
  const layers: Record<string, PlotLayerStyle> = {};
  for (const l of app.doc.layers) {
    const r = RULES.find((x) => x.value === v[`L:${l.name}`])?.rule;
    if (r) layers[l.name] = { ...r };
  }
  const st: PlotStyle = {
    name,
    mode: (['mono', 'gray', 'color'] as const).find((m) => m === v.mode) ?? 'mono',
    ...(Number(v.weightScale) > 0 && Number(v.weightScale) !== 1 ? { weightScale: Number(v.weightScale) } : {}),
    ...(Number(v.screen) > 0 && Number(v.screen) < 100 ? { screen: Number(v.screen) } : {}),
    ...(Object.keys(layers).length ? { layers } : {}),
  };
  app.doc.plotStyles = { ...own, [name]: st };
  app.doc.dirty = true;
  if (open) app.doc.putLayout({ ...open, plotStyle: name, mono: st.mode === 'mono' }, 'Style de tracé');
  else app.emit('doc');
  ctx.print(`Style de tracé « ${name} » enregistré${open ? ` et appliqué à « ${open.name} »` : ''}.`);
});

export const plotStyleCommands = [plotStyle];
