/**
 * TEXTEFLIP, mode « diagonale ±45° » (digraphe) : deux mots lisibles chacun depuis un coin du
 * volume (−45° et +45°), construits en voxels puis lissés (voir core/digraphe). Les mots peuvent
 * avoir des longueurs différentes (complétés par des ♥) ; le socle, le lissage et la découpe pour
 * le plateau de l'imprimante (ou lettre par lettre) se règlent ici. Les pièces arrivent dans le
 * dessin comme corps maillés fusionnés ; l'export STL (un fichier par pièce, archive .zip) est
 * proposé à la fin.
 */
import { zipSync, type Zippable } from 'fflate';
import type { CommandContext } from '../../core/commands';
import { buildDigraphe, DEFAULT_PARAMS, individualLetters, MaskCache, minLetterGap, partsToMeshes, recommendedSpacing, sliceForBed, type BaseBevel, type BaseType, type Build, type DigraphParams, type Layout, type Piece } from '../../core/digraphe/engine';
import { maskSource } from '../../core/digraphe/raster';
import type { GlyphSource } from '../../core/geometry/fontOutlines';
import { mergeMeshes } from '../../core/mesh/IndexedMesh';
import { saveFile } from '../../io/fileAccess';
import { writeStlBinary } from '../../io/exporters/StlExporter';
import { finalize } from '../../io/meshImport';
import type { SolidResult } from '../../kernel/protocol';
import type { AppHost } from '../AppHost';
import { fmt, getPoint } from './helpers';

/** Nombre maximal de caractères par mot (temps de calcul et lisibilité). */
const MAX_CHARS = 20;

type Smoothing = 'balanced' | 'organic' | 'subtle' | 'raw';
const SMOOTHING: Record<Smoothing, { round2D: number; smooth3D: number; baseBevel: BaseBevel }> = {
  balanced: { round2D: 2, smooth3D: 3, baseBevel: 'round' },
  organic: { round2D: 3, smooth3D: 4, baseBevel: 'round' },
  subtle: { round2D: 1, smooth3D: 2, baseBevel: 'chamfer' },
  raw: { round2D: 0, smooth3D: 0, baseBevel: 'none' },
};

/** Réglages mémorisés d'un appel à l'autre. */
const opts = {
  pad: 'end' as 'none' | 'end' | 'start' | 'both',
  height: DEFAULT_PARAMS.letterHeight,
  autoSpacing: true,
  spacing: DEFAULT_PARAMS.letterSpacing,
  boldness: DEFAULT_PARAMS.boldness,
  smoothing: 'balanced' as Smoothing,
  baseType: DEFAULT_PARAMS.baseType as BaseType,
  baseThickness: DEFAULT_PARAMS.baseThickness,
  baseMargin: DEFAULT_PARAMS.baseMargin,
  layout: 'whole' as 'whole' | 'bed' | 'letters',
  bedW: 250,
  bedD: 250,
  bedMargin: 5,
  letterBase: true,
  gap: 8,
  exportStl: false,
};

/** Complète le mot le plus court avec des ♥ (début, fin ou des deux côtés), comme le générateur d'origine. */
export function padWords(a: string, b: string, mode: 'none' | 'end' | 'start' | 'both'): [string, string] {
  const A = [...a], B = [...b];
  if (mode === 'none' || A.length === B.length) return [a, b];
  const diff = Math.abs(A.length - B.length);
  const pad = (arr: string[]) => {
    const r = arr.slice();
    for (let i = 0; i < diff; i++) {
      if (mode === 'start' || (mode === 'both' && i % 2 === 1)) r.unshift('♥');
      else r.push('♥');
    }
    return r.join('');
  };
  return A.length < B.length ? [pad(A), b] : [a, pad(B)];
}

const safeName = (s: string) =>
  s.replace(/[♥❤]/g, 'COEUR').replace(/★/g, 'ETOILE').replace(/∞/g, 'INFINI').replace(/♦/g, 'LOSANGE').replace(/\+/g, 'PLUS').replace(/&/g, 'ET').replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '') || 'MOT';

const letterTag = (c: string) => (c.trim() ? safeName(c) : 'ESPACE');

/** Nom du fichier STL d'une pièce. */
export function pieceFileName(prefix: string, p: Piece): string {
  return p.isSingleLetter ? `${prefix}_Lettre_${p.index}_${letterTag(p.char1)}-${letterTag(p.char2)}.stl` : `${prefix}_Piece_${p.index}_sur_${p.total}.stl`;
}

