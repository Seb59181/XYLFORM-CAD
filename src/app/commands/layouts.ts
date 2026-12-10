/**
 * Commandes des présentations (mises en page d'impression) : MISEENPAGE crée une feuille avec
 * cadre, cartouche et une ou plusieurs vues du dessin puis ouvre l'éditeur ; IMPRIMERPRES
 * imprime ou exporte en PDF une ou toutes les présentations.
 */
import type { CommandDefinition } from '../../core/commands';
import type { LayoutViewport, PaperFormat, PrintLayout } from '../../core/document/Document';
import { saveFile } from '../../io/fileAccess';
import { writePdf, type PdfPage } from '../../io/pdf';
import type { AppHost } from '../AppHost';
import { dirOf, extentRegion, HlrCancelled, LAYOUT_SCALES, layoutFromRegion, layoutPages, layoutScaleLabel, mmPerUnit, newLayout, printPages, screenRegion, VIEW_LABEL, windowRegion, type LayoutRegion } from '../layouts';
import { cmd, getPoint } from './helpers';
import { paperOptions } from '../drawing';
import { pageSetupOf, setupPaper } from '../pageSetup';

const VIEW_SETS: Record<string, LayoutViewport['view'][]> = {
  plan: ['plan'],
  'plan-iso': ['plan', 'iso'],
  four: ['front', 'iso', 'top', 'left'],
  facades: ['front', 'right', 'back', 'left'],
  iso: ['iso'],
};

/** Derniers choix de MISEENPAGE (repris à l'ouverture suivante). */
const last = { what: 'screen', scale: 'fit', free: '', format: 'A3', orient: 'auto', fill: 'page' };

