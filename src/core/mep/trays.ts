/**
 * Chemins de câbles : catalogue des formats courants (fil en treillis soudé, dalle marine en tôle
 * perforée), tracé en plan avec des coudes arrondis (rayon intérieur), relecture de l'axe depuis
 * le contour, raccords trouvés automatiquement (coudes, tés, croix, réductions, changements de
 * niveau, éclisses, embouts) et maquettes 3D (tôle pliée en U, treillis de fils).
 *
 * Formats relevés sur les gammes courantes du marché (dimensions seulement, sans références) :
 * - fil : hauteurs d'aile 30, 54, 80, 105 et 150 mm, largeurs 50 à 600 mm selon la hauteur,
 *   longueurs de 3 m, maille 50 × 100 mm ; coudes, tés, croix, réductions et changements de
 *   niveau façonnés sur chantier (coupe des fils, éclisses) à petit rayon ;
 * - dalle marine (tôle perforée, emboîtement mâle/femelle) : hauteurs 25, 50 et 100 mm, largeurs
 *   50 à 600 mm (500 mm au plus en hauteur 25), longueurs de 3 m, tôle de 0,75 mm ; accessoires
 *   préfabriqués : coudes 15°, 30°, 45° et 90° à rayon intérieur de 100 mm, tés, croix,
 *   réductions, changements de plan convexes et concaves, embouts, éclisses.
 */
import type { Vec3 } from '../commands/types';

export type TrayFamily = 'fil' | 'dalle';

export interface TrayFormat {
  /** Largeur utile (mm). */
  w: number;
  /** Hauteur d'aile (mm). */
  h: number;
}

export interface TrayFamilyDef {
  label: string;
  /** Mot court pour les désignations (« fil », « dalle »). */
  short: string;
  formats: TrayFormat[];
  /** Longueur d'un élément droit (mm). */
  length: number;
  /** Angles des coudes du catalogue (degrés). */
  angles: number[];
  /** Rayon intérieur des coudes par défaut (mm). */
  radius: number;
  /** Coudes et raccords préfabriqués (sinon façonnés sur chantier). */
  prefab: boolean;
  /** Recouvrement d'emboîtement ou longueur droite des accessoires (mm). */
  straightEnd: number;
  note: string;
}

const grid = (heights: [number, number[]][]): TrayFormat[] => heights.flatMap(([h, ws]) => ws.map((w) => ({ w, h })));

export const TRAY_FAMILIES: Record<TrayFamily, TrayFamilyDef> = {
  fil: {
    label: 'Fil (treillis soudé)',
    short: 'fil',
    formats: grid([
      [30, [50, 100, 150, 200, 300]],
      [54, [50, 100, 150, 200, 300, 400, 450, 500, 600]],
      [80, [100, 200, 300, 400, 500]],
      [105, [100, 150, 200, 300, 400, 450, 500, 600]],
      [150, [200, 300, 400, 450, 500, 600]],
    ]),
    length: 3000,
    angles: [45, 90],
    radius: 50,
    prefab: false,
    straightEnd: 0,
    note: 'Maille 50 × 100 mm, longueurs de 3 m. Coudes, tés, croix et réductions façonnés sur chantier en coupant les fils, assemblés par éclisses.',
  },
  dalle: {
    label: 'Dalle marine (tôle perforée)',
    short: 'dalle',
    formats: grid([
      [25, [50, 75, 100, 150, 200, 300, 400, 500]],
      [50, [50, 75, 100, 150, 200, 300, 400, 500, 600]],
      [100, [100, 150, 200, 300, 400, 500, 600]],
    ]),
    length: 3000,
    angles: [15, 30, 45, 90],
    radius: 100,
    prefab: true,
    straightEnd: 50,
    note: 'Tôle perforée de 0,75 mm à bords roulés, emboîtement mâle/femelle, longueurs de 3 m. Coudes préfabriqués 15°, 30°, 45° et 90° (rayon intérieur 100 mm), tés, croix, réductions, changements de plan.',
  },
};
export const TRAY_FAMILY_IDS = Object.keys(TRAY_FAMILIES) as TrayFamily[];

/** Le format existe-t-il au catalogue de la famille ? */
export const isCatalogFormat = (f: TrayFamily, w: number, h: number): boolean => TRAY_FAMILIES[f].formats.some((x) => Math.abs(x.w - w) < 0.5 && Math.abs(x.h - h) < 0.5);

