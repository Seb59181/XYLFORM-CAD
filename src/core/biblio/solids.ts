/**
 * Pièces 3D des bibliothèques : forme du noyau gardée en base64, arêtes allégées pour la vignette
 * et l'aperçu de pose, matrice de pose (point, rotation autour de Z, échelle).
 */
import type { Vec3 } from '../commands/types';
import type { Affine } from '../../kernel/protocol';
import { apply, multiply, rotationZ, scaling, translation } from '../math/affine';
import type { BiblioSolid, BiblioSymbol } from './library';

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

export function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Arêtes d'un affichage du noyau (polylignes concaténées). */
export interface EdgeSource {
  edgePoints: ArrayLike<number>;
  edgeOffsets: ArrayLike<number>;
  bbox: { min: Vec3; max: Vec3 };
}

/** Les 12 arêtes d'une boîte (corps sans arêtes : maillage importé). */
function boxEdges(b: { min: Vec3; max: Vec3 }): Vec3[][] {
  const c = (i: number): Vec3 => ({ x: i & 1 ? b.max.x : b.min.x, y: i & 2 ? b.max.y : b.min.y, z: i & 4 ? b.max.z : b.min.z });
  const pairs = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  return pairs.map(([a, k]) => [c(a!), c(k!)]);
}

/**
 * Arêtes d'un solide passées par `m`, allégées à `budget` sommets au plus (une arête garde
 * toujours ses deux bouts). Sans arêtes : le cadre de la boîte englobante.
 */
export function solidEdges(d: EdgeSource, m: Affine, budget = 2400): number[][] {
  const lines: Vec3[][] = [];
  const off = Array.from(d.edgeOffsets);
  const n = d.edgePoints.length / 3;
  for (let i = 0; i < off.length; i++) {
    const a = off[i]!, b = i + 1 < off.length ? off[i + 1]! : n;
    if (b - a < 2) continue;
    const pl: Vec3[] = [];
    for (let k = a; k < b; k++) pl.push({ x: d.edgePoints[3 * k]!, y: d.edgePoints[3 * k + 1]!, z: d.edgePoints[3 * k + 2]! });
    lines.push(pl);
  }
  const src = lines.length ? lines : boxEdges(d.bbox);
  const total = src.reduce((t, l) => t + l.length, 0);
  const step = Math.max(1, Math.ceil(total / budget));
  const r = (v: number) => Math.round(v * 1e4) / 1e4;
  return src.map((pl) => {
    const kept = step === 1 ? pl : pl.filter((_, i) => i % step === 0 || i === pl.length - 1);
    return kept.flatMap((p) => {
      const q = apply(m, p);
      return [r(q.x), r(q.y), r(q.z)];
    });
  });
}

/** Boîte englobante d'arêtes (x,y,z à la suite). */
export function edgesBox(edges: number[][]): { min: Vec3; max: Vec3 } {
  const min = { x: Infinity, y: Infinity, z: Infinity }, max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const e of edges)
    for (let i = 0; i + 2 < e.length; i += 3) {
      min.x = Math.min(min.x, e[i]!), min.y = Math.min(min.y, e[i + 1]!), min.z = Math.min(min.z, e[i + 2]!);
      max.x = Math.max(max.x, e[i]!), max.y = Math.max(max.y, e[i + 1]!), max.z = Math.max(max.z, e[i + 2]!);
    }
  return Number.isFinite(min.x) ? { min, max } : { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
}

/** Pose d'un symbole : échelle autour du point de base, rotation autour de Z, puis point d'insertion. */
export function placementMatrix(at: Vec3, rotation: number, scale: number): Affine {
  const o = { x: 0, y: 0, z: 0 };
  return multiply(translation(at), multiply(rotationZ(o, rotation), scaling(o, scale)));
}

/** Arêtes des pièces 3D posées par `m` (aperçu pendant la pose). */
export function placedEdges(solids: BiblioSolid[], m: Affine): Vec3[][] {
  return solids.flatMap((s) =>
    s.edges.map((e) => {
      const pl: Vec3[] = [];
      for (let i = 0; i + 2 < e.length; i += 3) pl.push(apply(m, { x: e[i]!, y: e[i + 1]!, z: e[i + 2]! }));
      return pl;
    }),
  );
}

const C30 = Math.cos(Math.PI / 6), S30 = 0.5;

/** Arêtes en vue isométrique, à plat (vignette de la palette). */
export function isoLines(solids: BiblioSolid[]): Vec3[][] {
  return solids.flatMap((s) =>
    s.edges.map((e) => {
      const pl: Vec3[] = [];
      for (let i = 0; i + 2 < e.length; i += 3) {
        const x = e[i]!, y = e[i + 1]!, z = e[i + 2]!;
        pl.push({ x: (x - y) * C30, y: (x + y) * S30 + z, z: 0 });
      }
      return pl;
    }),
  );
}

/** Le symbole a-t-il des pièces 3D ? */
export const has3d = (s: Pick<BiblioSymbol, 'solids'>): boolean => !!s.solids?.length;
