/**
 * Projet partagé : arborescence de dossiers et de plans (un plan = un dessin .xcad du dossier
 * `plans/` du projet). Fonctions pures, sans accès aux fichiers : la session de projet
 * (`app/project/session.ts`) relit `projet.json`, applique une de ces opérations puis le réécrit.
 */

export type ProjectNodeKind = 'folder' | 'plan';

export interface ProjectNode {
  id: string;
  name: string;
  kind: ProjectNodeKind;
  /** Dossier : contenu, dans l'ordre affiché. */
  children?: ProjectNode[];
  /** Plan : fichier relatif au dossier du projet (`plans/elec-1-k3x9.xcad`). */
  file?: string;
  /** Date de création (ms). */
  created?: number;
}

export interface ProjectData {
  format: 'xylform-projet';
  version: 1;
  name: string;
  created: number;
  modified: number;
  /** Dernière personne qui a changé l'arborescence. */
  modifiedBy?: string;
  root: ProjectNode[];
}

/** Nom du fichier qui décrit le projet, à la racine de son dossier. */
export const PROJECT_FILE = 'projet.json';
export const PLANS_DIR = 'plans';
export const LOCKS_DIR = 'verrous';
export const PRESENCE_DIR = 'presence';
export const TRASH_DIR = 'corbeille';
export const BACKUPS_DIR = 'sauvegardes';
/** Extension de la sauvegarde du projet en un seul fichier. */
export const ARCHIVE_EXT = '.xprojet';

/** Modèle d'arborescence d'un nouveau projet : dossiers et plans (vides). */
export interface TemplateFolder {
  name: string;
  plans?: string[];
  folders?: TemplateFolder[];
}

export const DEFAULT_TEMPLATE: TemplateFolder[] = [
  { name: 'Plans Archi', plans: ['fdp 1', 'fdp 2'] },
  { name: 'Plan Elec', plans: ['Elec1', 'Elec2'] },
  { name: 'Plan CVC', plans: ['CVC1', 'CVC2'] },
];

let counter = 0;
/** Identifiant court, unique entre postes (heure + hasard). */
export function newNodeId(): string {
  counter = (counter + 1) % 1296;
  return `${Date.now().toString(36)}${counter.toString(36).padStart(2, '0')}${Math.random().toString(36).slice(2, 6)}`;
}

/** Nom de fichier lisible et sûr sous Windows (sans accents ni caractères interdits). */
export function fileSlug(name: string): string {
  const s = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 40);
  return s || 'plan';
}

/** Fichier d'un nouveau plan : nom lisible + identifiant (deux plans de même nom restent distincts). */
export const planFileFor = (name: string, id: string) => `${PLANS_DIR}/${fileSlug(name)}-${id.slice(-6)}.xcad`;

