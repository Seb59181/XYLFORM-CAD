/**
 * Synchronisation document → scène Three.js.
 *
 * Les entités sont immuables : un objet n'est reconstruit que si l'entité, son calque ou le
 * style d'affichage ont changé. Les courbes 2D sont regroupées par couleur et épaisseur dans
 * quelques `LineSegments2` (un appel de dessin par lot, quelle que soit la taille du dessin) ;
 * textes, hachures pleines et solides ont leurs propres objets.
 *
 * Les aides (surbrillance de sélection et de survol, poignées, aperçu des commandes, contraintes)
 * vivent dans un groupe séparé, ignoré par le zoom étendu.
 */
import { drawSorted, levelOf, typeRank } from '../core/drawOrder';
import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { Vec3 } from '../core/commands/types';
import type { Entity, LayerDef, TextAlign, TextVAlign, UnderlayDef } from '../core/document/Document';
import { solidEdges } from './solidEdges';
import { sketchLineMaterial } from './sketchLines';
import { hdriTexture } from './hdri';
import { edgeStyleFor, sketchFaceColor, SKETCH_INK, SKETCH_PAPER, type EdgeStyle } from '../core/edgeStyle';
import { sunOf } from '../core/render';
import { inkOnWhite, outlineMaterial, TECH_HIDDEN, TECH_INK, techFaceMaterial } from './technical';
import { CONSTRAINT_GLYPH, isDimensional } from '../core/constraints/types';
import { gripsOf, partPosition, partSegment } from '../core/entities/edit';
import { curvePoints, dimensionGeometry, dimensionLabel, dimensionText, entityBBox, hatchSegments, textLayout, textLines, underlayMatrix } from '../core/entities/geometry';
import { fadeColor, underlayEntities, underlayPickData } from '../core/entities/underlay';
import type { AppHost } from '../app/AppHost';
import { constraintDisplay } from '../app/commands/constraints';
import { materialById, setUserMaterials } from '../core/materials';
import { boxUVs, reliefPercent, type LightDef, type TextureDef, type TextureMapping } from '../core/render';
import { heightFromPhoto, libraryTexture, libraryUrl, normalsFromHeight } from '../core/textureLibrary';
import { dashPolys, patternOf } from '../core/linetypes';
import { CadViewport } from './CadViewport';
import { GlyphAtlas, glyphGeometry, glyphQuads, type GlyphStyle } from './GlyphAtlas';
import { SpatialIndex } from '../core/spatialIndex';
import type { DocumentChange } from '../core/document/Document';

type Solid3D = Extract<Entity, { type: '3DSOLID' }>;

/** Styles à ombres portées : Rendu et Photoréaliste. */
/** Marque « jamais vu » (matériaux personnels). */
const NOT_SEEN = {};

export const isRenderStyle = (s: string): boolean => s === 'render' || s === 'photo';

/** Matériau d'un solide texturé sans matériau choisi : surface satinée. */
const DEFAULT_TEXTURED: import('../core/materials').RenderMaterial = { id: 'textured', label: 'Texture', group: 'Autres', metalness: 0, roughness: 0.55 };
type Underlay = Extract<Entity, { type: 'UNDERLAY' }>;

/** Contenu d'un fond de plan vectoriel dans le repère du dessin (désignation, accrochage). */
export interface UnderlaySub {
  entities: Entity[];
  polys: Vec3[][][];
  boxes: ({ min: Vec3; max: Vec3 } | null)[];
}

interface Rec {
  entity: Entity;
  layer: LayerDef | undefined;
  style: number;
  visible: boolean;
  /** Lot de segments (couleur|épaisseur) et segments de l'entité (paires de points). */
  batch: string | null;
  segs: Float32Array | null;
  /** Lot de points (entités POINT). */
  pointBatch: string | null;
  obj: THREE.Object3D | null;
  /** Maillage d'un solide (lancer de rayon). */
  mesh: THREE.Mesh | null;
  /** Polylignes de désignation (coordonnées SCG). */
  polys: Vec3[][];
  bbox: { min: Vec3; max: Vec3 } | null;
  /** Fond de plan : définition affichée et contenu placé. */
  def?: UnderlayDef | undefined;
  sub?: UnderlaySub | null;
  /** Caractères des textes et cotes (lots de l'atlas), relatifs à l'origine de la scène. */
  glyphs: Float32Array | null;
  glyphBatch: string | null;
  /** Triangles pleins (flèches de cote), relatifs à l'origine. */
  fills: Float32Array | null;
  fillBatch: string | null;
  /** Les triangles de `fills` sont ceux d'une hachure pleine (lot de remplissages translucides). */
  hatch?: boolean;
  /** Fond de plan vectoriel : traits et hachures pleines par couleur (relatifs à l'origine), rangés dans des lots communs. */
  ulParts?: Map<string, { segs?: Float32Array; tris?: Float32Array }>;
  ulBatches?: string[];
}

interface Batch {
  key: string;
  /** `ulline` / `ulhatch` : traits et hachures pleines de tous les fonds de plan, par couleur. */
  kind: 'line' | 'glyph' | 'fill' | 'hatch' | 'ulline' | 'ulhatch';
  color: string;
  width: number;
  /** Niveau d'ordre de tracé des traits du lot. */
  level: number;
  handles: Set<string>;
  obj: THREE.Object3D | null;
  dirty: boolean;
}

export interface GripRef {
  handle: string;
  index: number;
  point: Vec3;
}

const SELECT_COLOR = '#4ea1ff';
const LAYER_HOVER_COLOR = '#ffb000';
const HOVER_COLOR = '#ffffff';
const SUB_COLOR = '#ff9f1a';
const PREVIEW_COLOR = '#dbe8ff';
/** Objets par lot : modifier un objet ne reconstruit que son lot (au plus ~3000 objets). */
const CHUNK = 3000;

