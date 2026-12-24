/**
 * Lecture d'un plan d'architecte (DWG/DXF ouvert ou fond de plan) : murs reconnus aux traits
 * parallèles des calques de murs, portes (arc de débattement), fenêtres (traits dans la baie) et
 * passages (tableaux sans menuiserie), pièces fermées au droit des ouvertures, avec leur nom lu
 * sur le plan (« Chambre 1 », « SDB »…), leur usage et leur aire.
 *
 * Tout se calcule en unités du dessin ; `mmPerUnit` donne l'échelle (seuils exprimés en mm).
 * Quand l'unité du fichier est douteuse, `detectPlanAuto` essaie mm, cm et m et garde celle qui
 * reconnaît le mieux les pièces (aires écrites sur le plan comprises).
 */
import type { Entity } from '../document/Document';
import { curvePoints } from '../entities/geometry';

export interface P2 {
  x: number;
  y: number;
}

export type LayerRole = 'wall' | 'door' | 'window' | 'other' | 'ignore';

export interface SourceSeg {
  a: P2;
  b: P2;
  layer: string;
}

export interface SourceArc {
  c: P2;
  r: number;
  /** Angle de départ et balayage (rad, sens trigo positif). */
  a0: number;
  sweep: number;
  layer: string;
}

export interface SourceText {
  at: P2;
  text: string;
  layer: string;
}

export interface PlanSource {
  segs: SourceSeg[];
  arcs: SourceArc[];
  texts: SourceText[];
}

export interface DetectOptions {
  mmPerUnit: number;
  /** Rôle forcé des calques (sinon deviné d'après leur nom). */
  roles?: Record<string, LayerRole>;
}

export interface DetectedWall {
  a: P2;
  b: P2;
  thickness: number;
  side: 'ext' | 'int' | 'lnc';
}

export type DetectedOpeningType = 'door' | 'window' | 'frenchWindow' | 'passage';

export interface DetectedOpening {
  wall: number;
  type: DetectedOpeningType;
  /** Début de la baie le long du mur (depuis `a`) et largeur. */
  at: number;
  width: number;
  /** Côté d'ouverture d'une porte (1 : à gauche de a→b). */
  swing: 1 | -1;
}

export interface DetectedRoom {
  pts: P2[];
  name: string;
  usage: string;
  areaM2: number;
  /** Aire écrite sur le plan (m²), si un texte la donne dans la pièce. */
  areaText?: number;
  /** Aucun nom lu : à vérifier. */
  unnamed: boolean;
  labelAt?: P2;
}

export interface DetectResult {
  mmPerUnit: number;
  walls: DetectedWall[];
  openings: DetectedOpening[];
  rooms: DetectedRoom[];
  /** Balcons, loggias, terrasses : fermés mais hors logement. */
  exteriors: { name: string; pts: P2[]; areaM2: number }[];
  wallLayers: string[];
  /** Pièces dont l'aire lue sur le plan concorde (±10 %). */
  areaMatches: number;
}

// ---------------------------------------------------------------------------------------------
// Textes : calques, noms des pièces
// ---------------------------------------------------------------------------------------------

export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’'`_\-./\\|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const words = (s: string) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

/** Rôle d'un calque d'après son nom (conventions françaises et internationales courantes). */
export function layerRole(name: string): LayerRole {
  // arcs de porte d'un PDF, dessinés en tirets et reconstitués (pdfVector)
  if (name === 'PDF-Arcs en tirets') return 'door';
  const w = words(name);
  const has = (...k: string[]) => w.some((x) => k.some((y) => x === y || (y.length > 4 && x.startsWith(y))));
  if (has('patt', 'pat', 'hatch', 'hach', 'hachure', 'hachures', 'motif', 'remplissage', 'fill', 'dims', 'dim', 'cot', 'cote', 'cotes', 'cotation', 'iden', 'text', 'texte', 'textes', 'tag', 'axe', 'axes', 'grid', 'trame', 'defpoints', 'cadres', 'hdln', 'cache', 'caches', 'hidden')) return 'ignore';
  if (has('door', 'doors', 'porte', 'portes')) return 'door';
  if (has('glaz', 'window', 'windows', 'fenetre', 'fenetres', 'vitrage', 'vitrages', 'baie', 'baies', 'chassis', 'menuiserie', 'menuiseries', 'mur rideau')) return 'window';
  if (has('wall', 'walls', 'mur', 'murs', 'cloison', 'cloisons', 'voile', 'voiles', 'maconnerie', 'maconneries', 'doublage', 'doublages', 'beton', 'parpaing', 'brique', 'porteur', 'porteurs', 'partition', 'partitions', 'refend', 'refends', 'facade', 'facades', 'poteau', 'poteaux', 'column', 'cols')) return 'wall';
  return 'other';
}

/** Usage (ids de ROOM_USAGES), « exterieur » pour un balcon ou une terrasse, null si le texte n'est pas un nom de pièce. */
export function roomUsageOf(text: string): string | null {
  const t = ` ${fold(text).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ')} `;
  const test = (re: RegExp) => re.test(t);
  if (test(/ (balcon|loggia|terrasse|jardin|cour|patio|coursive|perron) /)) return 'exterieur';
  const living = test(/ (sejour|salon|living|salle a manger|sam|piece de vie|pdv) /);
  if (living && test(/ (cuisine|kitchenette|cuis) /)) return 'sejourcuisine';
  if (living) return 'sejour';
  if (test(/ (chambre|chambres|chbre|chb|ch \d+|ch\d+|suite parentale) /)) return 'chambre';
  if (test(/ (cuisine|kitchenette|coin cuisine|cuis) /)) return 'cuisine';
  if (test(/ (salle de bain|salle de bains|salles de bains|sdb|salle d eau|sde|salle de douche|douche|bains) /)) return 'sdb';
  if (test(/ (wc|w c|toilette|toilettes|sanitaire|sanitaires) /)) return 'wc';
  if (test(/ (bureau|office|etude) /)) return 'bureau';
  if (test(/ (commun|communs|commune|communes|parties communes|ascenseur|palier d etage) /)) return 'commun';
  if (test(/ (entree|degagement|degt|dgt|deg|couloir|circulation|circ|hall|palier|vestibule|sas|escalier|esc) /)) return 'circulation';
  if (test(/ (cellier|buanderie|lingerie|rangement|rangements|rgt|placard|placards|pl|dressing|local technique|chaufferie|cave|debarras|cellier buanderie) /)) return 'cellier';
  if (test(/ (garage|parking|box|atelier) /)) return 'garage';
  return null;
}

/** Aire écrite sur le plan (« 12,5 m² », « 14.93 », « S = 9,80 m2 »), null sinon. */
export function areaOf(text: string): number | null {
  const m = /^\s*(?:s(?:urf(?:ace)?)?\s*[=:]?\s*)?(\d{1,4}(?:[.,]\d{1,3})?)\s*(?:m²|m2|m 2)?\s*$/i.exec(text.trim());
  if (!m) return null;
  const v = parseFloat(m[1]!.replace(',', '.'));
  return v > 0.3 && v < 5000 ? v : null;
}

// ---------------------------------------------------------------------------------------------
// Géométrie
// ---------------------------------------------------------------------------------------------

const sub = (a: P2, b: P2): P2 => ({ x: a.x - b.x, y: a.y - b.y });
const len = (v: P2) => Math.hypot(v.x, v.y);
const dot = (a: P2, b: P2) => a.x * b.x + a.y * b.y;
const cross = (a: P2, b: P2) => a.x * b.y - a.y * b.x;

export function polyArea(pts: P2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
    s += p.x * q.y - q.x * p.y;
  }
  return s / 2;
}

export function inPoly(p: P2, pts: P2[]): boolean {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!, b = pts[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** Point bien à l'intérieur d'un contour (milieu de la plus large traversée horizontale). */
export function interiorPoint(pts: P2[]): P2 {
  let y0 = Infinity, y1 = -Infinity;
  for (const p of pts) (y0 = Math.min(y0, p.y)), (y1 = Math.max(y1, p.y));
  let best: P2 | null = null, bw = -1;
  for (const f of [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9]) {
    const y = y0 + (y1 - y0) * f;
    const xs: number[] = [];
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i]!, b = pts[j]!;
      if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
    }
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const w = xs[k + 1]! - xs[k]!;
      if (w > bw) (bw = w), (best = { x: (xs[k]! + xs[k + 1]!) / 2, y });
    }
  }
  return best ?? pts[0]!;
}

/** Index par cases d'objets à emprise rectangulaire. */
class Grid<T> {
  private cells = new Map<string, T[]>();
  constructor(private size: number) {}
  private key(i: number, j: number) {
    return `${i},${j}`;
  }
  insert(item: T, x0: number, y0: number, x1: number, y1: number): void {
    const s = this.size;
    const i0 = Math.floor(x0 / s), i1 = Math.floor(x1 / s), j0 = Math.floor(y0 / s), j1 = Math.floor(y1 / s);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4000) return this.insert(item, x0, y0, x0, y0);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const k = this.key(i, j);
        const c = this.cells.get(k);
        if (c) c.push(item);
        else this.cells.set(k, [item]);
      }
  }
  query(x0: number, y0: number, x1: number, y1: number): Set<T> {
    const s = this.size;
    const out = new Set<T>();
    const i0 = Math.floor(x0 / s), i1 = Math.floor(x1 / s), j0 = Math.floor(y0 / s), j1 = Math.floor(y1 / s);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 40000) {
      for (const c of this.cells.values()) for (const t of c) out.add(t);
      return out;
    }
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const t of this.cells.get(this.key(i, j)) ?? []) out.add(t);
    return out;
  }
  /** Tous les éléments (une fois chacun). */
  all(): Set<T> {
    const out = new Set<T>();
    for (const c of this.cells.values()) for (const t of c) out.add(t);
    return out;
  }
}

