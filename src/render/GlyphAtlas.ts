/**
 * Textes des plans 2D dessinés par lots : un atlas unique de caractères (blancs sur fond
 * transparent, 64 px par cadratin) et des quadrilatères colorés par sommet. Un plan de
 * 10 000 textes ne coûte plus que quelques appels de dessin et quelques Mo de mémoire
 * graphique, au lieu d'une image et d'un objet par texte.
 */
import * as THREE from 'three';

/** Pixels par cadratin dans l'atlas. */
const S = 64;
/** Marge autour de chaque caractère (px), pour les débords (italiques, accents). */
const PAD = 4;
/** Haut de la cellule au-dessus de la ligne de base et bas en dessous (en cadratins). */
const ASC = 1.02;
const DESC = 0.3;
const CELL_H = Math.ceil((ASC + DESC) * S) + 2 * PAD;
const FAMILY = 'Arial, "Helvetica Neue", Helvetica, sans-serif';
/** Style d'un caractère : '' normal, 'b' gras, 'i' italique, 'bi' les deux. */
export type GlyphStyle = '' | 'b' | 'i' | 'bi';
const fontOf = (st: GlyphStyle) => `${st.includes('i') ? 'italic ' : ''}${st.includes('b') ? 'bold ' : ''}${S}px ${FAMILY}`;

export interface Glyph {
  /** Avance en cadratins. */
  adv: number;
  /** Rectangle dans l'atlas, en pixels (x, y du coin haut gauche). */
  px: number;
  py: number;
  pw: number;
}

export class GlyphAtlas {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  readonly texture: THREE.CanvasTexture;
  private readonly glyphs = new Map<string, Glyph>();
  private x = 0;
  private y = 0;
  /** Vrai quand des caractères ont été ajoutés depuis le dernier envoi au GPU. */
  private pending = false;
  /** Incrémenté quand l'atlas change de taille (les coordonnées de texture des lots sont à refaire). */
  generation = 0;

  constructor(width = 2048, height = 1024) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = height;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: false })!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.anisotropy = 4;
    this.texture.generateMipmaps = true;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
  }

  get width(): number {
    return this.canvas.width;
  }

  get height(): number {
    return this.canvas.height;
  }

  /** Caractère de l'atlas (ajouté au besoin), dans le style donné. */
  glyph(ch: string, style: GlyphStyle = ''): Glyph {
    const key = style ? `${style}\u0000${ch}` : ch;
    let g = this.glyphs.get(key);
    if (g) return g;
    const ctx = this.ctx;
    ctx.font = fontOf(style);
    const adv = ctx.measureText(ch).width / S;
    // l'italique déborde à droite de son avance
    const pw = Math.ceil(adv * S) + 2 * PAD + (style.includes('i') ? Math.ceil(S * 0.22) : 0);
    if (this.x + pw > this.canvas.width) {
      this.x = 0;
      this.y += CELL_H;
    }
    if (this.y + CELL_H > this.canvas.height) this.grow();
    g = { adv, px: this.x, py: this.y, pw };
    this.x += pw;
    this.draw(ch, g, style);
    this.glyphs.set(key, g);
    this.pending = true;
    return g;
  }

  private draw(ch: string, g: Glyph, style: GlyphStyle): void {
    const ctx = this.ctx;
    ctx.font = fontOf(style);
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(ch, g.px + PAD, g.py + PAD + ASC * S);
  }

  /** Double la hauteur de l'atlas en gardant les caractères à leur place (en pixels). */
  private grow(): void {
    const old = document.createElement('canvas');
    old.width = this.canvas.width;
    old.height = this.canvas.height;
    old.getContext('2d')!.drawImage(this.canvas, 0, 0);
    this.canvas.height *= 2;
    this.ctx.drawImage(old, 0, 0);
    this.texture.dispose();
    this.generation++;
  }

  /** Envoie au GPU les caractères ajoutés (une fois par synchronisation). */
  commit(): void {
    if (!this.pending) return;
    this.pending = false;
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
  }
}

