/**
 * Gabarits de dessin : un dessin de départ (calques, styles de cote, variables, cartouche,
 * présentations, propriétés, et au besoin des objets) gardé sur l'ordinateur. NOUVEAU part du
 * gabarit par défaut ; GABARITS en choisit un autre, ENREGGABARIT enregistre le dessin actif
 * comme gabarit. Un gabarit s'échange par un fichier .xtpl (même contenu qu'un .xcad).
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { LayerDef, PrintLayout, UnderlayDef } from '../core/document/Document';
import { boundsOf } from '../core/entities/underlay';
import { loadProject, saveProject } from '../io/project';
import type { AppHost } from './AppHost';
import { clearTitleBlock, newLayout } from './layouts';
import { compactTitleBlock, standardTitleBlock, TITLE_BLOCK_LAYER } from './titleBlocks';

export interface StoredTemplate {
  name: string;
  description?: string;
  /** Contenu .xcad en base 64. */
  data: string;
  savedAt: number;
}

/** Gabarit fourni avec le logiciel (construit à la demande). */
export interface BuiltinTemplate {
  name: string;
  description: string;
  build?: (app: AppHost) => void;
}

const KEY = 'xylform.templates';
const DEFAULT_KEY = 'xylform.defaultTemplate';
export const BLANK = 'Vierge';
export const TEMPLATE_EXT = '.xtpl';

const listeners = new Set<() => void>();
export function onTemplatesChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function readTemplates(): StoredTemplate[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as StoredTemplate[];
  } catch {
    return [];
  }
}

function writeTemplates(list: StoredTemplate[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    listeners.forEach((f) => f());
    return true;
  } catch {
    return false;
  }
}

export function putTemplate(t: StoredTemplate): boolean {
  return writeTemplates([...readTemplates().filter((x) => x.name.toLowerCase() !== t.name.toLowerCase()), t].sort((a, b) => a.name.localeCompare(b.name, 'fr')));
}

export function removeTemplate(name: string): void {
  writeTemplates(readTemplates().filter((t) => t.name !== name));
  if (defaultTemplate() === name) setDefaultTemplate(BLANK);
}

export function defaultTemplate(): string {
  try {
    return localStorage.getItem(DEFAULT_KEY) || BLANK;
  } catch {
    return BLANK;
  }
}

export function setDefaultTemplate(name: string): void {
  try {
    localStorage.setItem(DEFAULT_KEY, name);
    listeners.forEach((f) => f());
  } catch {
    /* stockage indisponible */
  }
}

// --- base 64 ------------------------------------------------------------------------------

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// --- gabarits fournis ------------------------------------------------------------------------

const layer = (name: string, color: string, lineweight: number, linetype?: LayerDef['linetype']): LayerDef => ({ name, color, lineweight, ...(linetype && { linetype }), visible: true, frozen: false, locked: false });

function addTitleBlock(app: AppHost, name: string, make: typeof standardTitleBlock): UnderlayDef {
  const entities = make();
  return { id: 'B1', name, kind: 'block', fileName: '', loaded: true, fade: 0, monochrome: false, entities, layers: [{ name: TITLE_BLOCK_LAYER.name, color: TITLE_BLOCK_LAYER.color, visible: true }], bounds: boundsOf(entities), loadedAt: Date.now() };
}

/** Remplace le contenu du dessin actif (vide) par une base : calques, cartouche, feuille, propriétés. */
function buildBase(app: AppHost, opts: { layers: LayerDef[]; titleBlock: { name: string; make: typeof standardTitleBlock }; layout: { format: PrintLayout['format']; landscape: boolean }; props?: Record<string, string>; sysvars?: Partial<AppHost['doc']['sysvars']> }): void {
  const doc = app.doc;
  const tb = addTitleBlock(app, opts.titleBlock.name, opts.titleBlock.make);
  doc.load({ entities: [], constraints: [], fileName: doc.fileName, layers: [layer('0', '#e6e9ee', 0.25), ...opts.layers, TITLE_BLOCK_LAYER], currentLayer: opts.layers[0]?.name, underlays: { [tb.id]: tb }, props: opts.props ?? {} });
  if (opts.sysvars) Object.assign(doc.sysvars, opts.sysvars);
  const l = newLayout(app, { format: opts.layout.format, landscape: opts.layout.landscape });
  l.titleBlock = tb.id;
  l.title = '';
  l.name = `Feuille ${opts.layout.format}`;
  doc.load({ entities: [], constraints: [], fileName: doc.fileName, layers: doc.layers, currentLayer: doc.currentLayer, underlays: doc.underlays, props: doc.props, layouts: [clearTitleBlock(app, l)] });
}