/** Ligne support d'un tronçon : angle ramené dans [−0,5°, 180° − 0,5°[, distance à l'origine. */
interface Line {
  /** Direction unitaire. */
  d: P2;
  /** Normale à gauche. */
  n: P2;
  /** Position de la ligne le long de la normale. */
  c: number;
  theta: number;
}

const HALF_DEG = (0.5 * Math.PI) / 180;

function lineOf(a: P2, b: P2): Line {
  let d = sub(b, a);
  const L = len(d) || 1;
  d = { x: d.x / L, y: d.y / L };
  let theta = Math.atan2(d.y, d.x);
  if (theta < -HALF_DEG) theta += Math.PI;
  if (theta >= Math.PI - HALF_DEG) theta -= Math.PI;
  d = { x: Math.cos(theta), y: Math.sin(theta) };
  const n = { x: -d.y, y: d.x };
  return { d, n, c: dot(n, a), theta };
}

interface Piece {
  line: Line;
  /** Axe : position le long de la normale ; intervalle le long de la direction. */
  c: number;
  s0: number;
  s1: number;
  t: number;
}

// ---------------------------------------------------------------------------------------------
// Détection
// ---------------------------------------------------------------------------------------------

interface WSeg {
  a: P2;
  b: P2;
  line: Line;
  s0: number;
  s1: number;
  L: number;
}

function wallSegs(src: PlanSource, isWall: (l: string) => boolean, minLen: number): WSeg[] {
  const seen = new Set<string>();
  const out: WSeg[] = [];
  for (const s of src.segs) {
    if (!isWall(s.layer)) continue;
    const L = len(sub(s.b, s.a));
    if (L < minLen) continue;
    const k = [s.a.x, s.a.y, s.b.x, s.b.y].map((v) => Math.round(v * 1000)).join(',');
    const k2 = [s.b.x, s.b.y, s.a.x, s.a.y].map((v) => Math.round(v * 1000)).join(',');
    if (seen.has(k) || seen.has(k2)) continue;
    seen.add(k);
    const line = lineOf(s.a, s.b);
    const sa = dot(line.d, s.a), sb = dot(line.d, s.b);
    out.push({ a: s.a, b: s.b, line, s0: Math.min(sa, sb), s1: Math.max(sa, sb), L });
  }
  return out;
}

const angleClose = (a: Line, b: Line, tol: number) => {
  const d = Math.abs(a.theta - b.theta);
  return d < tol || Math.abs(d - Math.PI) < tol;
};

/** Tronçons de murs : paires de traits parallèles en vis-à-vis, sans trait entre eux. */
function wallPieces(segs: WSeg[], mm: (v: number) => number): Piece[] {
  const minT = mm(45), maxT = mm(500), minOverlap = mm(120);
  const grid = new Grid<number>(mm(1500));
  segs.forEach((s, i) => grid.insert(i, Math.min(s.a.x, s.b.x), Math.min(s.a.y, s.b.y), Math.max(s.a.x, s.b.x), Math.max(s.a.y, s.b.y)));
  const tol = (1.5 * Math.PI) / 180;
  const pieces: Piece[] = [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    const near = grid.query(Math.min(s.a.x, s.b.x) - maxT, Math.min(s.a.y, s.b.y) - maxT, Math.max(s.a.x, s.b.x) + maxT, Math.max(s.a.y, s.b.y) + maxT);
    // candidats parallèles de chaque côté, avec leur recouvrement
    const cands: { j: number; off: number; lo: number; hi: number }[] = [];
    for (const j of near) {
      if (j === i) continue;
      const o = segs[j]!;
      if (!angleClose(s.line, o.line, tol)) continue;
      const mid = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 };
      const off = dot(s.line.n, mid) - s.line.c;
      if (Math.abs(off) > maxT) continue;
      const pa = dot(s.line.d, o.a), pb = dot(s.line.d, o.b);
      const lo = Math.max(s.s0, Math.min(pa, pb)), hi = Math.min(s.s1, Math.max(pa, pb));
      if (hi - lo < Math.min(minOverlap, 0.5 * Math.min(s.L, o.L))) continue;
      cands.push({ j, off, lo, hi });
    }
    for (const c of cands) {
      if (c.off < minT || c.j < i) continue; // une seule fois par paire, côté gauche de s
      // pas de trait entre les deux sur la plus grande partie du recouvrement
      const blocked = cands.some((k) => k !== c && Math.abs(k.off) > mm(8) && ((k.off > 0 && k.off < c.off - mm(8)) || false) && Math.min(k.hi, c.hi) - Math.max(k.lo, c.lo) > 0.5 * (c.hi - c.lo));
      if (blocked) continue;
      pieces.push({ line: s.line, c: s.line.c + c.off / 2, s0: c.lo, s1: c.hi, t: c.off });
    }
    // côté droit : la paire est vue depuis l'autre trait (c.j > i ne la retient que si s est à sa gauche)
    for (const c of cands) {
      if (c.off > -minT || c.j < i) continue;
      const blocked = cands.some((k) => k !== c && k.off < -mm(8) && k.off > c.off + mm(8) && Math.min(k.hi, c.hi) - Math.max(k.lo, c.lo) > 0.5 * (c.hi - c.lo));
      if (blocked) continue;
      pieces.push({ line: s.line, c: s.line.c + c.off / 2, s0: c.lo, s1: c.hi, t: -c.off });
    }
  }
  return pieces;
}

/**
 * Parois accolées (mur + doublage, deux cloisons dos à dos) : les tronçons qui partagent un nu sur
 * la même longueur sont réunis en un seul mur de l'épaisseur totale.
 */
function compositePieces(pieces: Piece[], mm: (v: number) => number): Piece[] {
  let cur = pieces;
  for (let pass = 0; pass < 3; pass++) {
    const grid = new Grid<number>(mm(2000));
    cur.forEach((p, i) => {
      const m = pointOn(p);
      grid.insert(i, m.x, m.y, m.x, m.y);
    });
    const gone = new Set<number>();
    const out: Piece[] = [];
    const tolA = (1 * Math.PI) / 180;
    for (let i = 0; i < cur.length; i++) {
      if (gone.has(i)) continue;
      const p = cur[i]!;
      const m = pointOn(p);
      const r = (p.s1 - p.s0) / 2 + mm(1200);
      let merged = false;
      for (const j of grid.query(m.x - r, m.y - r, m.x + r, m.y + r)) {
        if (j <= i || gone.has(j)) continue;
        const q = cur[j]!;
        if (!angleClose(p.line, q.line, tolA)) continue;
        // q ramené dans le repère de p
        const qa = pointOn(q, q.s0), qb = pointOn(q, q.s1);
        const qc = dot(p.line.n, qa) - 0;
        const qs0 = Math.min(dot(p.line.d, qa), dot(p.line.d, qb)), qs1 = Math.max(dot(p.line.d, qa), dot(p.line.d, qb));
        const touch = Math.abs(Math.abs(qc - p.c) - (p.t + q.t) / 2) < mm(8);
        if (!touch || p.t + q.t > mm(800)) continue;
        const lo = Math.max(p.s0, qs0), hi = Math.min(p.s1, qs1);
        if (hi - lo < 0.6 * Math.min(p.s1 - p.s0, qs1 - qs0)) continue;
        const e0 = Math.min(p.c - p.t / 2, qc - q.t / 2), e1 = Math.max(p.c + p.t / 2, qc + q.t / 2);
        out.push({ line: p.line, c: (e0 + e1) / 2, t: e1 - e0, s0: lo, s1: hi });
        // restes de chacun hors du recouvrement
        for (const [a, b, c, t] of [
          [p.s0, lo, p.c, p.t],
          [hi, p.s1, p.c, p.t],
          [qs0, lo, qc, q.t],
          [hi, qs1, qc, q.t],
        ] as [number, number, number, number][])
          if (b - a > mm(150)) out.push({ line: p.line, c, t, s0: a, s1: b });
        gone.add(j);
        merged = true;
        break;
      }
      if (!merged) out.push(p);
    }
    if (out.length === cur.length && !gone.size) return out;
    cur = out;
  }
  return cur;
}

interface WallRun {
  line: Line;
  c: number;
  t: number;
  /** Intervalles occupés (triés), puis ouvertures entre eux. */
  spans: [number, number][];
}

/** Tronçons alignés de même épaisseur regroupés en murs continus. */
function mergePieces(pieces: Piece[], mm: (v: number) => number): WallRun[] {
  const tolA = (1 * Math.PI) / 180, tolC = mm(15), tolT = mm(20);
  pieces.sort((p, q) => p.line.theta - q.line.theta || p.c - q.c);
  const groups: { line: Line; c: number; t: number; items: Piece[] }[] = [];
  for (const p of pieces) {
    let g = groups.find((x) => angleClose(x.line, p.line, tolA) && Math.abs(x.c - dot(x.line.n, pointOn(p))) < tolC && Math.abs(x.t - p.t) < tolT);
    if (!g) groups.push((g = { line: p.line, c: p.c, t: p.t, items: [] }));
    g.items.push(p);
  }
  const runs: WallRun[] = [];
  for (const g of groups) {
    const iv = g.items.map((p) => {
      const a = pointOn(p, p.s0), b = pointOn(p, p.s1);
      const s0 = dot(g.line.d, a), s1 = dot(g.line.d, b);
      return [Math.min(s0, s1), Math.max(s0, s1)] as [number, number];
    });
    iv.sort((a, b) => a[0] - b[0]);
    const spans: [number, number][] = [];
    for (const v of iv) {
      const last = spans[spans.length - 1];
      if (last && v[0] <= last[1] + mm(12)) last[1] = Math.max(last[1], v[1]);
      else spans.push([v[0], v[1]]);
    }
    const t = g.items.reduce((s, p) => s + p.t * (p.s1 - p.s0), 0) / g.items.reduce((s, p) => s + (p.s1 - p.s0), 0);
    const c = g.items.reduce((s, p) => s + dot(g.line.n, pointOn(p)) * (p.s1 - p.s0), 0) / g.items.reduce((s, p) => s + (p.s1 - p.s0), 0);
    runs.push({ line: g.line, c, t, spans: spans.filter((sp) => sp[1] - sp[0] > mm(60)) });
  }
  return runs.filter((r) => r.spans.length);
}

