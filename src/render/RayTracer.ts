/**
 * Rendu photoréaliste par lancer de rayons (tracé de chemins, « path tracing ») sur la carte
 * graphique : lumière globale (rebonds de la lumière entre les objets), reflets et réfractions
 * physiques (verre, plastiques translucides), ombres douces exactes, environnement qui éclaire
 * la scène. L'image s'affine à chaque passe (échantillon) : bruitée au départ, nette ensuite.
 *
 * Le moteur reprend la scène de la vue (solides, matériaux, textures), les lumières du dessin et
 * l'ambiance (LUMIERES). Il travaille dans son propre canevas WebGL, à la taille de l'image
 * demandée, découpé en tuiles pour que l'interface reste fluide pendant le calcul.
 *
 * Qualité (Xylform CAD 1.8) : débruitage guidé par la géométrie et les matières
 * (GuidedDenoiser), ciel physique accordé au soleil en extérieur, tonalité photographique au
 * choix, profondeur de champ, verre d'épaisseur réelle (vitrages), métaux sans reflets parasites.
 */
import * as THREE from 'three';
import { sunDirection, sunTint, type SunSettings } from '../core/sun';
import { GradientEquirectTexture, PhysicalCamera, PhysicalSpotLight, WebGLPathTracer } from 'three-gpu-pathtracer';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { RenderMaterial } from '../core/materials';
import { pointIntensity, sunOf, type EnvironmentKind, type LightDef, type RenderEnvironment } from '../core/render';
import type { RaytraceBackground, RaytraceFloor, RaytraceJob, RaytraceSettings, RaytraceStatus, RaytraceToneMapping } from '../app/AppHost';
import { environmentScene, type CadViewport } from './CadViewport';
import { GuidedDenoiser } from './GuidedDenoiser';
import { plateThickness, tilesFor } from './raytraceMath';
import { hdriRotation } from './hdri';

/** Direction vers le soleil réel (au-dessus de l'horizon). */
function sunVector(s: SunSettings): THREE.Vector3 {
  const { dir } = sunDirection(s);
  return new THREE.Vector3(dir.x, dir.y, Math.max(dir.z, 0.02)).normalize();
}

const TONE_MAPPINGS: Record<RaytraceToneMapping, THREE.ToneMapping> = {
  agx: THREE.AgXToneMapping,
  aces: THREE.ACESFilmicToneMapping,
  neutral: THREE.NeutralToneMapping,
};

/**
 * Exposition de base de chaque tonalité : à réglage égal, à peu près la même luminosité moyenne
 * (la courbe « douce » assombrit un peu les tons moyens).
 */
const TONE_GAIN: Record<RaytraceToneMapping, number> = { agx: 1.45, aces: 1, neutral: 0.9 };

/** Couleur et aspect du sol (le sol reçoit ombres, reflets et lumière renvoyée). */
const FLOORS: Record<Exclude<RaytraceFloor, 'none'>, { color: string; roughness: number; clearcoat?: number }> = {
  studio: { color: '#a7a9ad', roughness: 0.85 },
  white: { color: '#f0f0ee', roughness: 0.9 },
  dark: { color: '#2b2e33', roughness: 0.7 },
  gloss: { color: '#16181c', roughness: 0.12, clearcoat: 1 },
  wood: { color: '#8a6440', roughness: 0.6 },
};

/**
 * Matériau du lancer de rayons tiré du matériau de la vue (et de la bibliothèque : verre…).
 * `thickness` : épaisseur réelle de l'objet traversé (vitrage : quelques mm), sinon une part du
 * modèle.
 */
