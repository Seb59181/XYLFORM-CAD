/**
 * Images posées sur la feuille d'une présentation (logo du cartouche…) : import (réduction à une
 * taille raisonnable, PNG ou JPEG), décodage des pixels pour le PDF, placement par défaut dans le
 * cartouche, logo mémorisé sur ce poste pour les nouvelles feuilles (jamais dans le dessin public).
 */
import type { PrintLayout, SheetImage } from '../core/document/Document';
import { logoSlot, newImageId } from './layouts';

/** Côté maximal (pixels) d'une image gardée dans le dessin : assez net pour l'impression d'un logo, léger dans le fichier. */
export const MAX_IMAGE_PX = 700;

/** Lit un fichier image (PNG, JPEG, WebP…), le réduit au besoin et renvoie un PNG en URL de données avec sa taille en pixels. */
export async function loadImageSource(bytes: Uint8Array, mime: string): Promise<{ src: string; pw: number; ph: number }> {
  const bmp = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime || 'image/png' }));
  const k = Math.min(1, MAX_IMAGE_PX / Math.max(bmp.width, bmp.height));
  const pw = Math.max(1, Math.round(bmp.width * k)), ph = Math.max(1, Math.round(bmp.height * k));
  const cv = document.createElement('canvas');
  cv.width = pw;
  cv.height = ph;
  cv.getContext('2d')!.drawImage(bmp, 0, 0, pw, ph);
  return { src: cv.toDataURL('image/png'), pw, ph };
}

/** Feuille avec une image de plus (placée dans le cartouche, proportions gardées). */
export function withImage(l: PrintLayout, src: string, pw: number, ph: number): { layout: PrintLayout; image: SheetImage } {
  const image: SheetImage = { id: newImageId(), src, ...logoSlot(l, pw / ph) };
  return { layout: { ...l, images: [...(l.images ?? []), image] }, image };
}

/** Modifie une image de la feuille (position, taille) ; `keepRatio` règle la hauteur d'après la largeur. */
export function updateImage(l: PrintLayout, id: string, patch: Partial<Pick<SheetImage, 'x' | 'y' | 'w' | 'h'>>, keepRatio = false): PrintLayout {
  return {
    ...l,
    images: (l.images ?? []).map((im) => {
      if (im.id !== id) return im;
      const next = { ...im, ...patch };
      if (keepRatio && patch.w !== undefined && patch.h === undefined) next.h = (im.h / im.w) * patch.w;
      if (keepRatio && patch.h !== undefined && patch.w === undefined) next.w = (im.w / im.h) * patch.h;
      return next;
    }),
  };
}

export function removeImage(l: PrintLayout, id: string): PrintLayout {
  const images = (l.images ?? []).filter((im) => im.id !== id);
  const { images: _drop, ...rest } = l;
  return images.length ? { ...rest, images } : rest;
}