/** Point de l'axe d'un tronçon (milieu, ou abscisse s). */
function pointOn(p: { line: Line; c: number; s0?: number; s1?: number }, s?: number): P2 {
  const u = s ?? ((p.s0 ?? 0) + (p.s1 ?? 0)) / 2;
  return { x: p.line.d.x * u + p.line.n.x * p.c, y: p.line.d.y * u + p.line.n.y * p.c };
}

const at = (r: { line: Line; c: number }, s: number, v = 0): P2 => ({ x: r.line.d.x * s + r.line.n.x * (r.c + v), y: r.line.d.y * s + r.line.n.y * (r.c + v) });

interface Evidence {
  type: DetectedOpeningType;
  swing: 1 | -1;
  /** Porte : partie de la baie occupée par le ou les vantaux (le reste de la baie reste fermé pour les pièces). */
  span?: [number, number];
  /** Arc de porte qui a servi de preuve, et écart relatif entre la baie et le vantail (0 = parfait). */
  arc?: SourceArc;
  fit?: number;
}

/** Ce qui occupe une baie : arc de porte, traits de fenêtre, tableaux d'un passage. */
function openingEvidence(run: { line: Line; c: number; t: number }, s0: number, s1: number, ctx: EvidenceCtx, mm: (v: number) => number): Evidence | null {
  const g = s1 - s0;
  const half = run.t / 2;
  const pad = mm(60);
  const box = [at(run, s0, -half - g), at(run, s1, -half - g), at(run, s1, half + g), at(run, s0, half + g)];
  const x0 = Math.min(...box.map((p) => p.x)), x1 = Math.max(...box.map((p) => p.x)), y0 = Math.min(...box.map((p) => p.y)), y1 = Math.max(...box.map((p) => p.y));
  const local = (p: P2) => ({ s: dot(run.line.d, p), v: dot(run.line.n, p) - run.c });
  // arcs de porte : centre près d'un tableau, rayon de l'ordre de la baie
  let door: Evidence | null = null;
  for (const a of ctx.arcs.query(x0, y0, x1, y1)) {
    if (ctx.usedArcs?.has(a)) continue;
    const sw = Math.abs(a.sweep);
    // débattement dessiné à 90°, ou entrouvert (45° et plus)
    if (sw < (28 * Math.PI) / 180 || sw > (125 * Math.PI) / 180) continue;
    const c = local(a.c);
    if (Math.abs(c.v) > half + mm(120)) continue;
    const nearEnd = Math.min(Math.abs(c.s - s0), Math.abs(c.s - s1));
    const single = a.r > 0.55 * g && a.r < 1.12 * g && a.r > mm(450) && a.r < mm(1300) && nearEnd < 0.2 * g + mm(80);
    const double = a.r > 0.3 * g && a.r < 0.6 * g && a.r > mm(350) && a.r < mm(1000) && nearEnd < 0.15 * g + mm(80);
    if (!single && !double) continue;
    // vantail fermé : un bout de l'arc revient sur l'axe du mur, dans la baie (sinon l'arc est celui
    // d'une porte voisine, dans l'angle, ou ouvre une autre baie)
    const closes = [a.a0, a.a0 + a.sweep].some((ang) => {
      const e = local({ x: a.c.x + a.r * Math.cos(ang), y: a.c.y + a.r * Math.sin(ang) });
      return Math.abs(e.v) <= half + mm(100) && e.s >= s0 - mm(100) && e.s <= s1 + mm(100);
    });
    if (!closes) continue;
    const m = local({ x: a.c.x + a.r * Math.cos(a.a0 + a.sweep / 2), y: a.c.y + a.r * Math.sin(a.a0 + a.sweep / 2) });
    const role = ctx.role(a.layer);
    const w = Math.min(g, single ? a.r : 2 * a.r);
    const fromStart = Math.abs(c.s - s0) <= Math.abs(c.s - s1);
    const span: [number, number] = double ? [(s0 + s1) / 2 - w / 2, (s0 + s1) / 2 + w / 2] : fromStart ? [s0, s0 + w] : [s1 - w, s1];
    const fit = Math.abs(g - (single ? a.r : 2 * a.r)) / a.r;
    if (door && door.fit! <= fit) continue;
    door = { type: role === 'window' ? 'frenchWindow' : 'door', swing: m.v >= 0 ? 1 : -1, span, arc: a, fit };
  }
  if (door) return door;
  // traits dans l'épaisseur de la baie : fenêtre (ou porte si calque de portes)
  let win = 0, doorLines = 0, doorLen = 0, jambs = 0, dlo = Infinity, dhi = -Infinity;
  for (const s of ctx.segs.query(x0, y0, x1, y1)) {
    const a = local(s.a), b = local(s.b);
    const inside = (q: { s: number; v: number }) => q.s > s0 - pad && q.s < s1 + pad && Math.abs(q.v) <= half + pad;
    if (!inside(a) || !inside(b)) continue;
    const L = Math.hypot(b.s - a.s, b.v - a.v);
    const along = Math.abs(b.s - a.s) > 0.9 * L;
    const across = Math.abs(b.v - a.v) > 0.9 * L;
    const role = ctx.role(s.layer);
    if (role === 'window' && along && Math.abs(b.s - a.s) > 0.3 * g) win++;
    else if (role === 'door') {
      doorLines++;
      doorLen += L;
      dlo = Math.min(dlo, a.s, b.s);
      dhi = Math.max(dhi, a.s, b.s);
    }
    else if (role === 'wall' && across && L > 0.6 * run.t && L < 1.6 * run.t + pad && (Math.min(Math.abs(a.s - s0), Math.abs(a.s - s1)) < pad)) jambs++;
    else if (role === 'other' && along && Math.abs(b.s - a.s) > 0.6 * g && Math.abs(a.v) < half + mm(5)) win += 0.5;
  }
  if (win >= 1) return { type: g > mm(2600) ? 'frenchWindow' : 'window', swing: 1 };
  // traits de porte : assez longs pour un vantail ou un bâti (pas les bouts du bâti d'une porte voisine)
  if (doorLines >= 2 && doorLen >= 0.5 * g) {
    const lo = Math.max(s0, dlo), hi = Math.min(s1, dhi);
    return { type: 'door', swing: 1, ...(hi - lo > mm(500) && hi - lo < g - mm(100) ? { span: [lo, hi] as [number, number] } : {}) };
  }
  if (jambs >= 2 && g < mm(2500)) return { type: 'passage', swing: 1 };
  return null;
}

interface EvidenceCtx {
  arcs: Grid<SourceArc>;
  segs: Grid<SourceSeg>;
  role: (layer: string) => LayerRole;
  /** Arcs déjà attribués à une baie (une porte n'ouvre qu'une baie). */
  usedArcs?: Set<SourceArc>;
}

/** Ouvertures entre tronçons alignés d'un même mur : la baie est franchie (linteau), le mur continue. */
function bridgeOpenings(runs: WallRun[], ctx: EvidenceCtx, mm: (v: number) => number) {
  // 1. preuves de chaque intervalle entre tronçons alignés
  const evs = runs.map((r) =>
    r.spans.slice(1).map((nx, k) => {
      const prev = r.spans[k]!;
      const g = nx[0] - prev[1];
      return g > mm(450) && g < mm(6000) ? openingEvidence(r, prev[1], nx[0], ctx, mm) : null;
    }),
  );
  // 2. un arc de porte vu par plusieurs baies (vantail dans l'angle de deux murs) : il ne sert qu'à
  // celle dont la largeur s'accorde le mieux au vantail ; les autres restent fermées
  const byArc = new Map<SourceArc, { i: number; k: number; fit: number }[]>();
  evs.forEach((l, i) => l.forEach((e, k) => e?.arc && (byArc.get(e.arc) ?? byArc.set(e.arc, []).get(e.arc)!).push({ i, k, fit: e.fit ?? 0 })));
  const used = (ctx.usedArcs ??= new Set());
  for (const [a, l] of byArc) {
    l.sort((p, q) => p.fit - q.fit);
    for (const x of l.slice(1)) evs[x.i]![x.k] = null;
    used.add(a);
  }
  const walls: { run: WallRun; s0: number; s1: number }[] = [];
  const openings: { wall: number; s0: number; s1: number; ev: Evidence }[] = [];
  runs.forEach((r, i) => {
    let cur: [number, number] = [...r.spans[0]!];
    const pend: { s0: number; s1: number; ev: Evidence }[] = [];
    const flush = () => {
      const w = walls.push({ run: r, s0: cur[0], s1: cur[1] }) - 1;
      for (const o of pend) openings.push({ wall: w, ...o });
      pend.length = 0;
    };
    for (let k = 1; k < r.spans.length; k++) {
      const nx = r.spans[k]!;
      const ev = evs[i]![k - 1];
      if (ev) {
        pend.push({ s0: cur[1], s1: nx[0], ev });
        cur = [cur[0], nx[1]];
      } else {
        flush();
        cur = [...nx];
      }
    }
    flush();
  });
  return { walls, openings };
}

