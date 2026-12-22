/**
 * Traits d'esquisse pour les arêtes des solides (style Croquis et réglages ARETES) : chaque
 * segment dépasse un peu à ses extrémités et tremble légèrement, d'une quantité tirée de sa
 * position (stable quand on tourne autour du modèle). Tout se fait dans le nuanceur des lignes
 * épaisses, en pixels d'écran : le rendu reste fluide sur les grands modèles.
 */
import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

const ANCHOR = '				// adjust for clip-space to screen-space conversion // maybe resolution should be based on viewport ...\n				offset /= resolution.y;';

const SKETCH = /* glsl */ `
				// croquis : dépassement aux extrémités et tremblé à main levée (en pixels)
				{
					vec3 hp = mod( instanceStart + instanceEnd * 1.37 + vec3( uSketchSeed * 17.0 ), 997.0 );
					float h1 = fract( sin( dot( hp, vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 );
					float h2 = fract( h1 * 91.7 + 0.31 );
					float h3 = fract( h2 * 57.3 + 0.67 );
					vec2 sd = ( ndcEnd.xy - ndcStart.xy ) * vec2( aspect, 1.0 );
					float sl = length( sd );
					sd = sl > 1e-6 ? sd / sl : vec2( 1.0, 0.0 );
					vec2 sp = vec2( sd.y, - sd.x );
					sd.x /= aspect;
					sp.x /= aspect;
					bool atStart = position.y < 0.5;
					// dépassement : 55 % à 145 % du réglage, un peu différent à chaque bout
					float ext = uSketchExtend * ( 0.55 + 0.9 * ( atStart ? h1 : h2 ) );
					// segments très courts (courbes facettées) : pas de dépassement, sinon les arcs hérissent
					float segPx = sl * resolution.y * 0.5;
					ext *= clamp( ( segPx - 6.0 ) / 30.0, 0.0, 1.0 );
					float wob = uSketchJitter * ( ( atStart ? h3 : h1 ) - 0.5 ) * 2.0;
					vec2 sk = ( atStart ? - sd : sd ) * ext + sp * wob;
					offset += sk * 2.0 / resolution.y;
				}
				offset /= resolution.y;`;

/**
 * Matériau de lignes épaisses avec dépassement et tremblé. `extend` et `jitter` en pixels ;
 * `seed` différent pour le second trait d'un trait doublé.
 */
export function sketchLineMaterial(params: { color: THREE.ColorRepresentation; linewidth: number; extend: number; jitter: number; seed?: number; opacity?: number }): LineMaterial {
  const m = new LineMaterial({
    color: new THREE.Color(params.color).getHex(),
    linewidth: params.linewidth,
    worldUnits: false,
    transparent: (params.opacity ?? 1) < 1,
    opacity: params.opacity ?? 1,
  });
  m.toneMapped = false;
  m.fog = true;
  m.uniforms.uSketchExtend = { value: params.extend };
  m.uniforms.uSketchJitter = { value: params.jitter };
  m.uniforms.uSketchSeed = { value: params.seed ?? 0 };
  // bloc inséré juste avant « offset /= resolution.y » du nuanceur d'origine : un décalage de
  // P pixels y vaut 2·P (la division commune le ramène en coordonnées normalisées)
  const vs = m.vertexShader;
  if (vs.includes(ANCHOR)) {
    m.vertexShader = vs
      .replace('uniform float linewidth;', 'uniform float linewidth;\n\t\tuniform float uSketchExtend;\n\t\tuniform float uSketchJitter;\n\t\tuniform float uSketchSeed;')
      .replace(ANCHOR, SKETCH.replace('offset += sk * 2.0 / resolution.y;', 'offset += sk * 2.0;'));
    m.userData.sketch = true;
  }
  return m;
}
