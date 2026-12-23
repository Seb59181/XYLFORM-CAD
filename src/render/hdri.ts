/**
 * Ciels en image HDR (.hdr Radiance, .exr OpenEXR) importés dans le dessin : décodés une fois
 * en texture équirectangulaire flottante, partagée par la vue Photoréaliste et le lancer de rayons.
 */
import * as THREE from 'three';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import type { TextureDef } from '../core/render';

const cache = new WeakMap<Uint8Array, THREE.DataTexture>();

export const HDRI_ACCEPT = '.hdr,.exr';

/** Type MIME d'un fichier de ciel HDR d'après son nom ; null si le format n'est pas reconnu. */
export function hdriMime(name: string): string | null {
  const ext = name.split('.').pop()?.toLowerCase();
  return ext === 'hdr' ? 'image/vnd.radiance' : ext === 'exr' ? 'image/x-exr' : null;
}

/** Décode l'image (mise en cache) ; lève une erreur si le fichier est illisible. */
export function hdriTexture(def: TextureDef): THREE.DataTexture {
  const known = cache.get(def.data);
  if (known) return known;
  const buf = def.data.buffer.slice(def.data.byteOffset, def.data.byteOffset + def.data.byteLength) as ArrayBuffer;
  const exr = def.mime === 'image/x-exr';
  const loader = exr ? new EXRLoader().setDataType(THREE.HalfFloatType) : new HDRLoader().setDataType(THREE.HalfFloatType);
  const r = loader.parse(buf) as { width: number; height: number; data: Uint16Array | Float32Array; type: THREE.TextureDataType; format?: THREE.PixelFormat; colorSpace?: string };
  if (!r || !r.width || !r.height || !r.data) throw new Error('Image HDR illisible.');
  const tex = new THREE.DataTexture(r.data, r.width, r.height, r.format ?? THREE.RGBAFormat, r.type);
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.flipY = true;
  tex.needsUpdate = true;
  cache.set(def.data, tex);
  return tex;
}

/**
 * Rotation d'environnement pour un ciel équirectangulaire (Y vers le haut) dans le repère du
 * dessin (Z vers le haut), tourné de `deg` degrés autour de la verticale.
 */
export function hdriRotation(deg: number, out = new THREE.Euler()): THREE.Euler {
  return out.set(Math.PI / 2, THREE.MathUtils.degToRad(deg), 0, 'XYZ');
}
