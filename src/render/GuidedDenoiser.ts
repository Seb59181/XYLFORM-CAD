/**
 * Débruitage guidé du lancer de rayons, sur la carte graphique.
 *
 * Principe (filtre « à trous » à arrêt sur les bords, comme les débruiteurs des moteurs de rendu
 * actuels) :
 * 1. une image de guidage est tracée une fois, sans bruit, à la caméra du rendu : normale et
 *    profondeur de chaque pixel, et couleur propre des matières (albédo, textures comprises) ;
 * 2. l'image bruitée est divisée par l'albédo : il ne reste que l'éclairage, que l'on peut lisser
 *    sans effacer le dessin des textures (bois, carrelage, pelouse…) ;
 * 3. les points trop brillants isolés (« lucioles ») sont ramenés au niveau de leurs voisins ;
 * 4. cinq passes de lissage à pas croissant (1, 2, 4, 8, 16 pixels) qui ne mélangent jamais deux
 *    pixels de normale, de profondeur ou de lumière trop différentes : arêtes, coins et ombres
 *    nettes restent nets ;
 * 5. l'albédo est réappliqué, puis la tonalité photographique et l'espace sRGB de l'écran
 *    (à chaque affichage : un changement de tonalité ou d'exposition est immédiat).
 *
 * La force du lissage suit le bruit attendu (il décroît comme 1/√passes) : l'image finale à
 * beaucoup de passes n'est presque plus touchée.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** Normale (vue) et profondeur ; alpha 1 = géométrie, 0 = fond. */
const GUIDE_VERT = /* glsl */ `
varying vec3 vN;
varying float vZ;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vZ = -mv.z;
  vN = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mv;
}`;
const GUIDE_FRAG = /* glsl */ `
varying vec3 vN;
varying float vZ;
void main() {
  vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
  gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
  gl_FragColor.a = 1.0;
  // profondeur rangée à part (deuxième cible) : voir DEPTH_FRAG
}`;
const DEPTH_FRAG = /* glsl */ `
varying vec3 vN;
varying float vZ;
void main() {
  gl_FragColor = vec4(vZ, 0.0, 0.0, 1.0);
}`;

const COMMON = /* glsl */ `
uniform sampler2D tNormal;
uniform sampler2D tDepth;
uniform sampler2D tAlbedo;
varying vec2 vUv;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// compression douce : compare des éclairages de puissance très différente
vec3 squash(vec3 c) { return c / (1.0 + lum(c)); }
vec3 albedoAt(ivec2 p) { return max(texelFetch(tAlbedo, p, 0).rgb, vec3(0.02)); }
`;

/** Démodulation (÷ albédo) et retrait des lucioles. */
const PREP_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform float fireflyRatio;
${COMMON}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 c = texelFetch(tColor, p, 0);
  float geo = texelFetch(tNormal, p, 0).a;
  if (geo < 0.5) { gl_FragColor = c; return; }
  vec3 e = c.rgb / albedoAt(p);
  ivec2 size = textureSize(tColor, 0);
  float mx = 0.0;
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
      if (i == 0 && j == 0) continue;
      ivec2 q = clamp(p + ivec2(i, j), ivec2(0), size - 1);
      if (texelFetch(tNormal, q, 0).a < 0.5) continue;
      mx = max(mx, lum(texelFetch(tColor, q, 0).rgb / albedoAt(q)));
    }
  float l = lum(e);
  float lim = mx * fireflyRatio + 1e-4;
  if (fireflyRatio > 0.0 && l > lim) e *= lim / l;
  gl_FragColor = vec4(e, c.a);
}`;

/** Une passe du filtre « à trous » (noyau B-spline 5 × 5, pas `step`). */
const ATROUS_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform int stepSize;
uniform float sigmaColor;
uniform float sigmaNormal;
uniform float sigmaDepth;
${COMMON}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 c0 = texelFetch(tColor, p, 0);
  vec4 g0 = texelFetch(tNormal, p, 0);
  if (g0.a < 0.5) { gl_FragColor = c0; return; }
  vec3 n0 = g0.xyz * 2.0 - 1.0;
  float z0 = texelFetch(tDepth, p, 0).r;
  vec3 s0 = squash(c0.rgb);
  ivec2 size = textureSize(tColor, 0);
  float k[3] = float[3](0.375, 0.25, 0.0625);
  vec4 sum = vec4(0.0);
  float wsum = 0.0;
  for (int j = -2; j <= 2; j++)
    for (int i = -2; i <= 2; i++) {
      ivec2 q = p + ivec2(i, j) * stepSize;
      if (q.x < 0 || q.y < 0 || q.x >= size.x || q.y >= size.y) continue;
      vec4 g = texelFetch(tNormal, q, 0);
      if (g.a < 0.5) continue;
      vec4 c = texelFetch(tColor, q, 0);
      float z = texelFetch(tDepth, q, 0).r;
      vec3 n = g.xyz * 2.0 - 1.0;
      float wn = pow(max(dot(n0, n), 0.0), sigmaNormal);
      float dz = abs(z - z0) / (sigmaDepth * z0 * float(abs(i) + abs(j)) * float(stepSize) + 1e-6);
      vec3 d = squash(c.rgb) - s0;
      float wc = exp(-dot(d, d) / (sigmaColor * sigmaColor + 1e-8));
      float w = k[abs(i)] * k[abs(j)] * wn * exp(-dz) * wc;
      sum += c * w;
      wsum += w;
    }
  gl_FragColor = wsum > 0.0 ? sum / wsum : c0;
}`;

