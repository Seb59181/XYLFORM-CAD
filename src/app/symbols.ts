/**
 * Bibliothèque personnelle de symboles (palette « Symboles ») : des blocs rangés en groupes,
 * gardés sur l'ordinateur et disponibles dans tous les dessins. On y ajoute ses propres
 * symboles (objets choisis dans le dessin, ou bloc existant), on les classe, renomme, retire,
 * et l'on partage la bibliothèque par un fichier .json. Quelques symboles d'exemple sont
 * proposés au premier usage (supprimables).
 */
import type { Vec3 } from '../core/commands/types';
import type { NewEntity } from '../core/document/Document';
import { curvePoints } from '../core/entities/geometry';

export interface StoredComponent {
  name: string;
  /** Groupe de la palette ; absent = « Mes symboles ». */
  group?: string;
  entities: NewEntity[];
  layers: { name: string; color: string; visible: boolean }[];
  savedAt: number;
}

const LIB_KEY = 'xylform.components';
const GROUPS_KEY = 'xylform.componentGroups';
const SEEDED_KEY = 'xylform.componentsSeeded';
export const DEFAULT_GROUP = 'Mes symboles';

const listeners = new Set<() => void>();
/** Abonnement aux changements de la bibliothèque (palette). */
export function onLibraryChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function readLibrary(): StoredComponent[] {
  try {
    if (!localStorage.getItem(SEEDED_KEY)) {
      localStorage.setItem(SEEDED_KEY, '1');
      const raw0 = localStorage.getItem(LIB_KEY);
      const cur = raw0 ? (JSON.parse(raw0) as StoredComponent[]) : [];
      localStorage.setItem(LIB_KEY, JSON.stringify([...cur, ...starterSymbols().filter((s) => !cur.some((c) => c.name === s.name))]));
    }
    const raw = localStorage.getItem(LIB_KEY);
    return raw ? (JSON.parse(raw) as StoredComponent[]) : [];
  } catch {
    return [];
  }
}

export function writeLibrary(list: StoredComponent[]): boolean {
  try {
    localStorage.setItem(LIB_KEY, JSON.stringify(list));
    listeners.forEach((f) => f());
    return true;
  } catch {
    return false;
  }
}

/** Groupes de la palette, dans l'ordre choisi (les groupes vides sont gardés). */
export function readGroups(lib = readLibrary()): string[] {
  let stored: string[] = [];
  try {
    stored = JSON.parse(localStorage.getItem(GROUPS_KEY) ?? '[]') as string[];
  } catch {
    /* stockage indisponible */
  }
  const used = lib.map((c) => c.group || DEFAULT_GROUP);
  return [...new Set([...stored, ...used])];
}

export function writeGroups(groups: string[]): void {
  try {
    localStorage.setItem(GROUPS_KEY, JSON.stringify([...new Set(groups)]));
    listeners.forEach((f) => f());
  } catch {
    /* stockage indisponible */
  }
}

/** Ajoute ou remplace un symbole (même nom). */
export function putSymbol(c: StoredComponent): boolean {
  const lib = readLibrary().filter((x) => x.name.toLowerCase() !== c.name.toLowerCase());
  const g = c.group || DEFAULT_GROUP;
  if (!readGroups(lib).includes(g)) writeGroups([...readGroups(lib), g]);
  return writeLibrary([...lib, c]);
}

/** Fichier de partage de la bibliothèque. */
export function exportLibrary(): string {
  const lib = readLibrary();
  return JSON.stringify({ format: 'xylform-symboles', version: 1, groups: readGroups(lib), symbols: lib }, null, 1);
}

/** Lit un fichier de bibliothèque ; les symboles de même nom sont remplacés. Renvoie le nombre importé. */
export function importLibrary(text: string): number {
  const data = JSON.parse(text) as { format?: string; groups?: string[]; symbols?: StoredComponent[] };
  if (data.format !== 'xylform-symboles' || !Array.isArray(data.symbols)) throw new Error('Ce fichier n’est pas une bibliothèque de symboles Xylform CAD.');
  const incoming = data.symbols.filter((s) => s && typeof s.name === 'string' && Array.isArray(s.entities));
  const names = new Set(incoming.map((s) => s.name.toLowerCase()));
  const lib = readLibrary().filter((c) => !names.has(c.name.toLowerCase()));
  writeGroups([...readGroups(lib), ...(data.groups ?? []), ...incoming.map((s) => s.group || DEFAULT_GROUP)]);
  writeLibrary([...lib, ...incoming.map((s) => ({ ...s, layers: s.layers ?? [], savedAt: s.savedAt ?? Date.now() }))]);
  return incoming.length;
}

