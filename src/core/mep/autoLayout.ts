/**
 * Implantation automatique : emplacements des équipements qui manquent dans une pièce, d'après
 * les règles d'implantation (layoutRules) et la forme de la pièce (murs, portes, fenêtres).
 *
 * - commandes : à côté de chaque porte, côté libre, dans la pièce ;
 * - émetteur sous la fenêtre, entrée d'air sur la fenêtre ;
 * - bouche d'extraction dans l'angle le plus éloigné de la porte ;
 * - TV et RJ45 ensemble au milieu du plus long mur libre ;
 * - prises du plan de travail regroupées sur un mur (cuisine), autres prises réparties sur le pourtour ;
 * - point lumineux et détecteur au plafond, au milieu de la pièce.
 */
import { interiorPoint, polyArea, inPoly, type P2 } from './planDetect';
import type { LayoutKind } from './layoutRules';

export interface AutoOpening {
  /** Milieu de la baie et largeur (unités du dessin). */
  c: P2;
  w: number;
}

export interface AutoRoom {
  pts: P2[];
  doors: AutoOpening[];
  windows: AutoOpening[];
}

export interface Need {
  kind: LayoutKind;
  count: number;
  heightMm?: number;
}

export interface Pose {
  kind: LayoutKind;
  at: P2;
  /** Rotation du symbole : son haut (+Y) tourné vers l'intérieur de la pièce. */
  rot: number;
  heightMm?: number;
  /** Posé au plafond (pas contre un mur). */
  ceiling?: boolean;
}

interface Edge {
  a: P2;
  d: P2;
  /** Normale vers l'intérieur. */
  n: P2;
  L: number;
  /** Intervalles libres le long de l'arête (hors portes et angles). */
  free: [number, number][];
  doors: [number, number][];
  windows: number[];
}

const sub = (a: P2, b: P2): P2 => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: P2, b: P2) => a.x * b.x + a.y * b.y;

function edgesOf(room: AutoRoom, mm: (v: number) => number): Edge[] {
  const pts = polyArea(room.pts) >= 0 ? room.pts : [...room.pts].reverse();
  const out: Edge[] = [];
  const corner = mm(250), doorPad = mm(150), reach = mm(450);
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
    const v = sub(b, a);
    const L = Math.hypot(v.x, v.y);
    if (L < mm(300)) {
      out.push({ a, d: { x: 1, y: 0 }, n: { x: 0, y: 1 }, L, free: [], doors: [], windows: [] });
      continue;
    }
    const d = { x: v.x / L, y: v.y / L };
    const n = { x: -d.y, y: d.x };
    const on = (o: AutoOpening) => {
      const r = sub(o.c, a);
      const s = dot(r, d), off = Math.abs(dot(r, n));
      return off <= reach && s >= -o.w / 2 && s <= L + o.w / 2 ? s : null;
    };
    const doors: [number, number][] = [];
    for (const o of room.doors) {
      const s = on(o);
      if (s !== null) doors.push([s - o.w / 2, s + o.w / 2]);
    }
    const windows: number[] = [];
    for (const o of room.windows) {
      const s = on(o);
      if (s !== null) windows.push(Math.max(corner, Math.min(L - corner, s)));
    }
    let free: [number, number][] = [[corner, L - corner]];
    for (const [s0, s1] of doors) {
      const lo = s0 - doorPad, hi = s1 + doorPad;
      free = free.flatMap(([x0, x1]): [number, number][] => (hi <= x0 || lo >= x1 ? [[x0, x1]] : ([[x0, lo], [hi, x1]] as [number, number][]).filter(([p, q]) => q - p > mm(100))));
    }
    out.push({ a, d, n, L, free: free.filter(([p, q]) => q - p > 0), doors, windows });
  }
  return out;
}

const poseAt = (e: Edge, s: number, inset: number, kind: LayoutKind, heightMm?: number): Pose => ({
  kind,
  at: { x: e.a.x + e.d.x * s + e.n.x * inset, y: e.a.y + e.d.y * s + e.n.y * inset },
  rot: Math.atan2(e.n.y, e.n.x) - Math.PI / 2,
  ...(heightMm !== undefined ? { heightMm } : {}),
});

