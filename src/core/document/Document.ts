/**
 * Base de données du dessin : entités indexées par handle, table des calques, contraintes
 * paramétriques, variables système et journal annuler/rétablir.
 *
 * Les entités sont immuables : chaque modification produit un nouvel objet. Un instantané
 * du journal ne copie donc que des références (les maillages et les formes B-rep, conservées
 * dans le worker du noyau, ne sont jamais dupliqués).
 */
import type { DynRef } from '../dynblocks';
import { sanitizeFrame, type NamedUcs, type UcsFrame } from '../ucs';
import type { PlotStyle } from '../plotStyles';
import { planDrawOrder, type DrawOrderMove } from '../drawOrder';
import type { Vec3 } from '../commands/types';
import type { Affine, DisplayMesh, KernelOp } from '../../kernel/protocol';
import type { Constraint, NewConstraint } from '../constraints/types';
import { isIsometry, multiply } from '../math/affine';
import type { HoleSpec } from '../geometry/holes';
import type { Linetype } from '../linetypes';
import type { TableRef } from '../tables';
import { assocPoint } from '../entities/geometry';
import { DEFAULT_RENDER_ENV, type FogSettings, type LightDef, type RenderEnvironment, type TextureDef, type TextureMapping } from '../render';
import type { SunSettings } from '../sun';
import type { BimInfo } from '../bim';
import type { CategoryDef, ComponentInfo, WaterInfo } from '../components';
import type { MepInfo } from '../mep/types';

export interface LayerDef {
  name: string;
  /** Couleur TrueColor (#RRGGBB). */
  color: string;
  /** Épaisseur de ligne en mm. */
  lineweight: number;
  /** Type de ligne (continu par défaut). */
  linetype?: Linetype;
  /** Calque non imprimé (visible à l'écran, absent du PDF et de l'impression). */
  noPlot?: boolean;
  visible: boolean;
  frozen: boolean;
  locked: boolean;
}

interface EntityBase {
  handle: string;
  layer: string;
  /** Couleur propre (sinon DuCalque). */
  color?: string;
  /** Masqué individuellement (œil du Navigateur, MASQUEROBJETS), indépendamment du calque. */
  hidden?: boolean;
  /** Objet verrouillé : visible, accrochable, mais ni sélectionnable ni modifiable. */
  locked?: boolean;
  /** Niveau d'ordre de tracé (0 par défaut ; plus grand = devant), voir core/drawOrder. */
  order?: number;
  /** Données du module métier (mur, pièce, tuyau, appareil…), voir core/mep. */
  mep?: MepInfo;
}

export type TextAlign = 'left' | 'center' | 'right';
export type TextVAlign = 'baseline' | 'bottom' | 'middle' | 'top';
export type HatchPattern = 'SOLID' | 'ANSI31' | 'ANSI37' | 'NET' | 'GRADIENT' | 'BOIS' | 'ISOLANT' | 'BETON' | 'BRIQUE' | 'SABLE' | 'ACIER';

export type Entity =
  /** `guide` : ligne de construction, très longue, ni imprimée ni exportée. */
  | (EntityBase & { type: 'LINE'; start: Vec3; end: Vec3; guide?: boolean })
  | (EntityBase & { type: 'CIRCLE'; center: Vec3; radius: number })
  /** Arc dans le sens trigonométrique de startAngle à endAngle (radians). */
  | (EntityBase & { type: 'ARC'; center: Vec3; radius: number; startAngle: number; endAngle: number })
  /**
   * Polyligne : `bulges[i]` = renflement du segment i → i+1 (tan(angle inclus / 4), > 0 = sens trigo).
   * Absent ou 0 = segment droit.
   */
  | (EntityBase & { type: 'POLYLINE'; points: Vec3[]; closed: boolean; bulges?: number[] })
  /** Ellipse : demi-grand axe vectoriel et rapport petit/grand axe. */
  | (EntityBase & { type: 'ELLIPSE'; center: Vec3; majorAxis: Vec3; ratio: number })
  /** Spline d'interpolation (passe par les points de lissage). */
  | (EntityBase & { type: 'SPLINE'; fitPoints: Vec3[]; closed: boolean })
  | (EntityBase & { type: 'POINT'; position: Vec3 })
  | (EntityBase & { type: 'HELIX'; center: Vec3; baseRadius: number; topRadius: number; height: number; turns: number; ccw: boolean })
  | (EntityBase & {
      type: 'HATCH';
      boundaries: Vec3[][];
      pattern: HatchPattern;
      scale: number;
      angle: number;
      /** Seconde couleur des dégradés. */
      color2?: string;
    })
  /**
   * Texte (une ou plusieurs lignes séparées par « \n ») : `position` est le
   * point d'accroche défini par `align` (gauche par défaut) et `valign` (ligne de base par défaut).
   */
  | (EntityBase & {
      type: 'TEXT';
      position: Vec3;
      height: number;
      text: string;
      rotation: number;
      align?: TextAlign;
      valign?: TextVAlign;
      /** Facteur de largeur des caractères, 1 par défaut. */
      widthFactor?: number;
      /** Facteur d'interligne (1 = 5/3 de la hauteur). */
      lineSpacing?: number;
      /** Texte multiligne : largeur du paragraphe, retour à la ligne automatique aux espaces. */
      boxWidth?: number;
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      /** Masque d'arrière-plan : le texte cache ce qui est derrière lui (couleur du fond). */
      mask?: boolean;
      /** Annotatif : hauteur = hauteur papier × échelle d'annotation (suit ECHELLEANNOT et l'échelle des fenêtres). */
      annotative?: boolean;
      /**
       * Définition d'attribut (dans un bloc) : le texte affiché est l'étiquette ; chaque copie du
       * bloc montre à sa place sa propre valeur (`attrs` de l'insertion).
       */
      attr?: AttrDef;
    })
  /**
   * Cote : alignée (p1–p2), linéaire (projection sur la direction `rotation`), rayon ou diamètre
   * (p1 = centre, p2 = point du cercle), angulaire (sommet `center`, côtés par p1 et p2), longueur
   * d'arc (centre `center`, arc de p1 à p2) ou ordonnée (p1 mesuré depuis l'origine `center`).
   * La ligne de cote / le texte passent par `offsetPoint`.
   */
  | (EntityBase & {
      type: 'DIMENSION';
      dimType?: 'aligned' | 'linear' | 'radius' | 'diameter' | 'angular' | 'arclength' | 'ordinate' | 'leader';
      p1: Vec3;
      p2: Vec3;
      offsetPoint: Vec3;
      /** Sommet (angulaire), centre de l'arc (longueur d'arc) ou origine (ordonnée). */
      center?: Vec3;
      /** Cote angulaire entre deux lignes (les côtés sont des droites : quatre secteurs possibles). */
      angLines?: boolean;
      /** Cote ordonnée : coordonnée mesurée (x par défaut). */
      ordAxis?: 'x' | 'y';
      /**
       * Repère (dimType « leader ») : flèche en p1, coude en p2, texte `textOverride` (plusieurs
       * lignes possibles) ou étiquette calculée sur l'objet `labelOf` (aire, longueur…).
       */
      label?: LabelKind;
      labelOf?: string;
      /** Repère en bulle (numéro de nomenclature entouré). */
      balloon?: boolean;
      /** Cote ou repère dans l'espace (3D) : géométrie dans le plan des points, texte face à l'écran. */
      dim3d?: boolean;
      /** Style de cote (STYLECOTE) ; absent = style courant « Standard ». */
      dimStyle?: string;
      /** Tolérance propre à la cote (remplace celle du style). */
      tol?: 'none' | 'symmetric' | 'deviation' | 'limits';
      tolPlus?: number;
      tolMinus?: number;
      /**
       * Cote associative : objets et points accrochés (extrémité, milieu, centre, sommet n°…).
       * La cote suit quand l'objet est modifié ; supprimée l'association si l'objet disparaît.
       */
      assoc?: DimAssoc[];
      rotation?: number;
      textOverride?: string;
      textHeight?: number;
      /** Taille d'affichage de la cote (texte, flèches) ; absente = celle du style. */
      dimScale?: number;
      /** Échelle de mesure de la cote (valeur affichée × facteur) ; absente = celle du style. */
      measureScale?: number;
      /** Annotative : taille d'affichage = échelle d'annotation (ECHELLEANNOT, échelle des fenêtres). */
      annotative?: boolean;
      /** Coupures (COUPURECOTE) : points où les traits de la cote s'interrompent, largeur `breakSize`. */
      breaks?: Vec3[];
      breakSize?: number;
    })
  /** `primitive` : primitive d'origine (cotes modifiables dans la palette Propriétés). */
  | (EntityBase & { type: '3DSOLID'; name: string; shapeId: string; display: DisplayMesh; primitive?: PrimitiveDef; history?: Feature[]; material?: string; texture?: TextureMapping; threadsReal?: boolean; bim?: BimInfo; biblio?: BiblioCopy; comp?: ComponentInfo; water?: WaterInfo })
  /**
   * Fond de plan (référence externe) : instance d'une définition `UnderlayDef` du document,
   * placée par point d'insertion, échelle, rotation (radians) et symétrie éventuelle ; `attrs` :
   * valeurs des attributs de cette copie (par étiquette).
   * `bounds` recopie l'emprise locale de la définition (cadre, désignation, zoom).
   */
  | (EntityBase & { type: 'UNDERLAY'; ref: string; position: Vec3; scale: number; rotation: number; mirrored?: boolean; bounds: Bounds; attrs?: Record<string, string>; dyn?: DynRef });

