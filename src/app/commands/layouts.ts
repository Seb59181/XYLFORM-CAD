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
import { HlrCancelled, layoutPages, newLayout, printPages } from '../layouts';
import { cmd } from './helpers';

const VIEW_SETS: Record<string, LayoutViewport['view'][]> = {
  plan: ['plan'],
  'plan-iso': ['plan', 'iso'],
  four: ['front', 'iso', 'top', 'left'],
  facades: ['front', 'right', 'back', 'left'],
  iso: ['iso'],
};

const newPage = cmd('LAYOUTPAGE', 'MISEENPAGE', ['PRESENTATIONPAGE', 'NOUVPRES', 'PAGE', 'LAYOUT'], 'Nouvelle présentation : feuille A4 à A0 avec cadre, cartouche et vues du dessin à l’échelle, à imprimer ou exporter en PDF', async (ctx, app) => {
  const has3d = app.doc.all().some((e) => e.type === '3DSOLID');
  const v = await app.ui.form({
    title: 'Nouvelle présentation',
    intro: 'Une présentation est une feuille à imprimer : cadre, cartouche et une ou plusieurs vues du dessin, chacune à son échelle. Elle se modifie ensuite dans l’éditeur (vues, échelles, cadrage, calques).',
    fields: [
      { key: 'title', label: 'Titre du cartouche', type: 'text', value: app.doc.fileName.replace(/\.[^.]+$/, '') },
      {
        key: 'format',
        label: 'Format',
        type: 'select',
        value: 'A3',
        options: [
          { value: 'A4', label: 'A4 (297 × 210)' },
          { value: 'A3', label: 'A3 (420 × 297)' },
          { value: 'A2', label: 'A2 (594 × 420)' },
          { value: 'A1', label: 'A1 (841 × 594)' },
          { value: 'A0', label: 'A0 (1189 × 841)' },
        ],
      },
      {
        key: 'orient',
        label: 'Orientation',
        type: 'select',
        value: 'landscape',
        options: [
          { value: 'landscape', label: 'Paysage' },
          { value: 'portrait', label: 'Portrait' },
        ],
      },
      {
        key: 'views',
        label: 'Vues sur la feuille',
        type: 'select',
        value: 'plan',
        options: [
          { value: 'plan', label: 'Plan (vue de dessus du dessin)' },
          ...(has3d
            ? [
                { value: 'plan-iso', label: 'Plan + vue isométrique' },
                { value: 'four', label: 'Face, dessus, gauche + isométrique' },
                { value: 'facades', label: 'Quatre façades (face, droite, arrière, gauche)' },
                { value: 'iso', label: 'Vue isométrique seule' },
              ]
            : []),
        ],
      },
    ],
    ok: 'Créer',
  });
  if (!v) return;
  const layout = newLayout(app, { format: v.format as PaperFormat, landscape: v.orient !== 'portrait', views: VIEW_SETS[String(v.views)] ?? ['plan'], title: String(v.title ?? '') });
  app.doc.putLayout(layout, 'Nouvelle présentation');
  app.openLayout(layout.id);
  ctx.print(`${layout.name} : feuille ${layout.format} ${layout.landscape ? 'paysage' : 'portrait'}, ${layout.viewports.length} vue(s). Réglez vues et échelles dans l’éditeur, puis Imprimer ou PDF.`);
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
        value: 'pdf',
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
    if (await printLayouts(app, sel)) ctx.print(`${sel.length} page(s) envoyée(s) à l’impression (choisissez le format ${sel[0]!.format} et l’échelle 100 %).`);
    return;
  }
  const name = await exportLayoutsPdf(app, sel);
  if (name) ctx.print(`PDF de ${sel.length} page(s) enregistré : ${name}.`);
});

export const layoutCommands: CommandDefinition[] = [newPage, printPres];
