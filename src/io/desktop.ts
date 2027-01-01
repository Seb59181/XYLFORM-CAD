/**
 * Pont vers la version bureau (Electron) : exposé par le script de préchargement sous
 * `window.sebcadDesktop`. Absent dans le navigateur.
 */

export interface DesktopFile {
  name: string;
  path: string;
  data: Uint8Array;
}

export interface McpStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  /** Pont MCP à faire lancer par l'assistant IA. */
  bridge: string;
  connection: string;
  outputDir: string;
  portable: boolean;
  /** Bloc « mcpServers » à mettre dans la configuration de l'assistant. */
  config: { mcpServers: Record<string, { command: string; args: string[]; env?: Record<string, string> }> };
}

export interface DesktopApi {
  readonly version: string;
  /** Chemin complet d'un fichier choisi ou déposé. */
  pathForFile(file: File): string;
  readFile(path: string): Promise<Uint8Array>;
  /** Polices installées (nom affiché, fichier) ; absent des versions < 1.10.0. */
  listFonts?(): Promise<{ name: string; file: string }[]>;
  /** Existence, date de modification et taille de fichiers (absent des versions < 1.9.1). */
  fileStats?(paths: string[]): Promise<{ exists: boolean; mtime?: number; size?: number }[]>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  /** Fichiers d'un dossier et de ses sous-dossiers, chemins relatifs avec « / » (absent des versions < 1.30.0). */
  listDir?(dir: string): Promise<string[]>;
  /** Boîte « Enregistrer sous » native ; null si annulée. */
  saveDialog(opts: { name: string; description: string; extensions: string[] }): Promise<string | null>;
  /** Version du logiciel et possibilités de mise à jour (absent des versions < 1.0.0 de Xylform CAD). */
  appInfo?(): Promise<{ version: string; packaged: boolean; portable: boolean; updates: boolean }>;
  /** Recherche une mise à jour sur GitHub ; `manual` : l'utilisateur l'a demandée. */
  checkUpdates?(manual: boolean): Promise<{ ok: boolean; reason?: string; busy?: boolean; downloaded?: string }>;
  /** Messages de la mise à jour (disponible, téléchargée, erreur). */
  onUpdateStatus?(cb: (s: { text: string; kind: 'info' | 'success' | 'error' }) => void): void;
  /** Connexion IA (serveur MCP local) : état, activation, ajout à un fichier de configuration. */
  mcpStatus?(): Promise<McpStatus>;
  mcpEnable?(on: boolean): Promise<McpStatus>;
  mcpInstall?(): Promise<{ ok: boolean; canceled?: boolean; error?: string; file?: string }>;
  /** Appels d'outils MCP relayés par le processus principal ; la réponse est renvoyée par le pont. */
  onMcpRequest?(cb: (req: { id: number; tool: string; args: Record<string, unknown>; outputDir: string }) => Promise<unknown>): void;
  /**
   * Fermeture de la fenêtre : le processus principal attend la réponse de l'interface
   * (enregistrer les dessins modifiés) avant de quitter. Absent des versions < 1.4.
   */
  onCloseRequest?(cb: () => Promise<boolean>): void;
  /** Fichiers ouverts par double-clic dans l'Explorateur (au démarrage ou application déjà lancée). */
  onOpenFile(cb: (file: DesktopFile) => void): void;
  /**
   * Fichiers d'un projet partagé (verrous exclusifs, écriture sûre, nom de session) ; absent des
   * versions < 1.38.0. Opérations : read, write, createExclusive, remove, rename, mkdir, stat, list, identity.
   */
  projectFs?(op: string, ...args: unknown[]): Promise<unknown>;
  /** Choix d'un dossier (projet) ; null si annulé. Absent des versions < 1.38.0. */
  pickFolder?(opts: { title: string }): Promise<string | null>;
}

export const desktop: DesktopApi | null = (globalThis as { sebcadDesktop?: DesktopApi }).sebcadDesktop ?? null;

/** Fichiers reconstruits à partir d'un chemin (ouverture depuis l'Explorateur). */
const knownPaths = new WeakMap<File, string>();

/** Fichier ouvert par l'Explorateur : objet File dont le chemin d'origine est mémorisé. */
export function fileFromDesktop(f: DesktopFile): File {
  const file = new File([f.data as Uint8Array<ArrayBuffer>], f.name);
  knownPaths.set(file, f.path);
  return file;
}

/** Chemin d'un fichier sur le disque (version bureau uniquement). */
export function pathOf(file: File): string | undefined {
  const known = knownPaths.get(file);
  if (known) return known;
  try {
    return desktop?.pathForFile(file) || undefined;
  } catch {
    return undefined;
  }
}