/** Ouvertures au bout d'un mur (porte contre un mur en retour) : le mur est prolongé jusqu'au mur rencontré. */
function endOpenings(walls: { run: WallRun; s0: number; s1: number }[], openings: { wall: number; s0: number; s1: number; ev: Evidence }[], ctx: EvidenceCtx, mm: (v: number) => number) {
  const reach = mm(3000);
  const rects = walls.map((w) => ({ w, a: at(w.run, w.s0), b: at(w.run, w.s1) }));
  rects.forEach((x, i) => {
    const w = x.w;
    for (const end of [0, 1] as const) {
      const s = end ? w.s1 : w.s0;
      const dir = end ? 1 : -1;
      // premier mur coupé par le prolongement de l'axe
      let hit = Infinity;
      for (const [j, o] of rects.entries()) {
        if (j === i || angleClose(o.w.run.line, w.run.line, (20 * Math.PI) / 180)) continue;
        const p0 = at(w.run, s), dvec = { x: w.run.line.d.x * dir, y: w.run.line.d.y * dir };
        const e = sub(o.b, o.a);
        const den = cross(dvec, e);
        if (Math.abs(den) < 1e-12) continue;
        const q = sub(o.a, p0);
        const tt = cross(q, e) / den, uu = cross(q, dvec) / den;
        const L = len(e);
        if (uu < -o.w.run.t / L || uu > 1 + o.w.run.t / L) continue;
        const face = tt - o.w.run.t / 2 / Math.max(0.2, Math.abs(cross(dvec, { x: e.x / L, y: e.y / L })));
        if (face > mm(400) && face < reach && face < hit) hit = face;
      }
      if (!Number.isFinite(hit)) continue;
      const g0 = end ? s : s - hit, g1 = end ? s + hit : s;
      const ev = openingEvidence(w.run, g0, g1, ctx, mm);
      if (!ev || ev.type === 'passage') continue;
      if (ev.arc) ctx.usedArcs?.add(ev.arc);
      const extra = hit + 0; // jusqu'au nu du mur rencontré
      if (end) w.s1 = s + extra;
      else w.s0 = s - extra;
      openings.push({ wall: i, s0: g0, s1: g1, ev });
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Pièces : faces du réseau des traits de murs fermé au droit des ouvertures
// ---------------------------------------------------------------------------------------------

interface Face {
  pts: P2[];
  area: number;
  /** Numéros des sommets (partagés entre faces voisines). */
  ids: number[];
}

/** Faces bornées d'un ensemble de segments (coupés aux croisements, extrémités rapprochées). */
export function planarFaces(segs: [P2, P2][], tol: number): { faces: Face[]; holes: Face[] } {
  const grid = new Grid<number>(Math.max(tol * 200, 1e-6));
  segs.forEach(([a, b], i) => grid.insert(i, Math.min(a.x, b.x) - tol, Math.min(a.y, b.y) - tol, Math.max(a.x, b.x) + tol, Math.max(a.y, b.y) + tol));
  const cuts: number[][] = segs.map(() => [0, 1]);
  for (let i = 0; i < segs.length; i++) {
    const [a, b] = segs[i]!;
    const d = sub(b, a);
    const L = len(d);
    if (L < 1e-12) continue;
    for (const j of grid.query(Math.min(a.x, b.x) - tol, Math.min(a.y, b.y) - tol, Math.max(a.x, b.x) + tol, Math.max(a.y, b.y) + tol)) {
      if (j <= i) continue;
      const [c, e] = segs[j]!;
      const f = sub(e, c);
      const M = len(f);
      if (M < 1e-12) continue;
      const den = cross(d, f);
      if (Math.abs(den) > 1e-12 * L * M) {
        const q = sub(c, a);
        const t = cross(q, f) / den, u = cross(q, d) / den;
        const tt = tol / L, tu = tol / M;
        if (t >= -tt && t <= 1 + tt && u >= -tu && u <= 1 + tu) {
          cuts[i]!.push(Math.max(0, Math.min(1, t)));
          cuts[j]!.push(Math.max(0, Math.min(1, u)));
          continue;
        }
      }
      // extrémités posées sur l'autre segment (traits alignés ou presque)
      for (const [p, k, base, dir, DL] of [
        [c, i, a, d, L],
        [e, i, a, d, L],
        [a, j, c, f, M],
        [b, j, c, f, M],
      ] as [P2, number, P2, P2, number][]) {
        const r = sub(p, base);
        const t = dot(r, dir) / (DL * DL);
        if (t <= 0 || t >= 1) continue;
        if (Math.abs(cross(dir, r)) / DL <= tol) cuts[k]!.push(t);
      }
    }
  }
  // sommets : points de coupe rapprochés à tol près
  const vgrid = new Map<string, number[]>();
  const verts: P2[] = [];
  const vid = (p: P2): number => {
    const ci = Math.floor(p.x / tol), cj = Math.floor(p.y / tol);
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++)
        for (const v of vgrid.get(`${ci + di},${cj + dj}`) ?? []) if (Math.hypot(verts[v]!.x - p.x, verts[v]!.y - p.y) <= tol) return v;
    const k = `${ci},${cj}`;
    const id = verts.push(p) - 1;
    (vgrid.get(k) ?? vgrid.set(k, []).get(k)!).push(id);
    return id;
  };
  const edgeSet = new Set<string>();
  const adj = new Map<number, Set<number>>();
  const link = (u: number, v: number) => {
    if (u === v) return;
    const k = u < v ? `${u},${v}` : `${v},${u}`;
    if (edgeSet.has(k)) return;
    edgeSet.add(k);
    (adj.get(u) ?? adj.set(u, new Set()).get(u)!).add(v);
    (adj.get(v) ?? adj.set(v, new Set()).get(v)!).add(u);
  };
  segs.forEach(([a, b], i) => {
    const ts = [...new Set(cuts[i]!.map((t) => Math.round(t * 1e9) / 1e9))].sort((m, n) => m - n);
    let prev = vid(a);
    for (const t of ts.slice(1)) {
      const v = vid({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      link(prev, v);
      prev = v;
    }
  });
  // arêtes pendantes retirées
  const stack = [...adj.keys()].filter((v) => adj.get(v)!.size < 2);
  while (stack.length) {
    const v = stack.pop()!;
    const nb = adj.get(v);
    if (!nb) continue;
    for (const u of nb) {
      const s = adj.get(u)!;
      s.delete(v);
      if (s.size < 2) stack.push(u);
    }
    adj.delete(v);
  }
  // demi-arêtes : à chaque sommet, voisins triés par angle
  const order = new Map<number, number[]>();
  for (const [v, nb] of adj) {
    const p = verts[v]!;
    order.set(v, [...nb].sort((m, n) => Math.atan2(verts[m]!.y - p.y, verts[m]!.x - p.x) - Math.atan2(verts[n]!.y - p.y, verts[n]!.x - p.x)));
  }
  const used = new Set<string>();
  const faces: Face[] = [], holes: Face[] = [];
  for (const [u, nb] of order) {
    for (const v0 of nb) {
      if (used.has(`${u},${v0}`)) continue;
      const loop: number[] = [];
      let a = u, b = v0, guard = 0;
      while (!used.has(`${a},${b}`) && guard++ < 200000) {
        used.add(`${a},${b}`);
        loop.push(a);
        const ob = order.get(b)!;
        const k = ob.indexOf(a);
        const c = ob[(k - 1 + ob.length) % ob.length]!;
        a = b;
        b = c;
      }
      if (loop.length < 3) continue;
      const pts = loop.map((i) => verts[i]!);
      const area = polyArea(pts);
      if (area > 0) faces.push({ pts, area, ids: loop });
      else if (area < 0) holes.push({ pts, area: -area, ids: loop });
    }
  }
  return { faces, holes };
}

/**
 * Réunion de faces voisines (arêtes communes retirées) : contour extérieur, ou null si elles ne se
 * touchent pas. `verts` : sommets par numéro.
 */
export function mergeFaces(parts: Face[], verts: Map<number, P2>): Face | null {
  const edges = new Map<string, [number, number]>();
  let shared = 0;
  for (const f of parts)
    for (let i = 0; i < f.ids.length; i++) {
      const a = f.ids[i]!, b = f.ids[(i + 1) % f.ids.length]!;
      const back = `${b},${a}`;
      if (edges.has(back)) edges.delete(back), shared++;
      else edges.set(`${a},${b}`, [a, b]);
    }
  if (!shared) return null;
  const next = new Map<number, number[]>();
  for (const [a, b] of edges.values()) (next.get(a) ?? next.set(a, []).get(a)!).push(b);
  let best: Face | null = null;
  const seen = new Set<string>();
  for (const [a0, b0] of edges.values()) {
    if (seen.has(`${a0},${b0}`)) continue;
    const loop: number[] = [];
    let a = a0, b = b0, guard = 0;
    while (!seen.has(`${a},${b}`) && guard++ < 100000) {
      seen.add(`${a},${b}`);
      loop.push(a);
      const nx = (next.get(b) ?? []).find((c) => !seen.has(`${b},${c}`));
      if (nx === undefined) break;
      a = b;
      b = nx;
    }
    if (loop.length < 3) continue;
    const pts = loop.map((i) => verts.get(i)!);
    const area = polyArea(pts);
    if (area > 0 && (!best || area > best.area)) best = { pts, area, ids: loop };
  }
  return best;
}

/** Sommets alignés retirés (contour plus léger). */
function simplify(pts: P2[], tol: number): P2[] {
  let cur = pts;
  for (let pass = 0; pass < 3; pass++) {
    const out: P2[] = [];
    for (let i = 0; i < cur.length; i++) {
      const p = cur[(i - 1 + cur.length) % cur.length]!, q = cur[i]!, r = cur[(i + 1) % cur.length]!;
      const d = sub(r, p);
      const L = len(d);
      if (L > 1e-12 && Math.abs(cross(d, sub(q, p))) / L < tol && dot(sub(q, p), d) > 0 && dot(sub(r, q), d) > 0) continue;
      if (Math.hypot(q.x - p.x, q.y - p.y) < tol) continue;
      out.push(q);
    }
    if (out.length === cur.length || out.length < 3) return out.length >= 3 ? out : cur;
    cur = out;
  }
  return cur;
}

// ---------------------------------------------------------------------------------------------
// Ensemble
// ---------------------------------------------------------------------------------------------

/** Calque d'un PDF sans calques, par épaisseur de trait (pdfVector) : « PDF-Traits 0,50 mm ». */
const PDF_WIDTH = /^PDF-Traits (\d+),(\d+) mm(?: [0-9a-f]{6})?$/;

/**
 * Plan PDF sans calques : choix des murs parmi les calques d'épaisseur et de couleur des traits. Les
 * murs coupés sont des traits épais : on essaie chacun des calques épais assez fournis, puis les
 * épaisseurs les plus fortes réunies (jamais la plus fine), et on garde la meilleure lecture. Liste
 * vide si le plan ne vient pas d'un tel PDF.
 */
export function pdfWallChoices(src: PlanSource): Record<string, LayerRole>[] {
  const info = new Map<string, { w: number; n: number }>();
  for (const s of src.segs) {
    const i = info.get(s.layer);
    if (i) {
      i.n++;
      continue;
    }
    const m = PDF_WIDTH.exec(s.layer);
    if (!m) {
      if (/^PDF-(Aplats|Textes|Arcs en tirets|Cadres)$/.test(s.layer)) continue;
      if (layerRole(s.layer) === 'other' || layerRole(s.layer) === 'wall') return [];
      continue;
    }
    info.set(s.layer, { w: parseFloat(`${m[1]}.${m[2]}`), n: 1 });
  }
  if (info.size < 2) return [];
  const total = [...info.values()].reduce((p, q) => p + q.n, 0);
  const widths = [...new Set([...info.values()].map((x) => x.w))].sort((a, b) => b - a);
  const out: Record<string, LayerRole>[] = [];
  const keys = new Set<string>();
  const add = (ls: string[]) => {
    const k = ls.sort().join('|');
    if (!ls.length || keys.has(k) || ls.length === info.size) return;
    keys.add(k);
    out.push(Object.fromEntries(ls.map((l) => [l, 'wall' as LayerRole])));
  };
  const thin = widths[widths.length - 1]!;
  // calques épais (pas de la plus fine épaisseur) portant au moins 2 % des traits, les plus fournis d'abord
  const thick = [...info].filter(([, x]) => x.w > thin && x.n >= 0.02 * total).sort((a, b) => b[1].w - a[1].w || b[1].n - a[1].n);
  for (const [l] of thick.slice(0, 5)) add([l]);
  for (let k = 1; k < widths.length && k <= 3; k++) add([...info].filter(([, x]) => x.w >= widths[k - 1]!).map(([l]) => l));
  return out;
}

/** PDF sans calques : meilleur choix des calques de murs (et sa lecture), null pour un autre plan. */
export function bestPdfRoles(src: PlanSource, mmPerUnit: number): { roles: Record<string, LayerRole>; result: DetectResult } | null {
  let best: { roles: Record<string, LayerRole>; result: DetectResult } | null = null, bs = -Infinity;
  for (const roles of pdfWallChoices(src)) {
    const r = detectPlan(src, { mmPerUnit, roles });
    // traits de cote ou axes pris pour des murs : un quadrillage de « pièces » avec peu de murs
    const sc = r.walls.length < r.rooms.length ? detectScore(r) / 10 : detectScore(r);
    if (sc > bs) (bs = sc), (best = { roles, result: r });
  }
  return best;
}

/**
 * Bouts libres du réseau reliés au trait le plus proche (à moins de `reach`) : ferme les petits jours
 * aux angles. Seuls les traits d'au moins `minLen` comptent comme bouts (pas les tirets d'un axe).
 */
export function healGaps(net: [P2, P2][], tol: number, reach: number, minLen: number): number {
  const key = (p: P2) => `${Math.round(p.x / tol)},${Math.round(p.y / tol)}`;
  const deg = new Map<string, number>();
  const bump = (p: P2) => {
    const k0 = Math.round(p.x / tol), k1 = Math.round(p.y / tol);
    // voisinage : deux bouts à moins de tol se touchent
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const k = `${k0 + dx},${k1 + dy}`;
      deg.set(k, (deg.get(k) ?? 0) + 1);
    }
  };
  for (const [a, b] of net) bump(a), bump(b);
  const grid = new Grid<number>(reach * 4);
  net.forEach(([a, b], i) => grid.insert(i, Math.min(a.x, b.x) - reach, Math.min(a.y, b.y) - reach, Math.max(a.x, b.x) + reach, Math.max(a.y, b.y) + reach));
  const add: [P2, P2][] = [];
  const n0 = net.length;
  for (let i = 0; i < n0; i++) {
    const [a, b] = net[i]!;
    if (len(sub(b, a)) < minLen) continue;
    for (const [p, q] of [[a, b], [b, a]] as const) {
      if ((deg.get(key(p)) ?? 0) > 1) continue;
      let best: P2 | null = null, bd = reach;
      for (const j of grid.query(p.x, p.y, p.x, p.y)) {
        if (j === i) continue;
        const [c, d] = net[j]!;
        const e = sub(d, c), L2 = dot(e, e);
        if (L2 <= 0) continue;
        const t = Math.max(0, Math.min(1, dot(sub(p, c), e) / L2));
        const r = { x: c.x + e.x * t, y: c.y + e.y * t };
        const dd = len(sub(r, p));
        // pas en arrière le long de son propre trait
        if (dd < bd && dd > 1e-9 && dot(sub(r, p), sub(p, q)) > -0.5 * dd * len(sub(p, q))) (bd = dd), (best = r);
      }
      if (best) add.push([p, best]);
    }
  }
  for (const s of add) net.push(s);
  return add.length;
}
export function detectPlan(src: PlanSource, opts: DetectOptions): DetectResult {
  if (!opts.roles) {
    const best = bestPdfRoles(src, opts.mmPerUnit);
    if (best) return best.result;
  }
  const u = opts.mmPerUnit;
  const mm = (v: number) => v / u;
  const roleCache = new Map<string, LayerRole>();
  const role = (l: string): LayerRole => {
    let r = roleCache.get(l);
    if (!r) roleCache.set(l, (r = opts.roles?.[l] ?? layerRole(l)));
    return r;
  };
  let isWall = (l: string) => role(l) === 'wall';
  // calques « coupés » (murs en coupe) et « vus » (contours au-delà, retombées) : seuls les premiers comptent
  const cutWord = (l: string) => /(^|[^a-z])(mcut|cut|coupe|coupes)([^a-z]|$)/.test(fold(l));
  const wallNames = new Set(src.segs.filter((s) => isWall(s.layer)).map((s) => s.layer));
  if (!opts.roles && [...wallNames].some(cutWord)) {
    const base = isWall;
    isWall = (l: string) => base(l) && cutWord(l);
  }
  if (!src.segs.some((s) => isWall(s.layer))) {
    // aucun calque de murs reconnu : tous les traits qui ne sont ni portes, ni fenêtres, ni annotations
    isWall = (l: string) => role(l) === 'other';
  }
  const ws = wallSegs(src, isWall, mm(40));
  const runs = mergePieces(compositePieces(wallPieces(ws, mm), mm), mm);
  const arcGrid = new Grid<SourceArc>(mm(1500));
  for (const a of src.arcs) if (role(a.layer) !== 'ignore' && a.r > mm(250) && a.r < mm(2000)) arcGrid.insert(a, a.c.x - a.r, a.c.y - a.r, a.c.x + a.r, a.c.y + a.r);
  const segGrid = new Grid<SourceSeg>(mm(1500));
  // traits utiles aux baies : murs, portes, fenêtres (et les autres seulement sans calque de fenêtres)
  const noWindowLayer = !src.segs.some((x) => role(x.layer) === 'window');
  for (const s of src.segs) {
    const r = role(s.layer);
    if (r === 'ignore' || (r === 'other' && !noWindowLayer) || (r === 'wall' && !isWall(s.layer))) continue;
    segGrid.insert(s, Math.min(s.a.x, s.b.x), Math.min(s.a.y, s.b.y), Math.max(s.a.x, s.b.x), Math.max(s.a.y, s.b.y));
  }
  const ctx: EvidenceCtx = { arcs: arcGrid, segs: segGrid, role };
  const { walls: wl, openings: ol } = bridgeOpenings(runs, ctx, mm);
  endOpenings(wl, ol, ctx, mm);

  // réseau : traits des murs + fermetures des baies sur les deux nus
  const net: [P2, P2][] = ws.map((s) => [s.a, s.b]);
  for (const o of ol) {
    const w = wl[o.wall]!;
    const h = w.run.t / 2;
    net.push([at(w.run, o.s0, h), at(w.run, o.s1, h)], [at(w.run, o.s0, -h), at(w.run, o.s1, -h)]);
    // tableaux, pour que la baie ne reste pas ouverte si les traits s'arrêtent avant
    net.push([at(w.run, o.s0, -h), at(w.run, o.s0, h)], [at(w.run, o.s1, -h), at(w.run, o.s1, h)]);
  }
  // portes restées sans mur reconnu (cloison trop courte de part et d'autre, porte dans un angle) :
  // le vantail fermé, du gond au bout de l'arc qui touche un trait du plan, ferme la pièce
  const distSeg = (p: P2, a: P2, b: P2) => {
    const d = sub(b, a), L2 = dot(d, d);
    const t = L2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), d) / L2)) : 0;
    return len(sub(p, { x: a.x + d.x * t, y: a.y + d.y * t }));
  };
  for (const a of arcGrid.all()) {
    if (ctx.usedArcs?.has(a) || role(a.layer) !== 'door') continue;
    const sw = Math.abs(a.sweep);
    if (sw < (25 * Math.PI) / 180 || sw > (125 * Math.PI) / 180 || a.r < mm(450) || a.r > mm(1300)) continue;
    for (const ang of [a.a0, a.a0 + a.sweep]) {
      const e = { x: a.c.x + a.r * Math.cos(ang), y: a.c.y + a.r * Math.sin(ang) };
      const touch = [...segGrid.query(e.x - mm(80), e.y - mm(80), e.x + mm(80), e.y + mm(80))].some(
        (q) => role(q.layer) !== 'door' && distSeg(e, q.a, q.b) < mm(60) && distSeg(a.c, q.a, q.b) > a.r / 2,
      );
      if (!touch) continue;
      // prolongé un peu aux deux bouts : il croise le bâti et le mur (les bouts qui dépassent tombent)
      const d = sub(e, a.c), L = len(d), k = mm(60) / L;
      net.push([{ x: a.c.x - d.x * k, y: a.c.y - d.y * k }, { x: e.x + d.x * k, y: e.y + d.y * k }]);
    }
  }
  // petits jours entre deux traits (angle de mur et tableau de fenêtre décalés, trait arrêté avant
  // le mur) : un bout libre à moins de 12 cm d'un autre trait y est relié
  healGaps(net, mm(12), mm(120), mm(300));
  const { faces, holes } = planarFaces(net, mm(12));
  const m2 = (a: number) => (a * u * u) / 1e6;
  const wallRects = wl.map((w) => ({ w, a: at(w.run, w.s0), b: at(w.run, w.s1) }));
  const inWall = (p: P2) =>
    wallRects.some(({ w }) => {
      const s = dot(w.run.line.d, p), v = dot(w.run.line.n, p) - w.run.c;
      return s >= w.s0 - mm(5) && s <= w.s1 + mm(5) && Math.abs(v) <= w.run.t / 2 + mm(5);
    });
  // face prise dans l'épaisseur d'un mur : la plupart de ses points intérieurs y sont (un seul point
  // peut tomber sur un petit trait parallèle, une cloison de placard, au milieu d'un couloir)
  const faceInWall = (f: { pts: P2[]; ip: P2 }) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of f.pts) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
    const pts = [f.ip];
    for (let i = 1; i < 6; i++) for (let j = 1; j < 6; j++) {
      const p = { x: x0 + ((x1 - x0) * i) / 6, y: y0 + ((y1 - y0) * j) / 6 };
      if (inPoly(p, f.pts)) pts.push(p);
    }
    return pts.filter(inWall).length > 0.6 * pts.length;
  };
  let cand = faces
    .map((f) => {
      const per = f.pts.reduce((s, p, i) => s + len(sub(f.pts[(i + 1) % f.pts.length]!, p)), 0);
      return { ...f, per, ip: interiorPoint(f.pts) };
    })
    .filter((f) => m2(f.area) >= 0.8 && m2(f.area) <= 2000 && (2 * f.area) / f.per >= mm(300) && !faceInWall(f));
  // trous (poteaux, gaines isolées) retirés de l'aire de la plus petite face qui les contient
  const holeArea = new Map<(typeof cand)[number], number>();
  const holePer = new Map<(typeof cand)[number], number>();
  for (const h of holes) {
    const p = h.pts[0]!;
    let best: (typeof cand)[number] | undefined;
    for (const f of cand) if (f.area > h.area && inPoly(p, f.pts) && (!best || f.area < best.area)) best = f;
    if (best) holeArea.set(best, (holeArea.get(best) ?? 0) + h.area), holePer.set(best, (holePer.get(best) ?? 0) + h.pts.reduce((sum, q, i) => sum + len(sub(h.pts[(i + 1) % h.pts.length]!, q)), 0));
  }
  // une face qui n'est qu'un anneau autour d'autres (épaisseur d'un contour de murs) n'est pas une pièce
  cand = cand.filter((f) => !holeArea.has(f) || (2 * (f.area - holeArea.get(f)!)) / (f.per + holePer.get(f)!) >= mm(300));
  // textes rangés par face
  const tgrid = new Grid<SourceText>(mm(3000));
  for (const t of src.texts) tgrid.insert(t, t.at.x, t.at.y, t.at.x, t.at.y);
  // étiquettes des pièces : si le plan a un calque d'étiquettes (AREA, ROOM, PIECE, LOCAL…), seuls ses
  // textes nomment les pièces et donnent leur aire ; les noms d'appareils (« WC suspendu »,
  // « Douche 120x90 ») et les surfaces des logements ne s'en mêlent plus
  const tagLayer = (l: string) => / (area|areas|room|rooms|piece|pieces|local|locaux|espace|espaces|space|spaces|surface|surfaces|etiquette piece|etiquettes pieces) /.test(` ${fold(l)} `);
  const tagNames = src.texts.filter((t) => tagLayer(t.layer) && roomUsageOf(t.text) !== null).length;
  const textOk = tagNames >= 3 ? (t: SourceText) => tagLayer(t.layer) : () => true;
  interface Info {
    f: Face;
    names: { t: SourceText; usage: string }[];
    areaText?: number;
    areaM2: number;
  }
  // étiquette tombée dans l'épaisseur d'un faux mur (bâti-support, habillage) : rendue à la pièce la plus proche
  const cgrid = new Grid<Face>(mm(3000));
  for (const f of cand) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of f.pts) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
    cgrid.insert(f, x0, y0, x1, y1);
  }
  // chaque texte va à la plus petite face qui le contient (une face qui en entoure d'autres, comme
  // l'anneau entre les nus extérieurs et intérieurs d'un contour, ne prend pas leurs étiquettes)
  const owner = new Map<SourceText, Face>();
  const extra = new Map<Face, SourceText[]>();
  const reach = mm(500);
  for (const t of src.texts) {
    if (!textOk(t) || (roomUsageOf(t.text) === null && areaOf(t.text) === null && !/^\s*m(²|2)\s*$/i.test(t.text))) continue;
    const near = [...cgrid.query(t.at.x - reach, t.at.y - reach, t.at.x + reach, t.at.y + reach)];
    const inside = near.filter((f) => inPoly(t.at, f.pts));
    if (inside.length) {
      owner.set(t, inside.reduce((p, q) => (q.area < p.area ? q : p)));
      continue;
    }
    let best: Face | undefined, bd = reach;
    for (const f of near)
      for (let k = 0; k < f.pts.length; k++) {
        const d = distSeg(t.at, f.pts[k]!, f.pts[(k + 1) % f.pts.length]!);
        if (d < bd) (bd = d), (best = f);
      }
    if (best) (extra.get(best) ?? extra.set(best, []).get(best)!).push(t);
  }
  const readFace = (f: Face, holeM2: number): Info => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of f.pts) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
    const here = [...tgrid.query(x0, y0, x1, y1)].filter((t) => textOk(t) && inPoly(t.at, f.pts) && (owner.get(t) ?? f) === f).concat(extra.get(f) ?? []);
    const names: { t: SourceText; usage: string }[] = [];
    const areas: { v: number; at: P2; unit: boolean; bare: boolean }[] = [];
    const m2Marks = here.filter((t) => /^\s*m(²|2)\s*$/i.test(t.text)).map((t) => t.at);
    for (const t of here) {
      for (const line of t.text.split('\n')) {
        const us = roomUsageOf(line);
        if (us && line.trim().length <= 40) names.push({ t: { ...t, text: line.trim() }, usage: us });
        const a = areaOf(line);
        if (a !== null)
          areas.push({
            v: a,
            at: t.at,
            unit:
              /m(²|2)/i.test(line) ||
              /^\s*s(urf(ace)?)?\b/i.test(line) ||
              m2Marks.some((q) => Math.abs(q.y - t.at.y) < mm(150) && q.x > t.at.x && q.x - t.at.x < mm(1200)) ||
              false,
            bare: /^\s*\d{1,3}[.,]\d{2}\s*$/.test(line) && here.some((n) => n !== t && roomUsageOf(n.text) !== null && n.at.y > t.at.y && n.at.y - t.at.y < mm(800) && Math.abs(n.at.x - t.at.x) < mm(1500)),
          });
      }
    }
    // une même étiquette répétée (calques en double d'une référence externe) ne compte qu'une fois
    const seen = new Set<string>();
    const uniq = names.filter((n) => {
      const k = `${fold(n.t.text)}@${Math.round(n.t.at.x / mm(100))},${Math.round(n.t.at.y / mm(100))}`;
      return !seen.has(k) && !!seen.add(k);
    });
    // étiquette de pièce sans unité (plans PDF) : l'aire seule, deux décimales, juste sous le nom ;
    // seulement si aucune aire n'est écrite avec son unité
    let unitAreas = [...new Set(areas.filter((x) => x.unit).map((x) => x.v))];
    if (!unitAreas.length) unitAreas = [...new Set(areas.filter((x) => x.bare).map((x) => x.v))];
    return { f, names: uniq, areaM2: m2(f.area) - holeM2, ...(unitAreas.length === 1 ? { areaText: unitAreas[0] } : unitAreas.length > 1 ? { areaText: unitAreas.reduce((p, q) => p + q, 0) } : {}) };
  };
  let infos: Info[] = cand.map((f) => readFace(f, m2(holeArea.get(f) ?? 0)));

  // pièce coupée par un trait isolé (bord de receveur, limite de revêtement, trait de placard) :
  // une face sans nom qui touche une pièce nommée lui est rattachée si l'aire écrite sur le plan
  // s'en rapproche
  const verts = new Map<number, P2>();
  for (const f of faces) f.ids.forEach((id, k) => verts.set(id, f.pts[k]!));
  const edgeOwner = new Map<string, Info>();
  const index = () => {
    edgeOwner.clear();
    for (const x of infos) for (let k = 0; k < x.f.ids.length; k++) edgeOwner.set(`${x.f.ids[k]},${x.f.ids[(k + 1) % x.f.ids.length]}`, x);
  };
  const neighbours = (x: Info): Info[] => {
    const out = new Set<Info>();
    for (let k = 0; k < x.f.ids.length; k++) {
      const o = edgeOwner.get(`${x.f.ids[(k + 1) % x.f.ids.length]},${x.f.ids[k]}`);
      if (o && o !== x) out.add(o);
    }
    return [...out];
  };
  index();
  const off = (x: { areaM2: number; areaText?: number }) => (x.areaText === undefined ? Infinity : Math.abs(x.areaM2 - x.areaText) / x.areaText);
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    const order = infos.filter((x) => x.names.length && x.areaText !== undefined && x.areaM2 < x.areaText * 0.95).sort((p, q) => off(q) - off(p));
    for (const x of order) {
      if (!infos.includes(x)) continue;
      let best: { y: Info; f: Face; a: number } | null = null;
      for (const y of neighbours(x)) {
        if (y.names.length) continue;
        const f = mergeFaces([x.f, y.f], verts);
        if (!f) continue;
        const a = x.areaM2 + y.areaM2;
        if (Math.abs(a - x.areaText!) < Math.abs(x.areaM2 - x.areaText!) - 0.05 && a <= x.areaText! * 1.12 && (!best || Math.abs(a - x.areaText!) < Math.abs(best.a - x.areaText!))) best = { y, f, a };
      }
      if (!best) continue;
      const merged: Info = { ...x, f: best.f, areaM2: best.a };
      infos = infos.filter((z) => z !== x && z !== best!.y).concat(merged);
      index();
      changed = true;
    }
    if (!changed) break;
  }

  // plan d'immeuble : plusieurs séjours, donc plusieurs logements ; escaliers et couloirs sans nom y sont communs
  const collective = infos.filter((x) => x.names.some((n) => n.usage === 'sejour' || n.usage === 'sejourcuisine')).length >= 2;
  // traits de détail (hors murs) des pièces sans nom : marches d'escalier
  const detail = new Grid<SourceSeg>(mm(2000));
  for (const sg of src.segs) {
    if (isWall(sg.layer) || role(sg.layer) === 'ignore') continue;
    const L = len(sub(sg.b, sg.a));
    if (L >= mm(500) && L <= mm(2200)) detail.insert(sg, Math.min(sg.a.x, sg.b.x), Math.min(sg.a.y, sg.b.y), Math.max(sg.a.x, sg.b.x), Math.max(sg.a.y, sg.b.y));
  }
  const unnamedKind = (f: Face): string | null => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of f.pts) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
    const steps = [...detail.query(x0, y0, x1, y1)].filter((sg) => inPoly(sg.a, f.pts) && inPoly(sg.b, f.pts));
    if (steps.length >= 8) {
      // marches droites : traits parallèles régulièrement espacés (20 à 35 cm)
      const bins = new Map<number, SourceSeg[]>();
      for (const sg of steps) {
        let a = Math.atan2(sg.b.y - sg.a.y, sg.b.x - sg.a.x);
        if (a < 0) a += Math.PI;
        const k = Math.round(a / (Math.PI / 60)) % 60;
        (bins.get(k) ?? bins.set(k, []).get(k)!).push(sg);
      }
      for (const g of bins.values()) {
        if (g.length < 8) continue;
        const d = sub(g[0]!.b, g[0]!.a), L = len(d), n = { x: -d.y / L, y: d.x / L };
        const off = [...new Set(g.map((sg) => Math.round(dot(n, sg.a) / mm(10))))].sort((a, b) => a - b);
        const gaps = off.slice(1).map((v, i) => (v - off[i]!) * mm(10)).filter((v) => v > mm(50));
        const good = gaps.filter((v) => v >= mm(180) && v <= mm(380)).length;
        if (good >= 6 && good >= 0.6 * gaps.length) return 'Escalier';
      }
      // marches balancées ou hélicoïdales : traits rayonnants, de directions très variées
      if (steps.length >= 10 && new Set(steps.map((sg) => {
        let a = Math.atan2(sg.b.y - sg.a.y, sg.b.x - sg.a.x);
        if (a < 0) a += Math.PI;
        return Math.round(a / (Math.PI / 18)) % 18;
      })).size >= 7) return 'Escalier';
    }
    // couloir : long et étroit
    const per = f.pts.reduce((sum, p, i) => sum + len(sub(f.pts[(i + 1) % f.pts.length]!, p)), 0);
    if ((2 * f.area) / per <= mm(1800) && Math.max(x1 - x0, y1 - y0) >= mm(5000)) return 'Circulation';
    return null;
  };
  /** Une pièce sans nom touche une pièce nommée (un cartouche, à l'écart du plan, non). */
  const bbox = (pts: P2[]) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
    return { x0, y0, x1, y1 };
  };
  const namedBoxes = infos.filter((x) => x.names.length).map((x) => bbox(x.f.pts));
  const nearNamed = (pts: P2[]) => {
    const b = bbox(pts), g = mm(800);
    return namedBoxes.some((n) => n.x0 - g < b.x1 && b.x0 < n.x1 + g && n.y0 - g < b.y1 && b.y0 < n.y1 + g);
  };
  /** Part du contour qui longe un mur reconnu. */
  const wallShare = (pts: P2[]) => {
    let on = 0, all = 0;
    const near = (p: P2) =>
      wallRects.some(({ w }) => {
        const s = dot(w.run.line.d, p), v = dot(w.run.line.n, p) - w.run.c;
        return s >= w.s0 - mm(60) && s <= w.s1 + mm(60) && Math.abs(v) <= w.run.t / 2 + mm(60);
      });
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!, b = pts[(i + 1) % pts.length]!, L = len(sub(b, a));
      const n = Math.max(1, Math.ceil(L / mm(250)));
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        all += L / n;
        if (near({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })) on += L / n;
      }
    }
    return all ? on / all : 0;
  };
  const rooms: DetectedRoom[] = [];
  const exteriors: DetectResult['exteriors'] = [];
  let areaMatches = 0;
  for (const { f, names, areaText, areaM2 } of infos) {
    const pts = simplify(f.pts, mm(3));
    if (names.length && names.every((n) => n.usage === 'exterieur')) {
      exteriors.push({ name: names[0]!.t.text, pts, areaM2 });
      continue;
    }
    const inner = names.filter((n) => n.usage !== 'exterieur');
    if (areaText !== undefined && Math.abs(areaText - areaM2) <= 0.1 * Math.max(areaText, 1)) areaMatches++;
    if (!inner.length) {
      if (areaM2 < 1.5) continue;
      // cases d'un cartouche, d'une légende ou d'un tableau : pas bordées par des murs reconnus
      if (wallShare(f.pts) < 0.25 || !nearNamed(f.pts)) continue;
      // sans nom : escalier (marches) ou couloir long et étroit ; parties communes d'un immeuble
      const kind = unnamedKind(f);
      if (kind) {
        rooms.push({ pts, name: kind, usage: collective ? 'commun' : 'circulation', areaM2, unnamed: false, ...(areaText !== undefined ? { areaText } : {}) });
        continue;
      }
      rooms.push({ pts, name: 'Pièce sans nom', usage: 'autre', areaM2, unnamed: true, ...(areaText !== undefined ? { areaText } : {}) });
      continue;
    }
    // séjour + cuisine ouverte : le séjour l'emporte ; noms réunis
    const rank = ['sejourcuisine', 'sejour', 'cuisine', 'chambre', 'bureau', 'sdb', 'wc', 'circulation', 'cellier', 'garage', 'commun'];
    inner.sort((p, q) => rank.indexOf(p.usage) - rank.indexOf(q.usage));
    const label = [...new Set(inner.map((n) => n.t.text))].slice(0, 3).join(' / ');
    const us = new Set(inner.map((n) => n.usage));
    const usage = us.has('commun') ? 'commun' : us.has('sejourcuisine') || (us.has('sejour') && us.has('cuisine')) ? 'sejourcuisine' : inner[0]!.usage;
    rooms.push({ pts, name: label, usage, areaM2, unnamed: false, labelAt: inner[0]!.t.at, ...(areaText !== undefined ? { areaText } : {}) });
  }

  // même contour lu deux fois (contour d'un îlot et face qui l'entoure) : une seule pièce
  for (let i = rooms.length - 1; i >= 0; i--) {
    const a = rooms[i]!, ca = interiorPoint(a.pts);
    if (rooms.some((b, j) => j < i && Math.abs(b.areaM2 - a.areaM2) <= 0.02 * a.areaM2 && inPoly(ca, b.pts) && inPoly(interiorPoint(b.pts), a.pts))) rooms.splice(i, 1);
  }
    // côté des murs : pièce d'un côté seulement = extérieur (local non chauffé si c'est un garage)
  const roomAt = (p: P2) => rooms.find((r) => inPoly(p, r.pts));
  // l'extérieur : hors de toute face fermée (gaines et réduits non reconnus restent à l'intérieur), ou balcon
  const fgrid = new Grid<Face>(mm(3000));
  // (le cadre de la feuille d'un PDF, tracé comme les murs, enferme tout le plan : il ne compte pas)
  for (const f of faces) {
    if (m2(f.area) > 1500) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of f.pts) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
    fgrid.insert(f, x0, y0, x1, y1);
  }
  const outside = (p: P2) => exteriors.some((e) => inPoly(p, e.pts)) || (![...fgrid.query(p.x, p.y, p.x, p.y)].some((f) => inPoly(p, f.pts)) && !inWall(p));
  const walls: DetectedWall[] = wl.map((w) => {
    let both = 0, one = 0, lnc = 0;
    for (const f of [0.25, 0.5, 0.75]) {
      const s = w.s0 + (w.s1 - w.s0) * f;
      const L = roomAt(at(w.run, s, w.run.t / 2 + mm(200))), R = roomAt(at(w.run, s, -w.run.t / 2 - mm(200)));
      if (L && R) {
        both++;
        if ((L.usage === 'garage') !== (R.usage === 'garage')) lnc++;
      } else if ((L && outside(at(w.run, s, -w.run.t / 2 - mm(200)))) || (R && outside(at(w.run, s, w.run.t / 2 + mm(200))))) one++;
      else if (L || R) both++;
    }
    const side: DetectedWall['side'] = lnc >= 2 ? 'lnc' : both >= one && both > 0 ? 'int' : 'ext';
    return { a: at(w.run, w.s0), b: at(w.run, w.s1), thickness: w.run.t, side };
  });
  // une ouverture vue dans deux parois voisines (doublage séparé) : gardée dans la plus épaisse
  const centers = ol.map((o) => {
    const [a, b] = o.ev.span ?? [o.s0, o.s1];
    return { o, a, b, c: at(wl[o.wall]!.run, (a + b) / 2), t: wl[o.wall]!.run.t };
  });
  centers.sort((p, q) => q.t - p.t);
  const kept: typeof centers = [];
  for (const x of centers) if (!kept.some((k) => k.o.ev.type === x.o.ev.type && Math.hypot(k.c.x - x.c.x, k.c.y - x.c.y) < Math.max(mm(300), (k.t + x.t) / 2 + mm(50)))) kept.push(x);
  const openings: DetectedOpening[] = kept.map(({ o, a, b }) => ({ wall: o.wall, type: o.ev.type, at: a - wl[o.wall]!.s0, width: b - a, swing: o.ev.swing }));
  // immeuble : une « porte » dans un mur de façade est une fenêtre (vantail ouvrant dessiné comme une
  // porte) ou une porte-fenêtre si le plan l'écrit (« PF », « porte-fenêtre ») à côté
  if (collective)
    for (const o of openings) {
      if (o.type !== 'door' || walls[o.wall]!.side !== 'ext') continue;
      const w = wl[o.wall]!;
      const c = at(w.run, w.s0 + o.at + o.width / 2);
      const r = mm(1500);
      const pf = [...tgrid.query(c.x - r, c.y - r, c.x + r, c.y + r)].some((t) => len(sub(t.at, c)) < r && /^\s*(pf|porte[- ]?fen[eê]tre)\b/i.test(t.text));
      o.type = pf ? 'frenchWindow' : 'window';
    }
  const wallLayers = [...new Set(src.segs.filter((s) => isWall(s.layer)).map((s) => s.layer))].sort();
  return { mmPerUnit: u, walls, openings, rooms, exteriors, wallLayers, areaMatches };
}

