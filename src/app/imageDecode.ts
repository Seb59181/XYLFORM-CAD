/** Décodage des images de feuille pour l'écriture du PDF (pixels RVB + transparence), avec le navigateur. */
import { hasPdfImage, registerPdfImage } from '../io/pdf';

/** Décode les images (pixels RVB + transparence) pour qu'elles sortent dans le PDF. Sans navigateur, elles sont ignorées. */
export async function prepareImages(srcs: string[]): Promise<void> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return;
  for (const src of new Set(srcs)) {
    if (hasPdfImage(src)) continue;
    try {
      const blob = await (await fetch(src)).blob();
      const bmp = await createImageBitmap(blob);
      const cv = document.createElement('canvas');
      cv.width = bmp.width;
      cv.height = bmp.height;
      const g = cv.getContext('2d')!;
      g.drawImage(bmp, 0, 0);
      const px = g.getImageData(0, 0, bmp.width, bmp.height).data;
      const n = bmp.width * bmp.height;
      const rgb: string[] = [], alpha: string[] = [];
      let transparent = false;
      for (let i = 0; i < n; i++) {
        const a = px[i * 4 + 3]!;
        if (a !== 255) transparent = true;
        // couleurs « non prémultipliées » : le canvas les rend déjà telles quelles
        rgb.push(String.fromCharCode(px[i * 4]!, px[i * 4 + 1]!, px[i * 4 + 2]!));
        alpha.push(String.fromCharCode(a));
      }
      registerPdfImage(src, { pw: bmp.width, ph: bmp.height, rgb: rgb.join(''), ...(transparent ? { alpha: alpha.join('') } : {}) });
    } catch {
      /* image illisible : ignorée à l'export */
    }
  }
}