/** Format du catalogue le plus proche (hauteur d'abord, puis largeur au moins égale). */
export function nearestFormat(f: TrayFamily, w: number, h: number): TrayFormat {
  const all = TRAY_FAMILIES[f].formats;
  const hs = [...new Set(all.map((x) => x.h))];
  const hh = hs.reduce((a, b) => (Math.abs(b - h) < Math.abs(a - h) ? b : a));
  const ws = all.filter((x) => x.h === hh);
  return ws.find((x) => x.w >= w - 0.5) ?? ws[ws.length - 1]!;
}

/** Épaisseur de tôle (dalle) ou diamètre des fils (fil), mm. */
export function trayGauge(f: TrayFamily, w: number): number {
  if (f === 'dalle') return 0.75;
  return w <= 200 ? 4 : w <= 400 ? 4.5 : 5;
}

/** Désignation : « Chemin de câbles fil 300 × 54 ». */
export function trayLabel(f: TrayFamily | undefined, w: number, h: number): string {
  const r = (x: number) => String(Math.round(x));
  if (!f) return `Chemin de câbles ${r(w)} × ${r(h)}`;
  return `Chemin de câbles ${f === 'fil' ? 'fil' : 'dalle marine'} ${r(w)} × ${r(h)}${isCatalogFormat(f, w, h) ? '' : ' (sur mesure)'}`;
}

// ---------------------------------------------------------------------------------------------
// Géométrie en plan
// ---------------------------------------------------------------------------------------------

/** Chemin plan : sommets et renflements (bulge = tan(angle/4), > 0 = sens trigo) des segments. */
export interface PlanPath {
  points: Vec3[];
  bulges: number[];
}

const hyp = (x: number, y: number) => Math.hypot(x, y);
const unit = (a: Vec3, b: Vec3) => {
  const L = hyp(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
};

/** Angle signé (rad, > 0 à gauche) entre deux directions. */
const turn = (u: { x: number; y: number }, v: { x: number; y: number }) => Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y);

/** Point du chemin avec son décalage latéral (vers la gauche) à mi-largeur. */
interface OffsetPoint {
  p: Vec3;
  /** Décalage gauche pour une demi-largeur de 1. */
  o: { x: number; y: number };
}

/**
 * Axe raccordé : chaque sommet intérieur devient un arc de rayon d'axe `rInt + w/2` (coude), réduit
 * si les segments sont trop courts ; `rInt = 0` garde l'angle vif (onglet).
 */
function filletAxis(corners: Vec3[], w: number, rInt: number): { pts: OffsetPoint[]; bulges: number[] } {
  const n = corners.length;
  const pts: OffsetPoint[] = [];
  const bulges: number[] = [];
  const left = (u: { x: number; y: number }) => ({ x: -u.y, y: u.x });
  const L = (i: number) => hyp(corners[i + 1]!.x - corners[i]!.x, corners[i + 1]!.y - corners[i]!.y);
  // longueur de tangente demandée par sommet, puis réduction pour tenir dans les segments
  const want: number[] = corners.map((_, i) => {
    if (i === 0 || i === n - 1 || rInt <= 0) return 0;
    const phi = Math.abs(turn(unit(corners[i - 1]!, corners[i]!), unit(corners[i]!, corners[i + 1]!)));
    return phi < 1e-6 ? 0 : (rInt + w / 2) * Math.tan(phi / 2);
  });
  const t = want.slice();
  for (let i = 1; i < n - 1; i++) {
    if (!want[i]) continue;
    const before = i === 1 ? L(0) : L(i - 1) * (want[i]! / (want[i]! + want[i - 1]! || 1));
    const after = i === n - 2 ? L(i) : L(i) * (want[i]! / (want[i]! + want[i + 1]! || 1));
    t[i] = Math.min(want[i]!, before, after);
  }
  const u0 = unit(corners[0]!, corners[1]!);
  pts.push({ p: corners[0]!, o: left(u0) });
  for (let i = 1; i < n - 1; i++) {
    const c = corners[i]!;
    const u1 = unit(corners[i - 1]!, c), u2 = unit(c, corners[i + 1]!);
    const phi = turn(u1, u2);
    if (Math.abs(phi) < 1e-6) continue;
    const ti = t[i]!;
    const rc = ti / Math.tan(Math.abs(phi) / 2);
    if (ti > 1e-9 && rc > w / 2 + 1e-9) {
      bulges.push(0);
      pts.push({ p: { x: c.x - u1.x * ti, y: c.y - u1.y * ti, z: c.z }, o: left(u1) });
      bulges.push(Math.tan(phi / 4));
      pts.push({ p: { x: c.x + u2.x * ti, y: c.y + u2.y * ti, z: c.z }, o: left(u2) });
    } else {
      // onglet : bissectrice, demi-largeur / cos(φ/2) (bornée pour les angles très aigus)
      const n1 = left(u1), n2 = left(u2);
      const m = { x: n1.x + n2.x, y: n1.y + n2.y };
      const lm = hyp(m.x, m.y) || 1;
      const k = 1 / Math.max(Math.cos(phi / 2), 1 / 3);
      bulges.push(0);
      pts.push({ p: c, o: { x: (m.x / lm) * k, y: (m.y / lm) * k } });
    }
  }
  bulges.push(0);
  pts.push({ p: corners[n - 1]!, o: left(unit(corners[n - 2]!, corners[n - 1]!)) });
  return { pts, bulges };
}

