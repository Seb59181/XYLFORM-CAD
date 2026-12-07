/**
 * Styles de tracé : comment le dessin sort sur papier (PDF, impression), indépendamment de son
 * aspect à l'écran. Un style donne le mode de couleur (couleurs, noir, niveaux de gris), un
 * facteur d'épaisseur, et par calque une couleur, une épaisseur, un tramage (% d'encre) ou
 * « ne pas imprimer ». Les styles du dessin sont enregistrés avec lui ; trois sont fournis.
 */

export interface PlotLayerStyle {
  /** Couleur imposée (#RRGGBB). */
  color?: string;
  /** Épaisseur imposée (mm). */
  weight?: number;
  /** Tramage : 100 = plein, 30 = gris clair (fonds de plan, existant). */
  screen?: number;
  /** Calque non imprimé. */
  off?: boolean;
}

export interface PlotStyle {
  name: string;
  mode: 'color' | 'mono' | 'gray';
  /** Facteur appliqué à toutes les épaisseurs (1 par défaut). */
  weightScale?: number;
  /** Tramage général (100 par défaut). */
  screen?: number;
  layers?: Record<string, PlotLayerStyle>;
}

export const BUILTIN_PLOT_STYLES: PlotStyle[] = [
  { name: 'Noir et blanc', mode: 'mono' },
  { name: 'Couleurs', mode: 'color' },
  { name: 'Niveaux de gris', mode: 'gray' },
];

export const DEFAULT_PLOT_STYLE = 'Noir et blanc';

const hex2 = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
const rgb = (c: string): [number, number, number] => {
  const v = parseInt((c.replace('#', '') + '000000').slice(0, 6), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};
const toHex = ([r, g, b]: [number, number, number]) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

/** Couleur d'écran ramenée au papier : blanc et gris très clair (fond sombre) → noir. */
export function paperColor(c: string): string {
  const [r, g, b] = rgb(c.toLowerCase());
  return 0.299 * r + 0.587 * g + 0.114 * b > 200 ? '#000000' : c.toLowerCase();
}

/** Tramage : mélange avec le blanc du papier (100 % = couleur pleine). */
export function screened(c: string, screen: number): string {
  const s = Math.max(0, Math.min(100, screen)) / 100;
  const [r, g, b] = rgb(c);
  return toHex([255 - (255 - r) * s, 255 - (255 - g) * s, 255 - (255 - b) * s]);
}

/** Aspect d'un objet sur papier : couleur et épaisseur, ou null s'il n'est pas imprimé. */
export function plotAppearance(style: PlotStyle, layer: string, screenColor: string, weight: number, layerNoPlot = false): { color: string; width: number } | null {
  const ls = style.layers?.[layer];
  if (layerNoPlot || ls?.off) return null;
  let color = ls?.color ?? paperColor(screenColor);
  if (!ls?.color) {
    if (style.mode === 'mono') color = '#000000';
    else if (style.mode === 'gray') {
      const [r, g, b] = rgb(color);
      const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      // gris lisibles : les couleurs claires restent visibles sur le blanc
      const v = Math.min(l, 150);
      color = toHex([v, v, v]);
    }
  }
  const screen = ls?.screen ?? style.screen ?? 100;
  if (screen < 100) color = screened(color, screen);
  const width = (ls?.weight ?? weight) * (style.weightScale ?? 1);
  return { color, width };
}

/** Style par nom : ceux du dessin, puis ceux fournis ; à défaut, noir et blanc. */
export function findPlotStyle(own: Record<string, PlotStyle> | undefined, name: string | undefined): PlotStyle {
  const n = (name ?? DEFAULT_PLOT_STYLE).toLowerCase();
  return Object.values(own ?? {}).find((s) => s.name.toLowerCase() === n) ?? BUILTIN_PLOT_STYLES.find((s) => s.name.toLowerCase() === n) ?? BUILTIN_PLOT_STYLES[0]!;
}

/** Noms proposés : fournis puis ceux du dessin. */
export function plotStyleNames(own: Record<string, PlotStyle> | undefined): string[] {
  return [...new Set([...BUILTIN_PLOT_STYLES.map((s) => s.name), ...Object.values(own ?? {}).map((s) => s.name)])];
}
