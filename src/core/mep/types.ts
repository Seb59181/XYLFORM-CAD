/**
 * Module métier (génie climatique, plomberie, électricité) : données attachées aux objets du
 * dessin (`mep` sur l'entité). Les objets restent des entités ordinaires (polylignes, textes…)
 * qui s'affichent, s'impriment et s'exportent comme les autres ; `mep` porte ce que les calculs
 * en lisent (épaisseur et U d'un mur, consigne d'une pièce, diamètre d'un tuyau, circuit…).
 */
import type { Vec3 } from '../commands/types';

/** Paroi : vers l'extérieur, vers un local non chauffé, ou intérieure (entre pièces chauffées). */
export type WallSide = 'ext' | 'lnc' | 'int';

/**
 * Mur : contour fermé de 4 sommets (gauche début, gauche fin, droite fin, droite début). L'axe et
 * l'épaisseur se lisent sur le contour (voir `wallGeometry`), si bien qu'un mur déplacé, tourné ou
 * copié reste juste.
 */
export interface WallInfo {
  kind: 'wall';
  height: number;
  side: WallSide;
  /** Coefficient de transmission U (W/m².K). */
  U: number;
  /** Nom de la composition (PAROI). */
  compo?: string;
  /** Facteur de réduction de température b vers un local non chauffé (0 à 1). */
  bLnc?: number;
  /** Créé par la lecture automatique du plan (DETECTERPLAN). */
  auto?: boolean;
}

/** Géométrie d'un mur lue sur son contour. */
export interface WallGeometry {
  a: Vec3;
  b: Vec3;
  thickness: number;
}

export type OpeningType = 'door' | 'window' | 'frenchWindow';

/** Ouverture : symbole en plan dans l'épaisseur d'un mur ; mur porteur et position se lisent sur le dessin. */
export interface OpeningInfo {
  kind: 'opening';
  type: OpeningType;
  height: number;
  /** Hauteur d'allège (fenêtre). */
  sill: number;
  U: number;
  /** Côté d'ouverture d'une porte (1 : à gauche de l'axe, −1 : à droite). */
  swing?: 1 | -1;
  /** Créé par la lecture automatique du plan (DETECTERPLAN). */
  auto?: boolean;
}

export type FloorType = 'terre-plein' | 'vide-sanitaire' | 'lnc' | 'chauffe' | 'exterieur';
export type CeilingType = 'combles' | 'toiture' | 'lnc' | 'chauffe';

export interface RoomInfo {
  kind: 'room';
  name: string;
  number: string;
  usage: string;
  /** Température intérieure de consigne (°C). */
  tInt: number;
  height: number;
  zone: string;
  floor: FloorType;
  Ufloor: number;
  ceiling: CeilingType;
  Uceil: number;
  /** Renouvellement d'air (vol/h), ou débit imposé (m³/h) si `flow` > 0. */
  airChange: number;
  flow: number;
  /** Émetteur choisi par EMETTEURS (texte, puissance installée en W, débit d'eau en l/h). */
  emitter?: { kind: 'radiator' | 'floor'; text: string; power: number; flow: number };
  /** Créé par la lecture automatique du plan (DETECTERPLAN). */
  auto?: boolean;
}

export interface LabelInfo {
  kind: 'label';
  /** Objet décrit par l'étiquette (pièce, appareil). */
  of: string;
}

export type Network = 'EF' | 'ECS' | 'BECS' | 'CHA' | 'CHR' | 'EU' | 'EV' | 'EP' | 'GAZ';

export interface PipeInfo {
  kind: 'pipe';
  network: Network;
  material: string;
  /** Diamètre extérieur et épaisseur (mm). */
  de: number;
  ep: number;
  /** Pente (%) des réseaux gravitaires, 0 sinon. */
  slope: number;
  /** Débit de calcul (l/h), 0 ou absent = non renseigné (DIMENSIONNER). */
  flow?: number;
}

/** Réseaux aérauliques : soufflage, reprise, extraction, air neuf, rejet. */
export type DuctNetwork = 'SOU' | 'REP' | 'EXT' | 'AN' | 'REJ';

/**
 * Gaine de ventilation : axe 3D (polyligne ouverte, altitude = axe de la gaine), section ronde
 * (Ø = `w`) ou rectangulaire (`w` × `h`, en mm).
 */
export interface DuctInfo {
  kind: 'duct';
  network: DuctNetwork;
  shape: 'round' | 'rect';
  /** Diamètre (ronde) ou largeur (rectangulaire), mm. */
  w: number;
  /** Hauteur (rectangulaire), mm ; égale à `w` pour une gaine ronde. */
  h: number;
  /** Débit d'air de calcul (m³/h), 0 ou absent = non renseigné. */
  flow?: number;
}

/**
 * Chemin de câbles : contour fermé autour de l'axe (largeur et coudes arrondis lus sur le contour),
 * hauteur de l'aile ; famille (fil, dalle marine) et rayon intérieur des coudes demandé.
 */
export interface TrayInfo {
  kind: 'tray';
  height: number;
  /** Fil (treillis soudé) ou dalle marine (tôle perforée) ; absent = chemin générique (avant 1.26). */
  family?: 'fil' | 'dalle';
  /** Rayon intérieur des coudes (unités du dessin), 0 = angles vifs. */
  radius?: number;
}

export type DeviceType = 'socket' | 'socket20' | 'socket32' | 'light' | 'switch' | 'twoWay' | 'panel' | 'waterHeater' | 'heater' | 'vmc' | 'rj45' | 'tv';

export interface DeviceInfo {
  kind: 'device';
  device: DeviceType;
  /** Circuit (C1, C2…) ; vide = non affecté. */
  circuit: string;
  /** Puissance (W). */
  power: number;
  /** Usage d'une prise spécialisée (LL, LV, SL, Four, Cuisson…). */
  use?: string;
}

/**
 * Équipement posé par l'implantation automatique faute de symbole dans les bibliothèques
 * (bouche d'extraction, entrée d'air, détecteur de fumée…) : compté par le contrôle d'implantation.
 */
export interface EquipmentInfo {
  kind: 'equipment';
  /** Élément compté (voir LayoutKind). */
  layout: string;
}

export interface Model3dInfo {
  kind: 'model3d';
  /** Objet métier d'origine. */
  source: string;
}

export type MepInfo = WallInfo | OpeningInfo | RoomInfo | LabelInfo | PipeInfo | DuctInfo | TrayInfo | DeviceInfo | EquipmentInfo | Model3dInfo;
export type MepKind = MepInfo['kind'];

/** Clé de module des commandes et de l'interface métier. */
export const MEP_MODULE = 'metier';