/** Définition d'attribut de bloc (ATTDEF). */
export interface AttrDef {
  /** Étiquette (nom de la colonne à l'extraction), en majuscules sans espace. */
  tag: string;
  /** Question posée à l'insertion. */
  prompt?: string;
  /** Valeur par défaut (ou valeur fixe si `constant`). */
  value?: string;
  /** Non affiché sur le dessin (reste extrait). */
  invisible?: boolean;
  /** Valeur fixe, la même pour toutes les copies (pas demandée à l'insertion). */
  constant?: boolean;
}

/** Opérations du noyau qui créent une primitive 3D paramétrique. */
export type PrimitiveOp = Extract<KernelOp, { op: 'box' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'pyramid' }>;

/**
 * Pièce 3D posée depuis une bibliothèque (copie indépendante, modifiable) : d'où elle vient et
 * comment elle a été placée. `copy` regroupe les solides d'une même pose ; `matrix` suit les
 * déplacements (remplacement à la même place) ; `counted` faux quand la pose est déjà comptée
 * par la copie de bloc 2D du même symbole.
 */
export interface BiblioCopy {
  lib: string;
  family: string;
  block: string;
  copy: string;
  matrix: Affine;
  counted?: boolean;
}

/**
 * Repère de pièce de bibliothèque après la transformation `m`. `fresh` : copie (COPIER, coller,
 * réseau) — chaque pose copiée reçoit un nouveau numéro, le même pour tous ses solides.
 */
export function placeBiblio(b: BiblioCopy | undefined, m: Affine, fresh?: Map<string, string>): BiblioCopy | undefined {
  if (!b) return undefined;
  let copy = b.copy;
  if (fresh) {
    copy = fresh.get(b.copy) ?? featureId();
    fresh.set(b.copy, copy);
  }
  return { ...b, matrix: multiply(m, b.matrix), copy };
}

/**
 * Historique d'une primitive : l'opération qui l'a créée et le placement rigide (déplacements,
 * rotations, symétries) appliqué depuis. Reconstruire = rejouer `op` puis `matrix`.
 */
export interface PrimitiveDef {
  op: PrimitiveOp;
  matrix?: Affine;
}

/** Primitive après la transformation `m` ; undefined si `m` change les dimensions (échelle). */
export function placePrimitive(p: PrimitiveDef | undefined, m: Affine): PrimitiveDef | undefined {
  if (!p || !isIsometry(m)) return undefined;
  return { op: p.op, matrix: p.matrix ? multiply(m, p.matrix) : m };
}

/** Opérations du noyau qui créent un corps à partir de rien (premier élément d'un historique). */
export type CreateOp = Extract<KernelOp, { op: 'box' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'pyramid' | 'extrude' | 'revolve' | 'sweep' | 'loft' | 'extrudeRegions' | 'sheetMetal' }>;
/** Opérations qui modifient la forme courante (`shapeId` remplacé à la reconstruction). */
export type ModifyOp = Extract<KernelOp, { op: 'fillet' | 'chamfer' | 'shell' | 'pressPull' | 'thicken' | 'faceEdit' }>;

/**
 * Étape de l'historique paramétrique d'un corps (une chronologie des opérations) : rejouer les
 * étapes dans l'ordre reconstruit le corps ; modifier une cote d'une étape reconstruit tout ce
 * qui suit. `exprs` : cotes liées à des expressions (paramètres utilisateur, ex. `ep*2`).
 * `off` : étape supprimée (ignorée à la reconstruction).
 */
export type Feature = (
  | { kind: 'create'; op: CreateOp }
  | { kind: 'modify'; op: ModifyOp }
  | { kind: 'transform'; matrix: Affine }
  | { kind: 'boolean'; bool: 'union' | 'subtract' | 'intersect'; tools: Feature[][] }
  | { kind: 'hole'; spec: HoleSpec; at: Vec3[]; normal: Vec3 }
  /**
   * Pièce de la bibliothèque (identifiant, valeurs, solide n° `index`, placement). Gardée pour
   * les filetages réels (`realThread`) : aperçu cosmétique au dessin, filet exact à l'export.
   */
  | { kind: 'part'; part: string; values: Record<string, number | string>; index: number; matrix: Affine; realThread?: boolean }
) & { id: string; name: string; off?: boolean; exprs?: Record<string, string> };

let featureSeq = 0;
export const featureId = (): string => `f${Date.now().toString(36)}${(featureSeq++).toString(36)}`;

/** Historique après une transformation : fusionnée avec une transformation finale existante. */
export function placeHistory(h: Feature[] | undefined, m: Affine): Feature[] | undefined {
  if (!h) return undefined;
  const last = h[h.length - 1];
  if (last?.kind === 'transform' && !last.off) return [...h.slice(0, -1), { ...last, matrix: multiply(m, last.matrix) }];
  return [...h, { kind: 'transform', matrix: m, id: featureId(), name: 'Déplacement' }];
}

/**
 * Liaison d'assemblage : les corps `parts` tournent (pivot) ou glissent
 * (glissière) autour / le long de l'axe `origin` + `axis`. `value` est la position courante
 * (degrés ou unités du dessin) déjà appliquée à la géométrie, bornée par `min` et `max`.
 */
export interface Joint {
  id: string;
  name: string;
  type: 'revolute' | 'slider';
  parts: string[];
  origin: Vec3;
  axis: Vec3;
  value: number;
  min: number;
  max: number;
}

/** Vue projetée d'une mise en plan (régénérée par MAJVUES quand le modèle change). */
export interface DrawingView {
  id: string;
  name: string;
  /** Solides projetés. */
  sources: string[];
  /** Direction vers l'observateur et axe horizontal de la vue. */
  dir: Vec3;
  xDir: Vec3;
  /** Point du dessin où tombe l'origine du modèle projetée. */
  at: Vec3;
  hidden: boolean;
  smooth: boolean;
  axes: boolean;
  /** Entités générées (arêtes, axes, titre). */
  handles: string[];
  /**
   * Vue en coupe : plan de coupe (point et normale vers la matière gardée), lettre, vue d'où la
   * coupe est tracée et entités du trait de coupe sur cette vue.
   */
  section?: { origin: Vec3; normal: Vec3; label: string; parent: string; marks: string[] };
  /** Vue de détail : agrandissement d'un cercle (centre et rayon dans le dessin) d'une autre vue. */
  detail?: { parent: string; center: Vec3; radius: number; scale: number; label: string; marks: string[] };
}

/**
 * Formats de papier : série A (A5 à A0), formats allongés normalisés (A0×2, A1×3…) et
 * longueurs de rouleau 1200 mm (traceur grand format), donnés en paysage (largeur × hauteur).
 */
export type PaperFormat =
  | 'A5' | 'A4' | 'A3' | 'A2' | 'A1' | 'A0'
  | 'A4x3' | 'A4x4' | 'A3x3' | 'A3x4' | 'A2x3' | 'A2x4' | 'A2x5' | 'A1x3' | 'A1x4' | 'A0x2' | 'A0x3'
  | 'R1200x1500' | 'R1200x2000' | 'R1200x2500' | 'R1200x3000' | 'R1200x4000' | 'R1200x5000';