/** Emplacements des équipements `need` dans une pièce (unités du dessin ; `mmPerUnit` donne l'échelle). */
export function roomPoses(room: AutoRoom, need: Need[], mmPerUnit: number): Pose[] {
  const mm = (v: number) => v / mmPerUnit;
  const edges = edgesOf(room, mm);
  const inset = mm(120);
  const out: Pose[] = [];
  const used: { e: Edge; s: number }[] = [];
  const isFree = (e: Edge, s: number) => e.free.some(([p, q]) => s >= p && s <= q);
  const clear = (e: Edge, s: number, gap = mm(250)) => !used.some((u) => u.e === e && Math.abs(u.s - s) < gap);
  const take = (e: Edge, s: number, kind: LayoutKind, h?: number) => {
    used.push({ e, s });
    out.push(poseAt(e, s, inset, kind, h));
  };
  const longest = (skip?: Edge): { e: Edge; p: number; q: number } | null => {
    let best: { e: Edge; p: number; q: number } | null = null;
    for (const e of edges) {
      if (e === skip) continue;
      for (const [p, q] of e.free) if (!best || q - p > best.q - best.p) best = { e, p, q };
    }
    return best;
  };
  /** Points répartis sur le pourtour libre (n pas égaux), en évitant ceux déjà pris. */
  const spread = (n: number, kind: LayoutKind, h?: number) => {
    const iv: { e: Edge; p: number; q: number }[] = [];
    for (const e of edges) for (const [p, q] of e.free) iv.push({ e, p, q });
    const total = iv.reduce((s, x) => s + x.q - x.p, 0);
    if (!total || n <= 0) return;
    const step = total / n;
    for (let k = 0; k < n; k++) {
      let t = step * (k + 0.5);
      for (const x of iv) {
        const L = x.q - x.p;
        if (t <= L) {
          let s = x.p + t;
          // décalé si un autre équipement est déjà là
          for (let tries = 0; tries < 4 && !clear(x.e, s); tries++) s = Math.min(x.q, s + mm(300));
          take(x.e, s, kind, h);
          break;
        }
        t -= L;
      }
    }
  };
  const ip = interiorPoint(room.pts);
  const doorEdges = edges.filter((e) => e.doors.length);
  for (const nd of need) {
    if (nd.count <= 0) continue;
    switch (nd.kind) {
      case 'light':
      case 'daaf': {
        for (let k = 0; k < nd.count; k++) {
          let p = ip;
          if (nd.kind === 'daaf' || k > 0) {
            const q = { x: ip.x + mm(700) * (k + 1), y: ip.y };
            const r = { x: ip.x - mm(700) * (k + 1), y: ip.y };
            p = inPoly(q, room.pts) ? q : inPoly(r, room.pts) ? r : ip;
          }
          out.push({ kind: nd.kind, at: p, rot: 0, ceiling: true, ...(nd.heightMm !== undefined ? { heightMm: nd.heightMm } : {}) });
        }
        break;
      }
      case 'switch':
      case 'panel': {
        let placed = 0;
        const sides = nd.kind === 'panel' ? [-1, 1] : [1, -1];
        for (const e of doorEdges) {
          for (const [s0, s1] of e.doors) {
            if (placed >= Math.max(nd.count, nd.kind === 'switch' ? Math.min(2, room.doors.length) : 1)) break;
            const cands = sides.map((sd) => (sd > 0 ? s1 + mm(200) : s0 - mm(200))).filter((s) => s > mm(100) && s < e.L - mm(100) && clear(e, s, mm(200)) && !e.doors.some(([p, q]) => s > p && s < q));
            const s = cands[0];
            if (s === undefined) continue;
            take(e, s, nd.kind, nd.heightMm);
            placed++;
          }
        }
        for (; placed < nd.count; placed++) {
          const l = longest();
          if (!l) break;
          take(l.e, l.p + mm(150), nd.kind, nd.heightMm);
        }
        break;
      }
      case 'emitter':
      case 'airInlet': {
        const wins = edges.flatMap((e) => e.windows.map((s) => ({ e, s })));
        for (let k = 0; k < nd.count; k++) {
          const w = wins[k % Math.max(1, wins.length)];
          if (w) {
            const s = nd.kind === 'airInlet' ? Math.min(w.e.L - mm(100), w.s + mm(350)) : w.s;
            take(w.e, s + (k >= wins.length ? mm(400) : 0), nd.kind, nd.heightMm);
          } else {
            const l = longest();
            if (!l) break;
            take(l.e, (l.p + l.q) / 2 + (nd.kind === 'airInlet' ? mm(350) : 0) + k * mm(500), nd.kind, nd.heightMm);
          }
        }
        break;
      }
      case 'extract': {
        // angle le plus éloigné des portes
        const from = room.doors.length ? room.doors.map((d) => d.c) : [ip];
        let best: { e: Edge; s: number } | null = null, bd = -1;
        for (const e of edges) {
          if (e.L < mm(600)) continue;
          for (const s of [mm(300), e.L - mm(300)]) {
            const p = poseAt(e, s, 0, 'extract').at;
            const dd = Math.min(...from.map((q) => Math.hypot(q.x - p.x, q.y - p.y)));
            if (dd > bd && isFree(e, s)) (bd = dd), (best = { e, s });
          }
        }
        for (let k = 0; k < nd.count && best; k++) take(best.e, Math.min(best.e.L - mm(100), best.s + k * mm(400)), nd.kind, nd.heightMm);
        break;
      }
      case 'tv':
      case 'rj45': {
        const l = longest();
        if (!l) break;
        for (let k = 0; k < nd.count; k++) {
          let s = (l.p + l.q) / 2 + (nd.kind === 'rj45' ? mm(300) : 0) + k * mm(600);
          for (let tries = 0; tries < 4 && !clear(l.e, s, mm(200)); tries++) s += mm(300);
          take(l.e, Math.min(l.q, s), nd.kind, nd.heightMm);
        }
        break;
      }
      case 'worktopSocket':
      case 'socket32': {
        // plan de travail : le plus long mur libre sans fenêtre de préférence
        const cand = edges.filter((e) => !e.windows.length);
        let l: { e: Edge; p: number; q: number } | null = null;
        for (const e of cand.length ? cand : edges) for (const [p, q] of e.free) if (!l || q - p > l.q - l.p) l = { e, p, q };
        if (!l) break;
        const mid = (l.p + l.q) / 2;
        if (nd.kind === 'worktopSocket') {
          const pitch = Math.min(mm(600), (l.q - l.p) / Math.max(1, nd.count));
          for (let k = 0; k < nd.count; k++) take(l.e, mid + (k - (nd.count - 1) / 2) * pitch, nd.kind, nd.heightMm);
        } else {
          for (let k = 0; k < nd.count; k++) take(l.e, Math.max(l.p, Math.min(l.q, mid - mm(1500) - k * mm(300))), nd.kind, nd.heightMm);
        }
        break;
      }
      default:
        spread(nd.count, nd.kind, nd.heightMm);
    }
  }
  return out;
}