const newPage = cmd('LAYOUTPAGE', 'MISEENPAGE', ['PRESENTATIONPAGE', 'NOUVPRES', 'PAGE', 'LAYOUT'], 'Nouvelle présentation : feuille A4 à A0 avec cadre, cartouche et vues du dessin à l’échelle (vue de l’écran, tout le dessin ou fenêtre), à imprimer ou exporter en PDF', async (ctx, app) => {
  const has3d = app.doc.all().some((e) => e.type === '3DSOLID');
  const screen = screenRegion(app);
  const v = await app.ui.form({
    title: 'Nouvelle présentation',
    intro: 'Une présentation est une feuille à imprimer, conservée dans le dessin et accessible par son onglet en bas de l’écran. Choisissez ce qu’elle montre, l’échelle et le format ; tout se modifie ensuite dans l’éditeur (vues, échelles, cadrage, calques).',
    fields: [
      {
        key: 'what',
        label: 'Contenu',
        type: 'select',
        value: last.what === 'screen' && !screen ? 'extents' : last.what,
        options: [
          ...(screen ? [{ value: 'screen', label: `Vue actuelle de l’écran (${screen.view === 'custom' ? 'vue 3D libre' : screen.view === 'plan' ? 'plan' : VIEW_LABEL[screen.view].toLowerCase()})` }] : []),
          { value: 'extents', label: 'Tout le dessin (étendue)' },
          { value: 'window', label: 'Fenêtre : deux coins à désigner à l’écran' },
          ...(has3d
            ? [
                { value: 'set:plan-iso', label: 'Plan + vue isométrique' },
                { value: 'set:four', label: 'Face, dessus, gauche + isométrique' },
                { value: 'set:facades', label: 'Quatre façades (face, droite, arrière, gauche)' },
                { value: 'set:iso', label: 'Vue isométrique seule' },
              ]
            : []),
        ],
      },
      {
        key: 'scale',
        label: 'Échelle',
        type: 'select',
        value: last.scale,
        options: [{ value: 'fit', label: 'Ajuster à la page (échelle normalisée)' }, ...LAYOUT_SCALES.map((x) => ({ value: String(x.r), label: x.label }))],
      },
      { key: 'free', label: 'Ou échelle libre 1:', type: 'text', value: last.free, hint: 'Ex. 30 pour 1:30 ; laissez vide pour utiliser la liste.' },
      {
        key: 'format',
        label: 'Format',
        type: 'select',
        value: last.format,
        options: [{ value: 'auto', label: 'Automatique : le plus petit qui contient la zone à l’échelle' }, ...paperOptions()],
      },
      {
        key: 'orient',
        label: 'Orientation',
        type: 'select',
        value: last.orient,
        options: [
          { value: 'auto', label: 'Automatique (selon la zone)' },
          { value: 'landscape', label: 'Paysage' },
          { value: 'portrait', label: 'Portrait' },
        ],
      },
      {
        key: 'fill',
        label: 'Fenêtre sur la feuille',
        type: 'select',
        value: last.fill,
        options: [
          { value: 'page', label: 'Page entière (toute la zone dans le cadre)' },
          { value: 'content', label: 'Juste la zone choisie, centrée' },
        ],
      },
      { key: 'title', label: 'Titre du cartouche', type: 'text', value: app.doc.fileName.replace(/\.[^.]+$/, '') },
    ],
    ok: 'Créer',
  });
  if (!v) return;
  Object.assign(last, { what: String(v.what), scale: String(v.scale), free: String(v.free ?? ''), format: String(v.format), orient: String(v.orient), fill: String(v.fill) });
  const free = Number(String(v.free ?? '').replace(',', '.').replace(/^1\s*:\s*/, ''));
  const ratio = free > 0 ? free : v.scale === 'fit' ? null : Number(v.scale);
  const format = String(v.format) as PaperFormat | 'auto';
  const landscape = v.orient === 'auto' ? 'auto' : v.orient !== 'portrait';
  const title = String(v.title ?? '');
  const what = String(v.what);
  let layout: PrintLayout;
  let warning: string | undefined;
  if (what.startsWith('set:')) {
    layout = newLayout(app, { format: format === 'auto' ? undefined : format, landscape: landscape === 'auto' ? undefined : landscape, views: VIEW_SETS[what.slice(4)] ?? ['plan'], title });
    if (ratio !== null) for (const vp of layout.viewports) vp.k = ratio / mmPerUnit(app);
  } else {
    let region: LayoutRegion | null = null;
    if (what === 'screen') region = screen;
    else if (what === 'extents') region = (screen && extentRegion(app.doc, screen)) || extentRegion(app.doc, { view: 'plan' });
    else {
      app.openLayout(null);
      const base = screen ?? { view: 'plan' as const };
      const { dir, xDir } = dirOf(base);
      const yDir = { x: dir.y * xDir.z - dir.z * xDir.y, y: dir.z * xDir.x - dir.x * xDir.z, z: dir.x * xDir.y - dir.y * xDir.x };
      const a = await getPoint(ctx, 'Premier coin de la zone à mettre en page');
      const b = await getPoint(ctx, 'Coin opposé', {
        basePoint: a,
        noRubberBand: true,
        preview: (c) => {
          const du = (c.x - a.x) * xDir.x + (c.y - a.y) * xDir.y + (c.z - a.z) * xDir.z;
          const dv = (c.x - a.x) * yDir.x + (c.y - a.y) * yDir.y + (c.z - a.z) * yDir.z;
          const at = (u: number, w: number) => ({ x: a.x + u * xDir.x + w * yDir.x, y: a.y + u * xDir.y + w * yDir.y, z: a.z + u * xDir.z + w * yDir.z });
          return [[at(0, 0), at(du, 0), at(du, dv), at(0, dv), at(0, 0)]];
        },
      });
      region = windowRegion(base, a, b);
      if (region.w < 1e-9 || region.h < 1e-9) return ctx.print('Zone vide : désignez deux coins opposés d’un rectangle.');
    }
    if (!region) return ctx.print('Rien à mettre en page : le dessin est vide.');
    ({ layout, warning } = layoutFromRegion(app, region, { format, landscape, ratio, fill: v.fill === 'content' ? 'content' : 'page', title }));
  }
  app.doc.putLayout(layout, 'Nouvelle présentation');
  app.openLayout(layout.id);
  const scales = [...new Set(layout.viewports.map((x) => layoutScaleLabel(app, x.k)))].join(', ');
  ctx.print(`${layout.name} : feuille ${layout.format} ${layout.landscape ? 'paysage' : 'portrait'}, ${layout.viewports.length} vue(s) à ${scales}. Son onglet reste en bas de l’écran ; « Objet » pour revenir au dessin.`);
  if (warning) {
    ctx.print(warning);
    app.ui.toast(warning, 'info');
  }
});

/** Pages PDF de présentations : projections calculées avec avancement et Annuler. */
export async function renderLayouts(app: AppHost, layouts: PrintLayout[]): Promise<PdfPage[] | null> {
  const ac = new AbortController();
  const task = app.beginTask('Présentation : préparation…', () => {
    ac.abort();
    if (app.kernelBusy) void app.interruptKernel(true);
  });
  try {
    const pages = await layoutPages(app, layouts, { signal: ac.signal, progress: (f, m) => task.progress(f, m) });
    task('ok', `${pages.length} page(s) prête(s)`);
    return pages;
  } catch (e) {
    if (e instanceof HlrCancelled || ac.signal.aborted) {
      task('cancel');
      app.log('Présentation annulée.');
      return null;
    }
    task('error');
    throw e;
  }
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, '_');