export function physicalFrom(src: THREE.MeshStandardMaterial, lib: RenderMaterial | undefined, modelRadius: number, thickness?: number): THREE.MeshPhysicalMaterial {
  const p = new THREE.MeshPhysicalMaterial({
    color: src.color.clone(),
    map: src.map,
    // relief et rugosité des textures (bibliothèque de matériaux, photos en relief)
    normalMap: src.normalMap,
    normalScale: src.normalScale.clone(),
    roughnessMap: src.roughnessMap,
    metalness: src.metalness,
    roughness: src.roughness,
    emissive: src.emissive.clone(),
    emissiveIntensity: src.emissiveIntensity,
    side: src.side,
  });
  const ps = src as THREE.MeshPhysicalMaterial;
  if (ps.isMeshPhysicalMaterial) {
    p.clearcoat = ps.clearcoat;
    p.clearcoatRoughness = ps.clearcoatRoughness;
  }
  if (p.metalness > 0.5) {
    // métal parfaitement lisse : reflets en pointes de lumière (« lucioles ») ; poli réel ≥ 0,04
    p.roughness = Math.max(p.roughness, 0.04);
  } else if (!lib?.transmission) {
    // diélectriques (peintures, plastiques, bois, pierre) : reflet de Fresnel physique (n ≈ 1,5)
    p.ior = 1.5;
    p.specularIntensity = 1;
  }
  if (lib?.transmission) {
    // vraie réfraction : matière épaisse (non « film mince »), teinte qui s'accentue avec l'épaisseur
    const t = thickness && thickness > 0 ? thickness : modelRadius * 0.1;
    p.transmission = lib.transmission;
    p.ior = lib.ior ?? 1.5;
    p.thickness = Math.max(t, 1e-3);
    p.attenuationColor = src.color.clone();
    // atténuation rapportée à l'épaisseur : une vitre reste claire, un bloc épais se teinte
    p.attenuationDistance = Math.max(Math.min(modelRadius * (lib.attenuation ?? 2), t * 40 * (lib.attenuation ?? 2)), 1e-3);
    p.color.lerp(new THREE.Color(1, 1, 1), 0.6);
    p.side = THREE.DoubleSide;
  } else if (src.transparent && src.opacity < 1) {
    p.transparent = true;
    p.opacity = src.opacity;
  }
  return p;
}

/** Épaisseur réelle d'un objet en verre (unités de la scène). */
function thicknessOf(mesh: THREE.Mesh): number | undefined {
  const g = mesh.geometry;
  const pos = g.getAttribute('position');
  if (!pos || !(pos.array instanceof Float32Array) || pos.itemSize !== 3 || 'isInterleavedBufferAttribute' in pos) return undefined;
  const scale = Math.cbrt(Math.abs(mesh.matrixWorld.determinant())) || 1;
  return plateThickness(pos.array, g.index ? g.index.array : null, scale);
}

/** Carte d'environnement (cube) d'une ambiance, rendue avec le renderer du lancer de rayons. */
function environmentCube(renderer: THREE.WebGLRenderer, kind: EnvironmentKind, sun?: THREE.Vector3): { texture: THREE.CubeTexture; dispose: () => void } {
  const rt = new THREE.WebGLCubeRenderTarget(sun ? 1024 : 512, { type: THREE.HalfFloatType, generateMipmaps: false });
  const cam = new THREE.CubeCamera(0.1, 100, rt);
  // extérieur : ciel physique accordé au soleil de la scène (sans disque solaire : déjà une lampe)
  const scene = sun ? environmentScene('outdoor', { sun, sunDisc: false, turbidity: 2.6 }) : kind === 'studio' ? new RoomEnvironment() : environmentScene(kind);
  const tm = renderer.toneMapping;
  renderer.toneMapping = THREE.NoToneMapping;
  try {
    cam.update(renderer, scene);
  } finally {
    renderer.toneMapping = tm;
  }
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.geometry.dispose();
      for (const x of Array.isArray(m.material) ? m.material : [m.material]) x.dispose();
    }
  });
  return { texture: rt.texture, dispose: () => rt.dispose() };
}

export interface RayTracerSource {
  vp: CadViewport;
  lights: LightDef[];
  env: RenderEnvironment;
  /** Matériau de bibliothèque d'un objet (verre, PETG…) d'après son identifiant. */
  materialOf: (handle: string) => RenderMaterial | undefined;
  /** Couleur de l'écran (fond « couleur de l'écran »). */
  screenColor: string;
  /** Millimètres par unité du dessin (profondeur de champ à l'échelle réelle) ; défaut 1. */
  mmPerUnit?: number;
  /** Ciel en image HDR du dessin (éclairage et fond), à la place de l'ambiance intégrée. */
  hdri?: THREE.Texture | null;
}