/** Réapplication de l'albédo, tonalité et sortie écran. */
const FINAL_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform float blend;
uniform sampler2D tRaw;
${COMMON}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 c = texelFetch(tColor, p, 0);
  if (texelFetch(tNormal, p, 0).a > 0.5) c.rgb *= albedoAt(p);
  // à beaucoup de passes, on revient doucement vers l'image calculée (détails fins)
  vec4 raw = texelFetch(tRaw, p, 0);
  c = mix(c, raw, blend);
  #if defined( TONE_MAPPING )
  c.rgb = toneMapping(c.rgb);
  #endif
  gl_FragColor = linearToOutputTexel(c);
  #include <premultiplied_alpha_fragment>
}`;

function target(w: number, h: number, samples = 0, depth = false): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: depth, samples, generateMipmaps: false });
}

/** Lissage conseillé pour `samples` passes : écart de lumière toléré, nombre de passes du filtre. */
export function denoiseStrength(samples: number): { sigmaColor: number; iterations: number; blend: number; fireflyRatio: number } {
  const n = Math.max(1, samples);
  return {
    sigmaColor: Math.min(1.2, 0.9 / Math.sqrt(n)) + 0.02,
    iterations: n < 16 ? 5 : n < 128 ? 4 : 3,
    // au-delà de ≈ 1000 passes l'image est propre : on mélange un peu de l'image brute
    blend: Math.min(0.35, Math.max(0, Math.log2(n / 256) * 0.1)),
    // lucioles : très tôt, un pixel ne peut dépasser 4× ses voisins ; ensuite on laisse faire
    fireflyRatio: n < 512 ? 4 : 0,
  };
}

export class GuidedDenoiser {
  private readonly normal: THREE.WebGLRenderTarget;
  private readonly depth: THREE.WebGLRenderTarget;
  private readonly albedo: THREE.WebGLRenderTarget;
  private readonly ping: THREE.WebGLRenderTarget;
  private readonly pong: THREE.WebGLRenderTarget;
  private readonly quad = new FullScreenQuad();
  private readonly prep: THREE.ShaderMaterial;
  private readonly atrous: THREE.ShaderMaterial;
  private readonly final: THREE.ShaderMaterial;
  /** Dernier résultat (éclairage lissé) et image brute correspondante. */
  private result: THREE.WebGLRenderTarget | null = null;
  private raw: THREE.Texture | null = null;
  private blend = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    readonly width: number,
    readonly height: number,
  ) {
    const msaa = Math.min(4, renderer.capabilities.maxSamples);
    this.normal = target(width, height, msaa, true);
    this.depth = target(width, height, 0, true);
    this.albedo = target(width, height, msaa, true);
    this.ping = target(width, height);
    this.pong = target(width, height);
    const guides = { tNormal: { value: this.normal.texture }, tDepth: { value: this.depth.texture }, tAlbedo: { value: this.albedo.texture } };
    const mk = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, toneMapped = false) =>
      new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms: { ...guides, ...uniforms }, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped });
    this.prep = mk(PREP_FRAG, { tColor: { value: null }, fireflyRatio: { value: 4 } });
    this.atrous = mk(ATROUS_FRAG, { tColor: { value: null }, stepSize: { value: 1 }, sigmaColor: { value: 0.5 }, sigmaNormal: { value: 64 }, sigmaDepth: { value: 0.02 } });
    this.final = mk(FINAL_FRAG, { tColor: { value: null }, tRaw: { value: null }, blend: { value: 0 } }, true);
    this.final.premultipliedAlpha = !!renderer.getContextAttributes()?.premultipliedAlpha;
  }

  /**
   * Trace les images de guidage (une fois, la caméra ne bouge pas). Les matériaux des objets sont
   * remplacés le temps du tracé par leur couleur propre (textures comprises).
   */
  renderGuides(scene: THREE.Scene, camera: THREE.Camera): void {
    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    const prevClear = r.getClearColor(new THREE.Color());
    const prevAlpha = r.getClearAlpha();
    const bg = scene.background, env = scene.environment, over = scene.overrideMaterial;
    scene.background = null;
    scene.environment = null;
    r.setClearColor(0x000000, 0);
    const guideMat = new THREE.ShaderMaterial({ vertexShader: GUIDE_VERT, fragmentShader: GUIDE_FRAG, side: THREE.DoubleSide });
    const depthMat = new THREE.ShaderMaterial({ vertexShader: GUIDE_VERT, fragmentShader: DEPTH_FRAG, side: THREE.DoubleSide });
    const swapped: { mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[] }[] = [];
    const albedoMats = new Map<THREE.Material, THREE.MeshBasicMaterial>();
    try {
      scene.overrideMaterial = guideMat;
      r.setRenderTarget(this.normal);
      r.clear();
      r.render(scene, camera);
      scene.overrideMaterial = depthMat;
      r.setRenderTarget(this.depth);
      r.clear();
      r.render(scene, camera);
      scene.overrideMaterial = null;
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || Array.isArray(m.material)) return;
        const src = m.material as THREE.MeshPhysicalMaterial;
        let a = albedoMats.get(src);
        if (!a) {
          // verre : la couleur vue à travers est celle de la scène, pas celle du verre
          const glass = (src.transmission ?? 0) > 0.5;
          a = new THREE.MeshBasicMaterial({ color: glass ? 0xffffff : src.color, map: glass ? null : (src.map ?? null), side: THREE.DoubleSide });
          albedoMats.set(src, a);
        }
        swapped.push({ mesh: m, mat: m.material });
        m.material = a;
      });
      r.setRenderTarget(this.albedo);
      r.clear();
      r.render(scene, camera);
    } finally {
      for (const s of swapped) s.mesh.material = s.mat;
      albedoMats.forEach((m) => m.dispose());
      guideMat.dispose();
      depthMat.dispose();
      scene.overrideMaterial = over;
      scene.background = bg;
      scene.environment = env;
      r.setRenderTarget(prevTarget);
      r.setClearColor(prevClear, prevAlpha);
    }
  }

  /** Débruite `color` (image accumulée, linéaire) pour `samples` passes, et l'affiche. */
  run(color: THREE.Texture, samples: number): void {
    const r = this.renderer;
    const prev = r.getRenderTarget();
    const st = denoiseStrength(samples);
    try {
      this.prep.uniforms.tColor!.value = color;
      this.prep.uniforms.fireflyRatio!.value = st.fireflyRatio;
      this.pass(this.prep, this.ping);
      let src = this.ping, dst = this.pong;
      for (let i = 0; i < st.iterations; i++) {
        this.atrous.uniforms.tColor!.value = src.texture;
        this.atrous.uniforms.stepSize!.value = 1 << i;
        this.atrous.uniforms.sigmaColor!.value = st.sigmaColor * Math.pow(0.75, i);
        this.pass(this.atrous, dst);
        [src, dst] = [dst, src];
      }
      this.result = src;
      this.raw = color;
      this.blend = st.blend;
    } finally {
      r.setRenderTarget(prev);
    }
    this.present();
  }

  /** Affiche (vers l'écran : tonalité et sRGB) la dernière image débruitée. */
  present(): boolean {
    if (!this.result) return false;
    this.final.uniforms.tColor!.value = this.result.texture;
    this.final.uniforms.tRaw!.value = this.raw;
    this.final.uniforms.blend!.value = this.blend;
    this.quad.material = this.final;
    this.quad.render(this.renderer);
    return true;
  }

  private pass(mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(to);
    this.quad.render(this.renderer);
  }

  dispose(): void {
    for (const t of [this.normal, this.depth, this.albedo, this.ping, this.pong]) t.dispose();
    for (const m of [this.prep, this.atrous, this.final]) m.dispose();
    this.quad.dispose();
  }
}
