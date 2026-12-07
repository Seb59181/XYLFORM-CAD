/**
 * Cartouches : bloc à attributs placé par son point de base (coin bas droit) au coin bas droit
 * du cadre des présentations. Les valeurs par défaut des attributs sont des champs
 * (%<TITRE>%, %<ECHELLE>%…) : le cartouche se remplit seul à partir des propriétés du dessin et
 * de la feuille ; chaque feuille peut aussi donner ses propres valeurs.
 */
import type { AttrDef, LayerDef, NewEntity } from '../core/document/Document';
import { fieldCode } from '../core/fields';

const P = (x: number, y: number) => ({ x, y, z: 0 });
const L = 'Cartouche';

export const TITLE_BLOCK_LAYER: LayerDef = { name: L, color: '#e6e9ee', lineweight: 0.35, visible: true, frozen: false, locked: false };

function frame(x0: number, y0: number, x1: number, y1: number): NewEntity {
  return { type: 'POLYLINE', layer: L, points: [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)], closed: true } as NewEntity;
}
const line = (x0: number, y0: number, x1: number, y1: number): NewEntity => ({ type: 'LINE', layer: L, start: P(x0, y0), end: P(x1, y1) }) as NewEntity;
const label = (x: number, y: number, t: string): NewEntity => ({ type: 'TEXT', layer: L, position: P(x, y), height: 1.6, text: t, rotation: 0, valign: 'top' }) as NewEntity;
function attr(x: number, y: number, h: number, tag: string, prompt: string, value = fieldCode(tag), opts: { align?: 'left' | 'center'; bold?: boolean; boxWidth?: number } = {}): NewEntity {
  const a: AttrDef = { tag, prompt, value };
  return { type: 'TEXT', layer: L, position: P(x, y), height: h, text: tag, rotation: 0, valign: 'middle', align: opts.align ?? 'left', ...(opts.bold && { bold: true }), ...(opts.boxWidth && { boxWidth: opts.boxWidth }), attr: a } as NewEntity;
}

/**
 * Cartouche standard 180 × 40 mm (coin bas droit à l'origine) : société, titre, sous-titre,
 * projet, client ; échelle, format, dessiné, vérifié ; n° de plan, indice, date, feuille.
 */
export function standardTitleBlock(): NewEntity[] {
  const xa = -180, xb = -70, xc = -35;
  const out: NewEntity[] = [frame(xa, 0, 0, 40)];
  // lignes de la grille
  out.push(line(xb, 0, xb, 40), line(xc, 0, xc, 40));
  out.push(line(xa, 28, 0, 28), line(xa, 16, 0, 16), line(xa, 8, 0, 8));
  out.push(line(-125, 0, -125, 8));
  // colonne A
  out.push(label(xa + 1.5, 39, 'Société'), attr(xa + 3, 32.5, 3, 'SOCIETE', 'Société'));
  out.push(label(xa + 1.5, 27, 'Titre'), attr(xa + 3, 21, 5, 'TITRE', 'Titre du plan', fieldCode('TITRE'), { bold: true }));
  out.push(label(xa + 1.5, 15, 'Désignation'), attr(xa + 3, 11, 2.5, 'SOUSTITRE', 'Sous-titre / désignation'));
  out.push(label(xa + 1.5, 7, 'Projet'), attr(xa + 3, 3, 2.5, 'PROJET', 'Projet / affaire'));
  out.push(label(-125 + 1.5, 7, 'Client'), attr(-125 + 3, 3, 2.5, 'CLIENT', 'Client'));
  // colonne B
  out.push(label(xb + 1.5, 39, 'Échelle'), attr(xb + 17.5, 32.5, 3, 'ECHELLE', 'Échelle', fieldCode('ECHELLE'), { align: 'center' }));
  out.push(label(xb + 1.5, 27, 'Format'), attr(xb + 17.5, 21, 3, 'FORMAT', 'Format', fieldCode('FORMAT'), { align: 'center' }));
  out.push(label(xb + 1.5, 15, 'Dessiné'), attr(xb + 3, 11, 2.2, 'AUTEUR', 'Dessiné par'));
  out.push(label(xb + 1.5, 7, 'Vérifié'), attr(xb + 3, 3, 2.2, 'VERIFIE', 'Vérifié par'));
  // colonne C
  out.push(label(xc + 1.5, 39, 'N° de plan'), attr(xc + 17.5, 32.5, 3, 'NUMERO', 'N° de plan', fieldCode('NUMERO'), { align: 'center', bold: true }));
  out.push(label(xc + 1.5, 27, 'Indice'), attr(xc + 17.5, 21, 4, 'INDICE', 'Indice', fieldCode('INDICE'), { align: 'center', bold: true }));
  out.push(label(xc + 1.5, 15, 'Date'), attr(xc + 3, 11, 2.2, 'DATE', 'Date'));
  out.push(label(xc + 1.5, 7, 'Feuille'), attr(xc + 3, 3, 2.2, 'FOLIO', 'Feuille', `${fieldCode('FEUILLE')} / ${fieldCode('NBFEUILLES')}`));
  return out;
}

/** Cartouche réduit 120 × 25 mm (A4, petites pièces). */
export function compactTitleBlock(): NewEntity[] {
  const xa = -120, xb = -40;
  const out: NewEntity[] = [frame(xa, 0, 0, 25)];
  out.push(line(xb, 0, xb, 25), line(xa, 9, 0, 9), line(xb, 17, 0, 17), line(-80, 0, -80, 9));
  out.push(label(xa + 1.5, 24, 'Titre'), attr(xa + 3, 15, 4, 'TITRE', 'Titre du plan', fieldCode('TITRE'), { bold: true }));
  out.push(label(xa + 1.5, 8, 'Dessiné'), attr(xa + 3, 3.5, 2.2, 'AUTEUR', 'Dessiné par'));
  out.push(label(-80 + 1.5, 8, 'Date'), attr(-80 + 3, 3.5, 2.2, 'DATE', 'Date'));
  out.push(label(xb + 1.5, 24, 'Échelle'), attr(xb + 20, 20, 2.5, 'ECHELLE', 'Échelle', fieldCode('ECHELLE'), { align: 'center' }));
  out.push(label(xb + 1.5, 16, 'N° / Indice'), attr(xb + 20, 12, 2.5, 'NUMIND', 'N° de plan et indice', `${fieldCode('NUMERO')} ${fieldCode('INDICE')}`, { align: 'center', bold: true }));
  out.push(label(xb + 1.5, 8, 'Feuille'), attr(xb + 3, 3.5, 2.2, 'FOLIO', 'Feuille', `${fieldCode('FEUILLE')} / ${fieldCode('NBFEUILLES')}`));
  return out;
}

export const TITLE_BLOCK_MODELS: { name: string; label: string; make: () => NewEntity[] }[] = [
  { name: 'Cartouche', label: 'Standard 180 × 40 mm', make: standardTitleBlock },
  { name: 'Cartouche réduit', label: 'Réduit 120 × 25 mm', make: compactTitleBlock },
];
