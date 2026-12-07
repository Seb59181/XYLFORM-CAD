/**
 * Tolérances géométriques (cadre de tolérance) : symboles dessinés en traits (indépendants des
 * polices), case de tolérance (Ø, valeur, modificateur Ⓜ/Ⓛ), références A, B, C.
 */
import type { Vec3 } from './commands/types';
import type { NewEntity } from './document/Document';

export type GdtKind =
  | 'straightness' | 'flatness' | 'circularity' | 'cylindricity' | 'profileLine' | 'profileSurface'
  | 'perpendicularity' | 'parallelism' | 'angularity' | 'position' | 'concentricity' | 'symmetry'
  | 'runout' | 'totalRunout';

export const GDT_LABELS: Record<GdtKind, string> = {
  straightness: 'Rectitude',
  flatness: 'Planéité',
  circularity: 'Circularité',
  cylindricity: 'Cylindricité',
  profileLine: 'Forme d’une ligne',
  profileSurface: 'Forme d’une surface',
  perpendicularity: 'Perpendicularité',
  parallelism: 'Parallélisme',
  angularity: 'Inclinaison',
  position: 'Localisation',
  concentricity: 'Coaxialité',
  symmetry: 'Symétrie',
  runout: 'Battement simple',
  totalRunout: 'Battement total',
};

export interface GdtFrame {
  kind: GdtKind;
  tolerance: string;
  diameter?: boolean;
  modifier?: 'M' | 'L';
  datums?: string[];
}

type Seg = [number, number, number, number];

/** Traits (unité : 1 = hauteur de case, origine au centre) et cercles [cx, cy, r] du symbole. */
export function symbolShape(k: GdtKind): { segs: Seg[]; circles: [number, number, number][] } {
  const a = 0.3;
  switch (k) {
    case 'straightness': return { segs: [[-a, 0, a, 0]], circles: [] };
    case 'flatness': return { segs: [[-a, -0.15, 0.15, -0.15], [0.15, -0.15, a, 0.15], [a, 0.15, -0.15, 0.15], [-0.15, 0.15, -a, -0.15]], circles: [] };
    case 'circularity': return { segs: [], circles: [[0, 0, 0.25]] };
    case 'cylindricity': return { segs: [[-0.3, -0.25, -0.1, 0.25], [0.1, -0.25, 0.3, 0.25]], circles: [[0, 0, 0.2]] };
    case 'profileLine':
    case 'profileSurface': {
      const segs: Seg[] = [];
      for (let i = 0; i < 12; i++) {
        const t0 = (Math.PI * i) / 12, t1 = (Math.PI * (i + 1)) / 12;
        segs.push([0.28 * Math.cos(t0), -0.12 + 0.28 * Math.sin(t0), 0.28 * Math.cos(t1), -0.12 + 0.28 * Math.sin(t1)]);
      }
      if (k === 'profileSurface') segs.push([-0.28, -0.12, 0.28, -0.12]);
      return { segs, circles: [] };
    }
    case 'perpendicularity': return { segs: [[-a, -0.25, a, -0.25], [0, -0.25, 0, 0.3]], circles: [] };
    case 'parallelism': return { segs: [[-0.25, -0.25, -0.05, 0.3], [0.05, -0.25, 0.25, 0.3]], circles: [] };
    case 'angularity': return { segs: [[-a, -0.25, a, -0.25], [-a, -0.25, 0.25, 0.25]], circles: [] };
    case 'position': return { segs: [[-0.35, 0, 0.35, 0], [0, -0.35, 0, 0.35]], circles: [[0, 0, 0.22]] };
    case 'concentricity': return { segs: [], circles: [[0, 0, 0.12], [0, 0, 0.28]] };
    case 'symmetry': return { segs: [[-0.3, 0, 0.3, 0], [-0.2, 0.17, 0.2, 0.17], [-0.2, -0.17, 0.2, -0.17]], circles: [] };
    case 'runout': return { segs: [[-0.2, -0.3, 0.2, 0.3], [0.2, 0.3, 0.03, 0.22], [0.2, 0.3, 0.17, 0.12]], circles: [] };
    case 'totalRunout': return { segs: [[-0.3, -0.3, 0.3, -0.3], [-0.3, -0.3, -0.05, 0.3], [0, -0.3, 0.25, 0.3], [-0.05, 0.3, -0.18, 0.18], [-0.05, 0.3, -0.04, 0.13], [0.25, 0.3, 0.12, 0.18], [0.25, 0.3, 0.26, 0.13]], circles: [] };
  }
}