/**
 * Contour fermé d'un chemin de câbles de largeur `w` autour de l'axe `corners` (sommets bruts),
 * coudes arrondis au rayon intérieur `rInt` : côté gauche à l'aller, côté droit au retour, de
 * sorte que l'axe se relise par paires de sommets opposés (voir `trayAxis`).
 */
export function trayOutline(corners: Vec3[], w: number, rInt: number): PlanPath {
  const { pts, bulges } = filletAxis(corners, w, rInt);
  const h = w / 2;
  const left = pts.map(({ p, o }) => ({ x: p.x + o.x * h, y: p.y + o.y * h, z: p.z }));
  const right = pts.map(({ p, o }) => ({ x: p.x - o.x * h, y: p.y - o.y * h, z: p.z }));
  const k = pts.length;
  const out: number[] = bulges.slice(0, k - 1);
  out.push(0);
  for (let i = k - 2; i >= 0; i--) out.push(-bulges[i]!);
  out.push(0);
  return { points: [...left, ...right.reverse()], bulges: out };
}

/** Centre, rayon et angle inclus (signé) de l'arc p → q de renflement b. */
export function arcOf(p: Vec3, q: Vec3, b: number): { c: Vec3; r: number; theta: number; a0: number } {
  const theta = 4 * Math.atan(b);
  const dx = q.x - p.x, dy = q.y - p.y;
  const ch = hyp(dx, dy);
  const hOff = ch / 2 / Math.tan(theta / 2);
  const c = { x: (p.x + q.x) / 2 - (dy / ch) * hOff, y: (p.y + q.y) / 2 + (dx / ch) * hOff, z: p.z };
  return { c, r: ch / 2 / Math.abs(Math.sin(theta / 2)), theta, a0: Math.atan2(p.y - c.y, p.x - c.x) };
}

export interface TrayAxis {
  /** Axe raccordé (sommets aux extrémités des coudes) et renflements. */
  path: PlanPath;
  /** Sommets bruts (intersection des tangentes aux coudes), à redonner à `trayOutline`. */
  corners: Vec3[];
  width: number;
  /** Rayon intérieur des coudes relu (0 = angles vifs ou aucun coude). */
  rInt: number;
}

/** Axe, largeur et coudes d'un contour de chemin de câbles (ancien contour sans renflements accepté). */
export function trayAxis(pts: Vec3[], bulges?: number[]): TrayAxis | null {
  const n = pts.length;
  if (n < 4 || n % 2) return null;
  const k = n / 2;
  const mid = (a: Vec3, b: Vec3): Vec3 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
  const axis = Array.from({ length: k }, (_, i) => mid(pts[i]!, pts[n - 1 - i]!));
  const bs = Array.from({ length: k - 1 }, (_, i) => bulges?.[i] ?? 0);
  const u = unit(axis[0]!, axis[1]!);
  const width = Math.abs((pts[0]!.x - pts[n - 1]!.x) * -u.y + (pts[0]!.y - pts[n - 1]!.y) * u.x);
  const corners: Vec3[] = [axis[0]!];
  let rInt = 0;
  for (let i = 0; i < k - 1; i++) {
    const b = bs[i]!;
    if (Math.abs(b) < 1e-9) {
      if (i + 1 < k - 1 && Math.abs(bs[i + 1]!) > 1e-9) continue; // début de coude : remplacé par le sommet
      corners.push(axis[i + 1]!);
      continue;
    }
    const p = axis[i]!, q = axis[i + 1]!;
    const a = arcOf(p, q, b);
    // tangente au départ = corde tournée de -θ/2 ; sommet = départ + tangente × r·tan(|θ|/2)
    const cu = unit(p, q);
    const cs = Math.cos(-a.theta / 2), sn = Math.sin(-a.theta / 2);
    const tu = { x: cu.x * cs - cu.y * sn, y: cu.x * sn + cu.y * cs };
    const tl = a.r * Math.tan(Math.abs(a.theta) / 2);
    corners.push({ x: p.x + tu.x * tl, y: p.y + tu.y * tl, z: p.z });
    rInt = Math.max(rInt, a.r - width / 2);
    if (i + 2 > k - 1) corners.push(q);
  }
  return { path: { points: axis, bulges: bs }, corners, width, rInt };
}