/**
 * Travail de rendu : construit la scène, accumule les passes à chaque image de l'écran et
 * s'arrête au nombre de passes visé. `onUpdate` est appelé après chaque passe.
 */
export class RayTracer implements RaytraceJob {
  readonly canvas: HTMLCanvasElement;
  status: RaytraceStatus = 'building';
  error: string | undefined;
  progress = 0;
  onUpdate: (() => void) | undefined;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly tracer: WebGLPathTracer;
  private readonly scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private readonly disposers: (() => void)[] = [];
  private frame: number | null = null;
  private paused = false;
  private disposed = false;
  private elapsed = 0;
  private lastTick = 0;
  private settings: RaytraceSettings;
  private denoiser: GuidedDenoiser | null = null;
  /** Passe entière déjà débruitée (on ne refait le filtre qu'une fois par passe complète). */
  private denoisedAt = -1;
  private readonly center = new THREE.Vector3();
  private radius = 1;
  /** Direction du soleil (vers le soleil), pour accorder le ciel physique. */
  private sunDir: THREE.Vector3 | null = null;

  constructor(
    private readonly src: RayTracerSource,
    settings: RaytraceSettings,
  ) {
    this.settings = { ...settings };
    const W = Math.max(16, Math.round(settings.width)), H = Math.max(16, Math.round(settings.height));
    this.canvas = document.createElement('canvas');
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(W, H, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.applyTone();
    this.renderer.setClearColor(0x000000, 0);
    const reg = settings.region;
    this.camera = this.snapshotCamera(reg ? reg.fullW / reg.fullH : W / H);
    // zone : la caméra garde le cadrage de l'image entière, seul le rectangle demandé est calculé
    if (reg) this.camera.setViewOffset(reg.fullW, reg.fullH, reg.x, reg.y, reg.w, reg.h);
    this.tracer = new WebGLPathTracer(this.renderer);
    this.tracer.renderDelay = 0;
    this.tracer.minSamples = 1;
    this.tracer.fadeDuration = 0;
    this.tracer.dynamicLowRes = false;
    this.tracer.rasterizeScene = true;
    this.tracer.multipleImportanceSampling = true;
    this.tracer.filterGlossyFactor = 0.5;
    this.tracer.transmissiveBounces = 10;
    this.tracer.bounces = settings.bounces;
    const n = tilesFor(W, H);
    this.tracer.tiles.set(n, n);
    this.tracer.renderToCanvasCallback = (target, renderer, quad) => {
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      const n = Math.floor(this.tracer.samples);
      const dn = this.denoiser;
      if (this.settings.denoise && dn && n >= 1) {
        // filtre refait à chaque passe complète (les tuiles d'une passe en cours sont ignorées)
        if (n !== this.denoisedAt) {
          this.denoisedAt = n;
          dn.run(target.texture, n);
        } else dn.present();
      } else quad.render(renderer);
      renderer.autoClear = auto;
    };
  }

  get samples(): number {
    return Math.floor(this.tracer.samples);
  }

  get elapsedMs(): number {
    return this.elapsed;
  }

  get width(): number {
    return this.canvas.width;
  }

  get height(): number {
    return this.canvas.height;
  }

  get maxSamples(): number {
    return this.settings.maxSamples;
  }

  /** Construit la scène (structure d'accélération des rayons) puis lance le calcul. */
  async start(): Promise<void> {
    try {
      await this.build();
      if (this.disposed) return;
      this.status = 'running';
      this.lastTick = performance.now();
      this.loop();
    } catch (e) {
      console.error(e);
      this.status = 'error';
      this.error = e instanceof Error ? e.message : String(e);
    }
    this.onUpdate?.();
  }

  setPaused(p: boolean): void {
    if (this.status === 'building' || this.status === 'error') return;
    this.paused = p;
    if (p) {
      if (this.status === 'running') this.status = 'paused';
    } else if (this.status === 'paused' || this.status === 'done') {
      this.status = 'running';
      this.lastTick = performance.now();
      this.loop();
    }
    this.onUpdate?.();
  }

  /** Réglages qui ne demandent pas de reconstruire la scène. */
  update(p: Partial<Pick<RaytraceSettings, 'bounces' | 'denoise' | 'maxSamples' | 'exposure' | 'toneMapping' | 'fStop'>>): void {
    // l'exposition et la tonalité s'appliquent à l'affichage : pas besoin de recalculer
    const restart = (p.bounces !== undefined && p.bounces !== this.settings.bounces) || (p.fStop !== undefined && (p.fStop || 0) !== (this.settings.fStop || 0));
    this.settings = { ...this.settings, ...p };
    this.tracer.bounces = this.settings.bounces;
    this.applyTone();
    if (p.fStop !== undefined && this.status !== 'building') this.applyFocus();
    if (restart) {
      this.tracer.reset();
      this.denoisedAt = -1;
      this.elapsed = 0;
    }
    if (this.status === 'done' && (restart || !(this.settings.maxSamples > 0) || this.samples < this.settings.maxSamples)) {
      this.status = 'running';
      this.lastTick = performance.now();
      this.loop();
    } else if (this.status === 'done' || this.status === 'paused') this.present();
    this.onUpdate?.();
  }

  /**
   * Rendu interactif : la caméra de la vue a bougé. L'accumulation repart de zéro (image
   * grossière pendant le mouvement, qui s'affine dès que la vue s'arrête).
   */
  syncCamera(aspect = this.canvas.width / this.canvas.height): void {
    if (this.status === 'building' || this.status === 'error' || this.disposed) return;
    const c = this.snapshotCamera(aspect);
    this.camera.copy(c as never, false);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.applyFocus();
    this.tracer.updateCamera();
    this.denoiser?.renderGuides(this.scene, this.camera);
    this.denoisedAt = -1;
    this.elapsed = 0;
    if (this.status === 'done' || this.status === 'paused') {
      this.paused = false;
      this.status = 'running';
      this.lastTick = performance.now();
      this.loop();
    }
  }

  /** Rendu interactif : image grossière tant que la vue bouge (plus fluide). */
  setInteractive(on: boolean): void {
    this.tracer.dynamicLowRes = on;
    this.tracer.lowResScale = 0.25;
    this.tracer.renderDelay = on ? 60 : 0;
    this.tracer.minSamples = on ? 3 : 1;
    if (on) this.tracer.tiles.set(1, 1);
  }

  /** Image PNG (taille réelle), après la dernière passe. */
  toBlob(): Promise<Blob | null> {
    this.present();
    return new Promise((resolve) => this.canvas.toBlob((b) => resolve(b), 'image/png'));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.tracer.dispose();
    this.denoiser?.dispose();
    for (const d of this.disposers) d();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.userData.own) m.geometry.dispose();
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  // -------------------------------------------------------------------------

  private loop(): void {
    if (this.frame !== null || this.disposed) return;
    const step = () => {
      this.frame = null;
      if (this.disposed || this.paused || this.status !== 'running') return;
      const now = performance.now();
      this.elapsed += Math.min(now - this.lastTick, 1000);
      this.lastTick = now;
      const before = this.samples;
      this.tracer.renderSample();
      const max = this.settings.maxSamples;
      if (max > 0 && this.samples >= max) {
        this.status = 'done';
        this.onUpdate?.();
        return;
      }
      if (this.samples !== before) this.onUpdate?.();
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  /** Affiche la dernière accumulation (après un changement de débruitage, avant l'enregistrement). */
  private present(): void {
    if (this.status === 'building' || this.status === 'error') return;
    const paused = this.tracer.pausePathTracing;
    this.tracer.pausePathTracing = true;
    try {
      this.tracer.renderSample();
    } finally {
      this.tracer.pausePathTracing = paused;
    }
  }

  /** Caméra de la vue, aux proportions de l'image. */
  private snapshotCamera(aspect: number): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    const vp = this.src.vp;
    const c = vp.activeCamera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    c.updateMatrixWorld();
    if ((c as THREE.PerspectiveCamera).isPerspectiveCamera) {
      // caméra physique : profondeur de champ possible (ouverture, distance de mise au point)
      const p = new PhysicalCamera();
      p.copy(c as THREE.PerspectiveCamera, false);
      p.aspect = aspect;
      p.updateProjectionMatrix();
      p.updateMatrixWorld();
      return p;
    }
    const o = (c as THREE.OrthographicCamera).clone(false);
    const halfH = (o.top - o.bottom) / 2;
    const cx = (o.left + o.right) / 2;
    o.left = cx - halfH * aspect;
    o.right = cx + halfH * aspect;
    o.updateProjectionMatrix();
    o.updateMatrixWorld();
    return o;
  }

  private async build(): Promise<void> {
    const { vp, env } = this.src;
    const scene = this.scene;
    const box = new THREE.Box3();
    vp.modelRoot.updateMatrixWorld(true);
    const solids: { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial }[] = [];
    vp.modelRoot.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.userData.handle || m.userData.outline || Array.isArray(m.material)) return;
      let mat = m.material as THREE.MeshStandardMaterial;
      // style d'affichage sans matériau physique (technique, ombré…) : couleur de l'objet, mat
      if (!mat.isMeshStandardMaterial) {
        const c = (m.material as THREE.MeshBasicMaterial).color;
        mat = new THREE.MeshStandardMaterial({ color: c ? c.clone() : 0xcccccc, roughness: 0.6 });
      }
      solids.push({ mesh: m, mat });
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      box.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld));
    });
    if (!solids.length) throw new Error('Aucun solide visible à rendre (le lancer de rayons rend les solides et surfaces 3D).');
    // les images de texture sont décodées en tâche de fond : on les attend un peu
    const maps = solids.map((s) => s.mat.map).filter((t): t is THREE.Texture => !!t);
    // (relief et rugosité : image provisoire d'un pixel tant que le calcul n'est pas fini)
    const surf = solids.flatMap((s) => [s.mat.normalMap, s.mat.roughnessMap]).filter((t): t is THREE.Texture => !!t);
    const pending = () => maps.some((t) => !t.image) || surf.some((t) => (t.image as { width?: number } | null)?.width === 1);
    for (let i = 0; i < 60 && pending(); i++) await new Promise((r) => setTimeout(r, 50));
    const c = box.getCenter(this.center);
    const r = (this.radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1e-3));

    const mats = new Map<string, THREE.MeshPhysicalMaterial>();
    for (const { mesh, mat } of solids) {
      const lib = this.src.materialOf(String(mesh.userData.handle));
      // verre : épaisseur réelle de la pièce (vitrage, bouteille…), arrondie pour partager les matériaux
      const thick = lib?.transmission ? thicknessOf(mesh) : undefined;
      const key = `${mat.uuid}|${lib?.id ?? ''}|${thick !== undefined ? thick.toPrecision(2) : ''}`;
      let pm = mats.get(key);
      if (!pm) {
        pm = physicalFrom(mat, lib, r, thick);
        mats.set(key, pm);
      }
      const copy = new THREE.Mesh(mesh.geometry, pm);
      copy.matrixAutoUpdate = false;
      copy.matrix.copy(mesh.matrixWorld);
      scene.add(copy);
    }
    this.disposers.push(() => mats.forEach((m) => m.dispose()));
    if (maps.length) this.tracer.textureSize.set(2048, 2048);

    // sol
    const floor = this.settings.floor;
    if (floor !== 'none') {
      const f = FLOORS[floor];
      const fm = new THREE.MeshPhysicalMaterial({ color: f.color, roughness: f.roughness, metalness: 0, clearcoat: f.clearcoat ?? 0, clearcoatRoughness: 0.05 });
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(r * 120, r * 120), fm);
      ground.userData.own = true;
      ground.position.set(c.x, c.y, box.min.z - r * 1e-4);
      scene.add(ground);
      this.disposers.push(() => fm.dispose());
    }

    this.addLights(c, r);
    this.applyEnvironment(env, this.settings.background);
    this.applyTone();
    this.applyFocus();

    // structure d'accélération des rayons (BVH) : calculée d'un bloc, après l'affichage de l'état
    this.progress = 0.5;
    this.onUpdate?.();
    await new Promise((r) => setTimeout(r, 30));
    if (this.disposed) return;
    this.tracer.setScene(scene, this.camera);
    // images de guidage du débruitage (normales, profondeur, couleur propre), tracées une fois
    if (this.disposed) return;
    this.denoiser = new GuidedDenoiser(this.renderer, this.canvas.width, this.canvas.height);
    this.denoiser.renderGuides(scene, this.camera);
    this.progress = 1;
  }

  /** Tonalité photographique et exposition (à l'affichage, sans recalcul). */
  private applyTone(): void {
    const tm = this.settings.toneMapping ?? 'aces';
    this.renderer.toneMapping = TONE_MAPPINGS[tm];
    this.renderer.toneMappingExposure = ((this.settings.exposure ?? this.src.env.exposure) / 100) * TONE_GAIN[tm];
  }

  /** Profondeur de champ : mise au point sur le point visé, ouverture à l'échelle réelle. */
  private applyFocus(): void {
    const cam = this.camera as PhysicalCamera;
    if (!(cam instanceof PhysicalCamera)) return;
    const f = this.settings.fStop ?? 0;
    cam.focusDistance = Math.max(cam.position.distanceTo(this.src.vp.controls.target), 1e-3);
    cam.apertureBlades = 6;
    if (f > 0) {
      // le moteur compte l'ouverture en mm pour une scène en mètres : on le ramène aux unités du dessin
      const unitsPerMeter = 1000 / (this.src.mmPerUnit ?? 1);
      cam.fStop = f / unitsPerMeter;
    } else cam.fStop = Infinity; // ouverture nulle : tout est net (calcul de flou désactivé)
    this.tracer.setCamera(cam);
  }

  /** Lumières du dessin (+ soleil par défaut), avec une taille réelle : ombres douces exactes. */
  private addLights(c: THREE.Vector3, r: number): void {
    const { lights, env } = this.src;
    const soft = Math.max(0, Math.min(1, this.settings.softness / 100));
    const lampRadius = r * (0.005 + 0.12 * soft);
    const on = lights.filter((l) => l.on);
    const sun = (dir: THREE.Vector3, illuminance: number, color: THREE.ColorRepresentation) => {
      this.sunDir ??= dir.clone().normalize();
      // soleil = projecteur très lointain de taille apparente réglable (0,3° à 5°)
      const D = r * 400;
      const l = new PhysicalSpotLight(color, illuminance * D * D, 0, Math.atan((r * 90) / D), 0, 2);
      l.position.copy(c).addScaledVector(dir.clone().normalize(), D);
      l.target.position.copy(c);
      l.radius = D * Math.tan(THREE.MathUtils.degToRad(0.3 + 4.7 * soft));
      this.scene.add(l, l.target);
    };
    for (const d of on) {
      const color = new THREE.Color(d.color);
      const pos = new THREE.Vector3(d.position.x, d.position.y, d.position.z);
      const tgt = new THREE.Vector3(d.target.x, d.target.y, d.target.z);
      if (d.kind === 'directional') {
        const dir = pos.clone().sub(tgt);
        if (dir.lengthSq() < 1e-12) dir.set(0, 0, 1);
        sun(dir, (d.intensity / 100) * 2.4, color);
      } else if (d.kind === 'spot') {
        const l = new PhysicalSpotLight(color, pointIntensity(d.intensity, pos.distanceTo(c)), 0, THREE.MathUtils.degToRad(d.angle ?? 30), d.penumbra ?? 0.3, 2);
        l.position.copy(pos);
        l.target.position.copy(tgt);
        l.radius = lampRadius;
        this.scene.add(l, l.target);
      } else {
        // ampoule : deux demi-sphères d'émission (haut / bas) d'une lampe de taille réelle, ombres
        // douces ; la jointure est le plan horizontal de la lampe (invisible sur le sol et le modèle
        // placé dessous)
        const I = pointIntensity(d.intensity, pos.distanceTo(c));
        for (const s of [-1, 1]) {
          const l = new PhysicalSpotLight(color, I, 0, Math.PI / 2 - 1e-3, 0.002, 2);
          l.position.copy(pos);
          l.target.position.copy(pos).add(new THREE.Vector3(0, 0, s * r));
          l.radius = lampRadius;
          this.scene.add(l, l.target);
        }
      }
    }
    if (env.defaultLights || !on.length) {
      // même soleil que la vue : soleil réel (lieu, date, heure) ou fixe à ~70° de la caméra
      const real = sunOf(env);
      const dir = real.enabled ? sunVector(real) : this.src.vp.sunDir();
      const tint = real.enabled ? sunTint(sunDirection(real).elevation) : { color: '#ffffff', strength: 1 };
      const color = new THREE.Color(env.environment === 'workshop' ? 0xffd2a1 : env.environment === 'night' ? 0x9db4ff : 0xfff4e6).multiply(new THREE.Color(tint.color));
      if (tint.strength > 0) sun(dir, (env.environment === 'night' ? 0.35 : 2.6) * tint.strength, color);
    }
  }

  /** Éclairage d'environnement et fond. */
  private applyEnvironment(env: RenderEnvironment, background: RaytraceBackground): void {
    const scene = this.scene;
    // ciel physique : ambiance extérieure, ou fond « ciel » demandé (soleil haut dans le ciel requis)
    const hdri = this.src.hdri;
    if (hdri && (background === 'environment' || background === 'sky' || background === 'transparent' || background === 'white' || background === 'screen' || background === 'studio')) {
      // ciel HDR importé : il éclaire la scène ; il sert de fond si « Environnement » ou « Ciel » est choisi
      scene.environment = hdri;
      scene.environmentIntensity = ((env.hdri?.intensity ?? 100) / 100) * (env.envIntensity / 100);
      hdriRotation(env.hdri?.rotation ?? 0, scene.environmentRotation);
      hdriRotation(env.hdri?.rotation ?? 0, scene.backgroundRotation);
      if (background === 'environment' || background === 'sky') {
        scene.background = hdri;
        scene.backgroundBlurriness = 0;
        scene.backgroundIntensity = Math.max(0.05, scene.environmentIntensity);
        return;
      }
    }
    const skyLit = !hdri && (env.environment === 'outdoor' || background === 'sky') && !!this.sunDir && this.sunDir.z > 0.02;
    const cube = hdri ? null : environmentCube(this.renderer, skyLit ? 'outdoor' : env.environment, skyLit ? this.sunDir! : undefined);
    if (cube) this.disposers.push(cube.dispose);
    const base = skyLit ? 1 : env.environment === 'night' ? 0.12 : env.environment === 'outdoor' ? 0.8 : 1;
    if (cube) {
      scene.environment = cube.texture;
      scene.environmentIntensity = (base * env.envIntensity) / 100;
      scene.environmentRotation.set(Math.PI / 2, 0, 0);
    }
    scene.backgroundRotation.set(Math.PI / 2, 0, 0);
    if (cube && (background === 'environment' || background === 'sky')) {
      scene.background = cube.texture;
      // ciel net (on voit les nuances de l'horizon), ambiance de studio floutée
      scene.backgroundBlurriness = skyLit ? 0 : 0.35;
      scene.backgroundIntensity = Math.max(0.05, scene.environmentIntensity);
    } else if (background === 'studio') {
      const g = new GradientEquirectTexture(64);
      g.topColor.set('#f4f6f9');
      g.bottomColor.set('#b9bec7');
      g.exponent = 1.5;
      g.update();
      scene.background = g;
      scene.backgroundBlurriness = 0;
      scene.backgroundIntensity = 1;
      this.disposers.push(() => g.dispose());
    } else if (background === 'transparent') scene.background = null;
    else {
      scene.background = new THREE.Color(background === 'white' ? '#ffffff' : this.src.screenColor);
      // le fond passe par la tonalité photographique : blanc franc malgré la compression des clairs
      scene.backgroundIntensity = background === 'white' ? 3 : 1;
    }
  }
}
