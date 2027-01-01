/**
 * Accès aux fichiers d'un projet partagé. Version bureau : vrai dossier (disque local, partage
 * réseau, NAS) par le processus principal (`electron/projectFs.cjs`) ; navigateur et tests :
 * dossier en mémoire (projet restauré depuis une sauvegarde `.xprojet`, une personne).
 */
import { desktop } from './desktop';

export interface FsStat {
  exists: boolean;
  dir: boolean;
  mtime: number;
  size: number;
}

export interface FsEntry {
  name: string;
  dir: boolean;
  mtime: number;
}

export interface ProjectFs {
  /** `desktop` : vrai dossier, partageable ; `memory` : copie en mémoire, une seule personne. */
  readonly kind: 'desktop' | 'memory';
  read(path: string): Promise<Uint8Array>;
  /** Écriture sûre : fichier temporaire puis renommage (un lecteur ne voit jamais un fichier à moitié écrit). */
  write(path: string, data: Uint8Array): Promise<void>;
  /** Crée le fichier s'il n'existe pas encore ; false s'il existe (verrou déjà pris). */
  createExclusive(path: string, data: Uint8Array): Promise<boolean>;
  /** Supprime un fichier (absent : rien). */
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  stat(path: string): Promise<FsStat>;
  /** Contenu direct d'un dossier (absent : liste vide). */
  list(dir: string): Promise<FsEntry[]>;
  /** Nom de session et nom du poste. */
  identity(): Promise<{ user: string; host: string }>;
}

/** Joint des morceaux de chemin avec le séparateur du dossier de départ. */
export function joinPath(base: string, ...parts: string[]): string {
  const sep = base.includes('\\') && !base.includes('/') ? '\\' : '/';
  let out = base.replace(/[\\/]+$/, '');
  for (const p of parts) {
    const clean = p.replace(/^[\\/]+|[\\/]+$/g, '').replace(/[\\/]/g, sep);
    if (clean) out = out ? `${out}${sep}${clean}` : clean;
  }
  return out;
}

/** Dernier élément d'un chemin. */
export const pathName = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p;

export async function readText(fs: ProjectFs, path: string): Promise<string | null> {
  try {
    return new TextDecoder().decode(await fs.read(path));
  } catch {
    return null;
  }
}

export const utf8 = (s: string) => new TextEncoder().encode(s);

// --- Dossier en mémoire ----------------------------------------------------------

/** Dossier en mémoire (chemins avec « / ») : navigateur, tests. */
export class MemoryFs implements ProjectFs {
  readonly kind = 'memory' as const;
  readonly files = new Map<string, { data: Uint8Array; mtime: number }>();
  readonly dirs = new Set<string>();
  private clock = 0;
  constructor(private readonly who = { user: 'Moi', host: 'NAVIGATEUR' }) {}

  private key(p: string): string {
    return p.replace(/\\/g, '/').replace(/\/+$/, '');
  }
  private tick(): number {
    this.clock = Math.max(this.clock + 1, Date.now());
    return this.clock;
  }
  private parents(p: string): void {
    const parts = this.key(p).split('/');
    for (let i = 1; i < parts.length; i++) this.dirs.add(parts.slice(0, i).join('/'));
  }
  async read(path: string): Promise<Uint8Array> {
    const f = this.files.get(this.key(path));
    if (!f) throw new Error(`Fichier introuvable : ${path}`);
    return f.data.slice();
  }
  async write(path: string, data: Uint8Array): Promise<void> {
    this.parents(path);
    this.files.set(this.key(path), { data: data.slice(), mtime: this.tick() });
  }
  async createExclusive(path: string, data: Uint8Array): Promise<boolean> {
    if (this.files.has(this.key(path))) return false;
    await this.write(path, data);
    return true;
  }
  async remove(path: string): Promise<void> {
    this.files.delete(this.key(path));
  }
  async rename(from: string, to: string): Promise<void> {
    const f = this.files.get(this.key(from));
    if (!f) throw new Error(`Fichier introuvable : ${from}`);
    this.files.delete(this.key(from));
    this.parents(to);
    this.files.set(this.key(to), { data: f.data, mtime: this.tick() });
  }
  async mkdir(path: string): Promise<void> {
    this.parents(`${this.key(path)}/x`);
  }
  async stat(path: string): Promise<FsStat> {
    const k = this.key(path);
    const f = this.files.get(k);
    if (f) return { exists: true, dir: false, mtime: f.mtime, size: f.data.length };
    return { exists: this.dirs.has(k), dir: this.dirs.has(k), mtime: 0, size: 0 };
  }
  async list(dir: string): Promise<FsEntry[]> {
    const k = this.key(dir);
    const out = new Map<string, FsEntry>();
    const prefix = k ? `${k}/` : '';
    for (const [p, f] of this.files) if (p.startsWith(prefix) && !p.slice(prefix.length).includes('/')) out.set(p.slice(prefix.length), { name: p.slice(prefix.length), dir: false, mtime: f.mtime });
    for (const d of this.dirs) if (d.startsWith(prefix) && d.length > prefix.length && !d.slice(prefix.length).includes('/')) out.set(d.slice(prefix.length), { name: d.slice(prefix.length), dir: true, mtime: 0 });
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  async identity() {
    return this.who;
  }
}

// --- Version bureau ---------------------------------------------------------------

/** Dossier réel par le processus principal ; null dans le navigateur ou une version trop ancienne. */
export function desktopFs(): ProjectFs | null {
  const call = desktop?.projectFs;
  if (!call) return null;
  const run = <T>(op: string, ...args: unknown[]) => call(op, ...args) as Promise<T>;
  return {
    kind: 'desktop',
    read: (p) => run<Uint8Array>('read', p),
    write: (p, d) => run<void>('write', p, d),
    createExclusive: (p, d) => run<boolean>('createExclusive', p, d),
    remove: (p) => run<void>('remove', p),
    rename: (a, b) => run<void>('rename', a, b),
    mkdir: (p) => run<void>('mkdir', p),
    stat: (p) => run<FsStat>('stat', p),
    list: (p) => run<FsEntry[]>('list', p),
    identity: () => run<{ user: string; host: string }>('identity'),
  };
}