/** Longueur développée (plan) d'un chemin à arcs. */
export function planPathLength(path: PlanPath): number {
  let L = 0;
  for (let i = 1; i < path.points.length; i++) {
    const p = path.points[i - 1]!, q = path.points[i]!;
    const b = path.bulges[i - 1] ?? 0;
    if (Math.abs(b) < 1e-9) L += hyp(q.x - p.x, q.y - p.y);
    else {
      const a = arcOf(p, q, b);
      L += a.r * Math.abs(a.theta);
    }
  }
  return L;
}

/** Station d'un balayage : position, tangente, latéral gauche et normale « vers le haut » du profil. */
export interface Station {
  p: Vec3;
  t: Vec3;
  n: Vec3;
  u: Vec3;
  /** Abscisse curviligne. */
  s: number;
}

/** Stations le long d'un chemin plan à l'altitude de ses sommets (arcs découpés tous les ≤ 7,5°). */
export function planStations(path: PlanPath, step = Math.PI / 24): Station[] {
  const out: Station[] = [];
  const up = { x: 0, y: 0, z: 1 };
  const st = (p: Vec3, tx: number, ty: number, s: number): Station => ({ p, t: { x: tx, y: ty, z: 0 }, n: { x: -ty, y: tx, z: 0 }, u: up, s });
  let s = 0;
  for (let i = 1; i < path.points.length; i++) {
    const p = path.points[i - 1]!, q = path.points[i]!;
    const b = path.bulges[i - 1] ?? 0;
    if (Math.abs(b) < 1e-9) {
      const d = unit(p, q);
      const L = hyp(q.x - p.x, q.y - p.y);
      if (L < 1e-12) continue;
      const prev = out[out.length - 1];
      if (prev && Math.abs(prev.t.x - d.x) + Math.abs(prev.t.y - d.y) > 1e-6) {
        // angle vif : deux stations au même point (onglet)
        out.push(st(p, d.x, d.y, s));
      } else if (!prev) out.push(st(p, d.x, d.y, s));
      s += L;
      out.push(st(q, d.x, d.y, s));
    } else {
      const a = arcOf(p, q, b);
      const m = Math.max(1, Math.ceil(Math.abs(a.theta) / step));
      const sg = Math.sign(a.theta);
      for (let j = out.length ? 1 : 0; j <= m; j++) {
        const ang = a.a0 + (a.theta * j) / m;
        const pt = { x: a.c.x + a.r * Math.cos(ang), y: a.c.y + a.r * Math.sin(ang), z: p.z };
        out.push(st(pt, -Math.sin(ang) * sg, Math.cos(ang) * sg, s + (a.r * Math.abs(a.theta) * j) / m));
      }
      s += a.r * Math.abs(a.theta);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Raccords
// ---------------------------------------------------------------------------------------------

export interface TrayRun {
  handle: string;
  family?: TrayFamily;
  axis: TrayAxis;
  /** Hauteur d'aile (unités du dessin). */
  height: number;
  /** Largeur et hauteur en mm (désignations). */
  wMm: number;
  hMm: number;
}

export type TrayFittingType = 'coude' | 'te' | 'croix' | 'reduction' | 'niveau' | 'eclisse' | 'embout';

export interface TrayFitting {
  type: TrayFittingType;
  at: Vec3;
  family?: TrayFamily;
  wMm: number;
  hMm: number;
  /** Coude : angle (degrés) ; changement de niveau : dénivelé (unités du dessin). */
  angle?: number;
  dz?: number;
  /** Réduction : petite largeur (mm). */
  w2Mm?: number;
  /** Coude hors des angles du catalogue (dalle) ou façonné (fil). */
  special?: boolean;
  handles: string[];
}

const FIT_NAMES: Record<TrayFittingType, string> = { coude: 'Coude', te: 'Té', croix: 'Croix', reduction: 'Réduction', niveau: 'Changement de niveau', eclisse: 'Éclisse de jonction', embout: 'Embout' };

/** Désignation d'un raccord : « Coude 90° dalle marine 300 × 50 ». */
export function trayFittingLabel(f: TrayFitting): string {
  const fam = f.family ? ` ${f.family === 'fil' ? 'fil' : 'dalle marine'}` : '';
  const size = f.type === 'reduction' ? `${Math.round(f.wMm)}/${Math.round(f.w2Mm ?? f.wMm)} × ${Math.round(f.hMm)}` : `${Math.round(f.wMm)} × ${Math.round(f.hMm)}`;
  if (f.type === 'coude') {
    const tag = f.special ? (f.family === 'fil' ? ' façonné' : ' (hors catalogue, à façonner)') : '';
    return `Coude ${f.angle}°${fam} ${size}${tag}`;
  }
  if (f.type === 'niveau') return `${FIT_NAMES.niveau} ${(f.dz ?? 0) > 0 ? 'montant' : 'descendant'}${fam} ${size}`;
  return `${FIT_NAMES[f.type]}${fam} ${size}`;
}

/** Angle d'un coude arrondi au degré, ou à l'angle du catalogue s'il en est à moins de 1,5°. */
function bendAngle(deg: number, fam?: TrayFamily): { angle: number; special: boolean } {
  const angles = fam ? TRAY_FAMILIES[fam].angles : [];
  const hit = angles.find((a) => Math.abs(a - deg) <= 1.5);
  if (hit !== undefined) return { angle: hit, special: fam === 'fil' };
  return { angle: Math.round(deg), special: !!fam };
}

interface End {
  run: TrayRun;
  p: Vec3;
  /** Direction sortante (vers l'extérieur du chemin). */
  d: { x: number; y: number };
  used: boolean;
}

/** Point le plus proche sur l'axe d'un chemin (plan) : distance et abscisse. */
function nearestOnRun(run: TrayRun, p: Vec3): { dist: number; s: number; total: number; t: { x: number; y: number } } {
  const st = planStations(run.axis.path, Math.PI / 36);
  let best = { dist: Infinity, s: 0, t: { x: 1, y: 0 } };
  for (let i = 1; i < st.length; i++) {
    const a = st[i - 1]!, b = st[i]!;
    const dx = b.p.x - a.p.x, dy = b.p.y - a.p.y;
    const L2 = dx * dx + dy * dy;
    const k = L2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.x - a.p.x) * dx + (p.y - a.p.y) * dy) / L2));
    const d = hyp(p.x - (a.p.x + dx * k), p.y - (a.p.y + dy * k));
    if (d < best.dist) best = { dist: d, s: a.s + (b.s - a.s) * k, t: { x: a.t.x, y: a.t.y } };
  }
  return { ...best, total: st[st.length - 1]?.s ?? 0 };
}

