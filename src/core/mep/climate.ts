/**
 * Données climatiques pour le calcul des déperditions (NF EN 12831) : température extérieure
 * de base par département (altitude ≤ 200 m) et correction d'altitude par zone (A à I).
 * Valeurs indicatives usuelles : la carte officielle de l'annexe nationale fait foi, et la
 * température retenue reste modifiable dans CLIMAT.
 */

/** Températures de base (°C) par zone et tranche d'altitude (0–200, 201–400… 2001–2200 m). */
export const ZONE_TEMPS: Record<string, (number | null)[]> = {
  A: [-2, -4, -6, -8, -10, -12, -14, -16, -18, -20, null],
  B: [-4, -5, -6, -7, -8, -9, -10, null, null, null, null],
  C: [-5, -6, -7, -8, -9, -10, -11, -12, -13, -14, -15],
  D: [-7, -8, -9, -11, -13, -14, -15, null, null, null, null],
  E: [-8, -9, -11, -13, -15, -17, -19, -21, -23, -25, -27],
  F: [-9, -10, -11, -12, -13, null, null, null, null, null, null],
  G: [-10, -11, -13, -14, -17, -19, -21, -23, -24, -25, -29],
  H: [-12, -13, -15, -17, -19, -21, -23, -24, null, null, null],
  I: [-15, -15, -19, -21, -23, -24, -25, null, null, null, null],
};

export interface Department {
  code: string;
  name: string;
  zone: keyof typeof ZONE_TEMPS;
  /** Température de base à basse altitude (°C). */
  base: number;
}

// code, nom, zone, température de base (≤ 200 m)
const RAW: [string, string, string, number][] = [
  ['01', 'Ain', 'G', -10], ['02', 'Aisne', 'D', -7], ['03', 'Allier', 'E', -8], ['04', 'Alpes-de-Haute-Provence', 'E', -8],
  ['05', 'Hautes-Alpes', 'G', -10], ['06', 'Alpes-Maritimes', 'A', -6], ['07', 'Ardèche', 'D', -6], ['08', 'Ardennes', 'G', -10],
  ['09', 'Ariège', 'C', -5], ['10', 'Aube', 'G', -10], ['11', 'Aude', 'C', -5], ['12', 'Aveyron', 'E', -8],
  ['13', 'Bouches-du-Rhône', 'C', -5], ['14', 'Calvados', 'D', -7], ['15', 'Cantal', 'E', -8], ['16', 'Charente', 'C', -5],
  ['17', 'Charente-Maritime', 'C', -5], ['18', 'Cher', 'D', -7], ['19', 'Corrèze', 'E', -8], ['2A', 'Corse-du-Sud', 'A', -2],
  ['2B', 'Haute-Corse', 'A', -2], ['21', 'Côte-d’Or', 'G', -10], ['22', 'Côtes-d’Armor', 'B', -4], ['23', 'Creuse', 'E', -8],
  ['24', 'Dordogne', 'C', -5], ['25', 'Doubs', 'H', -12], ['26', 'Drôme', 'D', -6], ['27', 'Eure', 'D', -7],
  ['28', 'Eure-et-Loir', 'D', -7], ['29', 'Finistère', 'B', -4], ['30', 'Gard', 'C', -5], ['31', 'Haute-Garonne', 'C', -5],
  ['32', 'Gers', 'C', -5], ['33', 'Gironde', 'C', -5], ['34', 'Hérault', 'C', -5], ['35', 'Ille-et-Vilaine', 'B', -4],
  ['36', 'Indre', 'D', -7], ['37', 'Indre-et-Loire', 'D', -7], ['38', 'Isère', 'G', -10], ['39', 'Jura', 'G', -10],
  ['40', 'Landes', 'C', -5], ['41', 'Loir-et-Cher', 'D', -7], ['42', 'Loire', 'E', -8], ['43', 'Haute-Loire', 'E', -8],
  ['44', 'Loire-Atlantique', 'C', -5], ['45', 'Loiret', 'D', -7], ['46', 'Lot', 'D', -6], ['47', 'Lot-et-Garonne', 'C', -5],
  ['48', 'Lozère', 'E', -8], ['49', 'Maine-et-Loire', 'D', -7], ['50', 'Manche', 'B', -4], ['51', 'Marne', 'G', -10],
  ['52', 'Haute-Marne', 'H', -12], ['53', 'Mayenne', 'D', -7], ['54', 'Meurthe-et-Moselle', 'I', -15], ['55', 'Meuse', 'H', -12],
  ['56', 'Morbihan', 'B', -4], ['57', 'Moselle', 'I', -15], ['58', 'Nièvre', 'G', -10], ['59', 'Nord', 'F', -9],
  ['60', 'Oise', 'D', -7], ['61', 'Orne', 'D', -7], ['62', 'Pas-de-Calais', 'F', -9], ['63', 'Puy-de-Dôme', 'E', -8],
  ['64', 'Pyrénées-Atlantiques', 'C', -5], ['65', 'Hautes-Pyrénées', 'C', -5], ['66', 'Pyrénées-Orientales', 'C', -5], ['67', 'Bas-Rhin', 'I', -15],
  ['68', 'Haut-Rhin', 'I', -15], ['69', 'Rhône', 'G', -10], ['70', 'Haute-Saône', 'H', -12], ['71', 'Saône-et-Loire', 'G', -10],
  ['72', 'Sarthe', 'D', -7], ['73', 'Savoie', 'G', -10], ['74', 'Haute-Savoie', 'G', -10], ['75', 'Paris', 'D', -5],
  ['76', 'Seine-Maritime', 'D', -7], ['77', 'Seine-et-Marne', 'D', -7], ['78', 'Yvelines', 'D', -7], ['79', 'Deux-Sèvres', 'D', -7],
  ['80', 'Somme', 'F', -9], ['81', 'Tarn', 'C', -5], ['82', 'Tarn-et-Garonne', 'C', -5], ['83', 'Var', 'C', -5],
  ['84', 'Vaucluse', 'D', -6], ['85', 'Vendée', 'C', -5], ['86', 'Vienne', 'D', -7], ['87', 'Haute-Vienne', 'E', -8],
  ['88', 'Vosges', 'I', -15], ['89', 'Yonne', 'G', -10], ['90', 'Territoire de Belfort', 'I', -15], ['91', 'Essonne', 'D', -7],
  ['92', 'Hauts-de-Seine', 'D', -7], ['93', 'Seine-Saint-Denis', 'D', -7], ['94', 'Val-de-Marne', 'D', -7], ['95', 'Val-d’Oise', 'D', -7],
];

export const DEPARTMENTS: Department[] = RAW.map(([code, name, zone, base]) => ({ code, name, zone, base }));

export function department(code: string): Department | undefined {
  const c = code.trim().toUpperCase().padStart(2, '0');
  return DEPARTMENTS.find((d) => d.code === c);
}

/**
 * Température extérieure de base (°C) du département à l'altitude donnée (m) : valeur de
 * plaine corrigée de l'écart de la zone entre la tranche d'altitude et la plaine. Au-delà des
 * valeurs de la zone, la dernière tranche connue est gardée.
 */
export function baseTemperature(code: string, altitude = 0): number | undefined {
  const d = department(code);
  if (!d) return undefined;
  const temps = ZONE_TEMPS[d.zone]!;
  let i = altitude <= 200 ? 0 : Math.min(temps.length - 1, Math.ceil((altitude - 200) / 200));
  while (i > 0 && temps[i] == null) i--;
  return d.base + (temps[i]! - temps[0]!);
}