/** Vignette SVG (chemins) d'un symbole, ajustée au carré `size`. */
export function symbolThumb(c: StoredComponent, size = 56): { paths: string[]; viewBox: string } {
  const polys: Vec3[][] = [];
  for (const e of c.entities) {
    try {
      polys.push(...curvePoints({ ...e, handle: '', layer: e.layer ?? '0' } as never));
    } catch {
      /* objet sans tracé */
    }
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const pl of polys) for (const p of pl) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
  if (!Number.isFinite(x0)) return { paths: [], viewBox: `0 0 ${size} ${size}` };
  const span = Math.max(x1 - x0, y1 - y0, 1e-9);
  const k = (size * 0.84) / span;
  const ox = (size - (x1 - x0) * k) / 2, oy = (size - (y1 - y0) * k) / 2;
  const paths = polys.filter((pl) => pl.length > 1).map((pl) => pl.map((p, i) => `${i ? 'L' : 'M'}${(ox + (p.x - x0) * k).toFixed(1)} ${(size - oy - (p.y - y0) * k).toFixed(1)}`).join(''));
  return { paths, viewBox: `0 0 ${size} ${size}` };
}

// ---------------------------------------------------------------------------
// Symboles d'exemple (unités du dessin = mm, point de base au centre)
// ---------------------------------------------------------------------------

const P = (x: number, y: number): Vec3 => ({ x, y, z: 0 });
const line = (a: Vec3, b: Vec3): NewEntity => ({ type: 'LINE', start: a, end: b }) as NewEntity;
const circle = (c: Vec3, r: number): NewEntity => ({ type: 'CIRCLE', center: c, radius: r }) as NewEntity;
const arc = (c: Vec3, r: number, a0: number, a1: number): NewEntity => ({ type: 'ARC', center: c, radius: r, startAngle: (a0 * Math.PI) / 180, endAngle: (a1 * Math.PI) / 180 }) as NewEntity;
const poly = (pts: Vec3[], closed = true): NewEntity => ({ type: 'POLYLINE', points: pts, closed }) as NewEntity;
const text = (at: Vec3, t: string, h: number): NewEntity => ({ type: 'TEXT', position: at, text: t, height: h, rotation: 0, align: 'center' }) as NewEntity;

function starterSymbols(): StoredComponent[] {
  const now = Date.now();
  const mk = (name: string, group: string, entities: NewEntity[]): StoredComponent => ({ name, group, entities, layers: [], savedAt: now });
  return [
    mk('Nord', 'Exemples — repères', [circle(P(0, 0), 20), poly([P(0, 18), P(-8, -12), P(0, -6), P(8, -12)]), text(P(0, 24), 'N', 8)]),
    mk('Repère de coupe', 'Exemples — repères', [circle(P(0, 0), 10), line(P(-10, 0), P(10, 0)), text(P(0, 2.5), 'A', 5), poly([P(10, -2), P(22, 0), P(10, 2)])]),
    mk('Niveau', 'Exemples — repères', [poly([P(-6, 6), P(6, 6), P(0, 0)]), line(P(-6, 0), P(30, 0)), text(P(18, 2), '±0,00', 3.5)]),
    mk('Prise de courant', 'Exemples — électricité', [arc(P(0, 0), 6, 0, 180), line(P(-6, 0), P(6, 0)), line(P(0, -8), P(0, 0))]),
    mk('Interrupteur', 'Exemples — électricité', [circle(P(0, 0), 3), line(P(2.1, 2.1), P(9, 9)), line(P(9, 9), P(11, 7))]),
    mk('Point lumineux', 'Exemples — électricité', [circle(P(0, 0), 6), line(P(-4.2, -4.2), P(4.2, 4.2)), line(P(-4.2, 4.2), P(4.2, -4.2))]),
    mk('Lavabo', 'Exemples — sanitaires', [poly([P(-300, -225), P(300, -225), P(300, 225), P(-300, 225)]), arc(P(0, 0), 190, 180, 360), line(P(-190, 0), P(190, 0)), circle(P(0, 120), 20)]),
    mk('WC', 'Exemples — sanitaires', [poly([P(-200, 0), P(200, 0), P(200, 180), P(-200, 180)]), { type: 'ELLIPSE', center: P(0, -230), majorAxis: P(0, 260), ratio: 0.7 } as NewEntity]),
    mk('Porte 90', 'Exemples — menuiseries', [line(P(0, 0), P(0, 900)), arc(P(0, 0), 900, 0, 90), line(P(0, 0), P(900, 0))]),
  ];
}