/**
 * Raccords d'un ensemble de chemins de câbles : coudes aux sommets, éclisses ou réductions entre
 * deux bouts jointifs, changement de niveau entre deux bouts superposés à des hauteurs différentes,
 * tés (bout posé sur le côté d'un autre chemin) et croix (deux bouts face à face sur un même
 * chemin), embouts aux bouts libres. `tol` en unités du dessin.
 */
export function detectTrayFittings(runs: TrayRun[], tol: number): TrayFitting[] {
  const out: TrayFitting[] = [];
  const base = (r: TrayRun) => ({ family: r.family, wMm: r.wMm, hMm: r.hMm });
  for (const r of runs) {
    const { points, bulges } = r.axis.path;
    for (let i = 0; i < bulges.length; i++) {
      const b = bulges[i]!;
      if (Math.abs(b) < 1e-9) continue;
      const deg = (Math.abs(4 * Math.atan(b)) * 180) / Math.PI;
      const a = bendAngle(deg, r.family);
      const p = points[i]!, q = points[i + 1]!;
      out.push({ type: 'coude', at: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: p.z }, ...base(r), angle: a.angle, special: a.special, handles: [r.handle] });
    }
    // angles vifs restants (rayon nul ou segments trop courts)
    const st = planStations(r.axis.path);
    for (let i = 1; i < st.length; i++) {
      const a = st[i - 1]!, c = st[i]!;
      if (hyp(a.p.x - c.p.x, a.p.y - c.p.y) > 1e-9) continue;
      const deg = (Math.abs(turn(a.t, c.t)) * 180) / Math.PI;
      if (deg < 0.5) continue;
      const ba = bendAngle(deg, r.family);
      out.push({ type: 'coude', at: c.p, ...base(r), angle: ba.angle, special: ba.special, handles: [r.handle] });
    }
  }
  const ends: End[] = [];
  for (const r of runs) {
    const pts = r.axis.path.points;
    if (pts.length < 2) continue;
    const st = planStations(r.axis.path);
    const f = st[0]!, l = st[st.length - 1]!;
    ends.push({ run: r, p: pts[0]!, d: { x: -f.t.x, y: -f.t.y }, used: false });
    ends.push({ run: r, p: pts[pts.length - 1]!, d: { x: l.t.x, y: l.t.y }, used: false });
  }
  const zTol = (a: TrayRun, b: TrayRun) => Math.max(tol, Math.min(a.height, b.height) / 4);
  // bouts jointifs
  for (let i = 0; i < ends.length; i++) {
    const A = ends[i]!;
    if (A.used) continue;
    for (let j = i + 1; j < ends.length; j++) {
      const B = ends[j]!;
      if (B.used || B.run === A.run) continue;
      const dPlan = hyp(A.p.x - B.p.x, A.p.y - B.p.y);
      const dz = B.p.z - A.p.z;
      if (Math.abs(dz) <= zTol(A.run, B.run) && dPlan <= tol) {
        A.used = B.used = true;
        const big = A.run.wMm >= B.run.wMm ? A.run : B.run, small = big === A.run ? B.run : A.run;
        if (Math.abs(A.run.wMm - B.run.wMm) < 0.5) out.push({ type: 'eclisse', at: A.p, ...base(A.run), handles: [A.run.handle, B.run.handle] });
        else out.push({ type: 'reduction', at: A.p, ...base(big), w2Mm: small.wMm, handles: [big.handle, small.handle] });
        break;
      }
      if (Math.abs(dz) > zTol(A.run, B.run) && dPlan <= Math.max(A.run.axis.width, B.run.axis.width) / 2 + tol) {
        A.used = B.used = true;
        out.push({ type: 'niveau', at: A.p, ...base(A.run), dz, handles: [A.run.handle, B.run.handle] });
        break;
      }
    }
  }
  // tés et croix : bout posé sur le côté d'un autre chemin
  const hits = new Map<TrayRun, { end: End; s: number; side: number }[]>();
  for (const A of ends) {
    if (A.used) continue;
    for (const R of runs) {
      if (R === A.run) continue;
      const z = R.axis.path.points[0]!.z;
      if (Math.abs(z - A.p.z) > zTol(A.run, R)) continue;
      const near = nearestOnRun(R, A.p);
      if (near.dist > R.axis.width / 2 + tol || near.s < R.axis.width / 2 || near.s > near.total - R.axis.width / 2) continue;
      A.used = true;
      const list = hits.get(R) ?? [];
      // côté d'arrivée : le bout « regarde » vers le chemin hôte
      list.push({ end: A, s: near.s, side: Math.sign(-(near.t.x * A.d.y - near.t.y * A.d.x)) || 1 });
      hits.set(R, list);
      break;
    }
  }
  for (const [R, list] of hits) {
    const done = new Set<number>();
    for (let i = 0; i < list.length; i++) {
      if (done.has(i)) continue;
      const a = list[i]!;
      const j = list.findIndex((b, k) => k > i && !done.has(k) && b.side !== a.side && Math.abs(b.s - a.s) <= Math.max(a.end.run.axis.width, b.end.run.axis.width) / 2 + tol);
      if (j >= 0) {
        done.add(j);
        out.push({ type: 'croix', at: a.end.p, ...base(R), handles: [R.handle, a.end.run.handle, list[j]!.end.run.handle] });
      } else out.push({ type: 'te', at: a.end.p, ...base(R), handles: [R.handle, a.end.run.handle] });
      done.add(i);
    }
  }
  for (const E of ends) if (!E.used) out.push({ type: 'embout', at: E.p, ...base(E.run), handles: [E.run.handle] });
  return out;
}

