/**
 * Effets photo appliqués à l'image du lancer de rayons après le calcul, sans le relancer :
 * éblouissement autour des lumières fortes, vignettage, balance des blancs (température),
 * contraste et saturation. Appliqués à l'aperçu en direct et, à pleine taille, à l'enregistrement.
 */

export interface PhotoFx {
  /** Éblouissement (halo autour des zones très claires), 0–100. */
  glare: number;
  /** Assombrissement des bords, 0–100. */
  vignette: number;
  /** Balance des blancs : −100 = froid (bleuté), +100 = chaud (orangé). */
  temperature: number;
  /** Contraste, −50 à +50. */
  contrast: number;
  /** Saturation, −100 (noir et blanc) à +100. */
  saturation: number;
}

export const NEUTRAL_FX: PhotoFx = { glare: 0, vignette: 0, temperature: 0, contrast: 0, saturation: 0 };

export const isNeutralFx = (fx: PhotoFx): boolean => !fx.glare && !fx.vignette && !fx.temperature && !fx.contrast && !fx.saturation;

/** Gains rouge / vert / bleu de la balance des blancs (moyenne gardée à 1). */
export function temperatureGains(t: number): [number, number, number] {
  const k = Math.max(-1, Math.min(1, t / 100));
  const r = 1 + 0.16 * k, g = 1 + 0.02 * k, b = 1 - 0.2 * k;
  const m = (r + g + b) / 3;
  return [r / m, g / m, b / m];
}

/** Filtre CSS du contraste et de la saturation. */
export function fxFilter(fx: PhotoFx): string {
  const parts: string[] = [];
  if (fx.contrast) parts.push(`contrast(${100 + fx.contrast}%)`);
  if (fx.saturation) parts.push(`saturate(${Math.max(0, 100 + fx.saturation)}%)`);
  return parts.join(' ') || 'none';
}

/**
 * Dessine `src` (w × h) dans `out` (même taille) avec les effets. `out` est redimensionné si
 * besoin. Le travail lourd (halo) se fait au quart de la taille.
 */
export function applyPhotoFx(src: CanvasImageSource, w: number, h: number, fx: PhotoFx, out: HTMLCanvasElement): void {
  if (out.width !== w) out.width = w;
  if (out.height !== h) out.height = h;
  const g = out.getContext('2d', { willReadFrequently: !!fx.temperature });
  if (!g) return;
  g.save();
  g.globalCompositeOperation = 'copy';
  g.filter = fxFilter(fx);
  g.drawImage(src, 0, 0, w, h);
  g.restore();
  if (fx.temperature) {
    const [kr, kg, kb] = temperatureGains(fx.temperature);
    const img = g.getImageData(0, 0, w, h);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = Math.min(255, d[i]! * kr);
      d[i + 1] = Math.min(255, d[i + 1]! * kg);
      d[i + 2] = Math.min(255, d[i + 2]! * kb);
    }
    g.putImageData(img, 0, 0);
  }
  if (fx.glare > 0) {
    // zones claires isolées au quart de la taille, floutées en deux halos (serré et large), ajoutées
    const qw = Math.max(1, Math.round(w / 4)), qh = Math.max(1, Math.round(h / 4));
    const q = document.createElement('canvas');
    q.width = qw;
    q.height = qh;
    const qg = q.getContext('2d');
    if (qg) {
      qg.filter = 'brightness(0.55) contrast(6)';
      qg.drawImage(out, 0, 0, qw, qh);
      const halo = document.createElement('canvas');
      halo.width = qw;
      halo.height = qh;
      const hg = halo.getContext('2d')!;
      const k = fx.glare / 100;
      g.save();
      g.globalCompositeOperation = 'lighter';
      for (const [blur, a] of [
        [Math.max(1, qw / 160), 0.55],
        [Math.max(2, qw / 40), 0.45],
      ] as const) {
        hg.clearRect(0, 0, qw, qh);
        hg.filter = `blur(${blur}px)`;
        hg.drawImage(q, 0, 0);
        g.globalAlpha = Math.min(1, k * a * 1.6);
        g.drawImage(halo, 0, 0, w, h);
      }
      g.restore();
    }
  }
  if (fx.vignette > 0) {
    const r = Math.hypot(w, h) / 2;
    const grad = g.createRadialGradient(w / 2, h / 2, r * 0.45, w / 2, h / 2, r);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${Math.min(0.85, (fx.vignette / 100) * 0.85)})`);
    g.save();
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    g.restore();
  }
}
