/**
 * Soleil réel : position du soleil pour un lieu (latitude, longitude), une date et une heure
 * locale, comme l'étude d'ensoleillement des logiciels d'architecture. Les ombres de la vue 3D
 * (et du lancer de rayons) suivent alors l'heure choisie.
 *
 * Calcul : formules astronomiques usuelles (déclinaison et équation du temps à partir de la
 * longitude écliptique moyenne), précision de l'ordre de 0,5° : largement suffisante pour une
 * étude d'ombres. Module pur, sans Three.js.
 */
import type { Vec3 } from './commands/types';

export interface SunSettings {
  /** Soleil calculé d'après le lieu et l'heure (sinon soleil fixe, placé par rapport à la vue). */
  enabled: boolean;
  /** Nom du lieu affiché (ville choisie dans la liste ou « Personnalisé »). */
  place: string;
  /** Degrés, nord positif. */
  latitude: number;
  /** Degrés, est positif. */
  longitude: number;
  /** Décalage horaire d'hiver en heures (France : +1). */
  utcOffset: number;
  /** Heure d'été européenne automatique (dernier dimanche de mars → dernier dimanche d'octobre). */
  dst: boolean;
  /** Date « AAAA-MM-JJ ». */
  date: string;
  /** Heure locale en minutes depuis minuit (0–1439). */
  minutes: number;
  /** Angle du nord sur le plan (degrés) : 0 = nord vers le haut (+Y), positif = sens horaire. */
  north: number;
  /** Ombres portées dans les styles Réaliste, Ombré et Croquis (toujours présentes en Rendu). */
  liveShadows: boolean;
}

export const DEFAULT_SUN: SunSettings = {
  enabled: false,
  place: 'Lille',
  latitude: 50.63,
  longitude: 3.06,
  utcOffset: 1,
  dst: true,
  date: '2026-06-21',
  minutes: 15 * 60,
  north: 0,
  liveShadows: true,
};

/** Villes proposées (lieu du projet). */
export const SUN_PLACES: { name: string; latitude: number; longitude: number; utcOffset: number }[] = [
  { name: 'Lille', latitude: 50.63, longitude: 3.06, utcOffset: 1 },
  { name: 'Paris', latitude: 48.86, longitude: 2.35, utcOffset: 1 },
  { name: 'Strasbourg', latitude: 48.58, longitude: 7.75, utcOffset: 1 },
  { name: 'Rennes', latitude: 48.11, longitude: -1.68, utcOffset: 1 },
  { name: 'Nantes', latitude: 47.22, longitude: -1.55, utcOffset: 1 },
  { name: 'Lyon', latitude: 45.76, longitude: 4.84, utcOffset: 1 },
  { name: 'Bordeaux', latitude: 44.84, longitude: -0.58, utcOffset: 1 },
  { name: 'Toulouse', latitude: 43.6, longitude: 1.44, utcOffset: 1 },
  { name: 'Montpellier', latitude: 43.61, longitude: 3.88, utcOffset: 1 },
  { name: 'Marseille', latitude: 43.3, longitude: 5.37, utcOffset: 1 },
  { name: 'Nice', latitude: 43.7, longitude: 7.27, utcOffset: 1 },
  { name: 'Ajaccio', latitude: 41.93, longitude: 8.74, utcOffset: 1 },
  { name: 'Bruxelles', latitude: 50.85, longitude: 4.35, utcOffset: 1 },
  { name: 'Liège', latitude: 50.63, longitude: 5.57, utcOffset: 1 },
  { name: 'Luxembourg', latitude: 49.61, longitude: 6.13, utcOffset: 1 },
  { name: 'Genève', latitude: 46.2, longitude: 6.14, utcOffset: 1 },
  { name: 'Montréal', latitude: 45.5, longitude: -73.57, utcOffset: -5 },
  { name: 'Fort-de-France', latitude: 14.6, longitude: -61.07, utcOffset: -4 },
  { name: 'Saint-Denis (Réunion)', latitude: -20.88, longitude: 55.45, utcOffset: 4 },
];

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const RAD = Math.PI / 180;

export function sanitizeSun(s: Partial<SunSettings> | undefined): SunSettings {
  const v = { ...DEFAULT_SUN, ...(s ?? {}) };
  const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  return {
    enabled: !!v.enabled,
    place: typeof v.place === 'string' ? v.place : DEFAULT_SUN.place,
    latitude: clamp(num(v.latitude, DEFAULT_SUN.latitude), -90, 90),
    longitude: clamp(num(v.longitude, DEFAULT_SUN.longitude), -180, 180),
    utcOffset: clamp(num(v.utcOffset, 1), -12, 14),
    dst: v.dst !== false,
    date: /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? v.date : DEFAULT_SUN.date,
    minutes: Math.round(clamp(num(v.minutes, DEFAULT_SUN.minutes), 0, 1439)),
    north: ((num(v.north, 0) % 360) + 360) % 360,
    liveShadows: v.liveShadows !== false,
  };
}

/** Dernier dimanche d'un mois (jour du mois). */
function lastSunday(year: number, month: number): number {
  const last = new Date(Date.UTC(year, month, 0)); // dernier jour du mois (month = 1–12)
  return last.getUTCDate() - last.getUTCDay();
}

