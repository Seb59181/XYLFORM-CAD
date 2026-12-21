/**
 * Blocs dynamiques : familles de symboles paramétrés (largeur, hauteur, variantes). Une copie posée
 * garde sa famille et ses paramètres (`dyn` sur l'entité) ; sa géométrie est une définition de bloc
 * générée pour ce jeu de paramètres (partagée par les copies identiques), si bien que l'objet
 * s'affiche, s'accroche, s'imprime et s'exporte comme un bloc ordinaire.
 *
 * Les familles sont décrites en millimètres, point de base à l'origine.
 */
import type { NewEntity } from './document/Document';

export interface DynParam {
  key: string;
  label: string;
  type: 'number' | 'select';
  value: number | string;
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string; label: string }[];
}

export interface DynFamily {
  id: string;
  label: string;
  /** Description courte (aide, palette). */
  hint: string;
  params: DynParam[];
  /** Géométrie en mm, point de base à l'origine. */
  build(p: Record<string, number | string>): NewEntity[];
}

export interface DynRef {
  family: string;
  params: Record<string, number | string>;
}

const P = (x: number, y: number) => ({ x, y, z: 0 });
const line = (x0: number, y0: number, x1: number, y1: number): NewEntity => ({ type: 'LINE', start: P(x0, y0), end: P(x1, y1) });
const rect = (x0: number, y0: number, x1: number, y1: number): NewEntity => ({ type: 'POLYLINE', points: [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)], closed: true });
const circle = (x: number, y: number, r: number): NewEntity => ({ type: 'CIRCLE', center: P(x, y), radius: r });
const arc = (x: number, y: number, r: number, a0: number, a1: number): NewEntity => ({ type: 'ARC', center: P(x, y), radius: r, startAngle: a0, endAngle: a1 });
const text = (x: number, y: number, h: number, t: string): NewEntity => ({ type: 'TEXT', position: P(x, y), height: h, text: t, rotation: 0, align: 'center', valign: 'middle' });
const num = (v: number | string | undefined, d: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const sel = (v: number | string | undefined, d: string) => (v === undefined || v === '' ? d : String(v));

export const DYN_FAMILIES: DynFamily[] = [
  {
    id: 'porte',
    label: 'Porte',
    hint: 'Porte battante : largeur de passage, épaisseur du mur, sens et côté d’ouverture',
    params: [
      { key: 'L', label: 'Largeur de passage (mm)', type: 'number', value: 830, min: 400, max: 2000, step: 10 },
      { key: 'E', label: 'Épaisseur du mur (mm)', type: 'number', value: 200, min: 50, max: 600, step: 10 },
      { key: 'sens', label: 'Charnières', type: 'select', value: 'G', options: [{ value: 'G', label: 'À gauche' }, { value: 'D', label: 'À droite' }] },
      { key: 'cote', label: 'Ouverture', type: 'select', value: 'P', options: [{ value: 'P', label: 'Poussant (vers le haut)' }, { value: 'T', label: 'Tirant (vers le bas)' }] },
      { key: 'vantaux', label: 'Vantaux', type: 'select', value: '1', options: [{ value: '1', label: 'Un vantail' }, { value: '2', label: 'Deux vantaux' }] },
    ],
    build(p) {
      const L = num(p.L, 830), E = num(p.E, 200);
      const left = sel(p.sens, 'G') === 'G', up = sel(p.cote, 'P') === 'P';
      const two = sel(p.vantaux, '1') === '2';
      const out: NewEntity[] = [line(0, 0, 0, E), line(L, 0, L, E)];
      const y = up ? E : 0, s = up ? 1 : -1;
      const leaf = (hx: number, w: number, dir: 1 | -1) => {
        out.push(line(hx, y, hx, y + s * w));
        const a0 = dir === 1 ? 0 : Math.PI, a1 = Math.PI / 2;
        // arc du balayage, de la pointe du vantail au tableau opposé
        if (s > 0) out.push(dir === 1 ? arc(hx, y, w, a0, a1) : arc(hx, y, w, a1, a0));
        else out.push(dir === 1 ? arc(hx, y, w, 1.5 * Math.PI, 0) : arc(hx, y, w, Math.PI, Math.PI + a1));
      };
      if (two) {
        leaf(0, L / 2, 1);
        leaf(L, L / 2, -1);
      } else if (left) leaf(0, L, 1);
      else leaf(L, L, -1);
      return out;
    },
  },
  {
    id: 'fenetre',
    label: 'Fenêtre',
    hint: 'Fenêtre en plan : largeur, épaisseur du mur, nombre de vantaux ou coulissant',
    params: [
      { key: 'L', label: 'Largeur (mm)', type: 'number', value: 1200, min: 300, max: 5000, step: 10 },
      { key: 'E', label: 'Épaisseur du mur (mm)', type: 'number', value: 200, min: 50, max: 600, step: 10 },
      { key: 'type', label: 'Ouvrant', type: 'select', value: '2', options: [{ value: 'fixe', label: 'Châssis fixe' }, { value: '1', label: 'Un vantail' }, { value: '2', label: 'Deux vantaux' }, { value: '3', label: 'Trois vantaux' }, { value: 'coul', label: 'Coulissant' }] },
    ],
    build(p) {
      const L = num(p.L, 1200), E = num(p.E, 200), t = sel(p.type, '2');
      const m = E / 2;
      const out: NewEntity[] = [line(0, 0, 0, E), line(L, 0, L, E), line(0, m - 15, L, m - 15), line(0, m + 15, L, m + 15)];
      if (t === 'coul') out.push(line(0, m + 35, L * 0.55, m + 35), line(L * 0.45, m - 35, L, m - 35));
      else if (t !== 'fixe') {
        const n = Number(t) || 1;
        for (let i = 1; i < n; i++) out.push(line((L * i) / n, m - 15, (L * i) / n, m + 15));
      }
      return out;
    },
  },
  {
    id: 'table',
    label: 'Table et chaises',
    hint: 'Table rectangulaire ou ronde, chaises réparties autour',
    params: [
      { key: 'forme', label: 'Forme', type: 'select', value: 'rect', options: [{ value: 'rect', label: 'Rectangulaire' }, { value: 'ronde', label: 'Ronde' }] },
      { key: 'L', label: 'Longueur ou diamètre (mm)', type: 'number', value: 1600, min: 500, max: 5000, step: 50 },
      { key: 'l', label: 'Largeur (mm)', type: 'number', value: 900, min: 500, max: 2000, step: 50 },
      { key: 'n', label: 'Chaises', type: 'number', value: 6, min: 0, max: 16, step: 1 },
    ],
    build(p) {
      const round = sel(p.forme, 'rect') === 'ronde';
      const L = num(p.L, 1600), l = round ? L : num(p.l, 900);
      const n = Math.max(0, Math.min(16, Math.round(Number(p.n) || 0)));
      const out: NewEntity[] = [round ? circle(0, 0, L / 2) : rect(-L / 2, -l / 2, L / 2, l / 2)];
      const chair = (x: number, y: number, a: number) => {
        const c = Math.cos(a), s = Math.sin(a);
        const pts = [[-220, 0], [220, 0], [220, 420], [-220, 420]].map(([u, v]) => P(x + u! * c - v! * s, y + u! * s + v! * c));
        out.push({ type: 'POLYLINE', points: pts, closed: true });
      };
      if (round) for (let i = 0; i < n; i++) {
        const a = (2 * Math.PI * i) / n;
        chair((L / 2 + 50) * Math.cos(a), (L / 2 + 50) * Math.sin(a), a - Math.PI / 2);
      }
      else {
        const ends = n >= 6 ? 2 : 0;
        const sides = n - ends;
        const top = Math.ceil(sides / 2), bot = sides - top;
        for (let i = 0; i < top; i++) chair(-L / 2 + (L * (i + 0.5)) / top, l / 2 + 50, 0);
        for (let i = 0; i < bot; i++) chair(-L / 2 + (L * (i + 0.5)) / bot, -l / 2 - 50, Math.PI);
        if (ends) (chair(-L / 2 - 50, 0, Math.PI / 2), chair(L / 2 + 50, 0, -Math.PI / 2));
      }
      return out;
    },
  },
  {
    id: 'lit',
    label: 'Lit',
    hint: 'Lit simple ou double, longueur, chevets',
    params: [
      { key: 'l', label: 'Largeur (mm)', type: 'select', value: '1400', options: ['900', '1200', '1400', '1600', '1800'].map((v) => ({ value: v, label: `${v} mm` })) },
      { key: 'L', label: 'Longueur (mm)', type: 'select', value: '1900', options: ['1900', '2000', '2100'].map((v) => ({ value: v, label: `${v} mm` })) },
      { key: 'chevets', label: 'Chevets', type: 'select', value: '2', options: [{ value: '0', label: 'Aucun' }, { value: '1', label: 'Un' }, { value: '2', label: 'Deux' }] },
    ],
    build(p) {
      const l = num(p.l, 1400), L = num(p.L, 1900), c = Number(sel(p.chevets, '2'));
      const out: NewEntity[] = [rect(-l / 2, 0, l / 2, L), line(-l / 2, L - 250, l / 2, L - 250)];
      const pillows = l >= 1200 ? 2 : 1;
      for (let i = 0; i < pillows; i++) {
        const w = (l - 120) / pillows - 60;
        const x0 = -l / 2 + 60 + i * (w + 60);
        out.push(rect(x0, L - 220, x0 + w, L - 40));
      }
      if (c >= 1) out.push(rect(-l / 2 - 450, L - 400, -l / 2 - 50, L));
      if (c >= 2) out.push(rect(l / 2 + 50, L - 400, l / 2 + 450, L));
      return out;
    },
  },
  {
    id: 'radiateur',
    label: 'Radiateur (plan)',
    hint: 'Radiateur à panneaux en plan : longueur, type (épaisseur)',
    params: [
      { key: 'L', label: 'Longueur (mm)', type: 'number', value: 1000, min: 300, max: 3000, step: 100 },
      { key: 'type', label: 'Type', type: 'select', value: '22', options: ['11', '21', '22', '33'].map((v) => ({ value: v, label: `Type ${v}` })) },
    ],
    build(p) {
      const L = num(p.L, 1000), t = sel(p.type, '22');
      const e = { '11': 60, '21': 80, '22': 100, '33': 160 }[t] ?? 100;
      const out: NewEntity[] = [rect(-L / 2, 0, L / 2, e)];
      const n = Math.max(2, Math.round(L / 100));
      for (let i = 1; i < n; i++) out.push(line(-L / 2 + (L * i) / n, 0, -L / 2 + (L * i) / n, e));
      return out;
    },
  },
  {
    id: 'escalier',
    label: 'Escalier droit',
    hint: 'Escalier droit : largeur, longueur, nombre de marches, flèche de montée',
    params: [
      { key: 'l', label: 'Largeur (mm)', type: 'number', value: 900, min: 600, max: 3000, step: 50 },
      { key: 'L', label: 'Longueur (mm)', type: 'number', value: 3500, min: 1000, max: 10000, step: 50 },
      { key: 'n', label: 'Marches', type: 'number', value: 14, min: 3, max: 40, step: 1 },
    ],
    build(p) {
      const l = num(p.l, 900), L = num(p.L, 3500), n = Math.max(3, Math.round(num(p.n, 14)));
      const out: NewEntity[] = [rect(0, 0, l, L)];
      for (let i = 1; i < n; i++) out.push(line(0, (L * i) / n, l, (L * i) / n));
      out.push(line(l / 2, L * 0.05, l / 2, L * 0.92), line(l / 2 - 80, L * 0.92 - 160, l / 2, L * 0.92), line(l / 2 + 80, L * 0.92 - 160, l / 2, L * 0.92));
      out.push(circle(l / 2, L * 0.05, 30));
      return out;
    },
  },
  {
    id: 'bouche',
    label: 'Bouche de ventilation',
    hint: 'Bouche d’extraction ou de soufflage : diamètre, débit affiché',
    params: [
      { key: 'D', label: 'Diamètre (mm)', type: 'select', value: '125', options: ['80', '100', '125', '160', '200'].map((v) => ({ value: v, label: `Ø${v}` })) },
      { key: 'type', label: 'Bouche', type: 'select', value: 'E', options: [{ value: 'E', label: 'Extraction' }, { value: 'S', label: 'Soufflage' }] },
      { key: 'q', label: 'Débit affiché (m³/h, 0 = aucun)', type: 'number', value: 30, min: 0, max: 2000, step: 5 },
    ],
    build(p) {
      const D = num(p.D, 125), r = D / 2 + 25, ext = sel(p.type, 'E') === 'E';
      const q = Math.max(0, Number(p.q) || 0);
      const out: NewEntity[] = [circle(0, 0, r), circle(0, 0, D / 2 - 10)];
      // flèche : vers le centre (extraction) ou vers l'extérieur (soufflage)
      const a = r * 0.75, b = r * 0.25;
      if (ext) out.push(line(-a, 0, -b, 0), line(-b - 25, 20, -b, 0), line(-b - 25, -20, -b, 0), line(a, 0, b, 0), line(b + 25, 20, b, 0), line(b + 25, -20, b, 0));
      else out.push(line(-b, 0, -a, 0), line(-a + 25, 20, -a, 0), line(-a + 25, -20, -a, 0), line(b, 0, a, 0), line(a - 25, 20, a, 0), line(a - 25, -20, a, 0));
      if (q) out.push(text(0, -r - 70, 60, `${ext ? 'E' : 'S'} ${q} m³/h`));
      return out;
    },
  },
];

export const dynFamily = (id: string) => DYN_FAMILIES.find((f) => f.id === id);

/** Paramètres complets (valeurs par défaut pour ceux qui manquent). */
export function dynParams(f: DynFamily, p: Record<string, number | string> = {}): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  for (const d of f.params) {
    let v = p[d.key] ?? d.value;
    if (d.type === 'number') {
      let n = Number(v);
      if (!Number.isFinite(n)) n = Number(d.value);
      if (d.min !== undefined) n = Math.max(d.min, n);
      if (d.max !== undefined) n = Math.min(d.max, n);
      v = n;
    } else if (d.options && !d.options.some((o) => o.value === String(v))) v = d.value;
    out[d.key] = v;
  }
  return out;
}