/** Segments (paires de points) d'un ensemble de polylignes. */
function segmentsOf(polys: Vec3[][], out: number[] = []): number[] {
  for (const pl of polys)
    for (let i = 0; i + 1 < pl.length; i++) {
      const a = pl[i]!, b = pl[i + 1]!;
      out.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
  return out;
}

export function solidEdgePolys(d: Solid3D['display']): Vec3[][] {
  const out: Vec3[][] = [];
  for (let i = 0; i + 1 < d.edgeOffsets.length; i++) {
    const pts: Vec3[] = [];
    for (let k = d.edgeOffsets[i]!; k < d.edgeOffsets[i + 1]!; k++) pts.push({ x: d.edgePoints[3 * k]!, y: d.edgePoints[3 * k + 1]!, z: d.edgePoints[3 * k + 2]! });
    out.push(pts);
  }
  return out;
}

/** Texture de texte (police Arial ; la hauteur est celle des majuscules). */
const CAP = 0.716;
interface TextTex {
  texture: THREE.CanvasTexture;
  /** Largeur et hauteur du plan pour un corps de 1 (em), décalage de la ligne de base. */
  w: number;
  h: number;
  base: number;
  /** Marge à gauche et à droite du texte (em). */
  pad: number;
  refs: number;
}

export class SceneSync {
  private readonly recs = new Map<string, Rec>();
  private readonly batches = new Map<string, Batch>();
  /** Lot en cours de remplissage pour chaque clé (couleur, épaisseur, niveau…). */
  private readonly openChunk = new Map<string, string>();
  private chunkSerial = 0;
  /** Atlas des caractères (textes et cotes en lots). */
  private readonly atlas = new GlyphAtlas();
  private atlasGeneration = 0;
  private glyphMatCache: THREE.MeshBasicMaterial | null = null;
  /**
   * Origine locale des lots : les plans géoréférencés (coordonnées de plusieurs millions) sont
   * envoyés au GPU relativement à ce point, sinon la précision des flottants 32 bits déforme
   * le dessin. Les matrices (en double précision) replacent les lots.
   */
  readonly origin = new THREE.Vector3();
  /** Emprises (XY) des objets visibles : recherche rapide des objets sous le curseur en vue de dessus. */
  readonly index = new SpatialIndex();
  private syncedDoc: unknown = null;
  private syncedVersion = -1;
  /** Position (renderOrder) d'un niveau d'ordre de tracé, recalculée à chaque synchronisation. */
  private levelSlot: (level: number) => number = () => 0;
  private readonly pointBatches = new Map<string, Batch>();
  private readonly lineMats = new Map<string, LineMaterial>();
  private readonly meshMats = new Map<string, THREE.Material>();
  private readonly textures = new Map<string, TextTex>();
  /** Images décodées des fonds de plan (par octets source et mode gris). */
  private readonly bitmaps = new WeakMap<Uint8Array, Promise<ImageBitmap>>();
  private style = 0;
  /** Images de texture décodées (par définition : deux dessins peuvent avoir chacun leur « T1 »). */
  private readonly texCache = new WeakMap<TextureDef, { tex: THREE.Texture; serial: number }>();
  private texSerial = 0;
  /** Relief (carte de normales) et rugosité d'une image de texture, calculés en tâche de fond. */
  private readonly surfCache = new WeakMap<TextureDef, { normal: THREE.DataTexture; rough: THREE.DataTexture | null }>();
  private renderKey: unknown[] = [];
  private readonly lightGroup = new THREE.Group();

  readonly overlay = new THREE.Group();
  private readonly selectionGroup = new THREE.Group();
  private readonly hoverGroup = new THREE.Group();
  private readonly gripGroup = new THREE.Group();
  private readonly subGroup = new THREE.Group();
  private readonly hoverSubGroup = new THREE.Group();
  private readonly previewGroup = new THREE.Group();
  private readonly constraintGroup = new THREE.Group();
  /** Sprites à taille constante à l'écran (contraintes) : taille en pixels. */
  private readonly screenSprites: { sprite: THREE.Sprite; px: number; aspect: number }[] = [];
  /** Positions des étiquettes de contraintes (double-clic = modifier). */
  constraintLabels: { id: string; point: Vec3 }[] = [];
  grips: GripRef[] = [];
  hotGrip = -1;
  private gripSquare: THREE.Texture;
  private readonly disposers: (() => void)[] = [];
  private selectColorSeen = '';

  constructor(
    private readonly app: AppHost,
    private readonly vp: CadViewport,
  ) {
    this.overlay.name = 'Overlay';
    this.overlay.add(this.lightGroup, this.selectionGroup, this.hoverGroup, this.subGroup, this.hoverSubGroup, this.constraintGroup, this.previewGroup, this.gripGroup);
    this.selectionGroup.renderOrder = 5;
    this.hoverGroup.renderOrder = 6;
    this.previewGroup.renderOrder = 8;
    this.gripGroup.renderOrder = 9;
    vp.scene.add(this.overlay);
    this.gripSquare = makeGripTexture();
    vp.beforeRender.add(this.beforeRender);
    this.disposers.push(
      app.on('doc', () => this.sync()),
      app.on('selection', () => this.updateHighlights()),
      app.on('hover', () => this.updateHover()),
      app.on('command', () => this.updateGrips()),
      app.on('constraints', () => this.updateConstraints()),
      app.on('settings', () => {
        this.updateConstraints();
        this.syncRenderSetup();
        const sc = app.settings.appearance?.selectColor ?? '';
        if (sc !== this.selectColorSeen) (this.selectColorSeen = sc), this.updateHighlights();
      }),
    );
    vp.setTechnical(app.settings.visualStyle === 'technical');
    this.applyRenderMode();
    this.sync();
  }

  dispose(): void {
    this.disposers.forEach((d) => d());
    this.vp.beforeRender.delete(this.beforeRender);
    for (const r of this.recs.values()) this.disposeRec(r);
    this.recs.clear();
    this.vp.scene.remove(this.overlay);
  }

  private readonly beforeRender = () => {
    const w = this.vp.container.clientWidth, h = this.vp.container.clientHeight;
    for (const m of this.lineMats.values()) m.resolution.set(w, h);
    for (const m of this.sketchMats.values()) m.resolution.set(w, h);
    for (const m of this.profileMats.values()) m.uniforms.uResolution!.value.set(w * this.vp.renderer.getPixelRatio(), h * this.vp.renderer.getPixelRatio());
    const k = this.vp.worldUnitsPerPixel();
    if (this.hiddenMat) {
      // tirets de taille constante à l'écran (6 px, espaces de 4 px)
      this.hiddenMat.resolution.set(w, h);
      this.hiddenMat.dashSize = 6 * k;
      this.hiddenMat.gapSize = 4 * k;
    }
    if (this.outline) this.outline.uniforms.uResolution!.value.set(w * this.vp.renderer.getPixelRatio(), h * this.vp.renderer.getPixelRatio());
    for (const s of this.screenSprites) s.sprite.scale.set(s.px * s.aspect * k, s.px * k, 1);
    for (const g of this.lightGroup.children)
      for (const o of g.children) {
        if (o.userData.screenPx) o.scale.setScalar(o.userData.screenPx * k);
        if (o.userData.dashed) {
          const lm = (o as THREE.Line).material as THREE.LineDashedMaterial;
          lm.dashSize = 8 * k;
          lm.gapSize = 6 * k;
          (o as THREE.Line).computeLineDistances();
        }
      }
  };

  // =========================================================================
  // Matériaux
  // =========================================================================

  private lineMat(color: string, width: number, opts: { overlay?: boolean; opacity?: number; underlay?: boolean; solidEdge?: boolean } = {}): LineMaterial {
    // arêtes de solides : matériau à part (l'analyse de coupe les découpe, pas les courbes 2D)
    const key = `${color}|${width}|${opts.overlay ? 1 : 0}|${opts.opacity ?? 1}|${opts.underlay ? 1 : 0}|${opts.solidEdge ? 1 : 0}`;
    let m = this.lineMats.get(key);
    if (!m) {
      m = new LineMaterial({
        color: new THREE.Color(color).getHex(),
        linewidth: width,
        worldUnits: false,
        transparent: (opts.opacity ?? 1) < 1 || !!opts.overlay,
        opacity: opts.opacity ?? 1,
        depthTest: !opts.overlay,
        // fond de plan : dessiné en premier sans écrire la profondeur (le dessin passe devant)
        depthWrite: !opts.overlay && !opts.underlay,
      });
      m.toneMapped = false;
      // arêtes des solides : elles se fondent dans le brouillard comme les faces
      if (opts.solidEdge) m.fog = true;
      m.resolution.set(this.vp.container.clientWidth, this.vp.container.clientHeight);
      this.lineMats.set(key, m);
    }
    return m;
  }

  private readonly sketchMats = new Map<string, LineMaterial>();
  private readonly profileMats = new Map<string, THREE.ShaderMaterial>();

  /** Traits d'arêtes avec dépassement / tremblé (style Croquis, réglages ARETES). */
  private sketchMat(color: string, width: number, es: EdgeStyle, seed: number, opacity = 1): LineMaterial {
    const key = `${color}|${width}|${es.extension}|${es.jitter}|${seed}|${opacity}`;
    let m = this.sketchMats.get(key);
    if (!m) {
      m = sketchLineMaterial({ color, linewidth: width, extend: es.extension, jitter: es.jitter, seed, opacity });
      m.resolution.set(this.vp.container.clientWidth, this.vp.container.clientHeight);
      this.sketchMats.set(key, m);
    }
    return m;
  }

  /** Profils (contour du volume vu) : enveloppe inversée d'une épaisseur en pixels. */
  private profileMat(color: string, px: number): THREE.ShaderMaterial {
    const key = `${color}|${px}`;
    let m = this.profileMats.get(key);
    if (!m) {
      m = outlineMaterial();
      m.uniforms.uThickness!.value = px / 2;
      (m.uniforms.uColor!.value as THREE.Color).set(color);
      m.uniforms.uResolution!.value.set(this.vp.container.clientWidth * this.vp.renderer.getPixelRatio(), this.vp.container.clientHeight * this.vp.renderer.getPixelRatio());
      this.profileMats.set(key, m);
    }
    return m;
  }

  /** Ombres du soleil réel dans les styles sans rendu (Réaliste, Ombré, Croquis). */
  private liveShadowsWanted(): boolean {
    const style = this.app.settings.visualStyle;
    const s = sunOf(this.app.doc.renderEnv);
    return this.app.settings.workspace === '3d' && s.enabled && s.liveShadows && (style === 'realistic' || style === 'shaded' || style === 'sketch');
  }

  private liveSeen = false;

  private solidMat(color: string, surface: boolean, material?: string, texture?: TextureDef, mapping?: TextureMapping): THREE.Material {
    const style = this.app.settings.visualStyle;
    if (material === 'eau' && style !== 'technical' && !isRenderStyle(style)) {
      // eau d'un bassin : translucide dans tous les styles (on voit les équipements immergés)
      const key = `eau|${color}|${style}`;
      let w = this.meshMats.get(key);
      if (!w) {
        w = new THREE.MeshPhysicalMaterial({ color, metalness: 0, roughness: 0.05, clearcoat: 1, transparent: true, opacity: style === 'xray' ? 0.2 : 0.38, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
        this.meshMats.set(key, w);
      }
      return w;
    }
    const rich = style === 'realistic' || isRenderStyle(style);
    const own = materialById(material);
    const lib = rich ? (own ?? (texture ? DEFAULT_TEXTURED : undefined)) : undefined;
    const tex = rich && texture ? this.textureOf(texture) : undefined;
    // relief et rugosité : bibliothèque (cartes livrées) ou photo importée (relief tiré de l'image)
    const relief = tex && texture && mapping ? reliefPercent(mapping, texture) : 0;
    const libTex = texture?.library ? libraryTexture(texture.library) : undefined;
    const surf = tex && texture && (relief > 0 || (libTex && !own)) ? this.surfaceOf(texture) : undefined;
    const key = `${color}|${style}|${surface ? 1 : 0}|${lib?.id ?? ''}|${tex?.serial ?? ''}|${relief}|${surf ? 1 : 0}`;
    let m = this.meshMats.get(key);
    if (!m && lib) {
      // matériau de la bibliothèque : métal, plastique, verre… (texture : l'image donne la couleur)
      const pm = new THREE.MeshPhysicalMaterial({
        color: tex ? '#ffffff' : (lib.color ?? color),
        map: tex?.tex ?? null,
        metalness: lib.metalness,
        roughness: lib.roughness,
        clearcoat: lib.clearcoat ?? 0,
        clearcoatRoughness: lib.clearcoatRoughness ?? 0.15,
        transparent: lib.opacity !== undefined,
        opacity: lib.opacity ?? 1,
        depthWrite: lib.opacity === undefined,
        envMapIntensity: lib.metalness > 0.5 ? 1.6 : 1,
        ...(lib.emissive ? { emissive: lib.color ?? color, emissiveIntensity: lib.emissive } : {}),
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      if (surf && relief > 0) {
        pm.normalMap = surf.normal;
        pm.normalScale.set(relief / 100, relief / 100);
      }
      if (surf?.rough && libTex && !own) {
        // matériau de la bibliothèque : rugosité et aspect métallique propres
        pm.roughnessMap = surf.rough;
        pm.roughness = 1;
        pm.metalness = libTex.metalness;
        pm.envMapIntensity = libTex.metalness > 0.5 ? 1.4 : 1;
      }
      if (surface || lib.opacity !== undefined) pm.side = THREE.DoubleSide;
      m = pm;
      this.meshMats.set(key, m);
    }
    if (!m && style === 'sketch') {
      // Croquis : faces adoucies vers le papier, éclairage doux et mat
      const sm = CadViewport.solidMaterial(sketchFaceColor(shadeColor(color)));
      sm.roughness = 0.95;
      sm.metalness = 0;
      sm.envMapIntensity = 0.6;
      if (surface) sm.side = THREE.DoubleSide;
      m = sm;
      this.meshMats.set(key, m);
    }
    if (!m && style === 'technical') {
      m = techFaceMaterial(surface);
      this.meshMats.set(key, m);
    }
    if (!m) {
      const sm = CadViewport.solidMaterial(shadeColor(color));
      if (surface) sm.side = THREE.DoubleSide;
      if (style === 'xray') {
        sm.transparent = true;
        sm.opacity = 0.32;
        sm.depthWrite = false;
      }
      if (style === 'shaded') sm.roughness = 0.45;
      m = sm;
      this.meshMats.set(key, m);
    }
    return m;
  }

  /** Texture Three.js d'une image du dessin (décodée en tâche de fond, répétée en mosaïque). */
  private textureOf(def: TextureDef): { tex: THREE.Texture; serial: number } {
    let t = this.texCache.get(def);
    if (t) return t;
    const tex = new THREE.Texture();
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    // filtrage anisotrope maximal : pas de moirage des motifs fins (briques, carrelage) vus en biais
    tex.anisotropy = this.vp.renderer.capabilities.getMaxAnisotropy();
    t = { tex, serial: ++this.texSerial };
    this.texCache.set(def, t);
    const max = Math.min(4096, this.vp.renderer.capabilities.maxTextureSize);
    const blob = new Blob([def.data as Uint8Array<ArrayBuffer>], { type: def.mime });
    void createImageBitmap(blob)
      .then(async (full) => {
        const k = Math.min(1, max / Math.max(full.width, full.height));
        if (k >= 1) return full;
        full.close();
        return createImageBitmap(blob, { resizeWidth: Math.round(full.width * k), resizeHeight: Math.round(full.height * k), resizeQuality: 'high' });
      })
      .then((img) => {
        tex.image = img;
        tex.flipY = true;
        tex.needsUpdate = true;
        this.vp.requestRender();
      })
      .catch(() => this.app.log(`Texture « ${def.name} » : image illisible.`));
    this.disposers.push(() => tex.dispose());
    return t;
  }

  /**
   * Carte de normales et de rugosité d'une texture : fichiers hauteur/rugosité de la bibliothèque,
   * ou relief calculé à partir de l'image importée. Surface plane en attendant le calcul.
   */
  private surfaceOf(def: TextureDef): { normal: THREE.DataTexture; rough: THREE.DataTexture | null } {
    let s = this.surfCache.get(def);
    if (s) return s;
    const lib = libraryTexture(def.library);
    const normal = dataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    const rough = lib ? dataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1) : null;
    s = { normal, rough };
    this.surfCache.set(def, s);
    const done = () => this.vp.requestRender();
    if (lib) {
      void decodeRgba(libraryUrl(lib.id, 'hauteur'))
        .then(({ data, width, height }) => {
          const gray = new Uint8Array(width * height);
          for (let i = 0; i < gray.length; i++) gray[i] = data[i * 4]!;
          // hauteur.webp couvre toute l'image : pixel = largeur réelle / largeur en pixels
          setData(normal, normalsFromHeight(gray, width, height, lib.relief, lib.size / width), width, height);
          done();
        })
        .catch(() => this.app.log(`Relief de « ${lib.label} » introuvable.`));
      void decodeRgba(libraryUrl(lib.id, 'rugosite'))
        .then(({ data, width, height }) => {
          setData(rough!, data, width, height);
          done();
        })
        .catch(() => undefined);
    } else {
      void decodeRgba(new Blob([def.data as Uint8Array<ArrayBuffer>], { type: def.mime }), 512)
        .then(({ data, width, height }) => {
          // photo : image ramenée à 1 m de large, relief de 15 mm entre le plus creux et le plus haut
          setData(normal, normalsFromHeight(heightFromPhoto(data, width, height), width, height, PHOTO_RELIEF_MM, 1000 / width), width, height);
          done();
        })
        .catch(() => undefined);
    }
    this.disposers.push(() => {
      normal.dispose();
      rough?.dispose();
    });
    return s;
  }

  /** Lumières et ambiance du dessin vers la vue (+ repères des lampes dans l'espace 3D). */
  /**
   * Styles Rendu et Photoréaliste (ombres, éclairage, sans grille) : réservés à l'espace 3D. Un
   * plan 2D reste dessiné à plat, avec sa grille, même si l'un d'eux a été choisi en 3D.
   */
  private applyRenderMode(): void {
    const style = this.app.settings.visualStyle;
    const on = isRenderStyle(style) && this.app.settings.workspace !== '2d';
    this.vp.setRenderMode(on, on && style === 'photo');
    this.vp.setStyleBackground(style === 'sketch' && this.app.settings.workspace !== '2d' && !this.app.settings.appearance?.bg3d ? SKETCH_PAPER : null);
    this.vp.setLiveShadows(this.liveShadowsWanted());
  }

  private matsSeen: unknown = NOT_SEEN;

  private syncRenderSetup(): void {
    const doc = this.app.doc;
    // matériaux personnels du dessin : connus de materialById ; modifiés = matériaux refaits
    setUserMaterials(doc.renderEnv.materials);
    if (doc.renderEnv.materials !== this.matsSeen) {
      const had = this.matsSeen !== NOT_SEEN;
      this.matsSeen = doc.renderEnv.materials;
      if (had && this.syncedDoc) queueMicrotask(() => this.rebuild());
    }
    const key = [doc, doc.lights, doc.renderEnv, this.app.settings.workspace, this.app.settings.visualStyle];
    if (key.length === this.renderKey.length && key.every((k, i) => k === this.renderKey[i])) return;
    this.renderKey = key;
    this.vp.setHdri(this.hdriOf(doc.renderEnv));
    this.vp.setRenderSetup(doc.lights, doc.renderEnv);
    this.applyRenderMode();
    this.drawLightMarkers(doc.lights);
    // ombres en direct activées ou coupées : les solides doivent porter (ou non) des ombres
    const live = this.liveShadowsWanted();
    if (live !== this.liveSeen) {
      this.liveSeen = live;
      if (this.syncedDoc) queueMicrotask(() => this.rebuild());
    }
  }

  /** Texture du ciel HDR du dessin (null si absent ou illisible). */
  hdriOf(env: import('../core/render').RenderEnvironment): THREE.Texture | null {
    const def = env.hdri ? this.app.doc.textures[env.hdri.ref] : undefined;
    if (!def) return null;
    try {
      return hdriTexture(def);
    } catch (e) {
      console.warn(e);
      return null;
    }
  }

  /** Aperçu en direct des réglages de lumière (fenêtre Lumières et ambiance), sans annulation. */
  previewRender(lights: LightDef[], env: import('../core/render').RenderEnvironment): void {
    this.renderKey = [];
    this.vp.setHdri(this.hdriOf(env));
    this.vp.setRenderSetup(lights, env);
    this.drawLightMarkers(lights);
  }

  private drawLightMarkers(lights: LightDef[]): void {
    for (const o of [...this.lightGroup.children]) {
      o.traverse((x) => {
        const m = x as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) (m.material as THREE.Material).dispose();
      });
    }
    this.lightGroup.clear();
    const style = this.app.settings.visualStyle;
    if (this.app.settings.workspace !== '3d' || style === 'technical') return;
    for (const l of lights) {
      const g = new THREE.Group();
      g.name = `Lumière ${l.name}`;
      const color = new THREE.Color(l.on ? l.color : '#6b7280');
      const bulb = new THREE.Mesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color, wireframe: !l.on, toneMapped: false, depthTest: false, transparent: true, opacity: 0.95 }));
      bulb.position.set(l.position.x, l.position.y, l.position.z);
      bulb.renderOrder = 7;
      bulb.userData.screenPx = 9;
      g.add(bulb);
      if (l.kind !== 'point') {
        const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(l.position.x, l.position.y, l.position.z), new THREE.Vector3(l.target.x, l.target.y, l.target.z)]);
        const line = new THREE.Line(geo, new THREE.LineDashedMaterial({ color, dashSize: 1, gapSize: 1, toneMapped: false, transparent: true, opacity: 0.7, depthTest: false }));
        line.renderOrder = 7;
        line.userData.dashed = true;
        g.add(line);
      }
      this.lightGroup.add(g);
    }
    this.vp.requestRender();
  }

  private hiddenMat: LineMaterial | null = null;
  private outline: THREE.ShaderMaterial | null = null;

  /** Arêtes cachées du style Technique : tirets gris dessinés là où une face les masque. */
  private hiddenEdgeMat(): LineMaterial {
    if (!this.hiddenMat) {
      const m = new LineMaterial({ color: new THREE.Color(TECH_HIDDEN).getHex(), linewidth: 1, worldUnits: false, dashed: true, dashSize: 1, gapSize: 1, transparent: true, depthWrite: false });
      m.depthFunc = THREE.GreaterDepth;
      m.toneMapped = false;
      m.resolution.set(this.vp.container.clientWidth, this.vp.container.clientHeight);
      this.hiddenMat = m;
    }
    return this.hiddenMat;
  }

  private outlineMat(): THREE.ShaderMaterial {
    return (this.outline ??= outlineMaterial());
  }

  private lineWidth(layer: LayerDef | undefined): number {
    if (!this.app.settings.lwt) return 1;
    const lw = layer?.lineweight ?? 0.25;
    return Math.round(Math.max(1, Math.min(8, lw * 4)) * 4) / 4;
  }

  // =========================================================================
  // Synchronisation
  // =========================================================================

  /** Reconstruit tout (changement de style visuel, d'épaisseurs…). */
  rebuild(): void {
    this.style++;
    this.syncedDoc = null;
    this.vp.setTechnical(this.app.settings.visualStyle === 'technical');
    this.applyRenderMode();
    this.renderKey = [];
    for (const m of this.meshMats.values()) m.dispose();
    this.meshMats.clear();
    for (const m of this.sketchMats.values()) m.dispose();
    this.sketchMats.clear();
    for (const m of this.profileMats.values()) m.dispose();
    this.profileMats.clear();
    this.liveSeen = this.liveShadowsWanted();
    this.sync();
    this.updateConstraints();
  }

  /**
   * Met la scène à jour. Après une modification ordinaire, seuls les objets touchés sont
   * reconstruits (le document fournit la liste) ; changement de dessin, de style ou annulation
   * massive : tout est revu.
   */
  sync(): void {
    const doc = this.app.doc;
    this.syncRenderSetup();
    this.maskMat.color.copy(this.vp.backgroundColor());
    const dc = this.app.docChange;
    const incremental = this.syncedDoc === doc && dc !== null && dc.doc === doc && dc.version === doc.version && this.syncedVersion === doc.version - 1 && dc.change.touched.size + dc.change.removed.size < 20000;
    if (this.syncedDoc !== doc || this.recs.size === 0) this.chooseOrigin();
    this.syncedDoc = doc;
    this.syncedVersion = doc.version;
    let orderDirty = !incremental;
    if (incremental) {
      const { touched, removed } = dc!.change;
      const consider = (h: string) => {
        const rec = this.recs.get(h);
        if (rec && (rec.obj || rec.glyphs || rec.fills || levelOf(rec.entity) !== 0)) orderDirty = true;
        const e = doc.get(h);
        if (!e) {
          if (rec) this.disposeRec(rec), this.recs.delete(h);
          return;
        }
        const layer = doc.layer(e.layer);
        if (rec && rec.entity === e && rec.layer === layer && rec.style === this.style && (e.type !== 'UNDERLAY' || rec.def === doc.underlays[e.ref])) return;
        if (rec) this.disposeRec(rec);
        const next = this.build(e, layer);
        this.put(h, next);
        if (next.obj || next.glyphs || levelOf(e) !== 0) orderDirty = true;
      };
      for (const h of removed) consider(h);
      for (const h of touched) consider(h);
      // fonds de plan : leur définition peut changer sans toucher l'objet
      for (const h of this.underlayHandles) {
        const rec = this.recs.get(h);
        if (rec && rec.def !== doc.underlays[(rec.entity as Underlay).ref]) consider(h);
      }
    } else {
      const seen = new Set<string>();
      for (const e of doc.all()) {
        seen.add(e.handle);
        const layer = doc.layer(e.layer);
        const rec = this.recs.get(e.handle);
        if (rec && rec.entity === e && rec.layer === layer && rec.style === this.style && (e.type !== 'UNDERLAY' || rec.def === doc.underlays[e.ref])) continue;
        if (rec) this.disposeRec(rec);
        this.put(e.handle, this.build(e, layer));
      }
      for (const [h, rec] of this.recs)
        if (!seen.has(h)) {
          this.disposeRec(rec);
          this.recs.delete(h);
        }
    }
    if (orderDirty) this.applyDrawOrder();
    this.flush();
    this.updateHighlights();
    this.updateConstraints();
    this.vp.requestRender();
  }

  /**
   * Ordre de tracé (ORDRETRACE, core/drawOrder) : niveaux répartis entre −0,8 et 0,8 (fonds de
   * plan et grille restent derrière), remplissages / traits / textes dans chaque niveau.
   */
  private applyDrawOrder(): void {
    const doc = this.app.doc;
    const flat = doc.all().filter((e) => e.type !== '3DSOLID' && e.type !== 'UNDERLAY');
    const lv = [...new Set([0, ...flat.map(levelOf)])].sort((a, b) => a - b);
    const index = new Map(lv.map((l, i) => [l, i]));
    const zero = index.get(0)!;
    const span = Math.max(zero, lv.length - 1 - zero) + 1;
    const slot = (l: number) => (0.8 * ((index.get(l) ?? zero) - zero)) / span;
    const w = 0.8 / span;
    this.levelSlot = slot;
    this.levelWidth = w;
    const withObj = flat.filter((e) => this.recs.get(e.handle)?.obj);
    const sorted = drawSorted(withObj);
    const n = Math.max(1, sorted.length);
    sorted.forEach((e, i) => {
      const o = this.recs.get(e.handle)?.obj;
      if (!o) return;
      const tr = typeRank(e);
      o.renderOrder = slot(levelOf(e)) + tr * 0.4 * w + (i / n) * 0.1 * w;
    });
    for (const b of this.batches.values()) if (b.obj) b.obj.renderOrder = this.batchOrder(b);
  }

  private levelWidth = 0.8;

  /** Lots : traits au rang du niveau, textes (et flèches de cote) devant les traits du niveau. */
  private batchOrder(b: Batch): number {
    // fonds de plan : derrière tout le dessin, comme leurs anciens objets (hachures sous les traits)
    if (b.kind === 'ulhatch') return -0.92;
    if (b.kind === 'ulline') return -0.9;
    const base = this.levelSlot(b.level);
    // hachures pleines : derrière les traits du niveau (comme typeRank)
    if (b.kind === 'hatch') return base - 0.4 * this.levelWidth;
    return b.kind === 'line' ? base : base + 0.4 * this.levelWidth + 0.1 * this.levelWidth;
  }

  /** Origine locale du dessin : centre arrondi de son premier objet s'il est loin de 0. */
  private chooseOrigin(): void {
    let c: Vec3 | null = null;
    for (const e of this.app.doc.all()) {
      if (e.type === '3DSOLID') continue;
      const b = entityBBox(e);
      if (b) {
        c = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, z: (b.min.z + b.max.z) / 2 };
        break;
      }
    }
    const far = c && Math.max(Math.abs(c.x), Math.abs(c.y), Math.abs(c.z)) > 1e5;
    const r = (x: number) => Math.round(x / 1000) * 1000;
    const next = far ? new THREE.Vector3(r(c!.x), r(c!.y), r(c!.z)) : new THREE.Vector3();
    if (next.equals(this.origin)) return;
    this.origin.copy(next);
    // tout est reconstruit autour de la nouvelle origine
    this.style++;
  }

  /** Coordonnées relatives à l'origine locale (lots). */
  private relative(segs: number[]): Float32Array {
    const out = new Float32Array(segs.length);
    const { x, y, z } = this.origin;
    for (let i = 0; i < segs.length; i += 3) {
      out[i] = segs[i]! - x;
      out[i + 1] = segs[i + 1]! - y;
      out[i + 2] = segs[i + 2]! - z;
    }
    return out;
  }

  private build(e: Entity, layer: LayerDef | undefined): Rec {
    const visible = !!layer && layer.visible && !layer.frozen && !e.hidden;
    const rec: Rec = { entity: e, layer, style: this.style, visible, batch: null, segs: null, pointBatch: null, obj: null, mesh: null, polys: [], bbox: null, glyphs: null, glyphBatch: null, fills: null, fillBatch: null };
    const technical = this.app.settings.visualStyle === 'technical';
    const color = technical ? inkOnWhite(this.app.doc.colorOf(e)) : this.app.doc.colorOf(e);
    const width = this.lineWidth(layer);
    if (e.type === 'UNDERLAY') {
      rec.polys = curvePoints(e);
      rec.bbox = entityBBox(e);
      const def = this.app.doc.underlays[e.ref];
      rec.def = def;
      rec.visible = visible && !!def?.loaded;
      if (!rec.visible || !def) return rec;
      rec.obj = this.underlayObject(e, def, rec);
      rec.obj.userData.handle = e.handle;
      this.vp.modelRoot.add(rec.obj);
      return rec;
    }
    if (e.type === '3DSOLID') {
      rec.polys = solidEdgePolys(e.display);
      rec.bbox = e.display.bbox;
    } else {
      rec.polys = curvePoints(e);
      rec.bbox = entityBBox(e);
    }
    if (!visible) return rec;

    const segs: number[] = [];
    switch (e.type) {
      case 'POINT': {
        rec.pointBatch = this.addTo(this.pointBatches, color, color, 1, e.handle);
        break;
      }
      case 'TEXT': {
        // texte à plat : caractères de l'atlas, dessinés par lots
        const out: number[] = [];
        const L = textLayout(e);
        const spans: { x: number; w: number; base: number }[] = [];
        const style = `${e.bold ? 'b' : ''}${e.italic ? 'i' : ''}` as GlyphStyle;
        glyphQuads(this.atlas, L.lines.join('\n'), { at: e.position, origin: this.origin, height: e.height, rotation: e.rotation, align: e.align ?? 'left', base0: L.base0, pitch: (5 / 3) * (e.lineSpacing ?? 1) * CAP, widthFactor: e.widthFactor ?? 1, color: new THREE.Color(color), style }, out, spans);
        if (out.length) rec.glyphs = new Float32Array(out);
        const c = Math.cos(e.rotation), sn = Math.sin(e.rotation), h = e.height;
        const at = (x: number, y: number) => ({ x: e.position.x + x * c - y * sn, y: e.position.y + x * sn + y * c, z: e.position.z });
        if (e.underline) {
          // soulignement : bandes pleines (devant le masque, avec les caractères)
          const tri: number[] = [];
          for (const sp of spans) {
            if (sp.w <= 0) continue;
            const y0 = sp.base - 0.24 * h, y1 = y0 + 0.08 * h;
            const q = [at(sp.x, y0), at(sp.x + sp.w, y0), at(sp.x + sp.w, y1), at(sp.x, y1)];
            for (const k of [0, 1, 2, 0, 2, 3]) tri.push(q[k]!.x, q[k]!.y, q[k]!.z);
          }
          if (tri.length) rec.fills = this.relative(tri);
        }
        if (e.mask && spans.length) {
          // masque : rectangle de la couleur du fond derrière le texte (marge d'un quart de hauteur)
          let x0 = Math.min(...spans.map((q) => q.x)), x1 = Math.max(...spans.map((q) => q.x + q.w));
          if (e.boxWidth) {
            const bx = e.align === 'center' ? -e.boxWidth / 2 : e.align === 'right' ? -e.boxWidth : 0;
            x0 = Math.min(x0, bx), x1 = Math.max(x1, bx + e.boxWidth);
          }
          const m = h * 0.3;
          const y1 = L.top + m, y0 = spans[spans.length - 1]!.base - h * 0.3 - m;
          const pts = [at(x0 - m, y0), at(x1 + m, y0), at(x1 + m, y1), at(x0 - m, y1)];
          const g = new THREE.BufferGeometry();
          const o = this.origin;
          g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts.flatMap((q) => [q.x - o.x, q.y - o.y, q.z - o.z])), 3));
          g.setIndex([0, 1, 2, 0, 2, 3]);
          const mesh = new THREE.Mesh(g, this.maskMat);
          mesh.position.copy(o);
          mesh.userData.ownMaterial = false;
          rec.obj = mesh;
        }
        break;
      }
      case 'DIMENSION': {
        const sv = this.app.sysvars;
        const g = dimensionGeometry(e, sv.DIMASZ);
        const h = e.textHeight ?? sv.DIMTXT;
        // texte au-dessus de la ligne de cote (sens de lecture), centré
        const lab = dimensionLabel(e, h, sv.DIMASZ, sv.DIMDEC);
        segmentsOf([...g.lines, ...lab.lines], segs);
        if (!lab.billboard) {
          // cote à plat : textes et flèches en lots (aucun objet propre)
          const out: number[] = [];
          for (const t of lab.texts) glyphQuads(this.atlas, t.text, { at: t.at, origin: this.origin, height: t.height, rotation: lab.angle, align: 'center', base0: textLayout({ text: t.text, height: t.height }).base0, pitch: (5 / 3) * CAP, widthFactor: 1, color: new THREE.Color(color) }, out);
          if (out.length) rec.glyphs = new Float32Array(out);
          if (g.fills.length) {
            const tri: number[] = [];
            for (const t of g.fills) for (const p of t.slice(0, 3)) tri.push(p.x, p.y, p.z);
            rec.fills = this.relative(tri);
          }
          break;
        }
        const grp = new THREE.Group();
        for (const t of lab.texts) {
          // cote 3D : texte toujours face à l'écran et visible devant les solides
          const m = this.textMesh(t.text, color, t.at, t.height, 0, { align: 'center', valign: 'middle' });
          const mat = m.material as THREE.MeshBasicMaterial;
          mat.depthTest = false;
          m.renderOrder = 6;
          m.onBeforeRender = (_r, _s, cam) => {
            m.quaternion.copy(cam.quaternion);
            m.updateMatrixWorld();
          };
          grp.add(m);
        }
        if (g.fills.length) grp.add(this.fillMesh(g.fills, color));
        rec.obj = grp;
        break;
      }
      case 'HATCH': {
        if (e.pattern === 'SOLID') {
          // hachure pleine : triangles rangés dans un lot par couleur (un seul tracé pour des
          // milliers de remplissages au lieu d'un objet chacun)
          const tri = this.hatchTriangles(e);
          if (tri.length) rec.fills = this.relative(tri);
          rec.hatch = true;
        } else if (e.pattern === 'GRADIENT') {
          const m = this.hatchMesh(e, color);
          // remplissage passé devant (ORDRETRACE) : il couvre les traits plus bas dans l'ordre
          if (levelOf(e) > 0) {
            const mat = m.material as THREE.MeshBasicMaterial;
            mat.polygonOffset = false;
            mat.opacity = 1; // couvre entièrement ce qui est derrière
          }
          rec.obj = m;
        }
        else segmentsOf(hatchSegments(e.boundaries, e.pattern, e.scale, e.angle), segs);
        break;
      }
      case '3DSOLID':
        rec.obj = this.solidObject(e, color, width);
        rec.mesh = (rec.obj.userData.mesh as THREE.Mesh | undefined) ?? null;
        break;
      default:
        segmentsOf(layer?.linetype ? dashPolys(rec.polys, patternOf(layer.linetype, this.app.sysvars.LTSCALE)) : rec.polys, segs);
    }
    const lvl = levelOf(e);
    if (segs.length) {
      rec.segs = this.relative(segs);
      rec.batch = this.addTo(this.batches, e.type === 'LINE' && e.guide ? `guide|${color}` : `${color}|${width}${lvl ? `|L${lvl}` : ''}`, color, width, e.handle, lvl);
    }
    if (rec.glyphs) rec.glyphBatch = this.addTo(this.batches, `glyph|L${lvl}`, color, 0, e.handle, lvl, 'glyph');
    if (rec.fills) rec.fillBatch = rec.hatch ? this.addTo(this.batches, `hatch|${color}|L${lvl}`, color, 0, e.handle, lvl, 'hatch') : this.addTo(this.batches, `fill|${color}|L${lvl}`, color, 0, e.handle, lvl, 'fill');
    if (rec.obj) {
      rec.obj.userData.handle = e.handle;
      this.vp.modelRoot.add(rec.obj);
    }
    return rec;
  }

  /** Range l'objet dans un lot de la clé `base` (nouveau lot quand le courant est plein) ; renvoie la clé du lot. */
  private addTo(map: Map<string, Batch>, base: string, color: string, width: number, handle: string, level = 0, kind: Batch['kind'] = 'line'): string {
    const mapKey = map === this.batches ? base : `pt|${base}`;
    let key = this.openChunk.get(mapKey) ?? base;
    let b = map.get(key);
    if (b && b.handles.size >= CHUNK) {
      key = `${base}#${++this.chunkSerial}`;
      b = undefined;
    }
    if (!b) map.set(key, (b = { key, kind, color, width, level, handles: new Set(), obj: null, dirty: true }));
    this.openChunk.set(mapKey, key);
    b.handles.add(handle);
    b.dirty = true;
    return key;
  }

  /** Objets ayant un maillage (solides) : lancer de rayon sans parcourir tout le dessin. */
  private readonly meshHandles = new Set<string>();
  private readonly underlayHandles = new Set<string>();

  private put(h: string, r: Rec): void {
    this.recs.set(h, r);
    if (r.mesh) this.meshHandles.add(h);
    if (r.entity.type === 'UNDERLAY') this.underlayHandles.add(h);
    if (r.visible && r.bbox) this.index.insert(h, r.bbox);
  }

  /** Objets visibles dont l'emprise XY touche le rectangle (vue de dessus). */
  queryRect(x0: number, y0: number, x1: number, y1: number): string[] {
    return this.index.query(x0, y0, x1, y1);
  }

  private disposeRec(r: Rec): void {
    const h = r.entity.handle;
    this.index.remove(h);
    this.meshHandles.delete(h);
    this.underlayHandles.delete(h);
    if (r.batch) {
      const b = this.batches.get(r.batch);
      if (b) b.handles.delete(h), (b.dirty = true);
    }
    if (r.pointBatch) {
      const b = this.pointBatches.get(r.pointBatch);
      if (b) b.handles.delete(h), (b.dirty = true);
    }
    for (const k of [r.glyphBatch, r.fillBatch, ...(r.ulBatches ?? [])]) {
      const b = k ? this.batches.get(k) : undefined;
      if (b) b.handles.delete(h), (b.dirty = true);
    }
    if (r.obj) {
      this.vp.modelRoot.remove(r.obj);
      r.obj.traverse((o) => {
        const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        // la géométrie du maillage d'un solide référence les tableaux du document : on libère seulement le GPU
        g?.dispose();
        const tex = o.userData.textKey as string | undefined;
        if (tex) this.releaseText(tex);
        if (o.userData.ownMaterial) {
          const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial;
          m.map?.dispose();
          m.dispose();
        }
      });
    }
  }

  /** Matériau des lots de caractères (atlas blanc teinté par la couleur de chaque sommet). */
  private glyphMat(): THREE.MeshBasicMaterial {
    if (!this.glyphMatCache) {
      const m = new THREE.MeshBasicMaterial({ map: this.atlas.texture, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
      m.toneMapped = false;
      this.glyphMatCache = m;
    }
    return this.glyphMatCache;
  }

  private readonly fillMats = new Map<string, THREE.MeshBasicMaterial>();
  /** Masques d'arrière-plan des textes : couleur du fond de la vue (mise à jour à chaque synchronisation). */
  private readonly maskMat = Object.assign(new THREE.MeshBasicMaterial({ color: 0x212830, side: THREE.DoubleSide }), { toneMapped: false });

  private readonly hatchMats = new Map<string, THREE.MeshBasicMaterial>();

  /**
   * Remplissage des hachures pleines : translucide et repoussé derrière les traits ; opaque
   * quand la hachure est passée devant (ORDRETRACE), pour couvrir ce qui est plus bas.
   */
  private hatchMat(color: string, front: boolean): THREE.MeshBasicMaterial {
    const key = `${color}|${front ? 1 : 0}`;
    let m = this.hatchMats.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: front ? 1 : 0.85 });
      m.toneMapped = false;
      m.depthWrite = false;
      m.polygonOffset = !front;
      m.polygonOffsetFactor = 2;
      m.polygonOffsetUnits = 2;
      this.hatchMats.set(key, m);
    }
    return m;
  }

  private fillMat(color: string): THREE.MeshBasicMaterial {
    let m = this.fillMats.get(color);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
      m.toneMapped = false;
      this.fillMats.set(color, m);
    }
    return m;
  }

  /** Reconstruit les lots modifiés. */
  private flush(): void {
    this.atlas.commit();
    // atlas agrandi : coordonnées de texture de tous les lots de caractères à refaire
    if (this.atlas.generation !== this.atlasGeneration) {
      this.atlasGeneration = this.atlas.generation;
      for (const b of this.batches.values()) if (b.kind === 'glyph') b.dirty = true;
    }
    for (const b of this.batches.values()) {
      if (!b.dirty) continue;
      b.dirty = false;
      if (b.obj) {
        this.vp.modelRoot.remove(b.obj);
        (b.obj as THREE.Mesh).geometry.dispose();
        b.obj = null;
      }
      const pick = (r: Rec | undefined) =>
        b.kind === 'line' ? r?.segs : b.kind === 'glyph' ? r?.glyphs : b.kind === 'ulline' ? r?.ulParts?.get(b.color)?.segs : b.kind === 'ulhatch' ? r?.ulParts?.get(b.color)?.tris : r?.fills;
      let n = 0;
      for (const h of b.handles) n += pick(this.recs.get(h))?.length ?? 0;
      if (!n) continue;
      const arr = new Float32Array(n);
      let o = 0;
      for (const h of b.handles) {
        const s = pick(this.recs.get(h));
        if (s) arr.set(s, o), (o += s.length);
      }
      let obj: THREE.Object3D;
      if (b.kind === 'glyph') {
        const m = new THREE.Mesh(glyphGeometry(arr, this.atlas), this.glyphMat());
        m.raycast = () => undefined;
        obj = m;
      } else if (b.kind === 'fill' || b.kind === 'hatch' || b.kind === 'ulhatch') {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        const m = new THREE.Mesh(g, b.kind === 'fill' ? this.fillMat(b.color) : this.hatchMat(b.color, b.kind === 'hatch' && b.level > 0));
        m.raycast = () => undefined;
        obj = m;
      } else {
        const geo = new LineSegmentsGeometry();
        geo.setPositions(arr);
        const guide = b.key.startsWith('guide|');
        obj = new LineSegments2(geo, this.lineMat(b.color, b.width, guide ? { opacity: 0.75 } : b.kind === 'ulline' ? { underlay: true } : {}));
        if (guide) obj.userData.noBounds = true;
      }
      obj.name = `Lot ${b.key}`;
      obj.position.copy(this.origin);
      obj.renderOrder = this.batchOrder(b);
      b.obj = obj;
      this.vp.modelRoot.add(obj);
    }
    for (const b of this.pointBatches.values()) {
      if (!b.dirty) continue;
      b.dirty = false;
      if (b.obj) {
        this.vp.modelRoot.remove(b.obj);
        (b.obj as THREE.Points).geometry.dispose();
        b.obj = null;
      }
      const pts: number[] = [];
      for (const h of b.handles) {
        const e = this.recs.get(h)?.entity;
        if (e?.type === 'POINT') pts.push(e.position.x - this.origin.x, e.position.y - this.origin.y, e.position.z - this.origin.z);
      }
      if (!pts.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const mat = new THREE.PointsMaterial({ color: b.color, size: 3, sizeAttenuation: false });
      mat.toneMapped = false;
      b.obj = new THREE.Points(geo, mat);
      b.obj.position.copy(this.origin);
      this.vp.modelRoot.add(b.obj);
    }
  }

  // =========================================================================
  // Objets individuels
  // =========================================================================

  private textTexture(text: string, color: string, align: TextAlign, lineSpacing: number): { key: string; tex: TextTex } {
    const key = `${color}|${align}|${lineSpacing}|${text}`;
    let t = this.textures.get(key);
    if (!t) {
      const lines = text.split('\n');
      const ctx2 = document.createElement('canvas').getContext('2d')!;
      const font = (px: number) => `${px}px Arial, "Helvetica Neue", Helvetica, sans-serif`;
      ctx2.font = font(64);
      const wEm = Math.max(...lines.map((l) => ctx2.measureText(l || ' ').width)) / 64 + 0.125;
      const pitch = (5 / 3) * lineSpacing * CAP;
      const hEm = 1.02 + (lines.length - 1) * pitch + 0.3;
      // 64 px par cadratin, réduit pour les très longs textes (canevas limité à 4096 px)
      const S = Math.max(4, Math.min(64, 4096 / wEm, 4096 / hEm));
      const canvas = ctx2.canvas;
      canvas.width = Math.ceil(wEm * S);
      canvas.height = Math.ceil(hEm * S);
      ctx2.font = font(S);
      ctx2.fillStyle = color;
      ctx2.textBaseline = 'alphabetic';
      ctx2.textAlign = align;
      const pad = 0.0625;
      const x = align === 'left' ? pad * S : align === 'right' ? canvas.width - pad * S : canvas.width / 2;
      lines.forEach((l, i) => ctx2.fillText(l, x, (1.02 + i * pitch) * S));
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      texture.generateMipmaps = true;
      t = { texture, w: canvas.width / S, h: canvas.height / S, base: 1.02, pad, refs: 0 };
      this.textures.set(key, t);
    }
    t.refs++;
    return { key, tex: t };
  }

  private releaseText(key: string): void {
    const t = this.textures.get(key);
    if (!t) return;
    if (--t.refs <= 0) {
      t.texture.dispose();
      this.textures.delete(key);
    }
  }

  /** Texte posé dans le plan XY : `height` = hauteur des majuscules, `at` = point d'accroche. */
  /** Triangles pleins (flèches des cotes, repères). */
  private fillMesh(tris: Vec3[][], color: string): THREE.Mesh {
    const pos = new Float32Array(tris.length * 9);
    tris.forEach((t, i) => t.slice(0, 3).forEach((p, k) => pos.set([p.x, p.y, p.z], i * 9 + k * 3)));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
    m.toneMapped = false;
    const mesh = new THREE.Mesh(g, m);
    mesh.userData.ownMaterial = true;
    mesh.raycast = () => undefined;
    return mesh;
  }

  private textMesh(
    text: string,
    color: string,
    at: Vec3,
    height: number,
    rotation: number,
    o: { align?: TextAlign; valign?: TextVAlign; widthFactor?: number; lineSpacing?: number } = {},
  ): THREE.Mesh {
    const align = o.align ?? 'left', wf = o.widthFactor ?? 1;
    const { key, tex } = this.textTexture(text, color, align, o.lineSpacing ?? 1);
    const em = height / CAP;
    const w = tex.w * em * wf, h = tex.h * em;
    const geo = new THREE.PlaneGeometry(w, h);
    // bord gauche et haut du canevas dans le repère du texte (origine au point d'accroche)
    const left = align === 'left' ? -tex.pad * em * wf : align === 'right' ? -w + tex.pad * em * wf : -w / 2;
    const top = textLayout({ text, height, valign: o.valign, lineSpacing: o.lineSpacing }).base0 + tex.base * em;
    geo.translate(left + w / 2, top - h / 2, 0);
    const mat = new THREE.MeshBasicMaterial({ map: tex.texture, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    mat.toneMapped = false;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(at.x, at.y, at.z);
    mesh.rotation.z = rotation;
    mesh.userData.textKey = key;
    mesh.renderOrder = 1;
    return mesh;
  }

  /** Triangles (non indexés, coordonnées SCG) d'une hachure pleine. */
  private hatchTriangles(e: Extract<Entity, { type: 'HATCH' }>): number[] {
    const { positions, indices } = this.hatchFaces(e);
    const out = new Array<number>(indices.length * 3);
    let o = 0;
    for (const i of indices) (out[o++] = positions[3 * i]!), (out[o++] = positions[3 * i + 1]!), (out[o++] = positions[3 * i + 2]!);
    return out;
  }

  /** Contours d'une hachure triangulés (trous compris), sommets en coordonnées SCG. */
  private hatchFaces(e: Extract<Entity, { type: 'HATCH' }>): { positions: number[]; indices: number[] } {
    const loops = e.boundaries.filter((b) => b.length >= 3);
    const z = loops[0]?.[0]?.z ?? 0;
    const inside = (p: Vec3, loop: Vec3[]) => {
      let c = false;
      for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
        const a = loop[i]!, b = loop[j]!;
        if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
      }
      return c;
    };
    const depth = loops.map((l, i) => loops.reduce((n, o, j) => (j !== i && inside(l[0]!, o) ? n + 1 : n), 0));
    const positions: number[] = [];
    const indices: number[] = [];
    loops.forEach((outer, i) => {
      if (depth[i]! % 2) return;
      const holes = loops.filter((h, j) => depth[j] === depth[i]! + 1 && inside(h[0]!, outer));
      const v2 = (l: Vec3[]) => l.map((p) => new THREE.Vector2(p.x, p.y));
      const contour = v2(outer);
      const hs = holes.map(v2);
      if (THREE.ShapeUtils.isClockWise(contour)) contour.reverse();
      hs.forEach((h) => !THREE.ShapeUtils.isClockWise(h) && h.reverse());
      const tris = THREE.ShapeUtils.triangulateShape(contour, hs);
      const base = positions.length / 3;
      for (const p of [contour, ...hs].flat()) positions.push(p.x, p.y, z);
      for (const t of tris) indices.push(base + t[0]!, base + t[1]!, base + t[2]!);
    });
    return { positions, indices };
  }

  private hatchMesh(e: Extract<Entity, { type: 'HATCH' }>, color: string): THREE.Mesh {
    const { positions, indices } = this.hatchFaces(e);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    let mat: THREE.MeshBasicMaterial;
    if (e.pattern === 'GRADIENT') {
      const c1 = new THREE.Color(color), c2 = new THREE.Color(e.color2 ?? '#1d3557');
      const u = { x: Math.cos(e.angle), y: Math.sin(e.angle) };
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < positions.length; i += 3) {
        const s = positions[i]! * u.x + positions[i + 1]! * u.y;
        lo = Math.min(lo, s), hi = Math.max(hi, s);
      }
      const cols: number[] = [];
      const c = new THREE.Color();
      for (let i = 0; i < positions.length; i += 3) {
        const t = hi > lo ? (positions[i]! * u.x + positions[i + 1]! * u.y - lo) / (hi - lo) : 0;
        c.copy(c1).lerp(c2, t);
        cols.push(c.r, c.g, c.b);
      }
      geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.92 });
    } else mat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.85 });
    mat.toneMapped = false;
    mat.depthWrite = false;
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = 2;
    mat.polygonOffsetUnits = 2;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = -0.5;
    return mesh;
  }

  /**
   * Fond de plan : contenu vectoriel estompé (lots de segments par couleur, textes, hachures
   * pleines) ou image texturée. Dessiné avant le reste et sans écrire la profondeur.
   */
  private underlayObject(e: Underlay, def: UnderlayDef, rec: Rec): THREE.Group {
    const g = new THREE.Group();
    g.name = `Fond de plan ${def.name}`;
    const shade = (c: string) => fadeColor(c, def.fade, def.monochrome);
    if (def.image) {
      const img = def.image;
      const w = img.pxWidth * img.pixelSize, h = img.pxHeight * img.pixelSize;
      const geo = new THREE.PlaneGeometry(w, h);
      geo.translate(w / 2, h / 2, 0);
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 1 - Math.min(90, def.fade) / 100, depthWrite: false });
      mat.toneMapped = false;
      const mono = def.monochrome, invert = !!def.adjustColors;
      if (mono || invert) {
        // gris et/ou inversion de la clarté (teinte conservée) dans le shader
        mat.onBeforeCompile = (sh) => {
          sh.fragmentShader = sh.fragmentShader.replace(
            '#include <map_fragment>',
            `#include <map_fragment>
            {
              vec3 s = pow(max(diffuseColor.rgb, 0.0), vec3(1.0 / 2.2));
              ${mono ? 's = vec3(dot(s, vec3(0.3, 0.59, 0.11)));' : ''}
              ${invert ? 's += 1.0 - max(s.r, max(s.g, s.b)) - min(s.r, min(s.g, s.b));' : ''}
              diffuseColor.rgb = pow(s, vec3(2.2));
            }`,
          );
        };
        mat.customProgramCacheKey = () => `underlay${mono ? 1 : 0}${invert ? 1 : 0}`;
      }
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.ownMaterial = true;
      mesh.renderOrder = -0.95; // après la grille, avant le dessin
      const m = underlayMatrix(e);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], 0, 0, 0, 1);
      g.add(mesh);
      void this.underlayBitmap(img.data, img.mime).then((bmp) => {
        if (rec.obj !== g) return; // reconstruit entre-temps
        const tex = new THREE.Texture(bmp);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.flipY = false; // image déjà retournée au décodage
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        mat.map = tex;
        mat.needsUpdate = true;
        this.vp.requestRender();
      });
      rec.sub = null; // désignation par le cadre
      return g;
    }
    const ents = underlayEntities(e, def);
    const { polys, boxes } = underlayPickData(ents);
    rec.sub = { entities: ents, polys, boxes };
    const byColor = new Map<string, number[]>();
    const segsFor = (c: string) => {
      let a = byColor.get(c);
      if (!a) byColor.set(c, (a = []));
      return a;
    };
    const fillsBy = new Map<string, number[]>();
    ents.forEach((x, i) => {
      const color = shade(x.color ?? '#ffffff');
      switch (x.type) {
        case 'POINT':
        case '3DSOLID':
        case 'UNDERLAY':
          return;
        case 'TEXT': {
          const t = this.textMesh(textLines(x).join('\n'), color, x.position, x.height, x.rotation, x);
          t.renderOrder = -0.9;
          g.add(t);
          return;
        }
        case 'HATCH':
          if (x.pattern === 'SOLID') {
            const t = this.hatchTriangles(x);
            if (t.length) {
              let a = fillsBy.get(color);
              if (!a) fillsBy.set(color, (a = []));
              for (const v of t) a.push(v);
            }
          } else if (x.pattern === 'GRADIENT') {
            const hm = this.hatchMesh(x, color);
            hm.userData.ownMaterial = true;
            hm.renderOrder = -0.92;
            g.add(hm);
          } else segmentsOf(hatchSegments(x.boundaries, x.pattern, x.scale, x.angle), segsFor(color));
          return;
        default:
          segmentsOf(polys[i]!, segsFor(color));
      }
    });
    // traits et hachures pleines : lots communs à tous les fonds de plan (un tracé par couleur,
    // au lieu d'un objet par hachure et par symbole posé)
    const parts = new Map<string, { segs?: Float32Array; tris?: Float32Array }>();
    const part = (c: string) => {
      let p = parts.get(c);
      if (!p) parts.set(c, (p = {}));
      return p;
    };
    for (const [color, arr] of byColor) if (arr.length) part(color).segs = this.relative(arr);
    for (const [color, arr] of fillsBy) part(color).tris = this.relative(arr);
    rec.ulParts = parts;
    rec.ulBatches = [];
    for (const [color, p] of parts) {
      if (p.segs) rec.ulBatches.push(this.addTo(this.batches, `ul|line|${color}`, color, 1, e.handle, 0, 'ulline'));
      if (p.tris) rec.ulBatches.push(this.addTo(this.batches, `ul|hatch|${color}`, color, 0, e.handle, 0, 'ulhatch'));
    }
    return g;
  }

  /** Décode (une fois) l'image d'un fond de plan, réduite si elle dépasse la taille de texture du GPU. */
  private underlayBitmap(data: Uint8Array, mime: string): Promise<ImageBitmap> {
    let p = this.bitmaps.get(data);
    if (!p) {
      const blob = new Blob([data as Uint8Array<ArrayBuffer>], { type: mime });
      const max = Math.min(8192, this.vp.renderer.capabilities.maxTextureSize);
      p = createImageBitmap(blob).then((full) => {
        const k = Math.min(1, max / Math.max(full.width, full.height));
        const w = Math.max(1, Math.floor(full.width * k)), h = Math.max(1, Math.floor(full.height * k));
        full.close();
        return createImageBitmap(blob, { imageOrientation: 'flipY', resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
      });
      this.bitmaps.set(data, p);
    }
    return p;
  }

  private solidObject(e: Solid3D, color: string, width: number): THREE.Group {
    const g = new THREE.Group();
    const d = e.display;
    const style = this.app.settings.visualStyle;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
    geo.setIndex(new THREE.BufferAttribute(d.indices, 1));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const texDef = e.texture ? this.app.doc.textures[e.texture.ref] : undefined;
    if (texDef && e.texture && (style === 'realistic' || isRenderStyle(style))) {
      const n = geo.getAttribute('normal');
      geo.setAttribute('uv', new THREE.BufferAttribute(boxUVs(d.positions, n.array, e.texture, texDef.width && texDef.height ? texDef.height / texDef.width : 1), 2));
    }
    const mesh = new THREE.Mesh(geo, this.solidMat(color, d.solidCount === 0, e.material, texDef, e.texture));
    mesh.castShadow = mesh.receiveShadow = isRenderStyle(style) || this.liveSeen;
    mesh.userData.handle = e.handle;
    mesh.userData.closedSolid = d.solidCount > 0; // bouchage des coupes possible
    mesh.visible = style !== 'wireframe';
    g.add(mesh);
    g.userData.mesh = mesh;
    g.userData.solid = true; // concerné par l'analyse de coupe
    const es = edgeStyleFor(style, this.app.settings.edgeStyles);
    if (es) {
      if (es.show || es.back) {
        const segs = solidEdges(d);
        if (segs.length) {
          const eg = new LineSegmentsGeometry();
          eg.setPositions(segs);
          const ink = style === 'sketch' ? SKETCH_INK : '#141414';
          const edgeColor = es.color === 'ink' ? ink : es.color === 'object' ? color : darken(color);
          const w = Math.max(es.width, this.app.settings.lwt ? width : 0);
          if (es.show) {
            const plain = es.extension === 0 && es.jitter === 0;
            g.add(new LineSegments2(eg, plain ? this.lineMat(edgeColor, w, { solidEdge: true }) : this.sketchMat(edgeColor, w, es, 0)));
            if (es.double && !plain) {
              const second = new LineSegments2(eg, this.sketchMat(edgeColor, Math.max(0.75, w * 0.7), es, 1, 0.55));
              second.userData.sharedGeometry = true;
              g.add(second);
            }
          }
          if (es.back) {
            const hidden = new LineSegments2(eg, this.hiddenEdgeMat());
            hidden.computeLineDistances();
            hidden.renderOrder = 3;
            if (es.show) hidden.userData.sharedGeometry = true;
            g.add(hidden);
          }
        }
      }
      if (es.profile > 0 && d.solidCount > 0) {
        const ink = style === 'sketch' ? SKETCH_INK : es.color === 'object' ? color : darken(color);
        const hull = new THREE.Mesh(geo, this.profileMat(ink, es.profile));
        hull.userData.outline = true;
        hull.userData.sharedGeometry = true;
        hull.raycast = () => undefined;
        g.add(hull);
      }
    } else if (style !== 'shaded' && !isRenderStyle(style)) {
      const segs = solidEdges(d);
      if (segs.length) {
        const eg = new LineSegmentsGeometry();
        eg.setPositions(segs);
        const edgeColor = style === 'technical' ? TECH_INK : style === 'realistic' ? darken(color) : color;
        g.add(new LineSegments2(eg, this.lineMat(edgeColor, style === 'technical' ? Math.max(width, 1.25) : width, { solidEdge: true })));
        if (style === 'technical') {
          // arêtes cachées : visibles seulement derrière les faces (profondeur plus grande), en tirets
          const hidden = new LineSegments2(eg, this.hiddenEdgeMat());
          hidden.computeLineDistances();
          hidden.renderOrder = 3;
          hidden.userData.sharedGeometry = true;
          g.add(hidden);
        }
      }
    }
    if (style === 'technical') {
      // contours apparents (silhouette des surfaces courbes)
      const hull = new THREE.Mesh(geo, this.outlineMat());
      hull.userData.outline = true;
      hull.userData.sharedGeometry = true;
      hull.raycast = () => undefined;
      g.add(hull);
    }
    return g;
  }

  // =========================================================================
  // Données de désignation (utilisées par l'interaction)
  // =========================================================================

  pickData(handle: string): { entity: Entity; polys: Vec3[][]; bbox: { min: Vec3; max: Vec3 } | null; mesh: THREE.Mesh | null; sub: UnderlaySub | null } | null {
    const r = this.recs.get(handle);
    if (!r || !r.visible) return null;
    return { entity: r.entity, polys: r.polys, bbox: r.bbox, mesh: r.mesh, sub: r.sub ?? null };
  }

  /** Maillages des solides visibles (lancer de rayon). */
  solidMeshes(): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const h of this.meshHandles) {
      const r = this.recs.get(h);
      if (r?.visible && r.mesh) out.push(r.mesh);
    }
    return out;
  }

  // =========================================================================
  // Aides visuelles
  // =========================================================================

  private clearGroup(g: THREE.Group): void {
    for (const c of [...g.children]) {
      g.remove(c);
      c.traverse((o) => {
        const geo = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        if (geo && !o.userData.sharedGeometry) geo.dispose();
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (m && o.userData.ownMaterial) m.dispose();
      });
    }
  }

  private overlayLines(group: THREE.Group, segs: number[], color: string, width: number, opacity = 1, solidEdge = false): void {
    if (!segs.length) return;
    const geo = new LineSegmentsGeometry();
    geo.setPositions(this.relative(segs));
    const l = new LineSegments2(geo, this.lineMat(color, width, { overlay: true, opacity, solidEdge }));
    l.position.copy(this.origin);
    l.renderOrder = group.renderOrder;
    group.add(l);
  }

  /** Sous-groupe des surbrillances de solides (découpé par l'analyse de coupe, comme les solides). */
  private solidPart(group: THREE.Group): THREE.Group {
    const g = new THREE.Group();
    g.userData.solid = true;
    g.renderOrder = group.renderOrder;
    group.add(g);
    return g;
  }

  private highlight(group: THREE.Group, handles: Iterable<string>, color: string, width: number, opacity: number): void {
    const segs: number[] = [];
    const solidSegs: number[] = [];
    let sg: THREE.Group | null = null;
    for (const h of handles) {
      const r = this.recs.get(h);
      if (!r || !r.visible) continue;
      if (r.entity.type === '3DSOLID') {
        solidEdges(r.entity.display, undefined, solidSegs);
        sg ??= this.solidPart(group);
        if (r.mesh) {
          const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.16, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, side: THREE.DoubleSide });
          const m = new THREE.Mesh(r.mesh.geometry, mat);
          m.userData.sharedGeometry = true;
          m.userData.ownMaterial = true;
          sg.add(m);
        }
      } else if (r.entity.type === 'HATCH') segmentsOf(r.polys, segs);
      else segmentsOf(r.polys, segs);
    }
    this.overlayLines(group, segs, color, width, opacity);
    if (sg) this.overlayLines(sg, solidSegs, color, width, opacity, true);
  }

  updateHighlights(): void {
    this.clearGroup(this.selectionGroup);
    this.highlight(this.selectionGroup, this.app.selection.list(), this.app.settings.appearance?.selectColor || SELECT_COLOR, 2.5, 0.9);
    this.updateSub();
    this.updateGrips();
    this.updateHover();
  }

  updateHover(): void {
    this.clearGroup(this.hoverGroup);
    const h = this.app.hover;
    if (h && !this.app.selection.has(h)) this.highlight(this.hoverGroup, [h], HOVER_COLOR, 2.5, 0.55);
    // survol d'un calque dans une liste : tous ses objets visibles (plafonné pour rester fluide)
    const L = this.app.hoverLayer;
    if (L) {
      const hs: string[] = [];
      for (const [hh, r] of this.recs) if (r.visible && r.entity.layer === L && hs.push(hh) >= 20000) break;
      if (hs.length) this.highlight(this.hoverGroup, hs, LAYER_HOVER_COLOR, 2, 0.8);
    }
    this.vp.requestRender();
  }

  private updateSub(): void {
    this.subParts(this.subGroup, this.app.subHighlight, SUB_COLOR, 0.45);
  }

  /** Arête ou face survolée pendant une désignation. */
  hoverSub(s: { handle: string; edges: number[]; faces: number[] } | null): void {
    this.subParts(this.hoverSubGroup, s, '#ffd166', 0.3);
    this.vp.requestRender();
  }

  private subParts(group: THREE.Group, s: { handle: string; edges: number[]; faces: number[] } | null, color: string, faceOpacity: number): void {
    this.clearGroup(group);
    const r = s && this.recs.get(s.handle);
    if (!s || !r || r.entity.type !== '3DSOLID') return;
    const d = r.entity.display;
    group = this.solidPart(group);
    this.overlayLines(group, solidEdges(d, new Set(s.edges)), color, 3.5, 1, true);
    if (s.faces.length) {
      const faces = new Set(s.faces);
      const idx: number[] = [];
      for (let t = 0; t < d.faceIds.length; t++) if (faces.has(d.faceIds[t]!)) idx.push(d.indices[3 * t]!, d.indices[3 * t + 1]!, d.indices[3 * t + 2]!);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
      geo.setIndex(idx);
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: faceOpacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide });
      const m = new THREE.Mesh(geo, mat);
      m.userData.ownMaterial = true;
      group.add(m);
    }
  }

  /** Poignées des objets sélectionnés quand aucune commande n'est active. */
  updateGrips(): void {
    this.clearGroup(this.gripGroup);
    this.grips = [];
    const sel = this.app.selection.list();
    if (!this.app.processor.isIdle || !sel.length || sel.length > 200) {
      this.vp.requestRender();
      return;
    }
    for (const h of sel) {
      const r = this.recs.get(h);
      if (!r || !r.visible || r.entity.type === '3DSOLID') continue;
      if (!this.app.doc.isPickable(r.entity)) continue;
      gripsOf(r.entity).forEach((g, index) => this.grips.push({ handle: h, index, point: g.point }));
    }
    if (this.grips.length) {
      const cold: number[] = [], hot: number[] = [];
      const O = this.origin;
      this.grips.forEach((g, i) => (i === this.hotGrip ? hot : cold).push(g.point.x - O.x, g.point.y - O.y, g.point.z - O.z));
      for (const [pts, color] of [
        [cold, '#2f81f7'],
        [hot, '#ff4d4f'],
      ] as const) {
        if (!pts.length) continue;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        const mat = new THREE.PointsMaterial({ color, size: 10, sizeAttenuation: false, map: this.gripSquare, transparent: true, depthTest: false, alphaTest: 0.2 });
        mat.toneMapped = false;
        const p = new THREE.Points(geo, mat);
        p.position.copy(O);
        p.userData.ownMaterial = true;
        p.renderOrder = 10;
        this.gripGroup.add(p);
      }
    }
    this.vp.requestRender();
  }

  setHotGrip(i: number): void {
    if (i === this.hotGrip) return;
    this.hotGrip = i;
    this.updateGrips();
  }

  /** Aperçu de la commande en cours (polylignes) et élastique depuis le point de base. */
  /**
   * Déplacement en direct (manipulateur 3D) : les solides désignés et la surbrillance de la
   * sélection suivent la matrice `m` sans reconstruire la géométrie ; null = position réelle.
   */
  setLiveTransform(handles: string[], m: THREE.Matrix4 | null): void {
    const apply = (o: THREE.Object3D) => {
      o.matrixAutoUpdate = !m;
      if (m) o.matrix.copy(m);
      else o.matrix.identity();
      o.matrixWorldNeedsUpdate = true;
    };
    for (const h of handles) {
      const r = this.recs.get(h);
      if (r?.obj && r.entity.type === '3DSOLID') apply(r.obj);
    }
    // la surbrillance ne suit que si toute la sélection fait partie des objets déplacés
    const sel = this.app.selection.list();
    const follow = !m || (sel.length > 0 && sel.every((h) => handles.includes(h)));
    if (follow) {
      apply(this.selectionGroup);
      apply(this.subGroup);
    }
    this.gripGroup.visible = !m;
    this.vp.requestRender();
  }

  setPreview(polys: Vec3[][], rubber: [Vec3, Vec3] | null, tracking: [Vec3, Vec3] | null = null): void {
    this.clearGroup(this.previewGroup);
    this.overlayLines(this.previewGroup, segmentsOf(polys), PREVIEW_COLOR, 1.5, 0.95);
    if (rubber) this.overlayLines(this.previewGroup, segmentsOf([rubber]), '#a8b3c2', 1, 0.8);
    if (tracking) this.overlayLines(this.previewGroup, segmentsOf([tracking]), '#3fb950', 1, 0.7);
    this.vp.requestRender();
  }

  // =========================================================================
  // Contraintes
  // =========================================================================

  private sprite(text: string, color: string, bg: string, px: number): { sprite: THREE.Sprite; aspect: number } {
    const S = 48;
    const ctx2 = document.createElement('canvas').getContext('2d')!;
    const font = `600 ${S * 0.62}px "Segoe UI", Arial, sans-serif`;
    ctx2.font = font;
    const w = Math.ceil(ctx2.measureText(text).width + S * 0.5);
    ctx2.canvas.width = Math.max(w, S);
    ctx2.canvas.height = S;
    ctx2.font = font;
    ctx2.fillStyle = bg;
    const r = 8;
    const W = ctx2.canvas.width;
    ctx2.beginPath();
    ctx2.roundRect(1, 1, W - 2, S - 2, r);
    ctx2.fill();
    ctx2.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx2.lineWidth = 2;
    ctx2.stroke();
    ctx2.fillStyle = color;
    ctx2.textAlign = 'center';
    ctx2.textBaseline = 'middle';
    ctx2.fillText(text, W / 2, S / 2 + 1);
    const tex = new THREE.CanvasTexture(ctx2.canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
    mat.toneMapped = false;
    const sprite = new THREE.Sprite(mat);
    sprite.userData.ownMaterial = true;
    sprite.renderOrder = 7;
    const aspect = W / S;
    this.screenSprites.push({ sprite, px, aspect });
    return { sprite, aspect };
  }

  updateConstraints(): void {
    for (const s of this.screenSprites) (s.sprite.material as THREE.SpriteMaterial).map?.dispose();
    this.screenSprites.length = 0;
    this.clearGroup(this.constraintGroup);
    this.constraintLabels = [];
    if (!this.app.settings.showConstraints) return this.vp.requestRender();
    const doc = this.app.doc;
    const perEntity = new Map<string, number>();
    const k = this.vp.worldUnitsPerPixel();
    const segs: number[] = [];
    for (const c of doc.constraints) {
      if (isDimensional(c)) {
        const d = constraintDisplay(this.app, c);
        if (!d) continue;
        segmentsOf(d.lines, segs);
        const { sprite } = this.sprite(`🔒 ${d.text}`, '#e6edf3', 'rgba(32,58,92,0.92)', 18);
        sprite.position.set(d.at.x, d.at.y, d.at.z);
        sprite.userData.constraintId = c.id;
        this.constraintGroup.add(sprite);
        this.constraintLabels.push({ id: c.id, point: d.at });
        continue;
      }
      // pictogrammes près de chaque objet référencé
      for (const ref of c.refs) {
        const e = doc.get(ref.handle);
        if (!e || !doc.isVisible(e)) continue;
        const anchor = glyphAnchor(e, ref.part);
        if (!anchor) continue;
        const n = perEntity.get(ref.handle + ref.part) ?? 0;
        perEntity.set(ref.handle + ref.part, n + 1);
        const { sprite } = this.sprite(CONSTRAINT_GLYPH[c.type], '#f0f6fc', 'rgba(60,66,76,0.9)', 16);
        // barre de contraintes sous l'objet (les cotes se placent en général au-dessus)
        const at = { x: anchor.x + 20 * n * k, y: anchor.y - 16 * k, z: anchor.z };
        sprite.position.set(at.x, at.y, at.z);
        sprite.userData.constraintId = c.id;
        this.constraintGroup.add(sprite);
        this.constraintLabels.push({ id: c.id, point: at });
      }
    }
    this.overlayLines(this.constraintGroup, segs, '#79b8ff', 1, 0.9);
    this.vp.requestRender();
  }
}