/** Score d'une lecture : pièces nommées, aires concordantes, peu de pièces sans nom. */
export function detectScore(r: DetectResult): number {
  const named = r.rooms.filter((x) => !x.unnamed).length + r.exteriors.length;
  const unnamed = r.rooms.length - r.rooms.filter((x) => !x.unnamed).length;
  return named * 3 + r.areaMatches * 6 + r.openings.length * 0.2 - unnamed * 0.5;
}

/**
 * Lecture avec l'unité la plus vraisemblable : celle du fichier (`fileMm`, mm par unité, 0 si
 * inconnue), puis mm, cm, m ; la meilleure lecture l'emporte, l'unité du fichier à égalité.
 */
export function detectPlanAuto(src: PlanSource, fileMm: number, roles?: Record<string, LayerRole>): DetectResult {
  // plan importé d'un PDF (IMPORTERPDF) : déjà à l'échelle, dans l'unité du dessin
  if (!roles && pdfWallChoices(src).length) return detectPlan(src, { mmPerUnit: fileMm });
  const cands = [...new Set([fileMm, 1, 10, 1000].filter((x) => x > 0))];
  let best: DetectResult | null = null, bs = -Infinity;
  for (const u of cands) {
    const r = detectPlan(src, { mmPerUnit: u, ...(roles ? { roles } : {}) });
    const s = detectScore(r) + (u === fileMm ? 0.5 : 0);
    if (s > bs) (bs = s), (best = r);
  }
  return best!;
}

