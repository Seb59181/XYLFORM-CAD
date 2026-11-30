/**
 * Ordre de tracé des objets 2D : chaque objet a un niveau (`order`, 0 par défaut) ; à niveau
 * égal, les remplissages passent derrière les traits et les textes devant, puis l'ordre du
 * document départage. « Premier plan » / « Arrière-plan » changent le niveau, « Avancer » /
 * « Reculer » font passer l'objet juste devant / derrière l'objet qui le chevauche.
 * Le même ordre sert à l'écran, à l'impression, au PDF et aux présentations.
 */
import type { Entity } from './document/Document';
import { entityBBox } from './entities/geometry';

export type DrawOrderMove = 'front' | 'back' | 'forward' | 'backward';

/** Place relative d'un type d'objet à niveau égal : remplissage −1, trait 0, texte / cote +1. */
export function typeRank(e: Entity): number {
  if (e.type === 'HATCH') return -1;
  if (e.type === 'TEXT' || e.type === 'DIMENSION') return 1;
  return 0;
}

export const levelOf = (e: Entity): number => e.order ?? 0;

/** Clé de tri : niveau, puis type. */
export const drawKey = (e: Entity): number => levelOf(e) * 3 + typeRank(e);

/** Objets triés du plus éloigné (tracé en premier) au plus proche ; tri stable. */
export function drawSorted<T extends Entity>(list: readonly T[]): T[] {
  return list
    .map((e, i) => ({ e, i, k: drawKey(e) }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map((x) => x.e);
}

type Box = { x0: number; y0: number; x1: number; y1: number };

function boxOf(e: Entity): Box | null {
  const b = entityBBox(e);
  return b ? { x0: b.min.x, y0: b.min.y, x1: b.max.x, y1: b.max.y } : null;
}

const overlaps = (a: Box, b: Box) => a.x1 >= b.x0 && b.x1 >= a.x0 && a.y1 >= b.y0 && b.y1 >= a.y0;

/**
 * Nouvel ordre du document après un déplacement dans l'ordre de tracé : renvoie la liste
 * complète réordonnée et le niveau à donner à chaque objet déplacé (null si rien ne change).
 */
export function planDrawOrder(all: readonly Entity[], handles: readonly string[], move: DrawOrderMove): { list: Entity[]; levels: Map<string, number> } | null {
  const set = new Set(handles);
  const moved = all.filter((e) => set.has(e.handle) && e.type !== '3DSOLID');
  if (!moved.length) return null;
  const others = all.filter((e) => !set.has(e.handle));
  const flat = others.filter((e) => e.type !== '3DSOLID');
  const levels = new Map<string, number>();
  if (move === 'front' || move === 'back') {
    const ls = flat.map(levelOf);
    const lvl = move === 'front' ? (ls.length ? Math.max(...ls) + 1 : 1) : ls.length ? Math.min(...ls) - 1 : -1;
    for (const e of moved) levels.set(e.handle, lvl);
    return { list: move === 'front' ? [...others, ...moved] : [...moved, ...others], levels };
  }
  // Avancer / Reculer : l'objet voisin (dans l'ordre de tracé) qui chevauche la sélection
  const boxes = moved.map(boxOf).filter((b): b is Box => !!b);
  const sel = boxes.length ? boxes.reduce((m, b) => ({ x0: Math.min(m.x0, b.x0), y0: Math.min(m.y0, b.y0), x1: Math.max(m.x1, b.x1), y1: Math.max(m.y1, b.y1) })) : null;
  const sorted = drawSorted([...all.filter((e) => e.type !== '3DSOLID')]);
  const idx = sorted.map((e, i) => (set.has(e.handle) ? i : -1)).filter((i) => i >= 0);
  const hit = (e: Entity) => {
    if (set.has(e.handle)) return false;
    const b = boxOf(e);
    return !sel || !b || overlaps(sel, b);
  };
  let target: Entity | undefined;
  if (move === 'forward') target = sorted.slice(Math.max(...idx) + 1).find(hit);
  else target = [...sorted.slice(0, Math.min(...idx))].reverse().find(hit);
  if (!target) return null;
  const tk = drawKey(target);
  for (const e of moved) {
    // niveau minimal (forward) / maximal (backward) qui place l'objet du bon côté de la cible
    let l = levelOf(target);
    if (move === 'forward') while (l * 3 + typeRank(e) < tk) l++;
    else while (l * 3 + typeRank(e) > tk) l--;
    levels.set(e.handle, l);
  }
  const at = others.indexOf(target);
  const list = move === 'forward' ? [...others.slice(0, at + 1), ...moved, ...others.slice(at + 1)] : [...others.slice(0, at), ...moved, ...others.slice(at)];
  return { list, levels };
}