/** Nombre de raccords par désignation. */
export function countTrayFittings(list: TrayFitting[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const f of list) m.set(trayFittingLabel(f), (m.get(trayFittingLabel(f)) ?? 0) + 1);
  return m;
}

/** Longueurs des parties droites d'un chemin (unités du dessin), coudes exclus. */
export function straightSegments(axis: TrayAxis): number[] {
  const out: number[] = [];
  const { points, bulges } = axis.path;
  let cur = 0;
  for (let i = 1; i < points.length; i++) {
    if (Math.abs(bulges[i - 1] ?? 0) > 1e-9) {
      if (cur > 1e-9) out.push(cur);
      cur = 0;
    } else cur += hyp(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  }
  if (cur > 1e-9) out.push(cur);
  return out;
}

/**
 * Éléments droits (longueurs du catalogue, chutes comprises) et éclisses de jonction d'un chemin :
 * une éclisse entre deux éléments qui se suivent, coudes compris. `mm` = mm par unité du dessin.
 */
export function trayLengths(f: TrayFamily | undefined, axis: TrayAxis, mm: number): { pieces: number; joints: number } {
  const L = f ? TRAY_FAMILIES[f].length : 3000;
  const segs = straightSegments(axis);
  const pieces = segs.reduce((n, s) => n + Math.max(1, Math.ceil((s * mm) / L - 1e-3)), 0);
  const bends = axis.path.bulges.filter((b) => Math.abs(b) > 1e-9).length;
  return { pieces, joints: Math.max(0, pieces + bends - 1) };
}

// ---------------------------------------------------------------------------------------------
// Maquette 3D
// ---------------------------------------------------------------------------------------------

export interface MeshData {
  positions: Float64Array;
  indices: Uint32Array;
}

const at = (s: Station, v: number, h: number) => ({ x: s.p.x + s.n.x * v + s.u.x * h, y: s.p.y + s.n.y * v + s.u.y * h, z: s.p.z + s.n.z * v + s.u.z * h });

/** Volume signé d'un maillage (positif = faces orientées vers l'extérieur). */
function signedVolume(pos: number[], idx: number[]): number {
  let v = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i]! * 3, b = idx[i + 1]! * 3, c = idx[i + 2]! * 3;
    v += pos[a]! * (pos[b + 1]! * pos[c + 2]! - pos[b + 2]! * pos[c + 1]!) - pos[a + 1]! * (pos[b]! * pos[c + 2]! - pos[b + 2]! * pos[c]!) + pos[a + 2]! * (pos[b]! * pos[c + 1]! - pos[b + 1]! * pos[c]!);
  }
  return v / 6;
}