/** Exporte des présentations en un PDF (une page par présentation). */
export async function exportLayoutsPdf(app: AppHost, layouts: PrintLayout[]): Promise<string | null> {
  const pages = await renderLayouts(app, layouts);
  if (!pages) return null;
  const base = app.doc.fileName.replace(/\.[^.]+$/, '') || 'Dessin';
  const name = layouts.length === 1 ? `${base}-${layouts[0]!.name}` : `${base}-presentations`;
  const t = await saveFile(writePdf(pages, layouts.length === 1 ? layouts[0]!.title || name : base), { name: `${safe(name)}.pdf`, mime: 'application/pdf', description: 'Document PDF', extensions: ['.pdf'] });
  return t?.name ?? null;
}

/** Imprime des présentations (boîte d'impression du système). */
export async function printLayouts(app: AppHost, layouts: PrintLayout[]): Promise<boolean> {
  const pages = await renderLayouts(app, layouts);
  if (!pages) return false;
  printPages(pages, layouts.map((l) => l.name).join(', '));
  return true;
}

const printPres = cmd('LAYOUTPRINT', 'IMPRIMERPRES', ['PRESPDF', 'IMPPRES'], 'Imprime ou exporte en PDF une présentation ou toutes les présentations du dessin', async (ctx, app) => {
  const ls = app.doc.layouts;
  if (!ls.length) return ctx.print('Aucune présentation dans ce dessin : créez-en une avec MISEENPAGE.');
  const v = await app.ui.form({
    title: 'Imprimer les présentations',
    fields: [
      { key: 'which', label: 'Présentation', type: 'select', value: app.layoutOpen ?? 'all', options: [{ value: 'all', label: `Toutes (${ls.length} page(s))` }, ...ls.map((l) => ({ value: l.id, label: `${l.name} (${l.format} ${l.landscape ? 'paysage' : 'portrait'})` }))] },
      {
        key: 'out',
        label: 'Sortie',
        type: 'select',
        value: pageSetupOf(ls.find((l) => l.id === app.layoutOpen) ?? ls[0]!).device,
        options: [
          { value: 'pdf', label: 'Fichier PDF (vectoriel, à l’échelle)' },
          { value: 'print', label: 'Imprimante' },
        ],
      },
    ],
    ok: 'Valider',
  });
  if (!v) return;
  const sel = v.which === 'all' ? ls : ls.filter((l) => l.id === v.which);
  if (v.out === 'print') {
    if (await printLayouts(app, sel)) {
      const p = setupPaper(sel[0]!);
      ctx.print(`${sel.length} page(s) envoyée(s) à l’impression (choisissez le papier ${p.format.replace('x', '×')} ${p.landscape ? 'paysage' : 'portrait'} et l’échelle 100 %).`);
    }
    return;
  }
  const name = await exportLayoutsPdf(app, sel);
  if (name) ctx.print(`PDF de ${sel.length} page(s) enregistré : ${name}.`);
});

const pageSetup = cmd('PAGESETUPMANAGER', 'GESTMEP', ['GESTIONMISEENPAGE', 'GESTIONNAIREMEP', 'PAGESETUP'], 'Gestionnaire de mise en page : créer, renommer, dupliquer, supprimer les présentations et régler leur impression (papier, orientation, zone, échelle ou ajustement, centrage, épaisseurs, style de tracé) ; enregistré avec le dessin', async (ctx, app) => {
  const r = await app.ui.pageSetupManager(app.layoutOpen ?? undefined);
  const ls = (r?.ids ?? []).map((id) => app.doc.printLayout(id)).filter((l): l is PrintLayout => !!l);
  if (!r || !ls.length) return;
  if (r.action === 'open') return app.openLayout(ls[0]!.id);
  if (r.action === 'print') {
    if (await printLayouts(app, ls)) {
      const p = setupPaper(ls[0]!);
      ctx.print(`${ls.length} page(s) envoyée(s) à l’impression : papier ${p.format.replace('x', '×')} ${p.landscape ? 'paysage' : 'portrait'}, échelle 100 % dans la boîte d’impression.`);
    }
    return;
  }
  const name = await exportLayoutsPdf(app, ls);
  if (name) ctx.print(`PDF enregistré : ${name}.`);
});

export const layoutCommands: CommandDefinition[] = [newPage, printPres, pageSetup];