export const BUILTIN_TEMPLATES: BuiltinTemplate[] = [
  { name: BLANK, description: 'Dessin vide, calques de base, sans présentation' },
  {
    name: 'Plan de bâtiment A3',
    description: 'Calques bâtiment (murs, cloisons, menuiseries, axes, cotes, textes, réseaux) et feuille A3 paysage avec cartouche',
    build: (app) =>
      buildBase(app, {
        layers: [
          layer('Murs', '#ff5a4f', 0.5),
          layer('Cloisons', '#ffa94d', 0.35),
          layer('Menuiseries', '#69db7c', 0.25),
          layer('Axes', '#f2c94c', 0.18, 'CENTER'),
          layer('Cotes', '#4fc3f7', 0.18),
          layer('Textes', '#e6e9ee', 0.18),
          layer('Hachures', '#8e9aaf', 0.13),
          layer('Mobilier', '#b197fc', 0.18),
          layer('Réseaux', '#4dabf7', 0.25),
        ],
        titleBlock: { name: 'Cartouche', make: standardTitleBlock },
        layout: { format: 'A3', landscape: true },
        props: { PHASE: 'APD' },
      }),
  },
  {
    name: 'Dessin de pièce A4',
    description: 'Calques mécanique (contours, cachés, axes, cotes, hachures) et feuille A4 portrait avec cartouche réduit',
    build: (app) =>
      buildBase(app, {
        layers: [layer('Contours', '#ff5a4f', 0.5), layer('Cachés', '#e6e9ee', 0.25, 'HIDDEN'), layer('Axes', '#f2c94c', 0.18, 'CENTER'), layer('Cotes', '#4fc3f7', 0.18), layer('Hachures', '#8e9aaf', 0.13), layer('Solides', '#b8c0ca', 0.25)],
        titleBlock: { name: 'Cartouche réduit', make: compactTitleBlock },
        layout: { format: 'A4', landscape: false },
      }),
  },
];

export interface TemplateEntry {
  name: string;
  description: string;
  builtin: boolean;
}

/** Tous les gabarits proposés : fournis, puis ceux de l'utilisateur. */
export function templateList(): TemplateEntry[] {
  const own = readTemplates();
  return [...BUILTIN_TEMPLATES.filter((b) => !own.some((o) => o.name === b.name)).map((b) => ({ name: b.name, description: b.description, builtin: true })), ...own.map((t) => ({ name: t.name, description: t.description ?? 'Gabarit personnel', builtin: false }))];
}

// --- enregistrement / application ----------------------------------------------------------

/**
 * Contenu d'un gabarit à partir du dessin actif. Sans `keepObjects`, seuls les réglages
 * restent : calques, styles, blocs, présentations, propriétés, variables.
 */
export async function templateBytes(app: AppHost, keepObjects: boolean): Promise<Uint8Array> {
  const zip = await saveProject(app);
  if (keepObjects) return zip;
  const files = unzipSync(zip);
  const json = JSON.parse(strFromU8(files['document.json']!)) as { entities: unknown[]; constraints: unknown[]; joints?: unknown[]; sheets?: unknown[] };
  json.entities = [];
  json.constraints = [];
  delete json.joints;
  delete json.sheets;
  const out: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(files)) if (!k.startsWith('solids/') && !k.startsWith('meshes/') && k !== 'document.json') out[k] = v;
  out['document.json'] = strToU8(JSON.stringify(json));
  return zipSync(out, { level: 6 });
}

/** Charge un gabarit dans le dessin actif (vierge) : le dessin garde son nom et reste « non modifié ». */
export async function applyTemplate(app: AppHost, name: string): Promise<boolean> {
  const own = readTemplates().find((t) => t.name === name);
  const fileName = app.doc.fileName;
  if (own) {
    await loadProject(app, fromBase64(own.data), fileName);
    app.doc.fileName = fileName;
    return true;
  }
  const b = BUILTIN_TEMPLATES.find((t) => t.name === name);
  if (!b) return false;
  b.build?.(app);
  return true;
}
