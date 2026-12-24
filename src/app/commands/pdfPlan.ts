/**
 * IMPORTERPDF (1.35.0) : les traits, arcs et textes d'un PDF vectoriel (plan exporté par un
 * logiciel de dessin) deviennent des objets du dessin, à l'échelle réelle, rangés par calque quand
 * le PDF en a. DETECTERPLAN peut ensuite y reconnaître murs, portes et pièces. Échelle : écrite sur
 * le plan (« 1:50 »), saisie, ou Auto (celle où la lecture des pièces est la meilleure).
 */
import type { NewEntity } from '../../core/document/Document';
import { bestPdfRoles, detectPlan, detectScore, planSourceOf } from '../../core/mep/planDetect';
import { readPdfVector, scalePdfPlan } from '../../io/pdfVector';
import type { AppHost } from '../AppHost';
import { cmd, getNumber, kw } from './helpers';

/** Échelles essayées en Auto (dénominateurs). */
export const PDF_SCALES = [50, 100, 20, 25, 75, 200];

/** Meilleure échelle pour la lecture des pièces (entités en mm du papier). */
export function guessPdfScale(paper: NewEntity[]): { scale: number; rooms: number } {
  const src = planSourceOf(paper as never);
  // PDF sans calques : murs choisis une fois (au 1:50), puis gardés pour chaque échelle
  const roles = bestPdfRoles(src, 50)?.roles;
  let best = { scale: 50, rooms: 0 }, bs = -Infinity;
  for (const n of PDF_SCALES) {
    // 1 mm du papier = n mm réels
    const r = detectPlan(src, { mmPerUnit: n, ...(roles ? { roles } : {}) });
    const s = detectScore(r);
    if (s > bs) (bs = s), (best = { scale: n, rooms: r.rooms.length });
  }
  return best;
}

/** Ajoute le plan lu au dessin (calques créés, unités en mm), renvoie le nombre d'objets. */
export function addPdfPlan(app: AppHost, entities: NewEntity[], layers: { name: string; color: string }[]): number {
  let n = 0;
  app.doc.transaction('Import PDF', () => {
    for (const l of layers) if (!app.doc.layer(l.name)) app.doc.addLayer(l.name, l.color);
    for (const e of entities) if (app.addEntity(e)) n++;
  });
  app.sysvars.INSUNITS = 4;
  return n;
}

const importPdf = cmd('PDFIMPORT', 'IMPORTERPDF', ['PDFVECTEUR', 'LIREPDF', 'PDFPLAN', 'PDFENDESSIN'], 'Plan PDF vectoriel en objets du dessin : traits, arcs et textes à l’échelle réelle (1:50, 1:100 ou Auto), par calque si le PDF en a ; DETECTERPLAN le lit ensuite', async (ctx, app) => {
  const file = await app.ui.openFile('.pdf');
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const busy = app.beginTask(`Lecture de ${file.name}…`);
  let res: Awaited<ReturnType<typeof readPdfVector>>;
  try {
    res = await readPdfVector(bytes, 1);
    if (res.pages > 1) {
      busy('ok');
      const p = await getNumber(ctx, `Page à lire (1 à ${res.pages})`, { integer: true, defaultValue: 1 } as never);
      const page = typeof p === 'number' ? Math.max(1, Math.min(res.pages, Math.round(p))) : 1;
      if (page !== 1) res = await readPdfVector(bytes, page);
    } else busy('ok');
  } catch (e) {
    busy('error');
    ctx.print(`PDF illisible : ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  if (!res.paths) {
    ctx.print('Ce PDF n’a pas de traits (plan scanné ou image) : rien à lire. ATTACHER le pose en fond de plan pour dessiner par-dessus.');
    return;
  }
  ctx.print(`${res.paths.toLocaleString('fr-FR')} tracés et ${res.texts.toLocaleString('fr-FR')} textes lus${res.layers.some((l) => !/^PDF-/.test(l.name)) ? `, ${res.layers.length} calques` : ' (pas de calques dans ce PDF)'}${res.scaleHint ? `, échelle écrite sur le plan : 1:${res.scaleHint}` : ''}.`);
  const def = res.scaleHint ?? 'Auto';
  const v = await getNumber(ctx, `Échelle du plan 1:N, N ou [Auto] <${def}>`, { keywords: [kw('Auto', 'Auto', 'A', 'Échelle où les pièces se lisent le mieux')], defaultValue: def } as never);
  let scale = typeof v === 'number' && v > 0 ? v : 0;
  if (!scale) {
    const g = guessPdfScale(res.entities);
    scale = g.scale;
    ctx.print(`Échelle retenue : 1:${scale}${g.rooms ? ` (${g.rooms} pièce(s) reconnue(s))` : ''}.`);
  }
  const n = addPdfPlan(app, scalePdfPlan(res.entities, scale), res.layers);
  setTimeout(() => app.viewport?.zoomExtents(), 50);
  ctx.print(`${n.toLocaleString('fr-FR')} objets ajoutés à l’échelle 1:${scale} (unités : mm).${app.settings.metier ? ' DETECTERPLAN reconnaît maintenant les murs, portes et pièces.' : ''}`);
});

export const pdfPlanCommands = [importPdf];
