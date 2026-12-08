/**
 * Bibliothèques métier : classement automatique des blocs d'une bibliothèque DWG/DXF par métier
 * puis par type (d'après le calque de leurs poses, puis leur nom), regroupement des variantes
 * d'une même famille (Ø, puissance, acoustique, alimentation, taille…), et réglages proposés à la
 * pose (hauteur, nature d'appareil électrique). Fonctions pures, sans accès au dessin.
 */
import type { DeviceType } from '../mep/types';

/** Métiers de la palette, dans l'ordre d'affichage. */
export const TRADES = [
  { id: 'elec', label: 'Électricité' },
  { id: 'chauffage', label: 'Chauffage' },
  { id: 'ventilation', label: 'Ventilation' },
  { id: 'sanitaire', label: 'Plomberie sanitaire' },
  { id: 'gaz', label: 'Gaz' },
  { id: 'commun', label: 'Commun' },
] as const;
export type TradeId = (typeof TRADES)[number]['id'];
export const tradeLabel = (t: TradeId): string => TRADES.find((x) => x.id === t)?.label ?? t;
/** Métiers regroupés sous l'onglet CVC de la palette. */
export const CVC_TRADES: TradeId[] = ['chauffage', 'ventilation', 'sanitaire', 'gaz'];

export interface Classification {
  trade: TradeId;
  type: string;
}

