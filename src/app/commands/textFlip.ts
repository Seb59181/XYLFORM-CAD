/**
 * TEXTEFLIP : texte 3D « flip » à imprimer. Un seul volume lit un mot vu de face et un autre
 * mot vu de côté (à 90°) : chaque lettre du premier mot est extrudée de l'avant vers l'arrière,
 * chaque lettre du second de droite à gauche, et le solide est leur intersection, lettre par
 * lettre, en diagonale ; un socle relie le tout. Police au choix : polices intégrées, n'importe
 * quelle police installée sur l'ordinateur (version bureau) ou un fichier .ttf / .otf.
 * Mode « diagonale ±45° » (digraphe) : deux mots lus depuis les coins avant gauche et avant droit,
 * lettres en voxels lissées, socle, découpe pour le plateau d'impression (voir flipDiagonal.ts).
 */
import type { CommandContext, CommandDefinition, Vec3 } from '../../core/commands';
import { glyphShape, parseFontFile, type GlyphSource } from '../../core/geometry/fontOutlines';
import { FONT_LABEL, loadFont, type FontName, type Pt2, type Region2D } from '../../core/geometry/text3d';
import { desktop } from '../../io/desktop';
import type { SolidResult } from '../../kernel/protocol';
import type { AppHost } from '../AppHost';
import { cmd, fmt, getPoint } from './helpers';
import { flipDiagonal } from './flipDiagonal';

const opts = { angle: '90' as '90' | '45', front: 'OUI', side: 'NON', font: 'builtin:sans-bold', height: 30, base: 3, gap: 2 };

/** Polices du système déjà lues (nom → source). */
const systemCache = new Map<string, Promise<GlyphSource>>();
/** Liste des polices installées (version bureau), lue une fois. */
let installed: Promise<{ name: string; file: string }[]> | null = null;

type LocalFont = { fullName: string; blob(): Promise<Blob> };

async function fontChoices(): Promise<{ value: string; label: string }[]> {
  const out = (Object.keys(FONT_LABEL) as FontName[]).map((f) => ({ value: `builtin:${f}`, label: `${FONT_LABEL[f]} (intégrée)` }));
  if (desktop?.listFonts) {
    installed ??= desktop.listFonts().catch(() => []);
    for (const f of await installed) out.push({ value: `file:${f.file}`, label: f.name });
  } else if ('queryLocalFonts' in window) {
    try {
      const list = (await (window as unknown as { queryLocalFonts(): Promise<LocalFont[]> }).queryLocalFonts()) ?? [];
      for (const f of list) out.push({ value: `local:${f.fullName}`, label: f.fullName });
    } catch {
      /* accès aux polices refusé */
    }
  }
  out.push({ value: 'pick', label: 'Autre fichier de police (.ttf, .otf)…' });
  return out;
}

async function fontSource(app: AppHost, choice: string): Promise<GlyphSource | null> {
  if (choice.startsWith('builtin:')) return { kind: 'three', font: await loadFont(choice.slice(8) as FontName) };
  let p = systemCache.get(choice);
  if (!p) {
    if (choice.startsWith('file:')) p = desktop!.readFile(choice.slice(5)).then(parseFontFile);
    else if (choice.startsWith('local:')) {
      const name = choice.slice(6);
      p = (window as unknown as { queryLocalFonts(o?: unknown): Promise<LocalFont[]> }).queryLocalFonts().then(async (list) => {
        const f = list.find((x) => x.fullName === name);
        if (!f) throw new Error(`Police « ${name} » introuvable.`);
        return parseFontFile(new Uint8Array(await (await f.blob()).arrayBuffer()));
      });
    } else {
      const file = await app.ui.openFile('.ttf,.otf,.ttc,.otc');
      if (!file) return null;
      p = file.arrayBuffer().then((b) => parseFontFile(new Uint8Array(b)));
    }
    systemCache.set(choice, p);
  }
  try {
    return await p;
  } catch (e) {
    systemCache.delete(choice);
    throw e;
  }
}

function bbox(regions: Region2D[]): { x0: number; x1: number; y0: number; y1: number } | null {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const r of regions) for (const [x, y] of r.outer) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
  return Number.isFinite(x0) ? { x0, x1, y0, y1 } : null;
}

export interface FlipLetter {
  a: Region2D[];
  b: Region2D[];
  /** Centre de la case (plan XY, relatif au point d'insertion) et largeurs vue de face (X) / de côté (Y). */
  cx: number;
  cy: number;
  wa: number;
  wb: number;
  /** Centres des lettres dans leur propre repère (pour les recentrer). */
  ca: number;
  cb: number;
}

/**
 * Disposition des paires de lettres en diagonale : X suit les largeurs du mot de face, Y celles
 * du mot de côté. Les paires « espace + espace » laissent un vide.
 */