/** Disposition des pièces : décalage de chacune dans le dessin (aperçu éclaté si `gap` > 0). */
export function pieceOffsets(pieces: Piece[], gap: number): { x: number; y: number }[] {
  const cols = Math.max(1, ...pieces.map((p) => p.col)), rows = Math.max(1, ...pieces.map((p) => p.row));
  return pieces.map((p) => ({ x: (p.col - 1 - (cols - 1) / 2) * gap, y: -(p.row - 1 - (rows - 1) / 2) * gap }));
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

export async function flipDiagonal(ctx: CommandContext, app: AppHost, words: { first: string; second: string }, source: GlyphSource): Promise<void> {
  const smoothingChoices: { value: Smoothing; label: string }[] = [
    { value: 'balanced', label: 'Équilibré (recommandé)' },
    { value: 'organic', label: 'Très arrondi / organique' },
    { value: 'subtle', label: 'Subtil / contours précis' },
    { value: 'raw', label: 'Brut (aucun lissage)' },
  ];
  const v = await app.ui.form({
    title: 'Digraphe ±45° : réglages',
    intro: 'Le premier mot se lit depuis l’avant gauche (−45°), le second depuis l’avant droit (+45°). Si les mots n’ont pas la même longueur, le plus court est complété par des ♥. ♥ ★ ∞ ♦ + sont dessinés par le logiciel ; un espace aux mêmes places laisse un vide.',
    fields: [
      { key: 'pad', label: 'Mots de longueurs différentes', type: 'select', value: opts.pad, options: [
        { value: 'end', label: 'Compléter à la fin avec des ♥' },
        { value: 'start', label: 'Compléter au début avec des ♥' },
        { value: 'both', label: 'Compléter des deux côtés avec des ♥' },
        { value: 'none', label: 'Refuser (même longueur exigée)' },
      ] },
      { key: 'height', label: 'Hauteur des lettres', type: 'number', value: opts.height, min: 5, max: 200, step: 1 },
      { key: 'autoSpacing', label: 'Espacement des lettres automatique (3 mm de jeu)', type: 'checkbox', value: opts.autoSpacing },
      { key: 'spacing', label: 'Entraxe si manuel', type: 'number', value: opts.spacing, min: 8, max: 200, step: 1 },
      { key: 'boldness', label: 'Renfort des traits fins (0 à 3)', type: 'number', value: opts.boldness, min: 0, max: 3, step: 1, hint: 'Épaissit les traits fins (I, pointe du ♥) pour une impression solide.' },
      { key: 'smoothing', label: 'Lissage', type: 'select', value: opts.smoothing, options: smoothingChoices },
      { key: 'baseType', label: 'Socle', type: 'select', value: opts.baseType, options: [
        { value: 'rounded', label: 'Coins arrondis (recommandé)' },
        { value: 'rect', label: 'Rectangulaire' },
        { value: 'bar', label: 'Barre de liaison fine' },
        { value: 'none', label: 'Aucun (lettres indépendantes)' },
      ] },
      { key: 'baseThickness', label: 'Épaisseur du socle', type: 'number', value: opts.baseThickness, min: 1.5, max: 5, step: 0.1 },
      { key: 'baseMargin', label: 'Marge du socle autour des lettres', type: 'number', value: opts.baseMargin, min: 1.5, max: 10, step: 0.5 },
      { key: 'layout', label: 'Pièces à créer', type: 'select', value: opts.layout, options: [
        { value: 'whole', label: 'Un seul volume' },
        { value: 'bed', label: 'Découpé pour le plateau de l’imprimante' },
        { value: 'letters', label: 'Lettre par lettre' },
      ] },
      { key: 'bedW', label: 'Plateau : largeur X', type: 'number', value: opts.bedW, min: 60, max: 1000, step: 5, hint: 'Tailles courantes : 180, 220, 250, 256, 300, 350, 420 mm (utile si « découpé pour le plateau »).' },
      { key: 'bedD', label: 'Plateau : profondeur Y', type: 'number', value: opts.bedD, min: 60, max: 1000, step: 5 },
      { key: 'bedMargin', label: 'Plateau : marge de sécurité', type: 'number', value: opts.bedMargin, min: 0, max: 20, step: 1 },
      { key: 'letterBase', label: 'Lettre par lettre : chaque lettre emporte sa portion de socle', type: 'checkbox', value: opts.letterBase },
      { key: 'gap', label: 'Écart entre les pièces dans le dessin', type: 'number', value: opts.gap, min: 0, step: 1, hint: 'Sans effet s’il n’y a qu’une pièce ; 0 = pièces accolées comme à l’assemblage.' },
      { key: 'exportStl', label: 'Enregistrer aussi les STL (un fichier par pièce, archive .zip)', type: 'checkbox', value: opts.exportStl },
    ],
    ok: 'Construire',
  });
  if (!v) return;
  Object.assign(opts, {
    pad: String(v.pad), height: Math.max(5, Number(v.height) || 35), autoSpacing: !!v.autoSpacing, spacing: Math.max(8, Number(v.spacing) || 26),
    boldness: Math.min(3, Math.max(0, Math.round(Number(v.boldness) || 0))), smoothing: String(v.smoothing), baseType: String(v.baseType),
    baseThickness: Math.min(5, Math.max(1.5, Number(v.baseThickness) || 2.4)), baseMargin: Math.min(10, Math.max(1.5, Number(v.baseMargin) || 4)),
    layout: String(v.layout), bedW: Math.max(60, Number(v.bedW) || 250), bedD: Math.max(60, Number(v.bedD) || 250), bedMargin: Math.max(0, Number(v.bedMargin) || 0),
    letterBase: !!v.letterBase, gap: Math.max(0, Number(v.gap) || 0), exportStl: !!v.exportStl,
  });

  const [w1, w2] = padWords(words.first.toUpperCase(), words.second.toUpperCase(), opts.pad);
  const A = [...w1], B = [...w2];
  if (A.length !== B.length) return ctx.print(`Les deux mots doivent avoir le même nombre de caractères (${A.length} et ${B.length}) : choisissez de compléter avec des ♥, ou ajoutez des espaces aux mêmes places.`);
  if (A.length > MAX_CHARS) return ctx.print(`${MAX_CHARS} caractères au plus par mot (${A.length} saisis).`);
  const bad = A.findIndex((c, i) => (c.trim() === '') !== (B[i]!.trim() === ''));
  const usable = A.filter((c, i) => c.trim() && B[i]!.trim()).length;
  if (!usable) return ctx.print('Aucune paire de lettres à construire : un caractère doit se trouver aux mêmes places dans les deux mots.');
  if (bad >= 0) ctx.print(`Caractère ${bad + 1} : un espace face à une lettre ne montre rien, cette case est laissée vide.`);

  const sm = SMOOTHING[opts.smoothing];
  const params: DigraphParams = {
    word1: w1, word2: w2, letterHeight: opts.height, letterSpacing: opts.spacing, boldness: opts.boldness,
    round2D: sm.round2D, smooth3D: sm.smooth3D, baseBevel: sm.baseBevel,
    baseType: opts.baseType, baseThickness: opts.baseThickness, baseMargin: opts.baseMargin,
  };

  await app.ensureKernel(ctx);
  let cancelled = false;
  const end = app.beginTask('Digraphe : construction…', () => (cancelled = true));
  const temp: string[] = [];
  let ok = false;
  try {
    end.progress(0.02, 'Digraphe 2 % · lettres');
    await tick();
    const masks = new MaskCache(maskSource(source));
    let build: Build = buildDigraphe(params, masks);
    if (!build.slots.length) throw new Error('Aucune lettre n’a pu être construite (formes sans partie commune).');
    if (opts.autoSpacing) {
      const rec = recommendedSpacing(build);
      if (rec !== params.letterSpacing) {
        params.letterSpacing = Math.max(14, rec);
        build = buildDigraphe(params, masks);
      }
    } else if (minLetterGap(build) < 0.15) ctx.print('Des lettres se touchent ou se chevauchent : augmentez l’entraxe ou cochez l’espacement automatique.');
    const sealed = build.slots.reduce((s, k) => s + k.filledVoxels, 0);
    if (sealed) ctx.print(`${sealed} petite(s) case(s) comblée(s) pour garder une surface étanche.`);

    end.progress(0.3, 'Digraphe 30 % · découpe');
    await tick();
    const layout: Layout = opts.layout === 'letters' ? individualLetters(build, opts.letterBase) : opts.layout === 'bed' ? sliceForBed(build, opts.bedW, opts.bedD, opts.bedMargin) : sliceForBed(build, 1e6, 1e6, 0);
    if (layout.anyLetterCut) ctx.print('Des lettres dépassent du plateau : une coupe traverse une lettre. Réduisez la hauteur, l’entraxe ou le nombre de lettres.');
    const pieces = layout.pieces;
    const gap = pieces.length > 1 ? opts.gap : 0;
    const offs = pieceOffsets(pieces, gap);
    const cx = (build.bounds.minX + build.bounds.maxX) / 2, cz = (build.bounds.minZ + build.bounds.maxZ) / 2;
    const rows = Math.max(1, ...pieces.map((p) => p.row)), cols = Math.max(1, ...pieces.map((p) => p.col));
    const W = build.dimensions.width + (cols - 1) * gap, D = build.dimensions.depth + (rows - 1) * gap;

    const at = await getPoint(ctx, 'Point d’insertion (centre du digraphe)', {
      noRubberBand: true,
      preview: (p) => {
        const x0 = p.x - W / 2, x1 = p.x + W / 2, y0 = p.y - D / 2, y1 = p.y + D / 2;
        return [[{ x: x0, y: y0, z: p.z }, { x: x1, y: y0, z: p.z }, { x: x1, y: y1, z: p.z }, { x: x0, y: y1, z: p.z }, { x: x0, y: y0, z: p.z }]];
      },
    });

    const name = `Digraphe « ${w1.trim()} / ${w2.trim()} »`;
    let madeBodies = 0, unmerged = 0;
    for (let i = 0; i < pieces.length; i++) {
      if (cancelled) throw new Error('__digraphe_cancel__');
      const p = pieces[i]!;
      end.progress(0.4 + 0.55 * (i / pieces.length), `Digraphe ${Math.round(40 + 55 * (i / pieces.length))} % · pièce ${i + 1} / ${pieces.length}`);
      await tick();
      const o = offs[i]!;
      const meshes = partsToMeshes(p.parts, cx, cz).map((m) => {
        // Xylform : x vers la droite, y vers l'arrière, z vers le haut ; le point d'insertion est le centre au sol
        const pos = Float64Array.from(m.positions);
        for (let k = 0; k < pos.length; k += 3) (pos[k] = pos[k]! + at.x + o.x), (pos[k + 1] = pos[k + 1]! + at.y + o.y), (pos[k + 2] = pos[k + 2]! + at.z);
        return { positions: pos, indices: m.indices };
      });
      const results: SolidResult[] = [];
      let allClosed = true;
      for (let k = 0; k < meshes.length; k++) {
        const f = finalize(`${name} ${k + 1}`, meshes[k]!, 1);
        if (!f.closed) allClosed = false;
        results.push(await app.kernel.call<SolidResult>({ op: 'meshBody', positions: f.mesh.positions, indices: f.mesh.indices, closed: f.closed }));
      }
      const label = pieces.length > 1 ? (p.isSingleLetter ? `${name} lettre ${p.index} « ${p.char1} / ${p.char2} »` : `${name} pièce ${p.index}/${p.total}`) : name;
      if (results.length === 1) {
        app.addSolid(results[0]!, label, undefined, ctx);
        madeBodies++;
        continue;
      }
      // lettres et socle se chevauchent légèrement : on les fond en un seul solide
      if (allClosed) {
        const ids = results.map((r) => r.shapeId);
        try {
          const merged = await app.kernel.solid({ op: 'boolean', kind: 'union', targets: [ids[0]!], tools: ids.slice(1) });
          temp.push(...ids);
          app.addSolid(merged, label, undefined, ctx);
          madeBodies++;
          continue;
        } catch (e) {
          ctx.print(`${label} : fusion impossible (${(e as Error).message}), enveloppes laissées séparées.`);
        }
      }
      unmerged++;
      results.forEach((r, k) => {
        app.addSolid(r, `${label} (${k + 1})`, undefined, ctx);
        madeBodies++;
      });
    }

    if (opts.exportStl) {
      end.progress(0.96, 'Digraphe 96 % · fichiers STL');
      await tick();
      const prefix = `Digraphe_${safeName(w1)}_${safeName(w2)}`;
      const files: Zippable = {};
      for (const p of pieces) {
        const merged = mergeMeshes(partsToMeshes(p.parts, p.centerX, p.centerZ));
        files[pieceFileName(prefix, p)] = writeStlBinary(merged);
      }
      if (pieces.length === 1) {
        const [only] = Object.entries(files);
        await saveFile(only![1] as Uint8Array, { name: `${prefix}.stl`, mime: 'model/stl', description: 'Maillage STL', extensions: ['stl'] });
      } else {
        const zip = zipSync(files, { level: 6 });
        await saveFile(zip, { name: `${prefix}_${pieces.length}_STL.zip`, mime: 'application/zip', description: 'Archive ZIP de fichiers STL', extensions: ['zip'] });
      }
    }

    end('ok', 'Digraphe construit');
    ok = true;
    const d = build.dimensions;
    ctx.print(`${name} : ${fmt(d.width, 1)} × ${fmt(d.depth, 1)} × ${fmt(d.height, 1)} mm, ${madeBodies} corps${unmerged ? ` (${unmerged} pièce(s) non fusionnée(s))` : ''}, entraxe ${fmt(build.spacing, 1)} mm. Vérifiez la lecture à −45° et +45° en vue de dessus pivotée.`);
  } catch (e) {
    if ((e as Error).message === '__digraphe_cancel__') {
      ok = true;
      end('cancel');
      return ctx.print('Digraphe annulé.');
    }
    throw e;
  } finally {
    if (!ok) end('error');
    if (temp.length) void app.kernel.call({ op: 'release', shapeIds: temp }).catch(() => undefined);
  }
}
