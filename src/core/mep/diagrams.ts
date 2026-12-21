/**
 * Schémas de principe (génie climatique) tracés en éléments simples, en millimètres, origine en
 * bas à gauche : chauffage (générateur, collecteur aller / retour, un émetteur par pièce) et
 * ventilation (centrale ou caisson VMC, bouches d'extraction et de soufflage par pièce). Les mêmes
 * éléments servent au dessin (objets du plan) et aux notes de calcul PDF.
 */

export type DiagramItem =
  | { kind: 'line'; pts: [number, number][]; color?: string; dash?: boolean; width?: number; closed?: boolean }
  | { kind: 'text'; x: number; y: number; size: number; text: string; align?: 'left' | 'center' | 'right'; color?: string };

export interface Diagram {
  w: number;
  h: number;
  items: DiagramItem[];
}

export const FLOW_COLOR = '#e8743b';
export const RETURN_COLOR = '#2f80ed';
export const EXTRACT_COLOR = '#f2994a';
export const SUPPLY_COLOR = '#2d9cdb';
const INK = '#000000';

const box = (x: number, y: number, w: number, h: number, color = INK): DiagramItem => ({ kind: 'line', pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], closed: true, color, width: 0.35 });
const seg = (x0: number, y0: number, x1: number, y1: number, color = INK, dash = false, width = 0.35): DiagramItem => ({ kind: 'line', pts: [[x0, y0], [x1, y1]], color, dash, width });
const txt = (x: number, y: number, size: number, text: string, align: 'left' | 'center' | 'right' = 'left', color = INK): DiagramItem => ({ kind: 'text', x, y, size, text, align, color });
const arrow = (x: number, y: number, dir: 1 | -1, color: string): DiagramItem => ({ kind: 'line', pts: [[x - 1.6 * dir, y + 1], [x, y], [x - 1.6 * dir, y - 1]], color, width: 0.35 });

export interface HeatingBranch {
  room: string;
  /** « Radiateur T22 600 × 1 200 », « Plancher chauffant pas 150 »… */
  emitter: string;
  power: number;
  flow: number;
  floor?: boolean;
}

/** Chauffage à eau chaude : générateur, départ et retour vers un collecteur, une branche par émetteur. */
export function heatingDiagram(branches: HeatingBranch[], gen: { label: string; regime: string }): Diagram {
  const items: DiagramItem[] = [];
  const step = 13;
  const n = Math.max(1, branches.length);
  const H = n * step + 30;
  const W = 190;
  const top = H - 14;
  const total = branches.reduce((s, b) => s + b.power, 0);
  const flow = branches.reduce((s, b) => s + b.flow, 0);
  // générateur
  const gy = top - (n * step) / 2 - 8;
  items.push(box(4, gy, 34, 18));
  items.push(txt(21, gy + 11.5, 2.6, gen.label, 'center'), txt(21, gy + 6.5, 2.2, `${(total / 1000).toFixed(1).replace('.', ',')} kW`, 'center'), txt(21, gy + 2.5, 2, gen.regime, 'center'));
  // collecteurs aller (haut) et retour (bas)
  const cx1 = 58, cx2 = 64;
  const y0 = top - (n - 1) * step - 4, y1 = top + 2;
  items.push(seg(38, gy + 13, cx1, gy + 13, FLOW_COLOR), seg(cx1, y0, cx1, y1, FLOW_COLOR, false, 0.7));
  items.push(seg(38, gy + 5, cx2, gy + 5, RETURN_COLOR, true), seg(cx2, y0 - 3, cx2, y1 - 3, RETURN_COLOR, true, 0.7));
  items.push(arrow(48, gy + 13, 1, FLOW_COLOR), arrow(46, gy + 5, -1, RETURN_COLOR));
  items.push(txt(cx1 - 1, y1 + 2, 2, 'Collecteur', 'center'));
  items.push(txt(40, gy + 15, 1.8, `Départ ${Math.round(flow)} l/h`), txt(40, gy + 1.2, 1.8, 'Retour'));
  branches.forEach((b, i) => {
    const y = top - i * step;
    const ex = 120;
    items.push(seg(cx1, y, ex, y, FLOW_COLOR), arrow(ex - 4, y, 1, FLOW_COLOR));
    items.push(seg(cx2, y - 3, ex, y - 3, RETURN_COLOR, true));
    if (b.floor) {
      // serpentin
      const pts: [number, number][] = [[ex, y]];
      for (let k = 0; k < 6; k++) pts.push([ex + 2 + k * 3, k % 2 ? y : y - 3]);
      pts.push([ex + 18, y - 3], [ex, y - 3]);
      items.push({ kind: 'line', pts, color: INK, width: 0.3 });
    } else {
      items.push(box(ex, y - 4.5, 16, 6));
      for (let k = 1; k < 5; k++) items.push(seg(ex + k * 3.2, y - 4.5, ex + k * 3.2, y + 1.5, INK, false, 0.2));
    }
    items.push(txt(ex + 20, y - 0.2, 2.4, b.room));
    items.push(txt(ex + 20, y - 3.6, 1.8, `${b.emitter} — ${Math.round(b.power)} W — ${Math.round(b.flow)} l/h`));
  });
  items.push(seg(cx1 - 4, 4, cx1 + 4, 4, FLOW_COLOR), txt(cx1 + 6, 3.3, 1.8, 'Aller'), seg(cx1 + 22, 4, cx1 + 30, 4, RETURN_COLOR, true), txt(cx1 + 32, 3.3, 1.8, 'Retour'));
  return { w: W, h: H, items };
}