/** Heure d'été européenne en vigueur ce jour-là (changement à 1 h UTC, approché au jour). */
export function europeanSummerTime(date: string): boolean {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  if (m < 3 || m > 10) return false;
  if (m > 3 && m < 10) return true;
  const ls = lastSunday(y, m);
  return m === 3 ? d >= ls : d < ls;
}

/** Décalage horaire en vigueur (heures). */
export function effectiveOffset(s: Pick<SunSettings, 'utcOffset' | 'dst' | 'date'>): number {
  return s.utcOffset + (s.dst && europeanSummerTime(s.date) ? 1 : 0);
}

/** Jours juliens depuis J2000.0 d'un instant UTC. */
function daysSinceJ2000(date: string, utcMinutes: number): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const ms = Date.UTC(y, m - 1, d) + utcMinutes * 60000;
  return ms / 86400000 - 10957.5; // 2000-01-01 12:00 UTC
}

/**
 * Position du soleil : azimut (degrés depuis le nord, sens horaire : 90 = est, 180 = sud) et
 * hauteur au-dessus de l'horizon (degrés, négative la nuit).
 */
export function sunPosition(s: Pick<SunSettings, 'latitude' | 'longitude' | 'utcOffset' | 'dst' | 'date' | 'minutes'>): { azimuth: number; elevation: number } {
  const utc = s.minutes - effectiveOffset(s) * 60;
  const n = daysSinceJ2000(s.date, utc);
  const L = (280.46 + 0.9856474 * n) % 360; // longitude moyenne
  const g = ((357.528 + 0.9856003 * n) % 360) * RAD; // anomalie moyenne
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD; // longitude écliptique
  const eps = (23.439 - 4e-7 * n) * RAD;
  const decl = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  // temps sidéral local → angle horaire
  const gmst = (280.46061837 + 360.98564736629 * n) % 360;
  const H = ((gmst + s.longitude) * RAD - ra);
  const phi = s.latitude * RAD;
  const sinEl = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(H);
  const el = Math.asin(clamp(sinEl, -1, 1));
  const az = Math.atan2(-Math.sin(H), Math.tan(decl) * Math.cos(phi) - Math.sin(phi) * Math.cos(H));
  const azimuth = ((az / RAD) % 360 + 360) % 360;
  return { azimuth, elevation: el / RAD };
}

/**
 * Direction vers le soleil dans le repère du dessin (vecteur unitaire, Z vers le haut), selon
 * l'angle du nord du plan. Renvoie aussi la hauteur (degrés) : sous l'horizon, pas d'ombres.
 */
export function sunDirection(s: SunSettings): { dir: Vec3; elevation: number; azimuth: number } {
  const { azimuth, elevation } = sunPosition(s);
  const t = s.north * RAD;
  // nord et est du site dans le plan du dessin (nord tourné de `north` degrés dans le sens horaire)
  const nx = Math.sin(t), ny = Math.cos(t);
  const ex = Math.cos(t), ey = -Math.sin(t);
  const a = azimuth * RAD, e = Math.max(elevation, -5) * RAD;
  const h = Math.cos(e);
  return {
    dir: { x: h * (Math.cos(a) * nx + Math.sin(a) * ex), y: h * (Math.cos(a) * ny + Math.sin(a) * ey), z: Math.sin(e) },
    elevation,
    azimuth,
  };
}

/**
 * Couleur et force de la lumière du soleil selon sa hauteur : blanc chaud en journée, orangé
 * près de l'horizon, éteint sous l'horizon. `strength` va de 0 à 1.
 */
export function sunTint(elevation: number): { color: string; strength: number } {
  if (elevation <= -0.5) return { color: '#ff8a3d', strength: 0 };
  const k = clamp(elevation / 20, 0, 1); // 0 à l'horizon → 1 à 20°
  const lerp = (a: number, b: number) => Math.round(a + (b - a) * k);
  const r = 255, gg = lerp(150, 244), b = lerp(80, 230);
  const hex = (v: number) => v.toString(16).padStart(2, '0');
  return { color: `#${hex(r)}${hex(gg)}${hex(b)}`, strength: clamp((elevation + 0.5) / 8, 0, 1) * (0.55 + 0.45 * k) };
}

/** « 14:05 » */
export function formatMinutes(m: number): string {
  const h = Math.floor(m / 60), mm = Math.round(m % 60);
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** « 14:05 » ou « 14h05 » ou « 14 » → minutes ; null si illisible. */
export function parseMinutes(s: string): number | null {
  const m = /^\s*(\d{1,2})(?:\s*[:hH]\s*(\d{1,2})?)?\s*$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]), mm = Number(m[2] ?? 0);
  if (h > 23 || mm > 59) return null;
  return h * 60 + mm;
}

/** Lever et coucher (minutes locales) du jour, par recherche sur la journée ; null si jour/nuit polaire. */
export function sunriseSunset(s: SunSettings): { rise: number; set: number } | null {
  let rise: number | null = null, set: number | null = null;
  let prev = sunPosition({ ...s, minutes: 0 }).elevation;
  for (let m = 5; m <= 1440; m += 5) {
    const el = sunPosition({ ...s, minutes: m }).elevation;
    if (prev < 0 && el >= 0 && rise === null) rise = m - 5 + (5 * -prev) / (el - prev);
    if (prev >= 0 && el < 0) set = m - 5 + (5 * prev) / (prev - el);
    prev = el;
  }
  return rise !== null && set !== null ? { rise: Math.round(rise), set: Math.round(set) } : null;
}
