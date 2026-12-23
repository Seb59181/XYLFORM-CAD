/**
 * Bibliothèque métier : symboles (blocs d'origine, inchangés) regroupés en familles à variantes,
 * classées par métier puis par type. Construite une fois à l'import d'un DWG/DXF, puis gardée
 * sur l'ordinateur (fichier .xlib).
 */
import type { DeviceType } from '../mep/types';
import type { Feature, NewEntity, PrimitiveDef } from '../document/Document';
import { blockBaseName, classify, defaultHeightMm, deviceTypeOf, familyKey, isJunkBlock, naturalCompare, parseFamily, type Classification, type TradeId } from './classify';

export interface BiblioSymbol {
  /** Nom du bloc d'origine (unique dans la bibliothèque). */
  block: string;
  /** Objets du bloc, point de base à l'origine, tels que dans le fichier source. */
  entities: NewEntity[];
  /** Calque des poses dans la bibliothèque (repris à l'insertion). */
  layer: string;
  /** Valeurs des paramètres de variante. */
  variant: Record<string, string>;
  /** Pièces 3D du symbole (point de base à l'origine), posées en solides indépendants. */
  solids?: BiblioSolid[];
}

/**
 * Solide 3D d'un symbole : forme exacte (B-rep, ou corps maillé STL/3MF) telle que le noyau
 * l'enregistre, en base64, et ce qu'il faut pour le reposer à l'identique.
 */
export interface BiblioSolid {
  name: string;
  /** Forme enregistrée par le noyau (saveBrep), en base64. */
  data: string;
  layer: string;
  color?: string;
  material?: string;
  /** Historique paramétrique (cotes modifiables, filetages exacts), ramené au point de base. */
  history?: Feature[];
  primitive?: PrimitiveDef;
  threadsReal?: boolean;
  /** Arêtes allégées (x,y,z à la suite, une liste par arête) : vignette et aperçu de pose. */
  edges: number[][];
  bbox: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } };
}

export interface BiblioParam {
  label: string;
  options: string[];
}

export interface BiblioFamily {
  /** Identifiant stable dans la bibliothèque. */
  id: string;
  name: string;
  trade: TradeId;
  type: string;
  params: BiblioParam[];
  symbols: BiblioSymbol[];
  /** Hauteur de pose proposée (mm). */
  heightMm: number;
  /** Appareil électrique compté par les calculs (circuits, métré). */
  device?: DeviceType;
  /** Mots-clés ajoutés par l'utilisateur (recherche dans tous les onglets). */
  tags?: string[];
}

export interface BiblioLibrary {
  id: string;
  name: string;
  /** Nom du fichier importé. */
  source: string;
  importedAt: number;
  /** Unités du fichier source ($INSUNITS). */
  units: number;
  layers: { name: string; color: string }[];
  families: BiblioFamily[];
}

export interface LibraryBlockInput {
  name: string;
  entities: NewEntity[];
  layer: string;
  uses: number;
}

export interface BuildReport {
  /** Blocs posés dans le fichier. */
  read: number;
  /** Symboles retenus. */
  kept: number;
  /** Copies d'export fusionnées (même nom d'origine). */
  merged: number;
  /** Symboles avec des volumes 3D (pièces posées en solides indépendants). */
  volumes: number;
  /** Blocs écartés (débris, éléments d'exemple, vides en 2D). */
  ignored: string[];
}

/** Objets dessinables d'un symbole 2D (les volumes restent dans le fichier d'origine). */
const drawable = (e: NewEntity) => e.type !== '3DSOLID' && e.type !== 'UNDERLAY' && e.type !== 'POINT';
/** Volume du fichier (DWG 2013+), lu en maillage, pas encore converti. */
const volume = (e: NewEntity) => e.type === '3DSOLID';

/** Conversion des volumes d'un bloc en pièces 3D (faite seulement pour les symboles retenus). */
export type VolumeConverter = (volumes: NewEntity[], layer: string) => BiblioSolid[];

/**
 * Construit la bibliothèque à partir des blocs posés dans le fichier : copies d'export fusionnées,
 * débris écartés, classement métier › type, familles à variantes. `override` change le métier
 * proposé pour un code de calque (écran de vérification de l'import).
 */