/** Texte comparé sans accents ni casse, « _ » et tirets lus comme des espaces. */
export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[_\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Nom d'origine sans le suffixe ajouté par certains exports (« Prise_A0AR1EXYXI »). */
export function blockBaseName(name: string): string {
  return name.replace(/_[A-Z0-9]{10}$/, '');
}

/**
 * Blocs qui ne sont pas des symboles : débris d'export (hachures, polygones, géométrie),
 * éléments d'architecture de démonstration, étiquettes, cotes, mobilier d'exemple.
 */
const JUNK = [
  /^hachurage$/, /^polygone$/, /^geometrie$/, /^mur$/, /^cloison$/, /^fenetre$/, /^tur$/, /^bett$/, /^couch$/, /^sessel$/, /^spule$/, /^stuhl$/, /^tisch$/,
  /^kugel$/, /^zylinder$/, /^objet dwg$/, /^ifc ?proxy$/, /^ifcbuildingelementproxy$/, /^combinaisongeomfamille/, /^plafond ou dalle d.etage$/, /^etiquette d.element$/,
  /^ archtick$/, /^archtick$/, /^ ?d\d+$/, /^ ?u\d+$/, /^legende$/, /^cotation mesure$/, /^conduite$/, /^element electrique$/, /^bonhomme/, /^tube( \(circ?\.\))?$/,
  /^flexrohr$/, /^rdc$/, /^ef$/, /^gaz$/, /^sanitaire$/, /^chauffage$/, /^canalisation verticale/, /^element de raccordement$/, /^dalle (basse|haute)$/, /^poutre$/,
  /^emprise voiles/, /^gt (logement|paliere)$/, /^piece d. embranchement$/, /^raccordements /,
];
export function isJunkBlock(name: string): boolean {
  const f = fold(blockBaseName(name));
  return !f || JUNK.some((r) => r.test(f));
}

/** Code métier lu dans un nom de calque (« C_Chaudière », « BUREAU_ELEC_CFO », « E_CFO »…). */
function layerCode(layer: string): { code: string; rest: string } | null {
  const parts = layer.split(/[_ ]+/).filter(Boolean);
  for (let i = 0; i < Math.min(parts.length, 3); i++) {
    const p = parts[i]!.toUpperCase();
    if (p === 'ELEC' || ['C', 'V', 'S', 'G', 'D', 'A', 'X', 'E', 'M'].includes(p)) return { code: p === 'ELEC' ? 'E' : p, rest: fold(parts.slice(i + 1).join(' ')) };
  }
  return null;
}

const has = (s: string, ...words: string[]) => words.some((w) => s.includes(w));

/** Type électrique d'après le nom d'un symbole. */
function elecTypeOfName(n: string): string | null {
  if (has(n, 'baes', 'baeh')) return 'Éclairage de sécurité';
  if (has(n, 'daaf', 'd.a.a.f', 'detecteur monoxyde', 'sirene', 'detecteur de fumee')) return 'Détection incendie';
  if (has(n, 'vigik', 'platine', 'poste interieur', 'videophone', 'deverouillage', 'deverrouillage', 'sonnette')) return 'Contrôle d’accès';
  if (has(n, 'rj45', 'prise tv', 'alarme', 'courant faible', 'bouton vmc')) return 'Courants faibles';
  if (/^alim/.test(n)) return 'Prises et alimentations';
  if (has(n, 'dcl', 'downlight', 'luminaire', 'spot', 'phare', 'linolite', 'applique', 'plafonnier', 'hublot', 'reglette')) return 'Éclairage';
  if (has(n, 'inter ', 'interrupteur', 'bouton', 'poussoir', 'detecteur de presence', 'variateur', 'thermostat', 'va et vient')) return 'Commandes';
  if (has(n, 'prise', 'alim', 'sortie de cable', 'sortie cable')) return 'Prises et alimentations';
  if (has(n, 'gtl', 'coffret', 'tableau', 'branchement', 'terre', 'crosse', 'ecp')) return 'Distribution';
  if (has(n, 'chemin', 'fourreau', 'goulotte')) return 'Cheminements';
  if (has(n, 'pot', 'premur', 'predalle', 'reservation', 'volume')) return 'Réservations et volumes';
  return null;
}

function elecTypeOfLayer(l: string): string | null {
  if (has(l, 'eclairage de secu', 'baes')) return 'Éclairage de sécurité';
  if (has(l, 'luminaire')) return 'Éclairage';
  if (has(l, 'ssi', 'detection')) return 'Détection incendie';
  if (has(l, 'control', 'acces')) return 'Contrôle d’accès';
  if (has(l, 'coffret', 'tableau', 'gtl')) return 'Distribution';
  if (has(l, 'chemin', 'fourreau', 'cable')) return 'Cheminements';
  if (has(l, 'premur', 'predalle', 'reservation', 'volume')) return 'Réservations et volumes';
  if (has(l, 'cfa')) return 'Courants faibles';
  return null;
}

/** Métier et type d'un symbole d'après le calque de ses poses, puis son nom. */
export function classify(blockName: string, layer: string): Classification {
  const n = fold(blockBaseName(blockName));
  const lc = layerCode(layer);
  const l = lc?.rest ?? fold(layer);
  const byName = classifyByName(n);
  switch (lc?.code) {
    case 'E': {
      if (has(l, 'desenf') && elecTypeOfName(n) !== 'Détection incendie') return { trade: 'ventilation', type: 'Désenfumage' };
      return { trade: 'elec', type: elecTypeOfName(n) ?? elecTypeOfLayer(l) ?? 'Courants forts' };
    }
    case 'C':
      if (has(l, 'chaudiere')) return { trade: 'chauffage', type: 'Chaudières et générateurs' };
      if (has(l, 'corps de chauffe', 'radiateur', 'terminaux', 'emetteur')) return { trade: 'chauffage', type: 'Émetteurs' };
      if (has(l, 'boite')) return { trade: 'chauffage', type: 'Boîtes d’incorporation' };
      if (has(l, 'thermostat', 'regul')) return { trade: 'chauffage', type: 'Régulation' };
      return { trade: 'chauffage', type: byName?.trade === 'chauffage' ? byName.type : 'Distribution' };
    case 'V':
      if (elecTypeOfName(n) === 'Détection incendie') return { trade: 'elec', type: 'Détection incendie' };
      if (has(l, 'desenf')) return { trade: 'ventilation', type: 'Désenfumage' };
      if (has(l, 'caisson')) return { trade: 'ventilation', type: 'Caissons' };
      if (has(l, 'bouche', 'entree', 'hygro')) return { trade: 'ventilation', type: 'Bouches et entrées d’air' };
      if (has(l, '3ce', 'ventouse', 'fumee')) return { trade: 'ventilation', type: 'Conduits 3CE et ventouses' };
      if (has(l, 'clim')) return { trade: 'ventilation', type: 'Climatisation' };
      return { trade: 'ventilation', type: 'Gaines et raccords' };
    case 'S':
      if (has(l, 'pluvial')) return { trade: 'sanitaire', type: 'Eaux pluviales' };
      if (has(l, 'usee', 'vanne', 'chute', 'eu ')) return { trade: 'sanitaire', type: 'Évacuations' };
      if (has(l, 'terminaux', 'equipement', 'ballon', 'surface')) return { trade: 'sanitaire', type: 'Appareils sanitaires' };
      if (has(l, 'boite')) return { trade: 'sanitaire', type: 'Boîtes d’incorporation' };
      if (has(l, 'gaz')) return { trade: 'gaz', type: 'Distribution gaz' };
      return { trade: 'sanitaire', type: 'Eau froide, eau chaude' };
    case 'G':
      if (has(l, 'vb', 'vh')) return { trade: 'gaz', type: 'Ventilations' };
      if (has(l, 'coffret', 'colonne')) return { trade: 'gaz', type: 'Coffrets et colonnes' };
      if (has(l, 'terminaux')) return { trade: 'gaz', type: 'Robinetterie' };
      if (has(l, 'boite')) return { trade: 'gaz', type: 'Boîtes d’incorporation' };
      return { trade: 'gaz', type: 'Distribution gaz' };
    case 'D':
      if (has(l, 'colonne seche', 'incendie')) return { trade: 'commun', type: 'Sécurité incendie' };
      if (has(l, 'trappe')) return { trade: 'commun', type: 'Trappes' };
      if (has(l, 'renfort')) return { trade: 'commun', type: 'Renforts' };
      return { trade: 'commun', type: 'Divers' };
    case 'A':
      if (has(l, 'reservation') || has(n, 'reservation', 'saignee', 'engravure', 'fosse')) return { trade: 'commun', type: 'Réservations' };
      return byName ?? { trade: 'commun', type: 'Gros œuvre' };
    default:
      return byName ?? { trade: 'commun', type: 'Divers' };
  }
}

/** Classement d'après le seul nom, pour les calques sans code métier. */
function classifyByName(n: string): Classification | null {
  if (has(n, 'caisson vmc')) return { trade: 'ventilation', type: 'Caissons' };
  if (/^(ea |vmc entree)/.test(n) || has(n, 'entree d air')) return { trade: 'ventilation', type: 'Bouches et entrées d’air' };
  if (/^(hb|hc|ht|tw)\d*\b/.test(n) || has(n, 'bouche')) return { trade: 'ventilation', type: 'Bouches et entrées d’air' };
  if (has(n, 'chaudiere', 'heat pump', 'pompe a chaleur')) return { trade: 'chauffage', type: 'Chaudières et générateurs' };
  if (has(n, 'radiateur')) return { trade: 'chauffage', type: 'Émetteurs' };
  if (has(n, 'wc', 'lavabo', 'vasque', 'evier', 'douche', 'baignoire', 'urinoir', 'lave mains', 'vidoir', 'chauffe eau', 'ballon')) return { trade: 'sanitaire', type: 'Appareils sanitaires' };
  if (has(n, 'reservation', 'saignee', 'engravure')) return { trade: 'commun', type: 'Réservations' };
  if (has(n, 'bulle de revision')) return { trade: 'commun', type: 'Annotations' };
  const e = elecTypeOfName(n);
  return e ? { trade: 'elec', type: e } : null;
}

// ---------------------------------------------------------------------------
// Familles et variantes
// ---------------------------------------------------------------------------

export interface ParsedName {
  /** Nom de famille lisible (sans les valeurs des variantes). */
  family: string;
  /** Valeurs des paramètres de variante (libellé → valeur). */
  params: Record<string, string>;
}

/** « D_EQUERRE » → « D’EQUERRE », « 87_3° » → « 87,3° », « 1_2 » → « 1-2 », « Prise_ Encastré » → « Prise, Encastré ». */
export function prettyName(raw: string): string {
  let s = blockBaseName(raw)
    .replace(/^BLOCK[_ ]HC[_ ]/i, '')
    .replace(/[_ ]FR-FR$/i, '')
    .replace(/MEPcontent[_ ]/i, '');
  // « Prise 2P+T_ Saillie_ Etanche » : les « _ » séparent des caractéristiques
  if (/_ /.test(s)) s = s.replace(/([^\d\s])_\s*(?=[^\d\s])/g, '$1_ ');
  return s
    .replace(/(\d)_(\d+)\s*([°º])/g, '$1,$2$3')
    .replace(/(\d)_(?=\d)/g, '$1-')
    .replace(/\b([DdLl])_(?=[A-Za-zÀ-ÿ])/g, '$1’')
    .replace(/_\s+/g, ', ')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+,/g, ',')
    .trim();
}

