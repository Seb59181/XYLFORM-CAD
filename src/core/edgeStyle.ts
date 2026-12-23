/**
 * Réglages des arêtes de la vue 3D par style visuel (commande ARETES) : arêtes affichées ou non,
 * couleur, arêtes cachées en tirets, profils (silhouettes épaissies), dépassements aux coins et
 * tracé à main levée. Le style Croquis est un jeu de réglages tourné vers l'esquisse.
 */

export type EdgeStyleKey = 'realistic' | 'shaded' | 'sketch';

export interface EdgeStyle {
  /** Arêtes des solides affichées. */
  show: boolean;
  /** Couleur : auto (teinte foncée de l'objet), object (couleur de l'objet), ink (noir encre). */
  color: 'auto' | 'object' | 'ink';
  /** Arêtes cachées en tirets fins (derrière les faces). */
  back: boolean;
  /** Épaisseur des profils (contour du volume vu), en pixels ; 0 = sans profil. */
  profile: number;
  /** Dépassement des traits aux extrémités, en pixels ; 0 = traits coupés aux coins. */
  extension: number;
  /** Tremblé à main levée, en pixels ; 0 = traits droits. */
  jitter: number;
  /** Trait doublé (deuxième passe légèrement décalée), pour l'esquisse. */
  double: boolean;
  /** Épaisseur des arêtes en pixels (1 = fines). */
  width: number;
}

export const EDGE_STYLE_DEFAULTS: Record<EdgeStyleKey, EdgeStyle> = {
  realistic: { show: true, color: 'auto', back: false, profile: 0, extension: 0, jitter: 0, double: false, width: 1 },
  shaded: { show: false, color: 'auto', back: false, profile: 0, extension: 0, jitter: 0, double: false, width: 1 },
  sketch: { show: true, color: 'ink', back: false, profile: 2.5, extension: 7, jitter: 1.2, double: true, width: 1.25 },
};

/** Fond papier et encre du style Croquis. */
export const SKETCH_PAPER = '#f5f2ea';
export const SKETCH_INK = '#2a2a2e';

const clamp = (v: unknown, a: number, b: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d);

export function sanitizeEdgeStyle(key: EdgeStyleKey, e: Partial<EdgeStyle> | undefined): EdgeStyle {
  const d = EDGE_STYLE_DEFAULTS[key];
  const v = { ...d, ...(e ?? {}) };
  return {
    show: !!v.show,
    color: v.color === 'object' || v.color === 'ink' ? v.color : 'auto',
    back: !!v.back,
    profile: clamp(v.profile, 0, 12, d.profile),
    extension: clamp(v.extension, 0, 40, d.extension),
    jitter: clamp(v.jitter, 0, 6, d.jitter),
    double: !!v.double,
    width: clamp(v.width, 0.5, 6, d.width),
  };
}

/** Réglages des arêtes d'un style visuel ; null pour les styles qui ont leur propre tracé. */
export function edgeStyleFor(style: string, saved: Partial<Record<EdgeStyleKey, Partial<EdgeStyle>>> | undefined): EdgeStyle | null {
  if (style !== 'realistic' && style !== 'shaded' && style !== 'sketch') return null;
  return sanitizeEdgeStyle(style, saved?.[style]);
}

/** Couleur de face du Croquis : couleur de l'objet adoucie vers le papier (aquarelle légère). */
export function sketchFaceColor(color: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(color);
  const n = m ? parseInt(m[1]!, 16) : 0xb8bec6;
  const mix = (c: number, p: number) => Math.round(c + (p - c) * 0.55);
  const paper = parseInt(SKETCH_PAPER.slice(1), 16);
  const r = mix((n >> 16) & 255, (paper >> 16) & 255), g = mix((n >> 8) & 255, (paper >> 8) & 255), b = mix(n & 255, paper & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}