export function buildLibrary(
  input: { blocks: LibraryBlockInput[]; layers: { name: string; color: string }[]; units: number },
  meta: { id: string; name: string; source: string },
  override?: (layer: string, cls: Classification) => Classification | null,
  volumes?: VolumeConverter,
): { library: BiblioLibrary; report: BuildReport } {
  const report: BuildReport = { read: input.blocks.length, kept: 0, merged: 0, volumes: 0, ignored: [] };
  // une seule définition par nom d'origine : la plus posée, sur un calque autre que 0
  const byBase = new Map<string, LibraryBlockInput>();
  for (const b of input.blocks) {
    const base = blockBaseName(b.name);
    const cur = byBase.get(base);
    if (cur) report.merged++;
    const score = (x: LibraryBlockInput) => x.uses + (x.layer !== '0' ? 1000 : 0);
    if (!cur || score(b) > score(cur)) byBase.set(base, b);
  }
  const families = new Map<string, BiblioFamily>();
  for (const [base, b] of byBase) {
    if (isJunkBlock(base)) {
      report.ignored.push(base);
      continue;
    }
    const entities = b.entities.filter(drawable).map((e) => ((e.layer ?? '0') === '0' ? { ...e, layer: b.layer } : e) as NewEntity);
    const vols = b.entities.filter(volume);
    if (!entities.length && !vols.length) {
      report.ignored.push(`${base} (vide)`);
      continue;
    }
    let cls = classify(base, b.layer);
    if (override) {
      const o = override(b.layer, cls);
      if (!o) {
        report.ignored.push(base);
        continue;
      }
      cls = o;
    }
    const parsed = parseFamily(base);
    const key = familyKey(cls.trade, cls.type, parsed.family);
    let fam = families.get(key);
    if (!fam) {
      fam = { id: key, name: parsed.family, trade: cls.trade, type: cls.type, params: [], symbols: [], heightMm: defaultHeightMm(base, cls), ...(deviceTypeOf(base, cls) ? { device: deviceTypeOf(base, cls) } : {}) };
      families.set(key, fam);
    }
    const solids = vols.length && volumes ? volumes(vols, b.layer) : [];
    if (!entities.length && !solids.length && volumes) {
      report.ignored.push(`${base} (volumes illisibles)`);
      continue;
    }
    fam.symbols.push({ block: b.name, entities, layer: b.layer, variant: parsed.params, ...(solids.length ? { solids } : {}) });
    if (vols.length) report.volumes++;
    report.kept++;
  }
  for (const f of families.values()) finishFamily(f);
  const library: BiblioLibrary = {
    ...meta,
    importedAt: Date.now(),
    units: input.units,
    layers: input.layers,
    families: [...families.values()].sort((a, b) => a.trade.localeCompare(b.trade) || naturalCompare(a.type, b.type) || naturalCompare(a.name, b.name)),
  };
  return { library, report };
}

/** Paramètres d'une famille : union des valeurs de ses symboles ; « — » quand une valeur manque. */
function finishFamily(f: BiblioFamily): void {
  const labels: string[] = [];
  for (const s of f.symbols) for (const k of Object.keys(s.variant)) if (!labels.includes(k)) labels.push(k);
  // un paramètre qui ne varie pas n'est pas proposé (il reste dans le nom)
  const params: BiblioParam[] = [];
  for (const label of labels) {
    const values = new Set(f.symbols.map((s) => s.variant[label] ?? '—'));
    if (values.size < 2) {
      const only = [...values][0];
      if (only && only !== '—' && f.symbols.length === 1) f.name = `${f.name} ${label === 'Pose' ? `(${only})` : only}`.trim();
      continue;
    }
    params.push({ label, options: [...values].sort(naturalCompare) });
  }
  f.params = params;
  for (const s of f.symbols) s.variant = Object.fromEntries(params.map((p) => [p.label, s.variant[p.label] ?? '—']));
  f.symbols.sort((a, b) => naturalCompare(Object.values(a.variant).join(' '), Object.values(b.variant).join(' ')));
}

/**
 * Symbole d'une famille pour des valeurs choisies : celui qui les respecte toutes, sinon celui
 * qui en respecte le plus (le paramètre changé en dernier, `prefer`, d'abord).
 */
export function symbolFor(f: BiblioFamily, choice: Record<string, string>, prefer?: string): BiblioSymbol {
  let best = f.symbols[0]!;
  let bestScore = -1;
  for (const s of f.symbols) {
    let score = 0;
    for (const p of f.params) if (choice[p.label] !== undefined && s.variant[p.label] === choice[p.label]) score += p.label === prefer ? 100 : 1;
    if (score > bestScore) (best = s), (bestScore = score);
  }
  return best;
}

/** Nombre de symboles d'une bibliothèque. */
export const symbolCount = (lib: BiblioLibrary): number => lib.families.reduce((n, f) => n + f.symbols.length, 0);