/** Feuille de mise en plan : vues vraie grandeur, cadre et cartouche agrandis de 1/échelle. */
export interface DrawingSheet {
  id: string;
  name: string;
  /** Format papier, ou null (vues seules, sans cadre). */
  format: PaperFormat | null;
  landscape: boolean;
  /** Unités du dessin par mm papier (2 pour une échelle 1:2). */
  k: number;
  /** Coin inférieur gauche du cadre. */
  origin: Vec3;
  title: string;
  frame: string[];
  views: DrawingView[];
  /** Nomenclature : coin haut gauche du tableau et ses entités (régénérée avec MAJVUES). */
  bom?: { at: Vec3; handles: string[] };
}

/**
 * Fenêtre d'une présentation (mise en page d'impression) : rectangle sur la feuille montrant le
 * dessin à une échelle donnée, en plan (dessus : objets 2D et solides) ou en vue 3D projetée.
 */
export interface LayoutViewport {
  id: string;
  /** Rectangle sur la feuille, en mm (origine en bas à gauche). */
  x: number;
  y: number;
  w: number;
  h: number;
  /**
   * 'plan' : vue de dessus du dessin ; sinon vue projetée (front, top, left, right, back, bottom,
   * iso) ; 'custom' : direction quelconque (vue de l'écran), donnée par `dir` et `xDir`.
   */
  view: 'plan' | 'front' | 'top' | 'left' | 'right' | 'bottom' | 'back' | 'iso' | 'custom';
  /** Vue 'custom' : direction vers l'observateur et axe horizontal de la vue (unitaires). */
  dir?: Vec3;
  xDir?: Vec3;
  /** Échelle : unités du dessin par mm de papier. */
  k: number;
  /** Point du dessin (repère de la vue) au centre de la fenêtre. */
  cx: number;
  cy: number;
  /** Lignes cachées en tirets (vues 3D). */
  hidden?: boolean;
  /** Solides 3D montrés dans un plan (vus de dessus). */
  solids?: boolean;
  /** Titre affiché sous la fenêtre (null = aucun). */
  title?: string | null;
  /** Cadre de la fenêtre imprimé. */
  border?: boolean;
  /** Calques gelés dans cette fenêtre seulement. */
  layersOff?: string[];
}

/** Présentation : feuille à imprimer (format, cadre, cartouche) portant une ou plusieurs vues du dessin. */
/** Image posée sur la feuille d'une présentation (logo du cartouche…) : PNG ou JPEG, en mm papier (x, y = coin bas gauche). */
export interface SheetImage {
  id: string;
  /** Image en URL de données (PNG ou JPEG, réduite à l'import). */
  src: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PrintLayout {
  id: string;
  name: string;
  format: PaperFormat;
  landscape: boolean;
  /** Cadre et cartouche. */
  frame: boolean;
  title: string;
  project?: string;
  author?: string;
  date?: string;
  sheetNo?: string;
  /** Cartouche : bloc du dessin (id) placé par son point de base au coin bas droit du cadre ; absent = cartouche standard. */
  titleBlock?: string;
  /** Valeurs propres à cette feuille des attributs du cartouche (par étiquette). */
  fields?: Record<string, string>;
  /** Style de tracé (STYLESTRACE) ; absent = noir et blanc ou couleurs selon `mono`. */
  plotStyle?: string;
  /** Noir et blanc (sinon couleurs des calques). */
  mono: boolean;
  viewports: LayoutViewport[];
  /** Mise en page d'impression (papier, échelle, zone…) ; absente = feuille à 100 % sur son format. */
  setup?: PageSetup;
  /** Objets dessinés sur la feuille (lignes, polylignes, cercles, textes), en mm papier ; voir app/sheetObjects. */
  sheet?: Entity[];
  /** Cartouche converti en objets de la feuille (modifiable) : le cartouche d'origine n'est plus tracé. */
  titleOnSheet?: boolean;
  /** Images posées sur la feuille (logo du cartouche…), sous le cadre et les objets de la feuille. */
  images?: SheetImage[];
  /** Indices de révision (du plus ancien au plus récent), tracés en tableau au-dessus du cartouche. */
  revisions?: Revision[];
}

/** Indice de révision d'une feuille : indice (A, B…), date, objet de la modification, auteur. */
export interface Revision {
  index: string;
  date: string;
  description: string;
  author?: string;
}

/**
 * Mise en page d'impression (Gestionnaire de mise en page) : comment une présentation sort sur
 * l'imprimante ou en PDF. Elle est propre à chaque présentation et peut être enregistrée sous un
 * nom dans le dessin pour être appliquée à d'autres.
 */
export interface PageSetup {
  /** Nom de la mise en page nommée appliquée (indicatif ; les réglages sont copiés). */
  name?: string;
  /** Sortie par défaut : fichier PDF ou imprimante du système. */
  device: 'pdf' | 'printer';
  /** Papier : 'sheet' = format de la feuille de la présentation. */
  paper: PaperFormat | 'sheet';
  /** Orientation du papier ('sheet' = celle de la feuille). */
  orientation: 'sheet' | 'portrait' | 'landscape';
  /** Unités d'affichage des dimensions du papier. */
  units: 'mm' | 'in';
  /** Zone imprimée : toute la feuille, ou l'étendue de ce qu'elle contient. */
  area: 'layout' | 'extents';
  /** Ajuster la zone au papier (sinon `scale`). */
  fit: boolean;
  /** Échelle d'impression : mm sur le papier pour 1 mm de la feuille (1 = 100 %). */
  scale: number;
  /** Centrer la zone sur le papier (sinon coin bas gauche, décalage `offsetX`/`offsetY`). */
  center: boolean;
  offsetX?: number;
  offsetY?: number;
  /** Imprimer les épaisseurs de ligne (sinon traits fins de 0,18 mm). */
  lineweights: boolean;
  /** Épaisseurs proportionnelles à l'échelle d'impression (réduites avec la feuille). */
  scaleLineweights?: boolean;
}

export const DEFAULT_PAGE_SETUP: PageSetup = {
  device: 'pdf',
  paper: 'sheet',
  orientation: 'sheet',
  units: 'mm',
  area: 'layout',
  fit: false,
  scale: 1,
  center: true,
  lineweights: true,
};

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

/** « block » : bloc / composant du dessin (BLOC), copies liées par INSERER. */
export type UnderlayKind = 'dwg' | 'dxf' | 'pdf' | 'image' | 'block' | 'plan';

/**
 * Définition d'un fond de plan : contenu d'un DWG/DXF (entités dans leurs propres coordonnées,
 * non modifiables) ou image (PNG/JPEG, PDF rasterisé). Partagée par toutes ses instances.
 */
export interface UnderlayDef {
  id: string;
  /** Nom affiché (unique dans le dessin). */
  name: string;
  kind: UnderlayKind;
  fileName: string;
  /** Chemin complet du fichier source (version bureau) : rechargement sans redemander. */
  path?: string;
  /** Chargé (affiché) ou déchargé. */
  loaded: boolean;
  /** Estompage 0 à 90 %. */
  fade: number;
  /** Affichage en gris. */
  monochrome: boolean;
  /** Images / PDF : clair et foncé inversés pour rester lisibles sur le fond sombre. */
  adjustColors?: boolean;
  entities?: NewEntity[];
  /** Calques du fond, avec leur visibilité propre. */
  layers?: { name: string; color: string; visible: boolean }[];
  /** Image : octets PNG/JPEG et taille en pixels ; un pixel vaut `pixelSize` unités. */
  image?: { data: Uint8Array; mime: string; pxWidth: number; pxHeight: number; pixelSize: number };
  /** PDF : numéro de page. */
  page?: number;
  bounds: Bounds;
  /** Unités du fichier source ($INSUNITS : 1 pouce, 4 mm, 5 cm, 6 m…). */
  units?: number;
  /** Date de chargement (ms). */
  loadedAt: number;
  /** Bloc dynamique : définition générée pour une famille (voir core/dynblocks), masquée des listes de blocs. */
  dyn?: string;
  /**
   * Fond de plan lié à un autre plan du même projet partagé (kind `plan`) : identifiant du plan et
   * date de sa version chargée ; PROJETMAJFDP recharge les liens plus anciens que le plan.
   */
  projectPlan?: { id: string; mtime: number };
}

export type EntityType = Entity['type'];

const isLinked = (e: Entity) => e.type === 'DIMENSION' && (!!e.assoc?.length || !!e.labelOf);

/** Lien d'un point de cote vers un objet : `field` de la cote, `ref` = point repéré de l'objet. */
export interface DimAssoc {
  field: 'p1' | 'p2' | 'center';
  handle: string;
  /** 'start', 'end', 'mid', 'center', 'v3' (sommet 3 d'une polyligne), 'q0'..'q3' (quadrants). */
  ref: string;
}

/** Style de cote nommé (STYLECOTE). */
/** Contenu d'une étiquette : automatique (aire si fermé, sinon longueur…), ou valeur imposée. */
export type LabelKind = 'auto' | 'area' | 'length' | 'name' | 'coords' | 'volume' | 'radius' | 'item';

export interface DimStyleDef {
  name: string;
  arrow?: 'closed' | 'open' | 'oblique' | 'dot' | 'none';
  arrowSize?: number;
  /** Taille d'affichage des cotes du style (texte et flèches), 1 = normale. */
  scale?: number;
  /**
   * Échelle de mesure : la valeur affichée = longueur dessinée × ce facteur (plan dessiné à
   * l'échelle 1:50 → 50). 1 par défaut.
   */
  measureScale?: number;
  decimals?: number;
  sep?: '.' | ',';
  prefix?: string;
  suffix?: string;
  tol?: 'none' | 'symmetric' | 'deviation' | 'limits';
  tolPlus?: number;
  tolMinus?: number;
}

/** Vue nommée : position de caméra (comme `ViewState` de l'application) et style visuel. */
export interface NamedView {
  name: string;
  view: {
    projection: 'perspective' | 'orthographic';
    position: Vec3;
    target: Vec3;
    up: Vec3;
    halfHeight: number;
  };
  /** Style visuel enregistré avec la vue (réaliste, technique…). */
  style?: string;
  workspace?: '2d' | '3d';
  /** Scène : calques visibles (les autres masqués au rappel) et plan de coupe actif (null = aucun). */
  layersOn?: string[];
  section?: string | null;
  /** Scène : soleil (lieu, date, heure) et brouillard enregistrés avec la vue (Xylform CAD ≥ 1.27). */
  sun?: SunSettings;
  fog?: FogSettings;
}

/** Plan de coupe enregistré (PLANCOUPE) : la matière du côté de `normal` reste visible. */
export interface SectionPlaneDef {
  id: string;
  name: string;
  origin: Vec3;
  normal: Vec3;
}

/** Entité avant insertion (handle et calque attribués par le document). */
export type NewEntity = Entity extends infer E ? (E extends Entity ? Omit<E, 'handle' | 'layer'> & { layer?: string } : never) : never;

/** Groupe nommé (GROUPE) : un clic sur un membre sélectionne tout le groupe (s'il est sélectionnable). */
export interface NamedGroup {
  name: string;
  description?: string;
  handles: string[];
  /** Faux : les membres se sélectionnent un par un (le groupe reste enregistré). */
  selectable: boolean;
  /** Tableau (TABLEAU) : données et coin haut gauche, pour le redessiner après modification. */
  table?: TableRef;
}

interface Snapshot {
  entities: Entity[];
  groups: NamedGroup[];
  constraints: Constraint[];
  joints: Joint[];
  sheets: DrawingSheet[];
  layouts: PrintLayout[];
  pageSetups: PageSetup[];
  underlays: Record<string, UnderlayDef>;
  parameters: Record<string, string>;
  props: Record<string, string>;
  categories: CategoryDef[];
  lights: LightDef[];
  textures: Record<string, TextureDef>;
  renderEnv: RenderEnvironment;
  label: string;
}

export interface DocumentChange {
  /** Handles ajoutés ou modifiés pendant la dernière transaction. */
  touched: Set<string>;
  removed: Set<string>;
}

export class DrawingDocument {
  private entities = new Map<string, Entity>();
  private nextHandle = 0x100;
  private readonly undoStack: Snapshot[] = [];
  private readonly redoStack: Snapshot[] = [];
  private readonly listeners = new Set<(c: DocumentChange) => void>();
  private openTx: string | null = null;
  /** Groupe d'annulation ouvert (toute une commande interactive = une seule étape). */
  private group: { label: string; pushed: boolean } | null = null;
  private pendingChange: DocumentChange = { touched: new Set(), removed: new Set() };
  /** Version incrémentée à chaque changement (pour React). */
  version = 0;
  /** Le document a des modifications non enregistrées. */
  dirty = false;
  /**
   * Plan en lecture seule (plan d'un projet partagé ouvert par quelqu'un d'autre) : texte de la
   * raison ; toute modification est refusée avec ce message. Afficher, zoomer, masquer un calque
   * restent possibles.
   */
  readOnly: string | null = null;
  fileName = 'Dessin1.xcad';