// ---------------------------------------------------------------------------------------------
// Objets du dessin → traits, arcs et textes
// ---------------------------------------------------------------------------------------------

/** Arc d'un segment de polyligne à renflement (bulge = tan(θ/4)). */
export function bulgeArc(p: P2, q: P2, b: number): { c: P2; r: number; a0: number; sweep: number } {
  const d = sub(q, p);
  const c = len(d);
  const h = (c * (1 - b * b)) / (4 * b);
  const n = { x: -d.y / c, y: d.x / c };
  const center = { x: (p.x + q.x) / 2 + n.x * h, y: (p.y + q.y) / 2 + n.y * h };
  return { c: center, r: (c * (1 + b * b)) / (4 * Math.abs(b)), a0: Math.atan2(p.y - center.y, p.x - center.x), sweep: 4 * Math.atan(b) };
}

/** Cercle passant par trois points (null s'ils sont alignés). */
function circle3(a: P2, b: P2, c: P2): { c: P2; r: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = a.x * a.x + a.y * a.y, b2 = b.x * b.x + b.y * b.y, c2 = c.x * c.x + c.y * c.y;
  const x = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const y = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  return { c: { x, y }, r: Math.hypot(a.x - x, a.y - y) };
}

/** Polyligne de 5 sommets ou plus posée sur un arc de cercle (arc de porte exporté en facettes). */
export function polyArc(pts: P2[]): { c: P2; r: number; a0: number; sweep: number } | null {
  if (pts.length < 5) return null;
  const a = pts[0]!, m = pts[pts.length >> 1]!, z = pts[pts.length - 1]!;
  const ci = circle3(a, m, z);
  if (!ci || ci.r < 1e-9) return null;
  if (pts.some((p) => Math.abs(Math.hypot(p.x - ci.c.x, p.y - ci.c.y) - ci.r) > 0.03 * ci.r)) return null;
  const a0 = Math.atan2(a.y - ci.c.y, a.x - ci.c.x);
  let sweep = 0;
  for (let i = 1; i < pts.length; i++) {
    let da = Math.atan2(pts[i]!.y - ci.c.y, pts[i]!.x - ci.c.x) - Math.atan2(pts[i - 1]!.y - ci.c.y, pts[i - 1]!.x - ci.c.x);
    if (da > Math.PI) da -= 2 * Math.PI;
    if (da < -Math.PI) da += 2 * Math.PI;
    sweep += da;
  }
  return { ...ci, a0, sweep };
}

