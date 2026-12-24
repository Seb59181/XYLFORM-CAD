/**
 * Lecture des tracés d'un PDF vectoriel (1.35.0) : un plan exporté par un logiciel de dessin garde
 * ses traits, ses arcs (courbes de Bézier) et ses textes. Ils deviennent des lignes, polylignes et
 * textes du dessin, rangés par calque quand le PDF a des calques (contenu optionnel), sinon par
 * épaisseur de trait et couleur (« PDF-Traits 0,50 mm 000000 »), « PDF-Aplats » et « PDF-Textes ». Les coordonnées sortent en millimètres du papier : l'échelle du
 * plan (1:50, 1:100…) est appliquée ensuite (`scalePdfPlan`). Un scan (image) n'a pas de tracés :
 * rien n'est lu.
 */
import type { LayerDef, NewEntity } from '../core/document/Document';
import { roomUsageOf } from '../core/mep/planDetect';

/** Mm du papier par point PDF. */
const MM = 25.4 / 72;

export interface PdfVectorResult {
  entities: NewEntity[];
  layers: LayerDef[];
  pages: number;
  /** Largeur et hauteur de la page (mm du papier). */
  size: [number, number];
  /** Échelle lue sur le plan (« Échelle 1:50 », « 1/100 »), dénominateur. */
  scaleHint?: number;
  /** Nombre de tracés et de textes lus (0 tracé : PDF scanné). */
  paths: number;
  texts: number;
}

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

type PdfJs = typeof import('pdfjs-dist');

async function loadPdfJs(): Promise<PdfJs> {
  if (typeof window === 'undefined') return (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJs;
  const pdfjs = await import('pdfjs-dist');
  if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  return pdfjs;
}

/** Échelle écrite sur le plan : « Échelle : 1/50 », « ech. 1:100 », « 1/50e ». */
export function scaleOf(text: string): number | null {
  const t = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const m = /(?:^|[^0-9.,])1\s*[:/]\s*(\d{1,4})(?:e|eme)?(?![0-9.,])/.exec(t);
  if (!m) return null;
  const n = parseInt(m[1]!, 10);
  if (![10, 20, 25, 50, 75, 100, 125, 200, 250, 500, 1000].includes(n)) return null;
  return /ech|scale|1\s*[:/]/.test(t) ? n : null;
}

/** Couleur d'un calque lu : celle des traits du PDF (le noir devient clair, l'écran est sombre). */
function layerColor(name: string): string {
  if (/texte/i.test(name)) return '#9aa4b1';
  const m = / ([0-9a-f]{6})$/.exec(name);
  if (!m) return '#e6e6e6';
  const v = parseInt(m[1]!, 16);
  const lum = 0.3 * (v >> 16) + 0.59 * ((v >> 8) & 255) + 0.11 * (v & 255);
  return lum < 90 ? '#e6e6e6' : `#${m[1]}`;
}

/** Bézier cubique échantillonnée (sans le point de départ). */
function bezier(p0: [number, number], p1: [number, number], p2: [number, number], p3: [number, number], n = 8): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    out.push([a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]]);
  }
  return out;
}

/**
 * Tracés et textes d'une page (numérotées à partir de 1). `onProgress` : fraction lue.
 */