  constraints: Constraint[] = [];
  private nextConstraint = 1;

  layers: LayerDef[] = defaultLayers();
  currentLayer = '0';
  /** États de calque nommés (Gestionnaire des états de calque). */
  layerStates: Record<string, LayerDef[]> = {};
  /** Paramètres utilisateur (Gestionnaire de paramètres), utilisables dans les cotes pilotées. */
  parameters: Record<string, string> = {};
  /** Définitions des fonds de plan (références externes), par identifiant. */
  underlays: Record<string, UnderlayDef> = {};
  /** Liaisons d'assemblage (pivots, glissières). */
  joints: Joint[] = [];
  private nextJoint = 1;
  /** Feuilles de mise en plan. */
  sheets: DrawingSheet[] = [];
  /** Présentations (mises en page d'impression). */
  layouts: PrintLayout[] = [];
  /** Mises en page nommées (Gestionnaire de mise en page), réutilisables d'une présentation à l'autre. */
  pageSetups: PageSetup[] = [];
  /** Propriétés du dessin (PROPSDESSIN) : valeurs des champs %<TITRE>%, %<AUTEUR>%… */
  props: Record<string, string> = {};
  /** Catégories personnalisées des composants techniques (CATEGORIES). */
  categories: CategoryDef[] = [];
  /** Groupes nommés (GROUPE). */
  groups: NamedGroup[] = [];
  /** Sélection par groupe active (Ctrl+Maj+A bascule). */
  groupSelect = true;
  /** Vues nommées (VUESNOMMEES) : cadrage, projection et style visuel (scènes). */
  namedViews: NamedView[] = [];
  /** SCU nommés (SCU › Enregistrer) et SCU courant (null = SCU général), enregistrés avec le dessin. */
  namedUcs: NamedUcs[] = [];
  /** Styles de tracé propres au dessin (STYLESTRACE), par nom. */
  plotStyles: Record<string, PlotStyle> = {};
  ucs: UcsFrame | null = null;
  /** Plans de coupe enregistrés et plan actif (affiché dans la vue). */
  sectionPlanes: SectionPlaneDef[] = [];
  activeSection: string | null = null;
  /** Styles de cote nommés et style courant (les nouvelles cotes le prennent). */
  dimStyles: Record<string, DimStyleDef> = { Standard: { name: 'Standard' } };
  currentDimStyle = 'Standard';
  /** Rendu réaliste : sources de lumière, images de texture, ambiance. */
  lights: LightDef[] = [];
  textures: Record<string, TextureDef> = {};
  renderEnv: RenderEnvironment = { ...DEFAULT_RENDER_ENV };

  readonly sysvars = {
    CIRCLERAD: 0,
    FILLETRAD: 0,
    CHAMFERA: 0,
    OFFSETDIST: 10,
    HPNAME: 'ANSI31' as HatchPattern,
    HPSCALE: 1,
    /** Angle des hachures (degrés). */
    HPANG: 0,
    /** Seconde couleur des dégradés. */
    HPCOLOR2: '#1d3557',
    /** Distances de chanfrein et rayon des congés 3D. */
    CHAMFERB: 0,
    FILLETRAD3D: 1,
    DIMTXT: 2.5,
    DIMASZ: 2.5,
    /** Décimales affichées des cotes. */
    DIMDEC: 2,
    /** Écart entre cotes empilées (COTLIGNEBASE) ; 0 = 2,2 × hauteur du texte. */
    DIMDLI: 0,
    /** Origine des cotes ordonnées (COTORD › Origine). */
    ORDBASEX: 0,
    ORDBASEY: 0,
    TEXTSIZE: 2.5,
    /** Unités d'insertion : 4 = millimètres. */
    INSUNITS: 4,
    POLYSIDES: 6,
    /** Échelle des types de ligne (longueur des tirets). */
    LTSCALE: 1,
    /** Échelle d'annotation (unités du dessin par mm papier, 50 = 1:50 en mm) des objets annotatifs. */
    ANNOSCALE: 1,
    /** 1 : les nouveaux textes et cotes sont annotatifs (hauteur saisie = hauteur papier). */
    ANNOAUTO: 0,
  };