function glyphAnchor(e: Entity, part: string): Vec3 | null {
  if (part === 'line' || part.startsWith('seg:')) {
    const s = partSegment(e, part);
    if (s) return { x: (s[0].x + s[1].x) / 2, y: (s[0].y + s[1].y) / 2, z: s[0].z };
  }
  if (part === 'circle' && (e.type === 'CIRCLE' || e.type === 'ARC')) return { x: e.center.x + e.radius * 0.7071, y: e.center.y + e.radius * 0.7071, z: e.center.z };
  return partPosition(e, part);
}

/** Couleur de face des solides : un calque blanc donne un gris clair. */
function shadeColor(hex: string): string {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  if (hsl.l > 0.7) c.setHSL(hsl.h, hsl.s, 0.62 + (hsl.l - 0.7) * 0.2);
  return `#${c.getHexString()}`;
}

function darken(hex: string): string {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s * 0.6, Math.max(0.06, hsl.l * 0.22));
  return `#${c.getHexString()}`;
}

function makeGripTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(4, 4, 24, 24);
  g.strokeStyle = '#0b0f14';
  g.lineWidth = 3;
  g.strokeRect(4, 4, 24, 24);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Relief d'une photo importée à 100 % : écart creux → bosses pour une image d'un mètre de large. */
const PHOTO_RELIEF_MM = 15;

/** Texture de données raccordable et filtrée (relief, rugosité). */
function dataTexture(data: Uint8Array, width: number, height: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 16; // limité au maximum de la carte graphique
  t.needsUpdate = true;
  return t;
}

function setData(t: THREE.DataTexture, data: Uint8Array | Uint8ClampedArray, width: number, height: number): void {
  t.dispose(); // nouvelle taille : la place sur la carte graphique est refaite
  t.image = { data: data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.length), width, height };
  t.needsUpdate = true;
}

/** Pixels RGBA d'une image (adresse ou octets), réduite à `max` px de large au besoin. */
async function decodeRgba(src: string | Blob, max = 4096): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const blob = typeof src === 'string' ? await (await fetch(src)).blob() : src;
  const full = await createImageBitmap(blob);
  const k = Math.min(1, max / Math.max(full.width, full.height));
  const width = Math.max(1, Math.round(full.width * k)), height = Math.max(1, Math.round(full.height * k));
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(full, 0, 0, width, height);
  full.close();
  return { data: ctx.getImageData(0, 0, width, height).data, width, height };
}