/**
 * Tôle pliée en U balayée le long des stations (dalle marine) : fond et deux ailes d'épaisseur
 * `e`, maillage fermé.
 */
export function sheetTrayMesh(st: Station[], w: number, h: number, e: number): MeshData {
  const hw = w / 2;
  const prof: [number, number][] = [
    [-hw, 0], [hw, 0], [hw, e], [hw, h], [hw - e, h], [hw - e, e], [-hw + e, e], [-hw + e, h], [-hw, h], [-hw, e],
  ];
  const m = prof.length;
  const pos: number[] = [];
  const idx: number[] = [];
  for (const s of st)
    for (const [v, z] of prof) {
      const q = at(s, v, z);
      pos.push(q.x, q.y, q.z);
    }
  for (let i = 1; i < st.length; i++) {
    const a = (i - 1) * m, b = i * m;
    for (let j = 0; j < m; j++) {
      const k = (j + 1) % m;
      idx.push(a + j, a + k, b + k, a + j, b + k, b + j);
    }
  }
  const cap = (o: number, flip: boolean) => {
    const tris = [[0, 1, 2], [0, 2, 5], [0, 5, 6], [0, 6, 9], [2, 3, 4], [2, 4, 5], [9, 6, 7], [9, 7, 8]];
    for (const [x, y, z] of tris) flip ? idx.push(o + x!, o + z!, o + y!) : idx.push(o + x!, o + y!, o + z!);
  };
  cap(0, true);
  cap((st.length - 1) * m, false);
  if (signedVolume(pos, idx) < 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2]!, idx[i + 1]!];
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) };
}