export interface AirTerminal {
  room: string;
  /** Débit (m³/h). */
  flow: number;
  kind: 'extract' | 'supply';
}

/** Ventilation : caisson (simple ou double flux), une bouche par pièce, débits. */
export function ventilationDiagram(terminals: AirTerminal[], unit: { label: string; doubleFlow: boolean }): Diagram {
  const items: DiagramItem[] = [];
  const ext = terminals.filter((t) => t.kind === 'extract');
  const sup = terminals.filter((t) => t.kind === 'supply');
  const step = 11;
  const rows = Math.max(ext.length, sup.length, 1);
  const H = rows * step + 34;
  const W = 190;
  const top = H - 14;
  const ux = 80, uy = top - (rows * step) / 2 - 10;
  items.push(box(ux, uy, 32, 20));
  items.push(txt(ux + 16, uy + 12, 2.6, unit.label, 'center'), txt(ux + 16, uy + 6.5, 2, unit.doubleFlow ? 'Double flux' : 'Simple flux', 'center'));
  // rejet et air neuf
  items.push(seg(ux + 10, uy + 20, ux + 10, H - 3, EXTRACT_COLOR), arrow(ux + 10, H - 3, 1, EXTRACT_COLOR), txt(ux + 12, H - 5, 1.8, 'Rejet'));
  if (unit.doubleFlow) items.push(seg(ux + 22, H - 3, ux + 22, uy + 20, '#27ae60'), txt(ux + 24, H - 5, 1.8, 'Air neuf'));
  const qe = ext.reduce((s, t) => s + t.flow, 0), qs = sup.reduce((s, t) => s + t.flow, 0);
  ext.forEach((t, i) => {
    const y = top - i * step;
    items.push(seg(ux, Math.min(uy + 16, Math.max(uy + 4, y)), 30, y, EXTRACT_COLOR), arrow(ux - 2, Math.min(uy + 16, Math.max(uy + 4, y)), 1, EXTRACT_COLOR));
    items.push(box(22, y - 2.5, 8, 5, EXTRACT_COLOR), txt(26, y - 0.8, 1.6, 'E', 'center'));
    items.push(txt(20, y + 0.3, 2.3, t.room, 'right'), txt(20, y - 3.2, 1.8, `${Math.round(t.flow)} m³/h`, 'right'));
  });
  sup.forEach((t, i) => {
    const y = top - i * step;
    items.push(seg(ux + 32, Math.min(uy + 16, Math.max(uy + 4, y)), 160, y, SUPPLY_COLOR), arrow(158, y, 1, SUPPLY_COLOR));
    items.push(box(160, y - 2.5, 8, 5, SUPPLY_COLOR), txt(164, y - 0.8, 1.6, 'S', 'center'));
    items.push(txt(170, y + 0.3, 2.3, t.room), txt(170, y - 3.2, 1.8, `${Math.round(t.flow)} m³/h`));
  });
  items.push(txt(4, 4, 2, `Extraction ${Math.round(qe)} m³/h${unit.doubleFlow ? ` — Soufflage ${Math.round(qs)} m³/h` : ' — entrées d’air dans les pièces sèches'}`));
  return { w: W, h: H, items };
}

/** Débits d'extraction réglementaires (logement, débit de pointe, m³/h) par usage de pièce. */
export const EXTRACT_FLOWS: Record<string, number> = { cuisine: 105, sdb: 30, wc: 15, cellier: 15 };