/** Clé stable d'un jeu de paramètres (nom de la définition générée). */
export function dynKey(family: string, p: Record<string, number | string>): string {
  const f = dynFamily(family);
  const keys = f ? f.params.map((d) => d.key) : Object.keys(p).sort();
  return `DYN_${family}_${keys.map((k) => String(p[k] ?? '').replace(/[^0-9A-Za-z.]/g, '')).join('_')}`;
}

/** Résumé lisible : « Porte 830 × 200, à gauche, poussant ». */
export function dynSummary(r: DynRef): string {
  const f = dynFamily(r.family);
  if (!f) return r.family;
  const parts = f.params.map((d) => (d.type === 'select' ? (d.options?.find((o) => o.value === String(r.params[d.key]))?.label ?? String(r.params[d.key])) : String(r.params[d.key])));
  return `${f.label} ${parts.join(', ')}`;
}

/** Géométrie à l'échelle du dessin (`k` unités par mm). */
export function dynEntities(r: DynRef, k: number): NewEntity[] {
  const f = dynFamily(r.family);
  if (!f) return [];
  const sc = (v: { x: number; y: number; z: number }) => ({ x: v.x * k, y: v.y * k, z: v.z * k });
  return f.build(dynParams(f, r.params)).map((e) => {
    switch (e.type) {
      case 'LINE':
        return { ...e, start: sc(e.start), end: sc(e.end) };
      case 'POLYLINE':
        return { ...e, points: e.points.map(sc) };
      case 'CIRCLE':
        return { ...e, center: sc(e.center), radius: e.radius * k };
      case 'ARC':
        return { ...e, center: sc(e.center), radius: e.radius * k };
      case 'TEXT':
        return { ...e, position: sc(e.position), height: e.height * k };
      default:
        return e;
    }
  });
}