/** Tubes (fils) le long de polylignes 3D, section hexagonale, bouts fermés. */
function wires(lines: Vec3[][], r: number, out: { pos: number[]; idx: number[] }, sides = 6): void {
  for (const line of lines) {
    const pts = line.filter((p, i) => i === 0 || hyp3(p, line[i - 1]!) > 1e-9);
    if (pts.length < 2) continue;
    const base = out.pos.length / 3;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)]!, b = pts[Math.min(pts.length - 1, i + 1)]!;
      let d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
      const l = Math.hypot(d.x, d.y, d.z) || 1;
      d = { x: d.x / l, y: d.y / l, z: d.z / l };
      const ref = Math.abs(d.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
      let u = { x: ref.y * d.z - ref.z * d.y, y: ref.z * d.x - ref.x * d.z, z: ref.x * d.y - ref.y * d.x };
      const lu = Math.hypot(u.x, u.y, u.z) || 1;
      u = { x: u.x / lu, y: u.y / lu, z: u.z / lu };
      const v = { x: d.y * u.z - d.z * u.y, y: d.z * u.x - d.x * u.z, z: d.x * u.y - d.y * u.x };
      for (let k = 0; k < sides; k++) {
        const t = (2 * Math.PI * k) / sides;
        const c = Math.cos(t) * r, s = Math.sin(t) * r;
        out.pos.push(pts[i]!.x + u.x * c + v.x * s, pts[i]!.y + u.y * c + v.y * s, pts[i]!.z + u.z * c + v.z * s);
      }
    }
    for (let i = 1; i < pts.length; i++) {
      const a = base + (i - 1) * sides, b = base + i * sides;
      for (let k = 0; k < sides; k++) {
        const k2 = (k + 1) % sides;
        out.idx.push(a + k, a + k2, b + k2, a + k, b + k2, b + k);
      }
    }
    const last = base + (pts.length - 1) * sides;
    for (let k = 1; k < sides - 1; k++) out.idx.push(base, base + k + 1, base + k), out.idx.push(last, last + k, last + k + 1);
  }
}
const hyp3 = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Point à l'abscisse `s` le long des stations (interpolé). */
function stationAt(st: Station[], s: number): Station {
  let i = 1;
  while (i < st.length - 1 && st[i]!.s < s) i++;
  const a = st[i - 1]!, b = st[i]!;
  const k = b.s - a.s > 1e-12 ? Math.max(0, Math.min(1, (s - a.s) / (b.s - a.s))) : 0;
  const lerp = (x: Vec3, y: Vec3): Vec3 => ({ x: x.x + (y.x - x.x) * k, y: x.y + (y.y - x.y) * k, z: x.z + (y.z - x.z) * k });
  const t = lerp(a.t, b.t), n = lerp(a.n, b.n);
  const lt = Math.hypot(t.x, t.y, t.z) || 1, ln = Math.hypot(n.x, n.y, n.z) || 1;
  return { p: lerp(a.p, b.p), t: { x: t.x / lt, y: t.y / lt, z: t.z / lt }, n: { x: n.x / ln, y: n.y / ln, z: n.z / ln }, u: a.u, s };
}

/**
 * Treillis de fils soudés (chemin fil) : fils longitudinaux tous les ~50 mm sur le fond et les
 * ailes (fil de bord en haut des ailes), fils transversaux en U tous les ~100 mm. `mm` = unités
 * du dessin par millimètre.
 */
export function wireTrayMesh(st: Station[], w: number, h: number, wireD: number, mm: number): MeshData {
  const out = { pos: [] as number[], idx: [] as number[] };
  const r = wireD / 2;
  const hw = w / 2 - r;
  const nb = Math.max(1, Math.round(w / (50 * mm)));
  const longi: [number, number][] = [];
  for (let j = 0; j <= nb; j++) longi.push([-hw + (2 * hw * j) / nb, r]);
  for (const side of [-1, 1]) {
    for (let z = 50 * mm; z < h - 20 * mm; z += 50 * mm) longi.push([side * hw, z]);
    longi.push([side * hw, h - r]);
  }
  wires(longi.map(([v, z]) => st.map((s) => at(s, v, z))), r, out);
  const total = st[st.length - 1]!.s;
  const step = 100 * mm;
  const n = Math.max(1, Math.round(total / step));
  const trans: Vec3[][] = [];
  for (let i = 0; i <= n; i++) {
    const s = stationAt(st, Math.min(total, Math.max(0, (total * i) / n)));
    trans.push([at(s, -hw, h - r), at(s, -hw, r), at(s, hw, r), at(s, hw, h - r)]);
  }
  wires(trans, r * 0.95, out);
  return { positions: Float64Array.from(out.pos), indices: Uint32Array.from(out.idx) };
}

/**
 * Stations d'un changement de niveau : descente ou montée verticale depuis le bout `p` d'un chemin
 * de direction sortante `d`, jusqu'à l'altitude `z2` ; le fond du chemin reste du côté du chemin
 * de départ.
 */
export function riserStations(p: Vec3, d: { x: number; y: number }, z2: number, h: number): Station[] {
  const up = z2 > p.z;
  const z0 = up ? p.z : p.z + h, z1 = up ? z2 + h : z2;
  const t = { x: 0, y: 0, z: up ? 1 : -1 };
  const n = { x: -d.y, y: d.x, z: 0 };
  // repère direct (t × n = u) : en montée le fond est au bout et les ailes reviennent vers le
  // chemin de départ, on décale donc la pièce d'une hauteur d'aile au-delà du bout
  const u = up ? { x: -d.x, y: -d.y, z: 0 } : { x: d.x, y: d.y, z: 0 };
  const k = up ? h : 0;
  const q = (z: number): Vec3 => ({ x: p.x + d.x * k, y: p.y + d.y * k, z });
  return [
    { p: q(z0), t, n, u, s: 0 },
    { p: q(z1), t, n, u, s: Math.abs(z1 - z0) },
  ];
}