/** Nom refusé (vide, trop long ou caractères interdits dans un nom de fichier Windows). */
export function nameProblem(name: string): string | null {
  const n = name.trim();
  if (!n) return 'Le nom est vide.';
  if (n.length > 80) return 'Le nom est trop long (80 caractères au plus).';
  if (/[\\/:*?"<>|]/.test(n)) return 'Le nom ne peut pas contenir \\ / : * ? " < > |';
  return null;
}

export function emptyProject(name: string, now = Date.now()): ProjectData {
  return { format: 'xylform-projet', version: 1, name: name.trim(), created: now, modified: now, root: [] };
}

/** Projet neuf construit depuis un modèle (les plans sont à créer sur le disque). */
export function projectFromTemplate(name: string, template: TemplateFolder[] = DEFAULT_TEMPLATE, now = Date.now()): ProjectData {
  const p = emptyProject(name, now);
  const build = (t: TemplateFolder): ProjectNode => {
    const id = newNodeId();
    const children: ProjectNode[] = [...(t.folders ?? []).map(build)];
    for (const planName of t.plans ?? []) {
      const pid = newNodeId();
      children.push({ id: pid, name: planName, kind: 'plan', file: planFileFor(planName, pid), created: now });
    }
    return { id, name: t.name, kind: 'folder', children, created: now };
  };
  p.root = template.map(build);
  return p;
}

/** Modèle (dossiers et noms de plans) tiré d'un projet existant. */
export function templateOf(p: ProjectData): TemplateFolder[] {
  const conv = (nodes: ProjectNode[]): TemplateFolder[] =>
    nodes
      .filter((n) => n.kind === 'folder')
      .map((f) => {
        const plans = (f.children ?? []).filter((c) => c.kind === 'plan').map((c) => c.name);
        const folders = conv(f.children ?? []);
        return { name: f.name, ...(plans.length ? { plans } : {}), ...(folders.length ? { folders } : {}) };
      });
  return conv(p.root);
}

/** Vérifie et répare un projet relu (fichier écrit à la main ou par une ancienne version). */
export function parseProject(text: string): ProjectData {
  const raw = JSON.parse(text) as Partial<ProjectData>;
  if (raw.format !== 'xylform-projet') throw new Error('Ce fichier n’est pas un projet Xylform CAD.');
  const seen = new Set<string>();
  const clean = (nodes: unknown): ProjectNode[] =>
    (Array.isArray(nodes) ? nodes : []).flatMap((n: Partial<ProjectNode>): ProjectNode[] => {
      if (!n || typeof n.id !== 'string' || seen.has(n.id) || (n.kind !== 'folder' && n.kind !== 'plan')) return [];
      seen.add(n.id);
      const name = typeof n.name === 'string' && n.name.trim() ? n.name : 'Sans nom';
      if (n.kind === 'plan') return typeof n.file === 'string' ? [{ id: n.id, name, kind: 'plan' as const, file: n.file, ...(n.created ? { created: n.created } : {}) }] : [];
      return [{ id: n.id, name, kind: 'folder' as const, children: clean(n.children), ...(n.created ? { created: n.created } : {}) }];
    });
  return {
    format: 'xylform-projet',
    version: 1,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : 'Projet',
    created: Number(raw.created) || Date.now(),
    modified: Number(raw.modified) || Date.now(),
    ...(typeof raw.modifiedBy === 'string' ? { modifiedBy: raw.modifiedBy } : {}),
    root: clean(raw.root),
  };
}

export const serializeProject = (p: ProjectData) => JSON.stringify(p, null, 1);

// --- Parcours ------------------------------------------------------------------

export interface Located {
  node: ProjectNode;
  /** Dossier parent (null : racine du projet). */
  parent: ProjectNode | null;
  /** Liste qui contient le nœud et sa position. */
  siblings: ProjectNode[];
  index: number;
  /** Noms des dossiers parents, de la racine au parent. */
  path: string[];
}

export function locate(p: ProjectData, id: string): Located | null {
  const walk = (list: ProjectNode[], parent: ProjectNode | null, path: string[]): Located | null => {
    for (let i = 0; i < list.length; i++) {
      const node = list[i]!;
      if (node.id === id) return { node, parent, siblings: list, index: i, path };
      if (node.children) {
        const r = walk(node.children, node, [...path, node.name]);
        if (r) return r;
      }
    }
    return null;
  };
  return walk(p.root, null, []);
}

/** Tous les nœuds, en profondeur d'abord, avec leur chemin. */
export function* walkNodes(nodes: ProjectNode[], path: string[] = []): Generator<{ node: ProjectNode; path: string[] }> {
  for (const node of nodes) {
    yield { node, path };
    if (node.children) yield* walkNodes(node.children, [...path, node.name]);
  }
}

export const allPlans = (p: ProjectData) => [...walkNodes(p.root)].filter((x) => x.node.kind === 'plan');

/** Chemin lisible « Plan Elec / Elec1 ». */
export const nodeLabel = (p: ProjectData, id: string) => {
  const l = locate(p, id);
  return l ? [...l.path, l.node.name].join(' / ') : '';
};

/**
 * Nœud désigné par son chemin (« Plan Elec/Elec1 », séparateurs / ou ›, casse et accents
 * ignorés) ou par son identifiant.
 */
export function findByPath(p: ProjectData, text: string): ProjectNode | null {
  const byId = locate(p, text.trim());
  if (byId) return byId.node;
  const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const parts = text.split(/[/›>\\]/).map(norm).filter(Boolean);
  if (!parts.length) return null;
  let list = p.root;
  let found: ProjectNode | null = null;
  for (const part of parts) {
    found = list.find((n) => norm(n.name) === part) ?? null;
    if (!found) break;
    list = found.children ?? [];
  }
  if (found) return found;
  // nom seul : le premier nœud qui porte ce nom
  if (parts.length === 1) return [...walkNodes(p.root)].find((x) => norm(x.node.name) === parts[0])?.node ?? null;
  return null;
}

// --- Modifications (chacune travaille sur une copie) ------------------------------

const clone = (p: ProjectData): ProjectData => JSON.parse(JSON.stringify(p)) as ProjectData;

function targetList(p: ProjectData, parentId: string | null): ProjectNode[] {
  if (!parentId) return p.root;
  const l = locate(p, parentId);
  if (!l) throw new Error('Dossier introuvable (supprimé par quelqu’un d’autre ?).');
  if (l.node.kind !== 'folder') throw new Error('Un plan ne peut pas contenir d’autres éléments.');
  return (l.node.children ??= []);
}

/** Nom libre dans une liste : « Nouveau dossier », « Nouveau dossier (2) »… */
export function uniqueName(list: ProjectNode[], base: string, exceptId?: string): string {
  const used = new Set(list.filter((n) => n.id !== exceptId).map((n) => n.name.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!used.has(`${base} (${i})`.toLowerCase())) return `${base} (${i})`;
}

export function addFolder(p: ProjectData, parentId: string | null, name: string, now = Date.now()): { project: ProjectData; node: ProjectNode } {
  const bad = nameProblem(name);
  if (bad) throw new Error(bad);
  const out = clone(p);
  const list = targetList(out, parentId);
  const node: ProjectNode = { id: newNodeId(), name: uniqueName(list, name.trim()), kind: 'folder', children: [], created: now };
  list.push(node);
  return { project: out, node };
}

export function addPlan(p: ProjectData, parentId: string | null, name: string, now = Date.now(), id = newNodeId()): { project: ProjectData; node: ProjectNode } {
  const bad = nameProblem(name);
  if (bad) throw new Error(bad);
  const out = clone(p);
  const list = targetList(out, parentId);
  const n = uniqueName(list, name.trim());
  const node: ProjectNode = { id, name: n, kind: 'plan', file: planFileFor(n, id), created: now };
  list.push(node);
  return { project: out, node };
}

/** Renomme (le fichier du plan ne change pas : les liens des fonds de plan restent bons). */
export function renameNode(p: ProjectData, id: string, name: string): ProjectData {
  const bad = nameProblem(name);
  if (bad) throw new Error(bad);
  const out = clone(p);
  const l = locate(out, id);
  if (!l) throw new Error('Élément introuvable (supprimé par quelqu’un d’autre ?).');
  l.node.name = uniqueName(l.siblings, name.trim(), id);
  return out;
}

/** Déplace un nœud dans un dossier (null : racine), à la position `index` (fin par défaut). */
export function moveNode(p: ProjectData, id: string, parentId: string | null, index?: number): ProjectData {
  const out = clone(p);
  const l = locate(out, id);
  if (!l) throw new Error('Élément introuvable (supprimé par quelqu’un d’autre ?).');
  if (parentId) {
    if (parentId === id) throw new Error('Un dossier ne peut pas être rangé dans lui-même.');
    const inside = l.node.children ? [...walkNodes(l.node.children)].some((x) => x.node.id === parentId) : false;
    if (inside) throw new Error('Un dossier ne peut pas être rangé dans un de ses sous-dossiers.');
  }
  const dest = targetList(out, parentId);
  l.siblings.splice(l.index, 1);
  let at = index ?? dest.length;
  // même liste : la position tient compte de l'élément retiré
  if (dest === l.siblings && index !== undefined && l.index < index) at--;
  at = Math.max(0, Math.min(dest.length, at));
  l.node.name = uniqueName(dest, l.node.name, id);
  dest.splice(at, 0, l.node);
  return out;
}

/** Retire un nœud ; renvoie aussi les plans qu'il contenait (à mettre à la corbeille). */
export function removeNode(p: ProjectData, id: string): { project: ProjectData; removed: ProjectNode; plans: ProjectNode[] } {
  const out = clone(p);
  const l = locate(out, id);
  if (!l) throw new Error('Élément introuvable (déjà supprimé ?).');
  l.siblings.splice(l.index, 1);
  const plans = [...walkNodes([l.node])].map((x) => x.node).filter((n) => n.kind === 'plan');
  return { project: out, removed: l.node, plans };
}

/** Plans d'un nœud (lui-même si c'est un plan). */
export function plansUnder(p: ProjectData, id: string): ProjectNode[] {
  const l = locate(p, id);
  if (!l) return [];
  return [...walkNodes([l.node])].map((x) => x.node).filter((n) => n.kind === 'plan');
}

/** Arborescence en texte (assistant IA, journal). */
export function treeText(p: ProjectData, mark: (n: ProjectNode) => string = () => ''): string {
  const lines = [p.name];
  const walk = (list: ProjectNode[], depth: number) => {
    for (const n of list) {
      lines.push(`${'  '.repeat(depth)}${n.kind === 'folder' ? '▸' : '-'} ${n.name}${mark(n)}`);
      if (n.children) walk(n.children, depth + 1);
    }
  };
  walk(p.root, 1);
  return lines.join('\n');
}