export function flipLayout(src: GlyphSource, front: string, side: string, height: number, gap: number): FlipLetter[] {
  const A = [...front], B = [...side];
  const out: FlipLetter[] = [];
  let x = 0, y = 0;
  for (let i = 0; i < A.length; i++) {
    const ga = glyphShape(src, A[i]!, height), gb = glyphShape(src, B[i]!, height);
    const ba = bbox(ga.regions), bb = bbox(gb.regions);
    const wa = ba ? ba.x1 - ba.x0 : ga.advance, wb = bb ? bb.x1 - bb.x0 : gb.advance;
    out.push({ a: ga.regions, b: gb.regions, cx: x + wa / 2, cy: y + wb / 2, wa, wb, ca: ba ? (ba.x0 + ba.x1) / 2 : 0, cb: bb ? (bb.x0 + bb.x1) / 2 : 0 });
    x += wa + gap;
    y += wb + gap;
  }
  return out;
}

const place = (regions: Region2D[], map: (p: Pt2) => Vec3) => regions.map((r) => ({ outer: r.outer.map(map), holes: r.holes.map((h) => h.map(map)) }));

/** `preset` : réglage de lecture imposé par la commande appelée (DIGRAPHE ouvre directement le mode ±45°). */
async function runFlip(ctx: CommandContext, app: AppHost, preset?: '45'): Promise<void> {
  if (preset) opts.angle = preset;
  const fonts = await fontChoices();
  if (!fonts.some((f) => f.value === opts.font)) opts.font = 'builtin:sans-bold';
  const v = await app.ui.form({
    title: 'Texte 3D « flip »',
    intro: 'Face et côté : le volume montre le premier mot vu de face et le second vu du côté droit (même nombre de caractères, complétez par des espaces aux mêmes places). Diagonale ±45° : le premier mot se lit depuis l’avant gauche, le second depuis l’avant droit ; hauteur, socle, lissage et découpe pour le plateau se règlent à l’étape suivante. Polices épaisses conseillées pour l’impression.',
    fields: [
      { key: 'angle', label: 'Lecture des deux mots', type: 'select', value: opts.angle, options: [
        { value: '90', label: 'Face et côté (90°)' },
        { value: '45', label: 'Diagonale ±45° (digraphe)' },
      ] },
      { key: 'front', label: 'Mot 1 (de face, ou à −45°)', type: 'text', value: opts.front },
      { key: 'side', label: 'Mot 2 (de côté, ou à +45°)', type: 'text', value: opts.side },
      { key: 'font', label: `Police (${fonts.length - 1} disponibles)`, type: 'select', value: opts.font, options: fonts },
      { key: 'height', label: 'Hauteur des lettres', type: 'number', value: opts.height, min: 1, step: 1 },
      { key: 'gap', label: 'Écart entre les lettres', type: 'number', value: opts.gap, min: 0, step: 0.5 },
      { key: 'base', label: 'Épaisseur du socle (0 = sans)', type: 'number', value: opts.base, min: 0, step: 0.5 },
    ],
    ok: 'Construire',
  });
  if (!v) return;
  const front = String(v.front ?? ''), side = String(v.side ?? '');
  Object.assign(opts, { angle: v.angle === '45' ? '45' : '90', front, side, font: String(v.font), height: Math.max(0.1, Number(v.height) || 30), gap: Math.max(0, Number(v.gap) || 0), base: Math.max(0, Number(v.base) || 0) });
  if (!front.trim() || !side.trim()) return ctx.print('Entrez les deux mots.');
  if (opts.angle === '45') {
    const source = await fontSource(app, opts.font);
    if (!source) return;
    return flipDiagonal(ctx, app, { first: front, second: side }, source);
  }
  const A = [...front], B = [...side];
  if (A.length !== B.length) return ctx.print(`Les deux mots doivent avoir le même nombre de caractères (${A.length} et ${B.length}) : ajoutez des espaces aux mêmes places.`);
  const bad = A.findIndex((c, i) => (c.trim() === '') !== (B[i]!.trim() === ''));
  if (bad >= 0) return ctx.print(`Caractère ${bad + 1} : un espace face à une lettre ne peut rien montrer. Placez les espaces aux mêmes rangs dans les deux mots.`);
  const src = await fontSource(app, opts.font);
  if (!src) return;
  const H = opts.height;
  const letters = flipLayout(src, front, side, H, opts.gap);
  const last = letters[letters.length - 1]!;
  const W = last.cx + last.wa / 2, D = last.cy + last.wb / 2;
  const pad = H * 0.08;
  const at = await getPoint(ctx, 'Point d’insertion (coin avant gauche du socle)', {
    noRubberBand: true,
    preview: (p) => [
      [p, { x: p.x + W + 2 * pad, y: p.y, z: p.z }, { x: p.x + W + 2 * pad, y: p.y + D + 2 * pad, z: p.z }, { x: p.x, y: p.y + D + 2 * pad, z: p.z }, p],
      ...letters.map((l) => {
        const x = p.x + pad + l.cx, y = p.y + pad + l.cy;
        return [{ x: x - l.wa / 2, y: y - l.wb / 2, z: p.z }, { x: x + l.wa / 2, y: y - l.wb / 2, z: p.z }, { x: x + l.wa / 2, y: y + l.wb / 2, z: p.z }, { x: x - l.wa / 2, y: y + l.wb / 2, z: p.z }, { x: x - l.wa / 2, y: y - l.wb / 2, z: p.z }];
      }),
    ],
  });
  await app.ensureKernel(ctx);
  let cancelled = false;
  const end = app.beginTask('Texte flip : construction…', () => (cancelled = true));
  const temp: string[] = [];
  let ok = false;
  try {
    const pieces: string[] = [];
    const lift = opts.base > 0 ? H * 0.02 : 0; // lettres légèrement enfoncées dans le socle (pas de faces confondues)
    const m = H * 0.1;
    for (let i = 0; i < letters.length; i++) {
      if (cancelled) throw new Error('__flip_cancel__');
      const l = letters[i]!;
      if (!l.a.length || !l.b.length) continue;
      end.progress(i / letters.length, `Texte flip ${Math.round((i / letters.length) * 100)} % · lettres « ${A[i]} » / « ${B[i]} »`);
      const x = at.x + pad + l.cx, y = at.y + pad + l.cy, z = at.z + opts.base - lift;
      // mot de face : lettre dans le plan XZ, extrudée selon Y sur la profondeur de la lettre de côté
      const ra = await app.kernel.solid({ op: 'extrudeRegions', regions: place(l.a, ([u, w]) => ({ x: x + u - l.ca, y: y - l.wb / 2 - m, z: z + w })), direction: { x: 0, y: l.wb + 2 * m, z: 0 } });
      temp.push(ra.shapeId);
      // mot de côté : lettre dans le plan YZ (lecture vers +Y vue de droite), extrudée selon X
      const rb = await app.kernel.solid({ op: 'extrudeRegions', regions: place(l.b, ([u, w]) => ({ x: x - l.wa / 2 - m, y: y + u - l.cb, z: z + w })), direction: { x: l.wa + 2 * m, y: 0, z: 0 } });
      temp.push(rb.shapeId);
      try {
        const r = await app.kernel.solid({ op: 'boolean', kind: 'intersect', targets: [ra.shapeId], tools: [rb.shapeId] });
        if (r.display.solidCount > 0) (temp.push(r.shapeId), pieces.push(r.shapeId));
        else ctx.print(`« ${A[i]} » / « ${B[i]} » : ces deux lettres n’ont pas de partie commune, paire ignorée.`);
      } catch (e) {
        ctx.print(`« ${A[i]} » / « ${B[i]} » : ${(e as Error).message}`);
      }
    }
    if (!pieces.length) {
      ok = true;
      end('error');
      return ctx.print('Aucune lettre construite.');
    }
    end.progress(0.95, 'Texte flip 95 % · assemblage');
    let tools = pieces;
    let target: string;
    if (opts.base > 0) {
      const base = await app.kernel.solid({ op: 'box', corner: { x: at.x, y: at.y, z: at.z }, size: { x: W + 2 * pad, y: D + 2 * pad, z: opts.base } });
      temp.push(base.shapeId);
      target = base.shapeId;
    } else {
      target = pieces[0]!;
      tools = pieces.slice(1);
    }
    let res: SolidResult = tools.length ? await app.kernel.solid({ op: 'boolean', kind: 'union', targets: [target], tools }) : await app.kernel.solid({ op: 'transform', shapeId: target, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] });
    res = { ...res };
    app.addSolid(res, `Texte flip « ${front.trim()} / ${side.trim()} »`, undefined, ctx);
    end('ok', 'Texte flip construit');
    ok = true;
    ctx.print(`Texte flip « ${front} » (vue de face) / « ${side} » (vue de droite) : ${fmt(W + 2 * pad)} × ${fmt(D + 2 * pad)} × ${fmt(opts.base + H * 1.25)} environ. Vérifiez avec les vues Face et Droite.`);
  } catch (e) {
    if ((e as Error).message === '__flip_cancel__') {
      ok = true;
      end('cancel');
      return ctx.print('Texte flip annulé.');
    }
    throw e;
  } finally {
    if (!ok) end('error');
    if (temp.length) void app.kernel.call({ op: 'release', shapeIds: temp }).catch(() => undefined);
  }
}

const flip = cmd(
  'FLIPTEXT',
  'TEXTEFLIP',
  ['FLIP', 'TEXTE3DFLIP', 'AMBIGRAMME'],
  'Texte 3D « flip » : un volume qui lit un mot de face et un autre vu de côté (à 90°), ou deux mots lus à −45° et +45° (digraphe), à imprimer en 3D',
  (ctx, app) => runFlip(ctx, app),
);

const digraphe = cmd(
  'DIGRAPH',
  'DIGRAPHE',
  ['AMBIGRAMME45', 'LETTRAGE3D'],
  'Digraphe : deux mots (prénoms) lisibles à −45° et +45° dans un même volume, lissé, avec socle et découpe pour le plateau de l’imprimante',
  (ctx, app) => runFlip(ctx, app, '45'),
);

export const textFlipCommands: CommandDefinition[] = [flip, digraphe];