export async function readPdfVector(bytes: Uint8Array, pageNo = 1): Promise<PdfVectorResult> {
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 });
  const doc = await task.promise;
  try {
    const pages = doc.numPages;
    const page = await doc.getPage(Math.max(1, Math.min(pages, pageNo)));
    const [vx0, vy0, vx1, vy1] = page.view as [number, number, number, number];
    // page tournée : on remet le plan droit
    const rot = ((page.rotate % 360) + 360) % 360;
    const w = vx1 - vx0, h = vy1 - vy0;
    const base: M =
      rot === 90 ? [0, -1, 1, 0, -vy0, vx1] : rot === 180 ? [-1, 0, 0, -1, vx1, vy1] : rot === 270 ? [0, 1, -1, 0, vy1, -vx0] : [1, 0, 0, 1, -vx0, -vy0];
    const toMm = (x: number, y: number) => {
      const [X, Y] = apply(base, x, y);
      return { x: X * MM, y: Y * MM, z: 0 };
    };
    const ocNames = new Map<string, string>();
    try {
      const oc = await doc.getOptionalContentConfig();
      for (const [id, g] of oc as unknown as Iterable<[string, { name: string | null }]>) if (g?.name) ocNames.set(id, g.name.trim());
    } catch {
      /* pas de calques */
    }
    const OPS = pdfjs.OPS as unknown as Record<string, number>;
    const ops = await page.getOperatorList();
    let entities: NewEntity[] = [];
    const used = new Set<string>();
    // calques ouverts (pile du contenu marqué) : le plus intérieur qui nomme un calque l'emporte
    const mcStack: (string | null)[] = [];
    const mcOrder: (string | null)[] = []; // calque de chaque début de contenu marqué, dans l'ordre (pour les textes)
    const layerNow = (fallback: string) => {
      for (let i = mcStack.length - 1; i >= 0; i--) if (mcStack[i]) return mcStack[i]!;
      return fallback;
    };
    let ctm: M = [1, 0, 0, 1, 0, 0];
    let lw = 1;
    let col = '000000';
    const stack: [M, number, string][] = [];
    let paths = 0;
    const paint = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].filter((x) => x !== undefined));
    /** Suite de points (espace utilisateur) : un trait = LINE, plusieurs = polyligne (arc reconnu). */
    const pushRun = (pts: [number, number][], closed: boolean, layer: string) => {
      const q = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1]![0], p[1] - pts[i - 1]![1]) > 1e-6).map((p) => toMm(...apply(ctm, p[0], p[1])));
      if (closed && q.length > 2) {
        const f = q[0]!, l = q[q.length - 1]!;
        if (Math.hypot(f.x - l.x, f.y - l.y) < 1e-6) q.pop();
      }
      if (q.length < 2) return;
      if (q.length === 2 && !closed) entities.push({ type: 'LINE', start: q[0]!, end: q[1]!, layer } as NewEntity);
      else entities.push({ type: 'POLYLINE', points: q, closed: closed && q.length > 2, layer } as NewEntity);
    };
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i]!;
      const args = ops.argsArray[i] as unknown[];
      if (fn === OPS.save) stack.push([ctm, lw, col]);
      else if (fn === OPS.restore) [ctm, lw, col] = stack.pop() ?? [ctm, lw, col];
      else if (fn === OPS.setStrokeRGBColor) col = typeof args?.[0] === 'string' ? String(args[0]).replace('#', '').toLowerCase() : col;
      else if (fn === OPS.setLineWidth) lw = Number(args?.[0]) || 0;
      else if (fn === OPS.setGState) {
        for (const [k, v] of (args?.[0] as [string, unknown][] | undefined) ?? []) if (k === 'LW') lw = Number(v) || 0;
      }
      else if (fn === OPS.transform) ctm = mul(ctm, args as M);
      else if (fn === OPS.paintFormXObjectBegin) {
        stack.push([ctm, lw, col]);
        const m = args?.[0] as M | null;
        if (m) ctm = mul(ctm, m);
      } else if (fn === OPS.paintFormXObjectEnd) [ctm, lw, col] = stack.pop() ?? [ctm, lw, col];
      else if (fn === OPS.beginMarkedContentProps) {
        const [tag, props] = args as [string, { type?: string; id?: string } | null];
        const name = tag === 'OC' && props?.id ? (ocNames.get(props.id) ?? null) : null;
        mcStack.push(name);
        mcOrder.push(name);
      } else if (fn === OPS.beginMarkedContent) {
        mcStack.push(null);
        mcOrder.push(null);
      } else if (fn === OPS.endMarkedContent) mcStack.pop();
      else if (fn === OPS.constructPath) {
        const [op, data] = args as [number, [ArrayLike<number> | null] | null];
        if (!paint.has(op)) continue; // tracé de découpe : ignoré
        const d = data?.[0];
        if (!d) continue;
        // sans calques : un calque par épaisseur de trait (les murs sont souvent plus épais), et les aplats à part
        const filled = op !== OPS.stroke && op !== OPS.closeStroke;
        const stroked = op !== OPS.fill && op !== OPS.eoFill;
        const wmm = Math.round((lw * Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])) * MM) / 0.05) * 0.05;
        const layer = layerNow(filled && !stroked ? 'PDF-Aplats' : `PDF-Traits ${wmm.toFixed(2).replace('.', ',')} mm ${col}`);
        used.add(layer);
        paths++;
        // une sous-trajectoire est découpée en suites droites et suites courbes (arcs de porte)
        let run: [number, number][] = [], curved = false, start: [number, number] | null = null, cur: [number, number] | null = null, subStart = 0, pure = true;
        const flush = (closed = false) => {
          if (run.length > 1) pushRun(run, closed, layer);
          run = cur ? [cur] : [];
        };
        const step = (kind: boolean, p: [number, number][]) => {
          if (!cur) return;
          if (run.length > 1 && curved !== kind) {
            flush();
            pure = false;
          }
          if (!run.length) run = [cur];
          curved = kind;
          run.push(...p);
        };
        for (let k = 0; k < d.length; ) {
          const code = d[k++]!;
          if (code === 0) {
            flush();
            cur = start = [d[k++]!, d[k++]!];
            run = [cur];
            subStart = entities.length;
            pure = true;
            curved = false;
          } else if (code === 1) {
            const p: [number, number] = [d[k++]!, d[k++]!];
            step(false, [p]);
            cur = p;
          } else if (code === 2) {
            const c1: [number, number] = [d[k++]!, d[k++]!], c2: [number, number] = [d[k++]!, d[k++]!], p: [number, number] = [d[k++]!, d[k++]!];
            if (cur) step(true, bezier(cur, c1, c2, p));
            cur = p;
          } else if (code === 3) {
            const c: [number, number] = [d[k++]!, d[k++]!], p: [number, number] = [d[k++]!, d[k++]!];
            if (cur) {
              const c1: [number, number] = [cur[0] + (2 / 3) * (c[0] - cur[0]), cur[1] + (2 / 3) * (c[1] - cur[1])];
              const c2: [number, number] = [p[0] + (2 / 3) * (c[0] - p[0]), p[1] + (2 / 3) * (c[1] - p[1])];
              step(true, bezier(cur, c1, c2, p));
            }
            cur = p;
          } else if (code === 4) {
            if (cur && start) {
              // contour fermé tout droit : polyligne fermée ; sinon on ferme par un trait
              if (pure && !curved && entities.length === subStart) {
                if (run.length > 1) pushRun(run, true, layer);
                run = [start];
              } else {
                step(false, [start]);
                flush();
              }
            }
            cur = start;
          } else break;
        }
        void subStart;
        flush();
      }
    }
    // textes : même ordre de contenu marqué que les tracés, pour retrouver leur calque
    const tc = await page.getTextContent({ includeMarkedContent: true } as never);
    const tStack: (string | null)[] = [];
    let mk = 0;
    let texts = 0;
    let scaleHint: number | undefined;
    for (const it of tc.items as ({ type?: string; str?: string; transform?: number[]; height?: number } & Record<string, unknown>)[]) {
      if (it.type === 'beginMarkedContent' || it.type === 'beginMarkedContentProps') {
        tStack.push(mcOrder[mk++] ?? null);
        continue;
      }
      if (it.type === 'endMarkedContent') {
        tStack.pop();
        continue;
      }
      const str = (it.str ?? '').trim();
      if (!str || !it.transform) continue;
      const [a, b, c, dd, e, f] = it.transform as M;
      let layer = 'PDF-Textes';
      for (let i = tStack.length - 1; i >= 0; i--) if (tStack[i]) {
        layer = tStack[i]!;
        break;
      }
      used.add(layer);
      const p = toMm(e, f);
      const q = toMm(e + a, f + b);
      const size = Math.hypot(c, dd) * MM;
      entities.push({ type: 'TEXT', position: p, height: Math.max(size, 0.5), text: str, rotation: Math.atan2(q.y - p.y, q.x - p.x), layer } as NewEntity);
      texts++;
      scaleHint ??= scaleOf(str) ?? undefined;
    }
    // cadres des étiquettes de pièces (PDF sans calques seulement)
    if (!ocNames.size && moveLabelFrames(entities, (t) => roomUsageOf(t) !== null || /^\s*(s\s*)?\d{1,3}[.,]\d{2}\s*(m²|m2)?\s*$/i.test(t))) used.add('PDF-Cadres');
    const dashed = rebuildDashedArcs(entities);
    if (dashed.arcs) {
      entities = dashed.entities;
      used.add('PDF-Arcs en tirets');
    }
    const layers: LayerDef[] = [...used].sort().map((name) => ({ name, color: layerColor(name), lineweight: 0.25 }) as LayerDef);
    for (const l of layers) if (l.name === 'PDF-Arcs en tirets') l.linetype = 'DASHED';
    const size: [number, number] = rot === 90 || rot === 270 ? [h * MM, w * MM] : [w * MM, h * MM];
    return { entities, layers, pages, size, paths, texts, ...(scaleHint ? { scaleHint } : {}) };
  } finally {
    await task.destroy();
  }
}