  subscribe(fn: (c: DocumentChange) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    this.version++;
    if (!this.readOnly) this.dirty = true;
    const change = this.pendingChange;
    this.pendingChange = { touched: new Set(), removed: new Set() };
    for (const fn of this.listeners) fn(change);
  }

  // --- Transactions ----------------------------------------------------------

  /** Regroupe plusieurs modifications en une seule étape d'annulation. */
  transaction<T>(label: string, fn: () => T): T {
    if (this.openTx) return fn();
    this.touch(label);
    this.openTx = label;
    try {
      return fn();
    } finally {
      this.openTx = null;
      this.emit();
    }
  }

  private snapshot(label: string): Snapshot {
    return { entities: [...this.entities.values()], groups: this.groups, constraints: [...this.constraints], joints: this.joints, sheets: this.sheets, layouts: this.layouts, pageSetups: this.pageSetups, underlays: this.underlays, parameters: this.parameters, props: this.props, categories: this.categories, lights: this.lights, textures: this.textures, renderEnv: this.renderEnv, label };
  }

  private pushUndo(label: string): void {
    this.undoStack.push(this.snapshot(label));
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  private touch(label: string): void {
    if (this.readOnly) throw new ReadOnlyError(this.readOnly);
    if (this.openTx) return;
    if (this.group) {
      if (!this.group.pushed) this.pushUndo(this.group.label), (this.group.pushed = true);
      return;
    }
    this.pushUndo(label);
  }

  /** Ouvre un groupe d'annulation : les modifications suivantes forment une seule étape. */
  beginGroup(label: string): void {
    if (!this.group) this.group = { label, pushed: false };
  }

  endGroup(): void {
    this.group = null;
  }

  private restore(s: Snapshot): void {
    const before = new Set(this.entities.keys());
    this.entities = new Map(s.entities.map((e) => [e.handle, e]));
    this.constraints = [...s.constraints];
    this.joints = s.joints;
    this.sheets = s.sheets;
    this.layouts = s.layouts;
    this.pageSetups = s.pageSetups;
    this.underlays = s.underlays;
    if (s.lights !== this.lights || s.textures !== this.textures || s.renderEnv !== this.renderEnv) this.renderVersion++;
    this.lights = s.lights;
    this.textures = s.textures;
    this.renderEnv = s.renderEnv;
    if (s.parameters !== this.parameters) this.paramsVersion++;
    this.parameters = s.parameters;
    this.props = s.props;
    this.categories = s.categories;
    this.groups = s.groups;
    for (const h of before) if (!this.entities.has(h)) this.pendingChange.removed.add(h);
    for (const h of this.entities.keys()) this.pendingChange.touched.add(h);
  }

  /**
   * Après un redémarrage du noyau 3D (calcul interrompu) : nouvelles formes des solides, hors
   * annulation. Les états d'annulation désignent des formes perdues : ils sont oubliés.
   */
  rebindShapes(map: Map<string, string>): void {
    for (const [h, e] of this.entities) {
      if (e.type !== '3DSOLID') continue;
      const id = map.get(e.shapeId);
      if (!id) continue;
      this.entities.set(h, { ...e, shapeId: id });
      this.pendingChange.touched.add(h);
    }
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.emit();
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  /** Libellé de l'étape que ferait Annuler (null si rien). */
  get undoLabel(): string | null {
    return this.undoStack[this.undoStack.length - 1]?.label ?? null;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): string | null {
    this.group = null;
    const s = this.undoStack.pop();
    if (!s) return null;
    this.redoStack.push(this.snapshot(s.label));
    this.restore(s);
    this.emit();
    return s.label;
  }

  redo(): string | null {
    this.group = null;
    const s = this.redoStack.pop();
    if (!s) return null;
    this.undoStack.push(this.snapshot(s.label));
    this.restore(s);
    this.emit();
    return s.label;
  }

  // --- Entités ---------------------------------------------------------------

  addEntity(e: NewEntity): string {
    this.touch(`Ajout ${e.type}`);
    const handle = (this.nextHandle++).toString(16).toUpperCase();
    const entity = { ...e, layer: e.layer ?? this.currentLayer, handle } as Entity;
    this.entities.set(handle, entity);
    if (isLinked(entity)) this.linked = true;
    this.pendingChange.touched.add(handle);
    if (!this.openTx) this.emit();
    return handle;
  }

  removeEntity(handle: string): void {
    if (!this.entities.has(handle)) return;
    this.touch('Effacer');
    this.unlink(handle, this.labelTextOf);
    this.entities.delete(handle);
    this.pendingChange.removed.add(handle);
    // les contraintes qui portaient sur l'entité disparaissent avec elle
    this.constraints = this.constraints.filter((c) => !c.refs.some((r) => r.handle === handle));
    if (this.joints.some((j) => j.parts.includes(handle)))
      this.joints = this.joints.map((j) => ({ ...j, parts: j.parts.filter((p) => p !== handle) })).filter((j) => j.parts.length);
    if (!this.openTx) this.emit();
  }

  replaceEntity(handle: string, patch: Partial<NewEntity>): void {
    const e = this.entities.get(handle);
    if (!e) return;
    this.touch('Modifier');
    const next = { ...e, ...patch, handle } as Entity;
    // forme remplacée par une autre opération (congé, coque, appuyer/tirer…) : ce n'est plus la primitive
    if (next.type === '3DSOLID' && 'shapeId' in patch && !('primitive' in patch)) delete next.primitive;
    // idem pour l'historique : une opération qui ne l'enregistre pas le rompt (corps « figé »)
    if (next.type === '3DSOLID' && 'shapeId' in patch && !('history' in patch)) delete next.history;
    if (next.type === '3DSOLID' && 'history' in patch && !patch.history) delete next.history;
    if (next.type === '3DSOLID' && 'primitive' in patch && !patch.primitive) delete next.primitive;
    // « filetages exacts » : vrai seulement pour la forme qui a été construite ainsi
    if (next.type === '3DSOLID' && (('shapeId' in patch && !('threadsReal' in patch)) || ('threadsReal' in patch && !patch.threadsReal))) delete next.threadsReal;
    this.entities.set(handle, next);
    this.pendingChange.touched.add(handle);
    if (isLinked(next)) this.linked = true;
    this.followLinks(handle);
    if (!this.openTx) this.emit();
  }

  /**
   * Cotes associatives et étiquettes : quand l'objet `handle` change, les cotes accrochées à ses
   * points suivent (la ligne de cote se déplace avec l'objet s'il est simplement déplacé) et les
   * étiquettes sont recalculées.
   */
  private followLinks(handle: string, depth = 0): void {
    const target = this.entities.get(handle);
    if (!target || !this.linked || depth > 2) return;
    for (const d of this.entities.values()) {
      if (d.type !== 'DIMENSION' || d.handle === handle) continue;
      if (d.labelOf === handle) this.pendingChange.touched.add(d.handle);
      const links = d.assoc?.filter((a) => a.handle === handle);
      if (!links?.length) continue;
      const patch: Partial<Record<'p1' | 'p2' | 'center' | 'offsetPoint', Vec3>> = {};
      const deltas: Vec3[] = [];
      for (const a of links) {
        const p = assocPoint(target, a.ref);
        const old = d[a.field];
        if (!p || !old) continue;
        deltas.push({ x: p.x - old.x, y: p.y - old.y, z: p.z - old.z });
        patch[a.field] = p;
      }
      if (!deltas.length) continue;
      // tous les points accrochés bougent du même vecteur (et ce sont tous les points de la cote) : translation
      const all = (d.assoc ?? []).length === links.length;
      const t = deltas[0]!;
      if (all && deltas.every((v) => Math.abs(v.x - t.x) + Math.abs(v.y - t.y) + Math.abs(v.z - t.z) < 1e-9)) {
        patch.offsetPoint = { x: d.offsetPoint.x + t.x, y: d.offsetPoint.y + t.y, z: d.offsetPoint.z + t.z };
        if (d.center && !links.some((a) => a.field === 'center')) patch.center = { x: d.center.x + t.x, y: d.center.y + t.y, z: d.center.z + t.z };
      }
      if (deltas.every((v) => Math.abs(v.x) + Math.abs(v.y) + Math.abs(v.z) < 1e-12)) continue;
      this.entities.set(d.handle, { ...d, ...patch } as Entity);
      this.pendingChange.touched.add(d.handle);
    }
  }

  /** L'objet disparaît : ses cotes ne lui sont plus associées, ses étiquettes gardent leur dernier texte. */
  private unlink(handle: string, lastText: (d: Entity) => string | undefined): void {
    if (!this.linked) return;
    for (const d of [...this.entities.values()]) {
      if (d.type !== 'DIMENSION') continue;
      if (d.labelOf === handle) {
        const text = lastText(d);
        this.entities.set(d.handle, { ...d, labelOf: undefined, label: undefined, textOverride: text ?? d.textOverride } as Entity);
        this.pendingChange.touched.add(d.handle);
      }
      if (d.assoc?.some((a) => a.handle === handle)) {
        const assoc = d.assoc.filter((a) => a.handle !== handle);
        this.entities.set(d.handle, { ...(this.entities.get(d.handle) as Entity), assoc: assoc.length ? assoc : undefined } as Entity);
        this.pendingChange.touched.add(d.handle);
      }
    }
  }

  /** Au moins une cote associative ou une étiquette (sinon pas de recherche de dépendances). */
  private linked = false;

  /** Texte d'étiquette conservé quand son objet est effacé (fourni par l'application). */
  labelTextOf: (d: Entity) => string | undefined = () => undefined;

  /**
   * Écriture du solveur de contraintes : rattachée à la dernière étape d'annulation
   * (le résultat de la résolution fait partie de la modification de l'utilisateur).
   */
  patchFromSolver(patches: Map<string, Partial<NewEntity>>): void {
    if (!patches.size) return;
    const touched = new Set<string>();
    for (const [handle, patch] of patches) {
      const e = this.entities.get(handle);
      if (e) this.entities.set(handle, { ...e, ...patch, handle } as Entity), touched.add(handle);
    }
    // cotes associatives des objets déplacés par le solveur
    const before = this.pendingChange;
    this.pendingChange = { touched, removed: new Set() };
    for (const h of patches.keys()) this.followLinks(h);
    this.pendingChange = before;
    this.version++;
    for (const fn of this.listeners) fn({ touched, removed: new Set() });
  }

  get(handle: string): Entity | undefined {
    return this.entities.get(handle);
  }

  all(): Entity[] {
    return [...this.entities.values()];
  }

  /**
   * Ordre de tracé : Premier plan / Arrière-plan (devant ou derrière tous les autres), Avancer /
   * Reculer (juste devant / derrière l'objet qui chevauche). Enregistré dans le fichier (niveau
   * `order` et rang dans le document). Renvoie false si rien n'a changé.
   */
  reorder(handles: string[], where: DrawOrderMove): boolean {
    const plan = planDrawOrder([...this.entities.values()], handles.filter((h) => this.entities.has(h)), where);
    if (!plan) return false;
    this.touch('Ordre de tracé');
    const list = plan.list.map((e) => {
      const l = plan.levels.get(e.handle);
      if (l === undefined || l === (e.order ?? 0)) return e;
      const { order: _o, ...rest } = e;
      return (l === 0 ? rest : { ...rest, order: l }) as Entity;
    });
    this.entities = new Map(list.map((e) => [e.handle, e]));
    for (const h of plan.levels.keys()) this.pendingChange.touched.add(h);
    if (!this.openTx) this.emit();
    return true;
  }

  get size(): number {
    return this.entities.size;
  }

  // --- Contraintes -------------------------------------------------------------

  addConstraint(c: NewConstraint): Constraint {
    this.touch(`Contrainte ${c.type}`);
    const full = { ...c, id: `C${this.nextConstraint++}` } as Constraint;
    this.constraints = [...this.constraints, full];
    if (!this.openTx) this.emit();
    return full;
  }

  updateConstraint(id: string, patch: Partial<Constraint>): void {
    this.touch('Modifier la cote');
    this.constraints = this.constraints.map((c) => (c.id === id ? ({ ...c, ...patch } as Constraint) : c));
    if (!this.openTx) this.emit();
  }

  removeConstraint(id: string): void {
    this.touch('Supprimer la contrainte');
    this.constraints = this.constraints.filter((c) => c.id !== id);
    if (!this.openTx) this.emit();
  }

  // --- Liaisons d'assemblage ------------------------------------------------------

  joint(id: string): Joint | undefined {
    return this.joints.find((j) => j.id === id);
  }

  addJoint(j: Omit<Joint, 'id'>): Joint {
    this.touch('Liaison');
    const full = { ...j, id: `J${this.nextJoint++}` };
    this.joints = [...this.joints, full];
    if (!this.openTx) this.emit();
    return full;
  }

  updateJoint(id: string, patch: Partial<Omit<Joint, 'id'>>): void {
    this.touch('Modifier la liaison');
    this.joints = this.joints.map((j) => (j.id === id ? { ...j, ...patch } : j));
    if (!this.openTx) this.emit();
  }

  removeJoint(id: string): void {
    this.touch('Supprimer la liaison');
    this.joints = this.joints.filter((j) => j.id !== id);
    if (!this.openTx) this.emit();
  }

  // --- Mises en plan ---------------------------------------------------------------

  sheet(id: string): DrawingSheet | undefined {
    return this.sheets.find((s) => s.id === id);
  }

  /** Ajoute ou remplace une feuille (dans la transaction en cours). */
  putSheet(sheet: DrawingSheet): void {
    this.touch('Mise en plan');
    const i = this.sheets.findIndex((s) => s.id === sheet.id);
    this.sheets = i < 0 ? [...this.sheets, sheet] : this.sheets.map((s, k) => (k === i ? sheet : s));
    if (!this.openTx) this.emit();
  }

  removeSheet(id: string): void {
    this.touch('Supprimer la mise en plan');
    this.sheets = this.sheets.filter((s) => s.id !== id);
    if (!this.openTx) this.emit();
  }

  /** Identifiant libre de feuille (F1, F2…). */
  nextSheetId(): string {
    let i = 1;
    while (this.sheets.some((s) => s.id === `F${i}`)) i++;
    return `F${i}`;
  }

  // --- Présentations (mises en page d'impression) ----------------------------------

  printLayout(id: string): PrintLayout | undefined {
    return this.layouts.find((l) => l.id === id);
  }

  /** Ajoute ou remplace une présentation (annulable). */
  putLayout(layout: PrintLayout, label = 'Présentation'): void {
    this.touch(label);
    const i = this.layouts.findIndex((l) => l.id === layout.id);
    this.layouts = i < 0 ? [...this.layouts, layout] : this.layouts.map((l, k) => (k === i ? layout : l));
    if (!this.openTx) this.emit();
  }

  /** Déplace une présentation dans l'ordre des onglets (annulable). */
  moveLayout(id: string, to: number): void {
    const i = this.layouts.findIndex((l) => l.id === id);
    if (i < 0) return;
    const j = Math.max(0, Math.min(this.layouts.length - 1, to));
    if (i === j) return;
    this.touch('Déplacer la présentation');
    const ls = [...this.layouts];
    const [l] = ls.splice(i, 1);
    ls.splice(j, 0, l!);
    this.layouts = ls;
    if (!this.openTx) this.emit();
  }

  removeLayout(id: string): void {
    this.touch('Supprimer la présentation');
    this.layouts = this.layouts.filter((l) => l.id !== id);
    if (!this.openTx) this.emit();
  }

  /** Remplace les mises en page nommées (annulable). */
  setPageSetups(list: PageSetup[], label = 'Mises en page'): void {
    this.touch(label);
    this.pageSetups = list.map((p) => ({ ...p }));
    if (!this.openTx) this.emit();
  }

  /** Remplace les propriétés du dessin (annulable) : les textes à champs sont redessinés. */
  setProps(props: Record<string, string>, label = 'Propriétés du dessin'): void {
    this.touch(label);
    this.props = { ...props };
    this.touchFieldTexts();
    if (!this.openTx) this.emit();
  }

  /** Remplace les catégories personnalisées des composants (annulable). */
  setCategories(list: CategoryDef[], label = 'Catégories'): void {
    this.touch(label);
    this.categories = list.map((c) => ({ ...c }));
    if (!this.openTx) this.emit();
  }

  /** Remplace les groupes nommés (annulable). */
  setGroups(groups: NamedGroup[], label = 'Groupes'): void {
    this.touch(label);
    this.groups = groups.map((g) => ({ ...g, handles: [...new Set(g.handles)] }));
    if (!this.openTx) this.emit();
  }

  /** Groupes (avec leurs membres encore présents) contenant l'objet. */
  groupsOf(handle: string): NamedGroup[] {
    return this.groups.filter((g) => g.handles.includes(handle)).map((g) => ({ ...g, handles: g.handles.filter((h) => this.entities.has(h)) }));
  }

  /** Ajoute aux objets désignés les autres membres de leurs groupes sélectionnables. */
  expandGroups(handles: string[]): string[] {
    if (!this.groupSelect || !this.groups.length || !handles.length) return handles;
    const out = new Set(handles);
    for (const g of this.groups) {
      if (!g.selectable || !g.handles.some((h) => out.has(h))) continue;
      for (const h of g.handles) {
        const e = this.entities.get(h);
        if (e && this.isPickable(e)) out.add(h);
      }
    }
    return [...out];
  }

  /** Textes et copies de blocs à redessiner quand la valeur d'un champ change. */
  touchFieldTexts(): void {
    for (const e of this.entities.values()) if ((e.type === 'TEXT' && e.text.includes('%<')) || (e.type === 'UNDERLAY' && this.underlays[e.ref]?.kind === 'block')) this.pendingChange.touched.add(e.handle);
  }

  /** Identifiant libre de présentation (P1, P2…). */
  nextLayoutId(): string {
    let i = 1;
    while (this.layouts.some((l) => l.id === `P${i}`)) i++;
    return `P${i}`;
  }

  // --- Fonds de plan -------------------------------------------------------------

  underlayInstances(id: string): Extract<Entity, { type: 'UNDERLAY' }>[] {
    return [...this.entities.values()].filter((e): e is Extract<Entity, { type: 'UNDERLAY' }> => e.type === 'UNDERLAY' && e.ref === id);
  }

  /** Ajoute ou remplace une définition (rechargement : les instances suivent la nouvelle emprise). */
  setUnderlayDef(def: UnderlayDef, label = 'Fond de plan'): void {
    this.touch(label);
    this.underlays = { ...this.underlays, [def.id]: def };
    for (const e of this.underlayInstances(def.id)) {
      if (e.bounds !== def.bounds) this.entities.set(e.handle, { ...e, bounds: def.bounds });
      this.pendingChange.touched.add(e.handle);
    }
    if (!this.openTx) this.emit();
  }

  updateUnderlayDef(id: string, patch: Partial<Omit<UnderlayDef, 'id'>>, label = 'Fond de plan'): void {
    const d = this.underlays[id];
    if (d) this.setUnderlayDef({ ...d, ...patch }, label);
  }

  /** Détache une définition et efface toutes ses instances. */
  removeUnderlayDef(id: string): void {
    this.transaction('Détacher le fond de plan', () => {
      for (const e of this.underlayInstances(id)) this.removeEntity(e.handle);
      this.touch('Détacher le fond de plan');
      const { [id]: _, ...rest } = this.underlays;
      this.underlays = rest;
    });
  }

  // --- Rendu réaliste ------------------------------------------------------------

  /** Remplace les lumières et/ou l'ambiance (une étape d'annulation). */
  setRender(patch: { lights?: LightDef[]; env?: RenderEnvironment }, label = 'Lumières'): void {
    this.touch(label);
    if (patch.lights) this.lights = patch.lights;
    if (patch.env) this.renderEnv = patch.env;
    this.renderVersion++;
    if (!this.openTx) this.emit();
  }

  /**
   * Soleil et brouillard rappelés par une scène : réglage de vue, sans étape d'annulation (comme
   * le cadrage de la scène). Le dessin est marqué modifié pour que l'état soit enregistré.
   */
  setSceneRender(env: RenderEnvironment): void {
    this.renderEnv = env;
    this.renderVersion++;
    this.emit();
  }

  /** Incrémenté quand les lumières, l'ambiance ou les textures changent. */
  renderVersion = 0;

  addTexture(def: TextureDef, label = 'Texture'): void {
    this.touch(label);
    this.textures = { ...this.textures, [def.id]: def };
    this.renderVersion++;
    if (!this.openTx) this.emit();
  }

  /** Textures que plus aucun solide n'utilise (oubliées à l'enregistrement). */
  usedTextures(): Record<string, TextureDef> {
    const used = new Set<string>();
    for (const e of this.entities.values()) if (e.type === '3DSOLID' && e.texture) used.add(e.texture.ref);
    if (this.renderEnv.hdri) used.add(this.renderEnv.hdri.ref);
    return Object.fromEntries(Object.entries(this.textures).filter(([id]) => used.has(id)));
  }

  // --- Calques -----------------------------------------------------------------

  layer(name: string): LayerDef | undefined {
    // table nom → rang, refaite quand la liste change (gros plans : des centaines de calques
    // interrogés pour chaque objet à la synchronisation, au survol et à la sélection)
    const L = this.layers;
    let c = this.layerCache;
    if (!c || c.list !== L || c.length !== L.length) {
      c = this.layerCache = { list: L, length: L.length, index: new Map() };
      for (let i = L.length - 1; i >= 0; i--) c.index.set(L[i]!.name, i);
    }
    const i = c.index.get(name);
    const l = i === undefined ? undefined : L[i];
    if (l && l.name === name) return l;
    // calque renommé ou remplacé sur place : recherche directe, table refaite au prochain appel
    const found = L.find((k) => k.name === name);
    if (found || l) this.layerCache = null;
    return found;
  }

  private layerCache: { list: LayerDef[]; length: number; index: Map<string, number> } | null = null;

  /** Entité sélectionnable : calque visible, non gelé, non verrouillé. */
  isPickable(e: Entity): boolean {
    const l = this.layer(e.layer);
    return !!l && l.visible && !l.frozen && !l.locked && !e.hidden && !e.locked;
  }

  isVisible(e: Entity): boolean {
    const l = this.layer(e.layer);
    return !!l && l.visible && !l.frozen && !e.hidden;
  }

  colorOf(e: Entity): string {
    return e.color ?? this.layer(e.layer)?.color ?? '#ffffff';
  }

  updateLayer(name: string, patch: Partial<LayerDef>): void {
    if (patch.name && patch.name !== name) {
      if (this.layer(patch.name)) throw new Error(`Le calque "${patch.name}" existe déjà.`);
      if (name === '0') throw new Error('Le calque 0 ne peut pas être renommé.');
      for (const e of this.entities.values()) if (e.layer === name) this.entities.set(e.handle, { ...e, layer: patch.name });
      if (this.currentLayer === name) this.currentLayer = patch.name;
    }
    if ((patch.frozen || patch.visible === false) && name === this.currentLayer && patch.frozen) {
      throw new Error('Impossible de geler le calque courant.');
    }
    this.layers = this.layers.map((l) => (l.name === name ? { ...l, ...patch } : l));
    for (const e of this.entities.values()) if (e.layer === (patch.name ?? name)) this.pendingChange.touched.add(e.handle);
    this.emit();
  }

  addLayer(name?: string, color?: string): string {
    let n = name;
    if (!n) {
      let i = 1;
      while (this.layer(`Calque${i}`)) i++;
      n = `Calque${i}`;
    }
    if (this.layer(n)) return n;
    const palette = ['#4fa8e8', '#5fb878', '#c678dd', '#e2a847', '#56b6c2', '#ff8c69'];
    this.layers = [
      ...this.layers,
      { name: n, color: color ?? palette[this.layers.length % palette.length]!, lineweight: 0.25, visible: true, frozen: false, locked: false },
    ];
    this.emit();
    return n;
  }

  removeLayer(name: string): void {
    if (name === '0') throw new Error('Le calque 0 ne peut pas être supprimé.');
    if (name === this.currentLayer) throw new Error('Impossible de supprimer le calque courant.');
    if ([...this.entities.values()].some((e) => e.layer === name)) throw new Error('Le calque contient des objets.');
    this.layers = this.layers.filter((l) => l.name !== name);
    this.emit();
  }

  setCurrentLayer(name: string): void {
    const l = this.layer(name);
    if (!l) throw new Error(`Calque inconnu : ${name}`);
    if (l.frozen) throw new Error('Impossible de rendre courant un calque gelé.');
    this.currentLayer = name;
    this.emit();
  }

  // --- Styles de cote -------------------------------------------------------------

  putDimStyle(st: DimStyleDef): void {
    this.dimStyles = { ...this.dimStyles, [st.name]: st };
    // les cotes de ce style sont à redessiner
    for (const e of this.entities.values()) if (e.type === 'DIMENSION' && (e.dimStyle ?? 'Standard') === st.name) this.pendingChange.touched.add(e.handle);
    this.emit();
  }

  dimStyleFor(e: Entity): DimStyleDef | undefined {
    return e.type === 'DIMENSION' ? (this.dimStyles[e.dimStyle ?? 'Standard'] ?? this.dimStyles.Standard) : undefined;
  }

  // --- Vues nommées ---------------------------------------------------------------

  /** Ajoute ou remplace un plan de coupe (hors annulation, comme les vues nommées). */
  putSectionPlane(p: SectionPlaneDef, activate = true): void {
    const i = this.sectionPlanes.findIndex((x) => x.id === p.id);
    this.sectionPlanes = i < 0 ? [...this.sectionPlanes, p] : this.sectionPlanes.map((x, k) => (k === i ? p : x));
    if (activate) this.activeSection = p.id;
    this.emit();
  }

  setActiveSection(id: string | null): void {
    this.activeSection = id && this.sectionPlanes.some((p) => p.id === id) ? id : null;
    this.emit();
  }

  deleteSectionPlane(id: string): void {
    this.sectionPlanes = this.sectionPlanes.filter((p) => p.id !== id);
    if (this.activeSection === id) this.activeSection = null;
    this.emit();
  }

  get activeSectionPlane(): SectionPlaneDef | null {
    return this.sectionPlanes.find((p) => p.id === this.activeSection) ?? null;
  }

  /** Ajoute ou remplace (même nom, sans tenir compte de la casse) une vue nommée. */
  putNamedView(v: NamedView): void {
    const i = this.namedViews.findIndex((n) => n.name.toLowerCase() === v.name.toLowerCase());
    this.namedViews = i < 0 ? [...this.namedViews, v] : this.namedViews.map((n, k) => (k === i ? v : n));
    this.emit();
  }

  namedView(name: string): NamedView | undefined {
    const q = name.trim().toLowerCase();
    return this.namedViews.find((n) => n.name.toLowerCase() === q);
  }

  deleteNamedView(name: string): void {
    const q = name.trim().toLowerCase();
    this.namedViews = this.namedViews.filter((n) => n.name.toLowerCase() !== q);
    this.emit();
  }

  saveLayerState(name: string): void {
    this.layerStates = { ...this.layerStates, [name]: this.layers.map((l) => ({ ...l })) };
    this.emit();
  }

  restoreLayerState(name: string): void {
    const st = this.layerStates[name];
    if (!st) throw new Error(`État de calque inconnu : ${name}`);
    this.layers = this.layers.map((l) => {
      const saved = st.find((s) => s.name === l.name);
      return saved ? { ...saved, frozen: saved.frozen && l.name !== this.currentLayer } : l;
    });
    for (const e of this.entities.values()) this.pendingChange.touched.add(e.handle);
    this.emit();
  }

  deleteLayerState(name: string): void {
    const { [name]: _, ...rest } = this.layerStates;
    this.layerStates = rest;
    this.emit();
  }

  setParameter(name: string, expression: string | null): void {
    this.touch('Paramètre');
    const next = { ...this.parameters };
    if (expression === null) delete next[name];
    else next[name] = expression;
    this.parameters = next;
    this.paramsVersion++;
    if (!this.openTx) this.emit();
  }

  /** Incrémenté quand les paramètres utilisateur changent (relance du solveur). */
  paramsVersion = 0;

  /** Remplace tout le contenu (ouverture de fichier). */
  load(data: {
    entities: Entity[];
    layers: LayerDef[];
    constraints: Constraint[];
    currentLayer?: string;
    fileName: string;
    layerStates?: Record<string, LayerDef[]>;
    parameters?: Record<string, string>;
    props?: Record<string, string>;
    categories?: CategoryDef[];
    groups?: NamedGroup[];
    underlays?: Record<string, UnderlayDef>;
    joints?: Joint[];
    sheets?: DrawingSheet[];
    layouts?: PrintLayout[];
    pageSetups?: PageSetup[];
    namedViews?: NamedView[];
    namedUcs?: NamedUcs[];
    ucs?: UcsFrame | null;
    plotStyles?: Record<string, PlotStyle>;
    sectionPlanes?: SectionPlaneDef[];
    activeSection?: string | null;
    dimStyles?: Record<string, DimStyleDef>;
    currentDimStyle?: string;
    lights?: LightDef[];
    textures?: Record<string, TextureDef>;
    renderEnv?: RenderEnvironment;
  }): void {
    const before = [...this.entities.keys()];
    this.entities = new Map(data.entities.map((e) => [e.handle, e]));
    this.linked = data.entities.some(isLinked);
    this.layers = data.layers.length ? data.layers : defaultLayers();
    if (!this.layer('0')) this.layers.unshift(defaultLayers()[0]!);
    this.constraints = data.constraints;
    this.layerStates = data.layerStates ?? {};
    this.parameters = data.parameters ?? {};
    this.props = data.props ?? {};
    this.categories = (Array.isArray(data.categories) ? data.categories : []).filter((c) => c && typeof c.name === 'string' && c.name.trim());
    this.groups = (Array.isArray(data.groups) ? data.groups : []).flatMap((g) => {
      const handles = Array.isArray(g?.handles) ? g.handles.filter((h) => this.entities.has(h)) : [];
      return g?.name && handles.length ? [{ name: String(g.name), ...(g.description ? { description: String(g.description) } : {}), handles, selectable: g.selectable !== false, ...(g.table?.data?.cells ? { table: g.table } : {}) }] : [];
    });
    this.underlays = data.underlays ?? {};
    this.lights = data.lights ?? [];
    this.textures = data.textures ?? {};
    this.renderEnv = data.renderEnv ?? { ...DEFAULT_RENDER_ENV };
    this.renderVersion++;
    this.joints = (data.joints ?? []).filter((j) => j.parts.some((p) => this.entities.has(p)));
    this.nextJoint = this.joints.reduce((m, j) => Math.max(m, parseInt(j.id.slice(1)) || 0), 0) + 1;
    this.sheets = data.sheets ?? [];
    this.layouts = data.layouts ?? [];
    this.pageSetups = (Array.isArray(data.pageSetups) ? data.pageSetups : []).filter((p) => p && typeof p.name === 'string' && p.name.trim());
    this.namedViews = data.namedViews ?? [];
    this.namedUcs = (data.namedUcs ?? []).flatMap((u) => {
      const f = sanitizeFrame(u);
      return f && u.name ? [{ name: String(u.name), ...f }] : [];
    });
    this.ucs = sanitizeFrame(data.ucs);
    this.plotStyles = data.plotStyles ?? {};
    this.sectionPlanes = data.sectionPlanes ?? [];
    this.activeSection = data.activeSection && this.sectionPlanes.some((p) => p.id === data.activeSection) ? data.activeSection : null;
    this.dimStyles = { Standard: { name: 'Standard' }, ...(data.dimStyles ?? {}) };
    this.currentDimStyle = data.currentDimStyle && this.dimStyles[data.currentDimStyle] ? data.currentDimStyle : 'Standard';
    this.currentLayer = data.currentLayer && this.layer(data.currentLayer) ? data.currentLayer : '0';
    this.fileName = data.fileName;
    const maxHandle = data.entities.reduce((m, e) => Math.max(m, parseInt(e.handle, 16) || 0), 0xff);
    this.nextHandle = maxHandle + 1;
    this.nextConstraint = data.constraints.reduce((m, c) => Math.max(m, parseInt(c.id.slice(1)) || 0), 0) + 1;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    for (const h of before) this.pendingChange.removed.add(h);
    for (const h of this.entities.keys()) this.pendingChange.touched.add(h);
    this.emit();
    this.dirty = false;
  }

  clear(fileName = 'Dessin1.xcad'): void {
    this.load({ entities: [], layers: defaultLayers(), constraints: [], fileName });
  }

  /** Notification après une modification externe (ex. variable système). */
  changed(): void {
    this.emit();
  }
}

/** Modification refusée : le dessin est en lecture seule. */
export class ReadOnlyError extends Error {
  constructor(reason: string) {
    super(`Plan en lecture seule (${reason}) : modification impossible.`);
  }
}

function defaultLayers(): LayerDef[] {
  return [
    { name: '0', color: '#e6e9ee', lineweight: 0.25, visible: true, frozen: false, locked: false },
    { name: 'Contours', color: '#ff5a4f', lineweight: 0.35, visible: true, frozen: false, locked: false },
    { name: 'Axes', color: '#f2c94c', lineweight: 0.18, linetype: 'CENTER', visible: true, frozen: false, locked: false },
    { name: 'Cotes', color: '#4fc3f7', lineweight: 0.18, visible: true, frozen: false, locked: false },
    { name: 'Hachures', color: '#8e9aaf', lineweight: 0.13, visible: true, frozen: false, locked: false },
    { name: 'Solides', color: '#b8c0ca', lineweight: 0.25, visible: true, frozen: false, locked: false },
  ];
}