/** Traits, arcs et textes des objets (repère du dessin) ; les objets métier sont ignorés. */
export function planSourceOf(entities: Iterable<Entity>, into: PlanSource = { segs: [], arcs: [], texts: [] }): PlanSource {
  const seg = (a: P2, b: P2, layer: string) => {
    if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-9) into.segs.push({ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, layer });
  };
  for (const e of entities) {
    if (e.mep) continue;
    const layer = e.layer ?? '0';
    switch (e.type) {
      case 'LINE':
        if (!e.guide) seg(e.start, e.end, layer);
        break;
      case 'ARC': {
        let sweep = e.endAngle - e.startAngle;
        while (sweep <= 0) sweep += 2 * Math.PI;
        into.arcs.push({ c: { x: e.center.x, y: e.center.y }, r: e.radius, a0: e.startAngle, sweep, layer });
        for (const pl of curvePoints(e)) for (let i = 1; i < pl.length; i++) seg(pl[i - 1]!, pl[i]!, layer);
        break;
      }
      case 'POLYLINE': {
        const n = e.points.length;
        const k = e.closed ? n : n - 1;
        const straight = !e.bulges?.some((b) => b);
        if (straight && !e.closed) {
          const arc = polyArc(e.points);
          if (arc) into.arcs.push({ ...arc, layer });
        }
        for (let i = 0; i < k; i++) {
          const p = e.points[i]!, q = e.points[(i + 1) % n]!;
          const b = e.bulges?.[i] ?? 0;
          if (!b) {
            seg(p, q, layer);
            continue;
          }
          const a = bulgeArc(p, q, b);
          into.arcs.push({ ...a, layer });
          const m = Math.max(2, Math.ceil(Math.abs(a.sweep) / (Math.PI / 12)));
          let prev: P2 = p;
          for (let j = 1; j <= m; j++) {
            const t = a.a0 + (a.sweep * j) / m;
            const cur = j === m ? q : { x: a.c.x + a.r * Math.cos(t), y: a.c.y + a.r * Math.sin(t) };
            seg(prev, cur, layer);
            prev = cur;
          }
        }
        break;
      }
      case 'ELLIPSE':
      case 'SPLINE':
        for (const pl of curvePoints(e)) for (let i = 1; i < pl.length; i++) seg(pl[i - 1]!, pl[i]!, layer);
        break;
      case 'TEXT':
        if (e.text.trim()) into.texts.push({ at: { x: e.position.x, y: e.position.y }, text: e.text, layer });
        break;
      default:
        break;
    }
  }
  return into;
}