/**
 * Arcs dessinés en tirets (portes) : les exports écrivent souvent chaque tiret comme un trait à part.
 * Les tirets courts qui se suivent en tournant régulièrement sont réunis en un arc (calque
 * « PDF-Arcs en tirets », type de ligne tirets) ; mm du papier.
 */
export function rebuildDashedArcs(entities: NewEntity[]): { entities: NewEntity[]; arcs: number } {
  type L = { i: number; a: { x: number; y: number }; b: { x: number; y: number }; layer: string };
  const short: L[] = [];
  entities.forEach((e, i) => {
    if (e.type !== 'LINE') return;
    const l = Math.hypot(e.end.x - e.start.x, e.end.y - e.start.y);
    if (l > 0.02 && l < 2.5) short.push({ i, a: e.start, b: e.end, layer: e.layer ?? '0' });
  });
  if (short.length < 5) return { entities, arcs: 0 };
  const cell = 2;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  short.forEach((s, k) => {
    for (const p of [s.a, s.b]) {
      const kk = key(p.x, p.y);
      (grid.get(kk) ?? grid.set(kk, []).get(kk)!).push(k);
    }
  });
  const used = new Uint8Array(short.length);
  const drop = new Set<number>();
  const out: NewEntity[] = [];
  const dirOf = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.atan2(b.y - a.y, b.x - a.x);
  const diff = (u: number, v: number) => Math.abs(((u - v + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
  /** Prolonge la chaîne depuis `p` (direction `d`) : tiret suivant, orienté dans le sens de marche. */
  const next = (p: { x: number; y: number }, d: number, layer: string): { k: number; from: { x: number; y: number }; to: { x: number; y: number } } | null => {
    let best: { k: number; from: { x: number; y: number }; to: { x: number; y: number } } | null = null, bd = Infinity;
    const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const k of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (used[k] || short[k]!.layer !== layer) continue;
          const s = short[k]!;
          for (const [from, to] of [[s.a, s.b], [s.b, s.a]] as const) {
            const g = Math.hypot(from.x - p.x, from.y - p.y);
            if (g > 1.8 || g >= bd) continue;
            if (diff(dirOf(from, to), d) > (35 * Math.PI) / 180) continue;
            if (g > 0.05 && diff(dirOf(p, from), d) > (40 * Math.PI) / 180) continue;
            (bd = g), (best = { k, from, to });
          }
        }
    return best;
  };
  for (let k0 = 0; k0 < short.length; k0++) {
    if (used[k0]) continue;
    used[k0] = 1;
    const s0 = short[k0]!;
    const chain: number[] = [k0];
    let pts = [s0.a, s0.b];
    for (const forward of [true, false]) {
      for (;;) {
        const p = forward ? pts[pts.length - 1]! : pts[0]!;
        const q = forward ? pts[pts.length - 2]! : pts[1]!;
        const n = next(p, dirOf(q, p), s0.layer);
        if (!n) break;
        used[n.k] = 1;
        chain.push(n.k);
        pts = forward ? [...pts, n.from, n.to] : [n.to, n.from, ...pts];
      }
    }
    if (chain.length < 5) {
      for (const k of chain.slice(1)) used[k] = 0;
      continue;
    }
    const a = pts[0]!, m = pts[pts.length >> 1]!, z = pts[pts.length - 1]!;
    const d = 2 * (a.x * (m.y - z.y) + m.x * (z.y - a.y) + z.x * (a.y - m.y));
    if (Math.abs(d) < 1e-9) continue;
    const sq = (p: { x: number; y: number }) => p.x * p.x + p.y * p.y;
    const c = { x: (sq(a) * (m.y - z.y) + sq(m) * (z.y - a.y) + sq(z) * (a.y - m.y)) / d, y: (sq(a) * (z.x - m.x) + sq(m) * (a.x - z.x) + sq(z) * (m.x - a.x)) / d };
    const r = Math.hypot(a.x - c.x, a.y - c.y);
    if (r < 3 || r > 80 || pts.some((p) => Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - r) > 0.04 * r)) continue;
    let sweep = 0;
    for (let i = 1; i < pts.length; i++) {
      let da = Math.atan2(pts[i]!.y - c.y, pts[i]!.x - c.x) - Math.atan2(pts[i - 1]!.y - c.y, pts[i - 1]!.x - c.x);
      if (da > Math.PI) da -= 2 * Math.PI;
      if (da < -Math.PI) da += 2 * Math.PI;
      sweep += da;
    }
    if (Math.abs(sweep) < Math.PI / 6 || Math.abs(sweep) > (200 * Math.PI) / 180) continue;
    const a0 = Math.atan2(a.y - c.y, a.x - c.x);
    const [s, e] = sweep > 0 ? [a0, a0 + sweep] : [a0 + sweep, a0];
    out.push({ type: 'ARC', center: { x: c.x, y: c.y, z: 0 }, radius: r, startAngle: s, endAngle: e, layer: 'PDF-Arcs en tirets' } as NewEntity);
    for (const k of chain) drop.add(short[k]!.i);
  }
  if (!out.length) return { entities, arcs: 0 };
  return { entities: entities.filter((_, i) => !drop.has(i)).concat(out), arcs: out.length };
}

/**
 * Cadres des étiquettes de pièces (nom, aire…) : petits rectangles tracés comme les murs. Leurs traits
 * passent sur le calque « PDF-Cadres », sinon ils feraient de faux murs au milieu des pièces ; mm du
 * papier (un cadre fait au plus 45 × 14 mm, quelle que soit l'échelle).
 */
export function moveLabelFrames(entities: NewEntity[], isLabel: (text: string) => boolean): number {
  type S = { i: number; x0: number; x1: number; y0: number; y1: number };
  const hs: S[] = [], vs: S[] = [];
  entities.forEach((e, i) => {
    if (e.type !== 'LINE') return;
    const { start: a, end: b } = e;
    const s = { i, x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), y0: Math.min(a.y, b.y), y1: Math.max(a.y, b.y) };
    if (s.y1 - s.y0 < 0.05 && s.x1 - s.x0 <= 45) hs.push(s);
    else if (s.x1 - s.x0 < 0.05 && s.y1 - s.y0 <= 14) vs.push(s);
  });
  const near = (a: number, b: number) => Math.abs(a - b) < 0.6;
  const moved = new Set<number>();
  for (const e of entities) {
    if (e.type !== 'TEXT' || !isLabel(e.text)) continue;
    const px = e.position.x + e.height * 0.5, py = e.position.y + e.height * 0.4;
    const top = hs.filter((s) => s.y0 > py && s.y0 - py < 14 && s.x0 < px && s.x1 > px);
    const bot = hs.filter((s) => s.y0 < py && py - s.y0 < 14 && s.x0 < px && s.x1 > px);
    let box: [number, number, number, number] | null = null;
    for (const t of top.sort((a, b) => b.y0 - a.y0))
      for (const b of bot.sort((a, c) => a.y0 - c.y0)) {
        if (box || t.y0 - b.y0 > 14 || !near(t.x0, b.x0) || !near(t.x1, b.x1)) continue;
        const side = (x: number) => vs.some((v) => near(v.x0, x) && v.y0 < b.y0 + 0.6 && v.y1 > t.y0 - 0.6);
        if (side(t.x0) && side(t.x1)) box = [t.x0, b.y0, t.x1, t.y0];
      }
    if (!box) continue;
    const [x0, y0, x1, y1] = box;
    for (const s of [...hs, ...vs]) if (s.x0 > x0 - 0.3 && s.x1 < x1 + 0.3 && s.y0 > y0 - 0.3 && s.y1 < y1 + 0.3) moved.add(s.i);
  }
  for (const i of moved) entities[i] = { ...entities[i]!, layer: 'PDF-Cadres' } as NewEntity;
  return moved.size;
}

/** Plan PDF ramené à l'échelle réelle : mm du papier × `scale` (dénominateur), en mm réels. */
export function scalePdfPlan(entities: NewEntity[], scale: number): NewEntity[] {
  const s = (p: { x: number; y: number; z: number }) => ({ x: p.x * scale, y: p.y * scale, z: 0 });
  return entities.map((e) => {
    if (e.type === 'LINE') return { ...e, start: s(e.start), end: s(e.end) };
    if (e.type === 'POLYLINE') return { ...e, points: e.points.map(s) };
    if (e.type === 'TEXT') return { ...e, position: s(e.position), height: e.height * scale };
    if (e.type === 'ARC') return { ...e, center: s(e.center), radius: e.radius * scale };
    return e;
  });
}