/** Entités du cadre, coin bas gauche en `o`, hauteur de case `h`. */
export function gdtEntities(f: GdtFrame, o: Vec3, h: number): NewEntity[] {
  const out: NewEntity[] = [];
  const P = (x: number, y: number): Vec3 => ({ x: o.x + x, y: o.y + y, z: o.z });
  const L = (x0: number, y0: number, x1: number, y1: number) => out.push({ type: 'LINE', start: P(x0, y0), end: P(x1, y1) } as NewEntity);
  const th = h * 0.5;
  const T = (x: number, text: string) => out.push({ type: 'TEXT', position: P(x, h / 2), height: th, text, rotation: 0, align: 'center', valign: 'middle' } as NewEntity);
  // case 1 : symbole
  const sh = symbolShape(f.kind);
  for (const [x0, y0, x1, y1] of sh.segs) L(h / 2 + x0 * h, h / 2 + y0 * h, h / 2 + x1 * h, h / 2 + y1 * h);
  for (const [cx, cy, r] of sh.circles) out.push({ type: 'CIRCLE', center: P(h / 2 + cx * h, h / 2 + cy * h), radius: r * h } as NewEntity);
  let x = h;
  // case 2 : Ø, tolérance, modificateur
  const tolText = f.tolerance;
  const cw = th * 0.75;
  const w2 = Math.max(2 * h, (tolText.length + (f.diameter ? 1.4 : 0) + (f.modifier ? 1.6 : 0)) * cw + h * 0.6);
  let tx = x + h * 0.3;
  if (f.diameter) {
    const r = th * 0.32, cx = tx + r + th * 0.05;
    out.push({ type: 'CIRCLE', center: P(cx, h / 2), radius: r } as NewEntity);
    L(cx - r * 1.25, h / 2 - r * 1.25, cx + r * 1.25, h / 2 + r * 1.25);
    tx += th * 0.9;
  }
  const textW = tolText.length * cw;
  out.push({ type: 'TEXT', position: P(tx, h / 2), height: th, text: tolText, rotation: 0, align: 'left', valign: 'middle' } as NewEntity);
  if (f.modifier) {
    const cx = tx + textW + th * 0.7;
    out.push({ type: 'CIRCLE', center: P(cx, h / 2), radius: th * 0.6 } as NewEntity);
    out.push({ type: 'TEXT', position: P(cx, h / 2), height: th * 0.75, text: f.modifier, rotation: 0, align: 'center', valign: 'middle' } as NewEntity);
  }
  L(x, 0, x, h);
  x += w2;
  // cases suivantes : références
  for (const d of (f.datums ?? []).filter(Boolean)) {
    L(x, 0, x, h);
    const w = Math.max(h, d.length * cw + h * 0.4);
    T(x + w / 2, d);
    x += w;
  }
  L(0, 0, x, 0);
  L(x, 0, x, h);
  L(x, h, 0, h);
  L(0, h, 0, 0);
  return out;
}

/** Marque de centre d'un cercle : croix `mark` et axes dépassant de `ext` (0 = croix seule). */
export function centerMark(c: Vec3, r: number, mark: number, ext: number): NewEntity[] {
  const out: NewEntity[] = [];
  const L = (x0: number, y0: number, x1: number, y1: number) => out.push({ type: 'LINE', start: { x: c.x + x0, y: c.y + y0, z: c.z }, end: { x: c.x + x1, y: c.y + y1, z: c.z } } as NewEntity);
  L(-mark, 0, mark, 0);
  L(0, -mark, 0, mark);
  if (ext > 0 && r + ext > mark * 2) {
    const g = mark * 2;
    for (const s of [-1, 1]) {
      L(s * g, 0, s * (r + ext), 0);
      L(0, s * g, 0, s * (r + ext));
    }
  }
  return out;
}