const SUPPLY: Record<string, string> = { '12V': '12 V', '230V': '230 V', PILE: 'Piles', CORDE: 'Cordelette' };
const HYGRO: Record<string, string> = { HB: 'Bouche hygro salle de bains', HC: 'Bouche hygro cuisine', HT: 'Bouche hygro WC', TW: 'Bouche temporisée WC' };

/**
 * Sépare un nom de bloc en famille et valeurs de variante. Les blocs d'une même famille
 * (« VMC TE SOUCHE Ø125 », « … Ø160 ») ne font qu'une entrée de la palette avec des listes.
 */
export function parseFamily(blockName: string): ParsedName {
  let s = prettyName(blockName);
  const params: Record<string, string> = {};
  const take = (re: RegExp, label: string, fmt: (m: RegExpExecArray) => string) => {
    const m = re.exec(s);
    if (!m) return;
    params[label] = fmt(m);
    s = (s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length)).replace(/\s+/g, ' ').replace(/\(\s*\)/g, '').trim();
  };
  take(/\((3CE|VENTOUSE\s*Ø\s*\d+)\)/i, 'Évacuation', (m) => (/3ce/i.test(m[1]!) ? '3CE' : `Ventouse Ø${/\d+/.exec(m[1]!)![0]}`));
  take(/\s-\s(12V|230V|PILE|CORDE)\b/i, 'Alimentation', (m) => SUPPLY[m[1]!.toUpperCase()] ?? m[1]!);
  take(/(\d+(?:-\d+)?)\s*kw\b/i, 'Puissance', (m) => `${m[1]} kW`);
  take(/(\d+)\s*db\b/i, 'Acoustique', (m) => `${m[1]} dB`);
  take(/Ø\s*(\d+)/, 'Ø', (m) => `Ø${m[1]}`);
  take(/(\d+(?:[.,]\d+)?)\s*[°º]/, 'Angle', (m) => `${m[1]!.replace('.', ',')}°`);
  take(/\b(\d+\s*x\s*\d+\s*w?)\b/i, 'Dimensions', (m) => m[1]!.replace(/\s+/g, '').replace('x', '×'));
  take(/\(([A-K])\)\s*$/, 'Modèle', (m) => m[1]!);
  // bouches hygroréglables : HC01 → famille « Bouche hygro cuisine », type HC01
  const hy = /^(HB|HC|HT|TW)(\d{2})?\b/i.exec(s);
  if (hy) {
    params['Type'] = hy[0].toUpperCase();
    s = HYGRO[hy[1]!.toUpperCase()]!;
  }
  // caractéristiques après une virgule : « Prise 2P+T, Encastré, Etanche » → pose
  const comma = s.indexOf(', ');
  if (comma > 0 && !hy) {
    params['Pose'] = s.slice(comma + 2).replace(/,\s*/g, ', ');
    s = s.slice(0, comma);
  }
  // taille finale : « Lavabo 60 », « EA 22 », « MICRO 25 », « ETAGE 1-2 »
  take(/\s(\d+(?:-\d+)*)$/, 'Taille', (m) => m[1]!);
  if (/^EA$/i.test(s)) s = 'Entrée d’air';
  return { family: s || prettyName(blockName), params };
}

