/**
 * Module métier — IMPLANTATION : règles d'équipement pièce par pièce (électricité NF C 15-100,
 * ventilation, chauffage) et contrôle du plan équipé (symboles posés dans chaque pièce). Le même
 * texte sert à l'assistant IA (outil d'implantation de la connexion MCP).
 */
import type { Vec3 } from '../../core/commands';
import { centroid, inside, signedArea, ROOM_USAGES, usageOf } from '../../core/mep/building';
import { checkLayout, dwellingRules, LAYOUT_LABELS, layoutKinds, roomRules, ruleLine, type LayoutPlaced } from '../../core/mep/layoutRules';
import type { Entity } from '../../core/document/Document';
import { tutorialById, tutorialText } from '../tutorials';
import type { AppHost } from '../AppHost';
import { getKeyword, kw } from './helpers';
import { familyOfInsert } from './biblio';
import { fromMm, mepCmd, mepObjects, toM } from './mepCommon';
import { OPENING_LABELS } from '../../core/mep/building';

const fr = (x: number, d = 1) => (Math.round(x * 10 ** d) / 10 ** d).toString().replace('.', ',');
const pt = (p: Vec3) => `${Math.round(p.x)},${Math.round(p.y)}`;

/** Distance d'un point au contour d'une pièce. */
function distToContour(p: Vec3, pts: Vec3[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return best;
}

/** Équipements posés comptés par les règles : appareils électriques et symboles de bibliothèque. */
export function layoutPlaced(app: AppHost): LayoutPlaced[] {
  const out: LayoutPlaced[] = [];
  const o = mepObjects(app);
  const seen = new Set<string>();
  for (const d of o.devices) {
    const fam = d.e.type === 'UNDERLAY' ? familyOfInsert(app, d.e as Entity)?.family : undefined;
    const kinds = layoutKinds(d.info.device, fam);
    seen.add(d.handle);
    if (kinds.length) out.push({ at: d.at, kinds });
  }
  for (const e of app.visible()) {
    if (e.type === 'POLYLINE' && e.mep?.kind === 'equipment') {
      const c = e.points.reduce((s, p) => ({ x: s.x + p.x / e.points.length, y: s.y + p.y / e.points.length }), { x: 0, y: 0 });
      out.push({ at: c, kinds: [e.mep.layout as LayoutPlaced['kinds'][number]] });
      continue;
    }
    if (e.type !== 'UNDERLAY' || seen.has(e.handle) || app.doc.underlays[e.ref]?.kind !== 'block') continue;
    const fam = familyOfInsert(app, e)?.family;
    if (!fam) continue;
    const kinds = layoutKinds(fam.device, fam);
    if (kinds.length) out.push({ at: e.position, kinds });
  }
  return out;
}

/** Pièces du dessin (LOCAL) avec aire, ouvertures voisines et contrôle de leur équipement. */
export function layoutStudy(app: AppHost) {
  const o = mepObjects(app);
  const k = toM(app);
  const rooms = o.rooms.map((r) => ({
    r,
    name: `${r.info.number ? r.info.number + ' ' : ''}${r.info.name}`,
    usage: r.info.usage,
    areaM2: Math.abs(signedArea(r.points)) * k * k,
    contains: (p: { x: number; y: number }) => inside({ x: p.x, y: p.y, z: 0 }, r.points),
  }));
  const placed = layoutPlaced(app);
  const check = checkLayout(rooms, placed);
  const near = fromMm(app, 400);
  const openings = o.openings.map((x) => ({ type: x.info.type, at: centroid(x.e.points) }));
  return { rooms, check, openings: (pts: Vec3[]) => openings.filter((x) => distToContour(x.at, pts) <= near), placed };
}

function bbox(pts: Vec3[]): string {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
  return `${Math.round(x0)},${Math.round(y0)} → ${Math.round(x1)},${Math.round(y1)}`;
}

const USAGE_LIST = ROOM_USAGES.map((u) => `${u.id} (${u.label})`).join(', ');

export interface LayoutQuery {
  /** Usage d'une pièce (id ou libellé) : règles de cet usage seulement. */
  usage?: string;
  /** Aire de la pièce (m²) pour `usage`. */
  surface?: number;
  /** Seulement le contrôle (ce qui manque). */
  controleSeul?: boolean;
}

function findUsage(s: string): string | null {
  const f = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const u = ROOM_USAGES.find((x) => x.id === f) ?? ROOM_USAGES.find((x) => x.label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(f));
  return u?.id ?? null;
}

/** Texte des règles et du contrôle (commande IMPLANTATION et outil IA). */
export function layoutText(app: AppHost, q: LayoutQuery = {}): { text: string; isError?: boolean } {
  const note = 'Règles usuelles résumées (NF C 15-100, ventilation générale permanente, un émetteur par pièce chauffée) : à vérifier avec les textes en vigueur.';
  if (q.usage?.trim()) {
    const u = findUsage(q.usage);
    if (!u) return { text: `Usage « ${q.usage} » inconnu : ${USAGE_LIST}.`, isError: true };
    const A = Number(q.surface) > 0 ? Number(q.surface) : 12;
    return { text: [`${usageOf(u).label} de ${fr(A)} m² :`, ...roomRules(u, A).map((r) => `- ${ruleLine(r)}`), '', note].join('\n') };
  }
  const s = layoutStudy(app);
  if (!s.rooms.length) {
    return {
      text: [
        'Aucune pièce (LOCAL) dans le dessin : tracez les murs (MUR) puis créez les pièces avec LOCAL (clic dans chaque pièce, nom et usage), ou demandez les règles d’un usage avec usage= et surface=.',
        `Usages : ${USAGE_LIST}.`,
        '',
        note,
      ].join('\n'),
    };
  }
  const out: string[] = [];
  const habitable = s.rooms.filter((r) => r.usage !== 'garage').reduce((a, r) => a + r.areaM2, 0);
  out.push(`${s.rooms.length} pièce(s), ${fr(habitable)} m² hors garage. Coordonnées en unités du dessin ; hauteurs de pose en mm au-dessus du sol (option H de INSERERSYMBOLE).`);
  for (const [i, r] of s.rooms.entries()) {
    const c = s.check.rooms[i]!;
    out.push('', `## ${r.name} — ${usageOf(r.usage).label}, ${fr(r.areaM2)} m², contour ${bbox(r.r.points)}, centre ${pt(centroid(r.r.points))}`);
    const ops = s.openings(r.r.points);
    if (ops.length) out.push(`Ouvertures : ${ops.map((o) => `${OPENING_LABELS[o.type]} ${pt(o.at)}`).join(' ; ')}`);
    if (!q.controleSeul) for (const rule of roomRules(r.usage, r.areaM2)) out.push(`- ${ruleLine(rule)}`);
    const have = Object.entries(c.have).map(([k2, n]) => `${n} × ${LAYOUT_LABELS[k2 as keyof typeof LAYOUT_LABELS]}`);
    out.push(`Posé : ${have.length ? have.join(', ') : 'rien'}.`);
    out.push(c.missing.length ? `À compléter : ${c.missing.map((m) => `${m.what} ${m.have}/${m.need}`).join(' ; ')}.` : 'Équipement minimal complet.');
  }
  out.push('', '## Logement');
  if (!q.controleSeul) for (const rule of dwellingRules(habitable, s.rooms.filter((r) => ['sejour', 'sejourcuisine', 'chambre', 'bureau'].includes(r.usage)).length)) out.push(`- ${ruleLine(rule)}`);
  out.push(s.check.dwelling.length ? `À compléter : ${s.check.dwelling.map((m) => `${m.what} ${m.have}/${m.need}`).join(' ; ')}.` : 'Exigences du logement remplies.');
  const todo = s.check.rooms.reduce((n, r) => n + r.missing.length, 0) + s.check.dwelling.length;
  out.push('', todo ? `${todo} point(s) à compléter.` : 'Plan complet pour les règles contrôlées.', note);
  return { text: out.join('\n') };
}

const implantation = mepCmd('MEPLAYOUT', 'IMPLANTATION', ['REGLESIMPLANTATION', 'CONTROLEIMPLANTATION'], 'Règles d’implantation pièce par pièce (prises, éclairage, commandes, RJ45, TV, DAAF, bouches VMC, entrées d’air, émetteurs, hauteurs de pose), contrôle du plan équipé, et option Guide : pas à pas du plan DWG à la présentation imprimée', async (ctx, app) => {
  const mode = await getKeyword(ctx, 'Afficher', [kw('All', 'Tout', 'T', 'Règles et contrôle de chaque pièce'), kw('Check', 'Controle', 'C', 'Seulement ce qui manque'), kw('Guide', 'Guide', 'G', 'Guide pas à pas, du plan DWG à la présentation imprimée')], 'All');
  if (mode === 'Guide') {
    const t = tutorialById('plan-implantation')!;
    if (app.ui.showGuide) app.ui.showGuide(t.id);
    else ctx.print(tutorialText(app, t));
    return;
  }
  const r = layoutText(app, { controleSeul: mode === 'Check' });
  for (const line of r.text.split('\n')) if (line.trim()) ctx.print(line);
});

export const mepLayoutCommands = [implantation];