/** Nombre de flottants par sommet : x, y, z (relatifs à l'origine de la scène), u, v (pixels), r, g, b. */
export const GLYPH_STRIDE = 8;

/**
 * Quadrilatères d'un texte (4 sommets par caractère visible). Même mise en page que l'ancien
 * rendu par image : `height` = hauteur des majuscules, première ligne de base en `base0`,
 * lignes espacées de `pitch` cadratins, chaque ligne alignée à gauche, au centre ou à droite
 * du point d'accroche, largeur multipliée par `widthFactor`, rotation autour du point.
 */
export function glyphQuads(
  atlas: GlyphAtlas,
  text: string,
  o: { at: { x: number; y: number; z: number }; origin: THREE.Vector3; height: number; rotation: number; align: 'left' | 'center' | 'right'; base0: number; pitch: number; widthFactor: number; color: THREE.Color; style?: GlyphStyle },
  out: number[],
  /** Reçoit, par ligne, l'abscisse de début, la largeur et la ligne de base réelles (soulignement). */
  lineSpans?: { x: number; w: number; base: number }[],
): void {
  const em = o.height / 0.716;
  const c = Math.cos(o.rotation), s = Math.sin(o.rotation);
  const ax = o.at.x - o.origin.x, ay = o.at.y - o.origin.y, az = o.at.z - o.origin.z;
  const { r, g: gg, b } = o.color;
  const push = (x: number, y: number, u: number, v: number) => out.push(ax + x * c - y * s, ay + x * s + y * c, az, u, v, r, gg, b);
  text.split('\n').forEach((line, i) => {
    const glyphs = [...line].map((ch) => atlas.glyph(ch, o.style ?? ''));
    const lw = glyphs.reduce((w, g) => w + g.adv, 0) * em * o.widthFactor;
    let x = o.align === 'center' ? -lw / 2 : o.align === 'right' ? -lw : 0;
    const base = o.base0 - i * o.pitch * em;
    lineSpans?.push({ x, w: lw, base });
    const chars = [...line];
    glyphs.forEach((g, k) => {
      if (chars[k] !== ' ' && chars[k] !== '\t') {
        const x0 = x - (PAD / S) * em * o.widthFactor, x1 = x0 + (g.pw / S) * em * o.widthFactor;
        const y1 = base + (ASC + PAD / S) * em, y0 = y1 - (CELL_H / S) * em;
        const u0 = g.px, u1 = g.px + g.pw, v0 = g.py, v1 = g.py + CELL_H;
        // sommets : bas gauche, bas droit, haut droit, haut gauche (v en pixels depuis le haut)
        push(x0, y0, u0, v1);
        push(x1, y0, u1, v1);
        push(x1, y1, u1, v0);
        push(x0, y1, u0, v0);
      }
      x += g.adv * em * o.widthFactor;
    });
  });
}

/** Géométrie d'un lot de quadrilatères (coordonnées de texture ramenées à la taille de l'atlas). */
export function glyphGeometry(data: Float32Array, atlas: GlyphAtlas): THREE.BufferGeometry {
  const n = data.length / GLYPH_STRIDE;
  const pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
  const W = atlas.width, H = atlas.height;
  for (let i = 0; i < n; i++) {
    const o = i * GLYPH_STRIDE;
    pos[3 * i] = data[o]!;
    pos[3 * i + 1] = data[o + 1]!;
    pos[3 * i + 2] = data[o + 2]!;
    uv[2 * i] = data[o + 3]! / W;
    uv[2 * i + 1] = 1 - data[o + 4]! / H;
    col[3 * i] = data[o + 5]!;
    col[3 * i + 1] = data[o + 6]!;
    col[3 * i + 2] = data[o + 7]!;
  }
  const quads = n / 4;
  const IndexArray = n > 65535 ? Uint32Array : Uint16Array;
  const idx = new IndexArray(quads * 6);
  for (let q = 0; q < quads; q++) {
    const v = q * 4;
    idx.set([v, v + 1, v + 2, v, v + 2, v + 3], q * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}