/** Clé de regroupement des familles (casse et accents ignorés). */
export const familyKey = (trade: TradeId, type: string, family: string): string => `${trade}|${fold(type)}|${fold(family)}`;

/** Tri naturel des valeurs (« Ø80 » avant « Ø125 »). */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' });
}

// ---------------------------------------------------------------------------
// Réglages proposés à la pose
// ---------------------------------------------------------------------------

/** Hauteur de pose proposée (mm, au-dessus du point désigné), modifiable à chaque pose. */
export function defaultHeightMm(blockName: string, cls: Classification): number {
  const n = fold(blockBaseName(blockName));
  if (cls.trade === 'elec') {
    if (has(n, 'plafond', 'downlight', 'plafonnier', 'spot', '360', 'daaf', 'd.a.a.f', 'monoxyde', 'linolite', 'etanche type', 'circulation')) return 2500;
    if (has(n, 'baes', 'baeh', 'sirene')) return 2200;
    if (has(n, 'applique', 'mural', 'phare', 'dcl mur', '(mur)')) return 2000;
    if (has(n, 'thermostat', 'poste interieur', 'platine', 'vigik', 'lecteur')) return 1500;
    if (has(n, 'coffret', 'tableau')) return 1300;
    if (has(n, 'inter', 'bouton', 'poussoir', 'variateur', 'detecteur')) return 1100;
    if (has(n, 'prise', 'rj45', 'tv')) return 300;
    return 0;
  }
  if (cls.trade === 'sanitaire' && has(n, 'lavabo', 'vasque', 'lave mains')) return 850;
  if (cls.trade === 'sanitaire' && has(n, 'evier')) return 900;
  if (cls.trade === 'chauffage' && has(n, 'chaudiere', 'naia', 'naema', 'mpx', 'accea', 'thema', 'isotwin')) return 1500;
  if (cls.trade === 'ventilation' && cls.type.startsWith('Bouches') && !has(n, 'ea ', 'entree')) return 2500;
  if (cls.trade === 'ventilation' && (has(n, 'entree') || /^ea /.test(n))) return 2100;
  return 0;
}

/** Nature d'appareil électrique (comptée par CIRCUITS et METRES), si le symbole en est un. */
export function deviceTypeOf(blockName: string, cls: Classification): DeviceType | undefined {
  if (cls.trade !== 'elec') return undefined;
  const n = fold(blockBaseName(blockName));
  if (has(n, 'rj45')) return 'rj45';
  if (has(n, 'prise tv')) return 'tv';
  if (has(n, '32a', '32 a')) return 'socket32';
  if (has(n, 'prise specialisee', 'prise 20a', 'prise 20 a')) return 'socket20';
  if (has(n, 'prise 2p+t', 'prise de courant')) return 'socket';
  if (has(n, 'va et vient')) return 'twoWay';
  if (!has(n, 'sonnette', 'vmc', 'volet') && has(n, 'inter ', 'interrupteur', 'variateur', 'bouton poussoir')) return 'switch';
  if (cls.type === 'Éclairage') return 'light';
  if (has(n, 'coffret divisionnaire', 'tableau')) return 'panel';
  return undefined;
}
