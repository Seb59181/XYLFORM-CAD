/**
 * Session de projet partagé : un dossier (local, partage réseau ou NAS) qui contient
 *
 *   projet.json      arborescence (dossiers, plans), relue toutes les 5 s par chaque poste
 *   plans/*.xcad     un dessin par plan (créé au premier enregistrement)
 *   verrous/*.lock   un verrou par plan ouvert en modification (+ _arbre : écriture de projet.json)
 *   presence/*.json  personnes qui ont le projet ouvert
 *   corbeille/       plans supprimés, récupérables
 *   sauvegardes/     sauvegardes automatiques en un fichier (.xprojet)
 *
 * Plusieurs personnes ouvrent le projet en même temps ; chacune ne peut écrire que les plans
 * dont elle tient le verrou. Aucun serveur : seulement des fichiers.
 */
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import {
  ARCHIVE_EXT,
  BACKUPS_DIR,
  LOCKS_DIR,
  PLANS_DIR,
  PRESENCE_DIR,
  PROJECT_FILE,
  TRASH_DIR,
  allPlans,
  locate,
  nodeLabel,
  parseProject,
  plansUnder,
  projectFromTemplate,
  removeNode,
  serializeProject,
  type ProjectData,
  type ProjectNode,
  type TemplateFolder,
} from '../../core/project/model';
import { CHECKOUT_LOCK, STALE_MS, TREE_LOCK, TREE_LOCK_STALE_MS, isStale, lockFile, parseLock, parsePresence, type LockInfo, type Presence } from '../../core/project/locks';
import { joinPath, readText, utf8, type ProjectFs } from '../../io/projectFs';

export interface Identity {
  user: string;
  host: string;
  session: string;
}

export interface SessionOptions {
  /** Nom affiché sur les verrous (vide : nom de session Windows). */
  userName?: string;
  /** Horloge (tests). */
  now?: () => number;
  app?: string;
}

/** Résultat d'une demande de verrou. */
export type LockResult = { ok: true } | { ok: false; holder: LockInfo; stale: boolean };

/** Le verrou d'un plan a été perdu (forcé par un autre poste après une longue coupure). */
export class LockLostError extends Error {
  constructor(readonly holder: LockInfo | null) {
    super(holder ? `Le plan a été repris par ${holder.user}${holder.host ? ` (${holder.host})` : ''} pendant votre absence.` : 'Le verrou du plan a disparu.');
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const newSession = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Date et heure lisibles dans un nom de fichier : « 2027-01-01 08h30 ». */
export function stamp(t: number): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}h${p(d.getMinutes())}`;
}

/** Contenu d'une sauvegarde `.xprojet` (archive ZIP). */
interface ArchiveManifest {
  format: 'xylform-projet-sauvegarde';
  version: 1;
  name: string;
  date: number;
  by: string;
  plans: number;
}

export class ProjectSession {
  data: ProjectData;
  /** Verrous relus (plan → verrou), les miens compris. */
  readonly locks = new Map<string, LockInfo>();
  /** Plans dont je tiens le verrou. */
  readonly mine = new Set<string>();
  /** Autres personnes qui ont le projet ouvert. */
  presence: Presence[] = [];
  /** Date de modification des fichiers de plan (relue à chaque tour). */
  readonly planMtimes = new Map<string, number>();
  private dataMtime = 0;
  private closed = false;
  private readonly now: () => number;
  private readonly appName: string;

  private constructor(
    readonly fs: ProjectFs,
    readonly dir: string,
    readonly me: Identity,
    data: ProjectData,
    opts: SessionOptions,
  ) {
    this.data = data;
    this.now = opts.now ?? Date.now;
    this.appName = opts.app ?? 'Xylform CAD';
  }

  get name(): string {
    return this.data.name;
  }

  /** Le projet n'est pas partageable (dossier en mémoire : navigateur). */
  get local(): boolean {
    return this.fs.kind === 'memory';
  }

  private static async identity(fs: ProjectFs, opts: SessionOptions): Promise<Identity> {
    const id = await fs.identity().catch(() => ({ user: 'Utilisateur', host: '' }));
    return { user: opts.userName?.trim() || id.user, host: id.host, session: newSession() };
  }

  /** Nouveau projet : dossier `parent/nom` (créé) avec son arborescence de départ. */
  static async create(fs: ProjectFs, parent: string, name: string, opts: SessionOptions & { template?: TemplateFolder[] } = {}): Promise<ProjectSession> {
    const dir = joinPath(parent, name.trim());
    if ((await fs.stat(joinPath(dir, PROJECT_FILE))).exists) throw new Error(`Un projet existe déjà dans « ${dir} ».`);
    const me = await ProjectSession.identity(fs, opts);
    const data = projectFromTemplate(name, opts.template, (opts.now ?? Date.now)());
    data.modifiedBy = me.user;
    for (const d of [PLANS_DIR, LOCKS_DIR, PRESENCE_DIR]) await fs.mkdir(joinPath(dir, d));
    await fs.write(joinPath(dir, PROJECT_FILE), utf8(serializeProject(data)));
    const s = new ProjectSession(fs, dir, me, data, opts);
    await s.start();
    return s;
  }

  /** Ouvre le projet du dossier `dir` (qui contient projet.json). */
  static async open(fs: ProjectFs, dir: string, opts: SessionOptions = {}): Promise<ProjectSession> {
    const text = await readText(fs, joinPath(dir, PROJECT_FILE));
    if (text === null) throw new Error(`Aucun projet Xylform CAD dans « ${dir} » (fichier ${PROJECT_FILE} absent).`);
    const me = await ProjectSession.identity(fs, opts);
    const s = new ProjectSession(fs, dir, me, parseProject(text), opts);
    s.dataMtime = (await fs.stat(joinPath(dir, PROJECT_FILE))).mtime;
    await s.start();
    return s;
  }

  private async start(): Promise<void> {
    await this.writePresence();
    await this.refresh();
  }

  path(...parts: string[]): string {
    return joinPath(this.dir, ...parts);
  }

  planNode(id: string): ProjectNode | null {
    const l = locate(this.data, id);
    return l && l.node.kind === 'plan' ? l.node : null;
  }

  planPath(id: string): string {
    const n = this.planNode(id);
    if (!n?.file) throw new Error('Plan introuvable dans le projet.');
    return this.path(n.file);
  }

  label(id: string): string {
    return nodeLabel(this.data, id);
  }

  // --- Relecture -----------------------------------------------------------------

  /** Relit l'arborescence, les verrous, les présences et les dates des plans ; true si quelque chose a changé. */
  async refresh(): Promise<boolean> {
    if (this.closed) return false;
    let changed = false;
    const st = await this.fs.stat(this.path(PROJECT_FILE));
    if (st.exists && st.mtime !== this.dataMtime) {
      const text = await readText(this.fs, this.path(PROJECT_FILE));
      if (text !== null) {
        try {
          const next = parseProject(text);
          if (serializeProject(next) !== serializeProject(this.data)) changed = true;
          this.data = next;
          this.dataMtime = st.mtime;
        } catch {
          /* fichier en cours d'écriture par un autre poste : relu au prochain tour */
        }
      }
    }
    const before = JSON.stringify([...this.locks.entries()]);
    this.locks.clear();
    for (const e of await this.fs.list(this.path(LOCKS_DIR))) {
      if (e.dir || !e.name.endsWith('.lock')) continue;
      const l = parseLock((await readText(this.fs, this.path(LOCKS_DIR, e.name))) ?? '');
      if (l) this.locks.set(l.plan, l);
    }
    // un verrou à moi qui a disparu (forcé par un autre poste) n'est plus à moi
    for (const id of [...this.mine]) {
      const l = this.locks.get(id);
      if (!l || l.session !== this.me.session) this.mine.delete(id);
    }
    if (JSON.stringify([...this.locks.entries()]) !== before) changed = true;
    const pres: Presence[] = [];
    const now = this.now();
    for (const e of await this.fs.list(this.path(PRESENCE_DIR))) {
      if (e.dir || !e.name.endsWith('.json')) continue;
      const p = parsePresence((await readText(this.fs, this.path(PRESENCE_DIR, e.name))) ?? '');
      if (p && p.session !== this.me.session && now - p.beat <= STALE_MS) pres.push(p);
    }
    pres.sort((a, b) => a.user.localeCompare(b.user));
    if (JSON.stringify(pres.map((p) => p.session)) !== JSON.stringify(this.presence.map((p) => p.session))) changed = true;
    this.presence = pres;
    const files = new Map((await this.fs.list(this.path(PLANS_DIR))).map((e) => [e.name, e.mtime]));
    for (const { node } of allPlans(this.data)) {
      const m = files.get(node.file!.split('/').pop()!) ?? 0;
      if (this.planMtimes.get(node.id) !== m) {
        if (this.planMtimes.has(node.id)) changed = true;
        this.planMtimes.set(node.id, m);
      }
    }
    return changed;
  }

  /** Signe de vie : présence et verrous tenus (à appeler chaque minute). */
  async heartbeat(): Promise<void> {
    if (this.closed) return;
    await this.writePresence();
    const now = this.now();
    for (const id of [...this.mine]) {
      const p = this.path(LOCKS_DIR, lockFile(id));
      const cur = parseLock((await readText(this.fs, p)) ?? '');
      // verrou repris par un autre poste : on ne l'écrase pas
      if (!cur || cur.session !== this.me.session) {
        this.mine.delete(id);
        continue;
      }
      const next = { ...cur, beat: now };
      await this.fs.write(p, utf8(JSON.stringify(next)));
      this.locks.set(id, next);
    }
  }

  private async writePresence(): Promise<void> {
    const now = this.now();
    const p: Presence = { user: this.me.user, host: this.me.host, session: this.me.session, since: this.openedAt ??= now, beat: now };
    await this.fs.write(this.path(PRESENCE_DIR, `${this.me.session}.json`), utf8(JSON.stringify(p))).catch(() => undefined);
  }
  private openedAt: number | undefined;

  // --- Verrous des plans ---------------------------------------------------------------

  /** Verrou d'un autre poste sur ce plan (ou projet sorti par quelqu'un d'autre). */
  lockedByOther(id: string): LockInfo | null {
    const co = this.locks.get(CHECKOUT_LOCK);
    if (co && co.session !== this.me.session && co.user !== this.me.user) return co;
    const l = this.locks.get(id);
    return l && l.session !== this.me.session ? l : null;
  }

  /** Projet sorti du bureau (par n'importe qui, moi compris). */
  get checkout(): LockInfo | null {
    return this.locks.get(CHECKOUT_LOCK) ?? null;
  }

  private lockRecord(id: string, extra: Partial<LockInfo> = {}): LockInfo {
    const now = this.now();
    return { user: this.me.user, host: this.me.host, session: this.me.session, since: now, beat: now, plan: id, label: this.label(id) || undefined, app: this.appName, ...extra };
  }

  /** Prend le verrou d'un plan (création exclusive : deux postes ne peuvent pas l'obtenir ensemble). */
  async lockPlan(id: string): Promise<LockResult> {
    if (!this.planNode(id)) throw new Error('Plan introuvable dans le projet.');
    const co = this.lockedByOther(CHECKOUT_LOCK) ?? (await this.readLock(CHECKOUT_LOCK));
    if (co && co.session !== this.me.session && co.user !== this.me.user) return { ok: false, holder: co, stale: false };
    if (this.mine.has(id)) return { ok: true };
    const p = this.path(LOCKS_DIR, lockFile(id));
    const rec = this.lockRecord(id);
    if (await this.fs.createExclusive(p, utf8(JSON.stringify(rec)))) {
      this.mine.add(id);
      this.locks.set(id, rec);
      return { ok: true };
    }
    const holder = parseLock((await readText(this.fs, p)) ?? '');
    if (!holder) {
      // fichier illisible (écriture interrompue) : considéré comme orphelin
      return { ok: false, holder: { ...rec, user: 'inconnu', host: '', session: '?', beat: 0 }, stale: true };
    }
    if (holder.session === this.me.session) {
      this.mine.add(id);
      return { ok: true };
    }
    this.locks.set(id, holder);
    return { ok: false, holder, stale: isStale(holder, this.now()) };
  }

  private async readLock(id: string): Promise<LockInfo | null> {
    return parseLock((await readText(this.fs, this.path(LOCKS_DIR, lockFile(id)))) ?? '');
  }

  /** Force un verrou orphelin (après confirmation) puis le prend. */
  async forceLock(id: string): Promise<LockResult> {
    const p = this.path(LOCKS_DIR, lockFile(id));
    const cur = await this.readLock(id);
    if (cur && cur.session !== this.me.session && !isStale(cur, this.now())) return { ok: false, holder: cur, stale: false };
    await this.fs.remove(p);
    return this.lockPlan(id);
  }

  /** Rend le verrou d'un plan (fermeture de l'onglet). */
  async unlockPlan(id: string): Promise<void> {
    if (!this.mine.has(id)) return;
    this.mine.delete(id);
    const cur = await this.readLock(id);
    if (cur && cur.session === this.me.session) await this.fs.remove(this.path(LOCKS_DIR, lockFile(id)));
    this.locks.delete(id);
  }

  /** Verrou encore à moi (relu sur le disque). */
  async stillMine(id: string): Promise<{ ok: boolean; holder: LockInfo | null }> {
    const cur = await this.readLock(id);
    return { ok: !!cur && cur.session === this.me.session, holder: cur };
  }

  // --- Plans ------------------------------------------------------------------------

  /** Contenu du plan ; null s'il n'a jamais été enregistré (plan neuf). */
  async readPlan(id: string): Promise<Uint8Array | null> {
    const p = this.planPath(id);
    if (!(await this.fs.stat(p)).exists) return null;
    return this.fs.read(p);
  }

  async planMtime(id: string): Promise<number> {
    return (await this.fs.stat(this.planPath(id))).mtime;
  }

  /** Enregistre un plan : seulement si je tiens toujours son verrou (sinon LockLostError). */
  async savePlan(id: string, bytes: Uint8Array): Promise<number> {
    const still = await this.stillMine(id);
    if (!still.ok) {
      this.mine.delete(id);
      throw new LockLostError(still.holder);
    }
    const p = this.planPath(id);
    await this.fs.write(p, bytes);
    const m = (await this.fs.stat(p)).mtime;
    this.planMtimes.set(id, m);
    return m;
  }

  // --- Arborescence -------------------------------------------------------------------

  /**
   * Modifie l'arborescence sans écraser celle des autres : verrou court, relecture de
   * projet.json, modification, écriture.
   */
  async mutate<T>(fn: (p: ProjectData) => { project: ProjectData; result?: T } | ProjectData): Promise<T | undefined> {
    const lock = this.path(LOCKS_DIR, lockFile(TREE_LOCK));
    const rec = this.lockRecord(TREE_LOCK);
    let got = false;
    for (let i = 0; i < 40 && !got; i++) {
      got = await this.fs.createExclusive(lock, utf8(JSON.stringify(rec)));
      if (got) break;
      const cur = await this.readLock(TREE_LOCK);
      if (!cur || this.now() - cur.beat > TREE_LOCK_STALE_MS) await this.fs.remove(lock);
      else await sleep(50 + Math.random() * 50);
    }
    if (!got) throw new Error('L’arborescence du projet est en cours de modification sur un autre poste : réessayez.');
    try {
      const text = await readText(this.fs, this.path(PROJECT_FILE));
      const fresh = text !== null ? parseProject(text) : this.data;
      const r = fn(fresh);
      const out = 'format' in r ? { project: r as ProjectData, result: undefined } : (r as { project: ProjectData; result?: T });
      out.project.modified = this.now();
      out.project.modifiedBy = this.me.user;
      await this.fs.write(this.path(PROJECT_FILE), utf8(serializeProject(out.project)));
      this.data = out.project;
      this.dataMtime = (await this.fs.stat(this.path(PROJECT_FILE))).mtime;
      return out.result;
    } finally {
      await this.fs.remove(lock);
    }
  }

  /** Plans du nœud tenus par quelqu'un d'autre (suppression, renommage refusés). */
  lockedUnder(id: string): { node: ProjectNode; holder: LockInfo }[] {
    return plansUnder(this.data, id).flatMap((n) => {
      const h = this.lockedByOther(n.id);
      return h ? [{ node: n, holder: h }] : [];
    });
  }

  /** Supprime un dossier ou un plan : les fichiers vont dans la corbeille du projet. */
  async removeToTrash(id: string): Promise<number> {
    await this.refresh();
    const busy = this.lockedUnder(id);
    if (busy.length) throw new Error(`« ${busy[0]!.node.name} » est ouvert par ${busy[0]!.holder.user} : suppression impossible.`);
    const plans = await this.mutate((p) => {
      const r = removeNode(p, id);
      return { project: r.project, result: r.plans };
    });
    const when = stamp(this.now()).replace(' ', '_');
    let moved = 0;
    for (const n of plans ?? []) {
      const src = this.path(n.file!);
      if (!(await this.fs.stat(src)).exists) continue;
      await this.fs.rename(src, this.path(TRASH_DIR, `${when}_${n.name.replace(/[\\/:*?"<>|]/g, '_')}_${n.file!.split('/').pop()}`));
      moved++;
    }
    return moved;
  }

  /** Nouveau plan avec un contenu donné (import d'un fichier, duplication). */
  async writeNewPlan(id: string, bytes: Uint8Array): Promise<void> {
    await this.fs.write(this.planPath(id), bytes);
  }

  // --- Sauvegarde en un fichier ----------------------------------------------------------

  /** Tout le projet dans une archive `.xprojet` (arborescence + plans enregistrés). */
  async archive(): Promise<{ bytes: Uint8Array; plans: number; missing: string[] }> {
    await this.refresh();
    const files: Zippable = {};
    const missing: string[] = [];
    let plans = 0;
    for (const { node } of allPlans(this.data)) {
      const p = this.path(node.file!);
      if (!(await this.fs.stat(p)).exists) {
        missing.push(node.name);
        continue;
      }
      files[node.file!] = [await this.fs.read(p), { level: 0 }]; // .xcad déjà compressé
      plans++;
    }
    const manifest: ArchiveManifest = { format: 'xylform-projet-sauvegarde', version: 1, name: this.data.name, date: this.now(), by: this.me.user, plans };
    files[PROJECT_FILE] = strToU8(serializeProject(this.data));
    files['sauvegarde.json'] = strToU8(JSON.stringify(manifest, null, 1));
    return { bytes: zipSync(files, { level: 6 }), plans, missing };
  }

  /** Nom conseillé pour une sauvegarde : « Maison Dupont 2027-01-01 08h30.xprojet ». */
  archiveName(): string {
    return `${this.data.name.replace(/[\\/:*?"<>|]/g, '_')} ${stamp(this.now())}${ARCHIVE_EXT}`;
  }

  /**
   * Sauvegarde automatique du jour dans `sauvegardes/` (la première ouverture de la journée),
   * en gardant les `keep` plus récentes. Renvoie le chemin écrit, ou null si déjà faite.
   */
  async autoBackup(keep = 10): Promise<string | null> {
    const list = (await this.fs.list(this.path(BACKUPS_DIR))).filter((e) => !e.dir && e.name.endsWith(ARCHIVE_EXT));
    const today = stamp(this.now()).slice(0, 10);
    if (list.some((e) => e.name.includes(today))) return null;
    const { bytes } = await this.archive();
    const target = this.path(BACKUPS_DIR, this.archiveName());
    await this.fs.write(target, bytes);
    const all = (await this.fs.list(this.path(BACKUPS_DIR))).filter((e) => !e.dir && e.name.endsWith(ARCHIVE_EXT)).sort((a, b) => b.name.localeCompare(a.name));
    for (const old of all.slice(Math.max(1, keep))) await this.fs.remove(this.path(BACKUPS_DIR, old.name));
    return target;
  }

  // --- Sortir / rentrer le projet ------------------------------------------------------------

  /**
   * Sortir le projet (travail hors du bureau) : verrou « projet sorti » visible par tous, plans en
   * lecture seule pour les autres, et sauvegarde complète à emporter.
   */
  async checkOut(): Promise<{ bytes: Uint8Array } | { holder: LockInfo }> {
    await this.refresh();
    const others = allPlans(this.data).map((x) => this.lockedByOther(x.node.id)).filter((l): l is LockInfo => !!l && !l.checkout);
    if (others.length) return { holder: others[0]! };
    const rec = this.lockRecord(CHECKOUT_LOCK, { checkout: true, label: this.data.name });
    const p = this.path(LOCKS_DIR, lockFile(CHECKOUT_LOCK));
    if (!(await this.fs.createExclusive(p, utf8(JSON.stringify(rec))))) {
      const h = await this.readLock(CHECKOUT_LOCK);
      if (h && h.user !== this.me.user) return { holder: h };
      await this.fs.write(p, utf8(JSON.stringify(rec)));
    }
    this.locks.set(CHECKOUT_LOCK, rec);
    const { bytes } = await this.archive();
    return { bytes };
  }

  /**
   * Rentrer le projet : les plans de la sauvegarde rapportée remplacent ceux du bureau (les
   * anciens vont dans la corbeille), l'arborescence aussi, puis le verrou est levé.
   */
  async checkIn(bytes: Uint8Array): Promise<number> {
    const co = await this.readLock(CHECKOUT_LOCK);
    if (!co) throw new Error('Le projet n’est pas sorti.');
    if (co.user !== this.me.user) throw new Error(`Le projet a été sorti par ${co.user} : lui seul peut le rentrer.`);
    const { data, files } = readArchive(bytes);
    const when = stamp(this.now()).replace(' ', '_');
    let n = 0;
    for (const { node } of allPlans(data)) {
      const content = files[node.file!];
      if (!content) continue;
      const dest = this.path(node.file!);
      if ((await this.fs.stat(dest)).exists) await this.fs.rename(dest, this.path(TRASH_DIR, `${when}_avant-retour_${node.file!.split('/').pop()}`));
      await this.fs.write(dest, content);
      n++;
    }
    await this.mutate(() => data);
    await this.fs.remove(this.path(LOCKS_DIR, lockFile(CHECKOUT_LOCK)));
    this.locks.delete(CHECKOUT_LOCK);
    await this.refresh();
    return n;
  }

  /** Ferme le projet : verrous rendus, présence retirée. */
  async close(): Promise<void> {
    if (this.closed) return;
    for (const id of [...this.mine]) await this.unlockPlan(id).catch(() => undefined);
    await this.fs.remove(this.path(PRESENCE_DIR, `${this.me.session}.json`)).catch(() => undefined);
    this.closed = true;
  }
}

/** Lit une sauvegarde `.xprojet` : arborescence et fichiers des plans. */
export function readArchive(bytes: Uint8Array): { data: ProjectData; files: Record<string, Uint8Array>; date?: number } {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('Ce fichier n’est pas une sauvegarde de projet Xylform CAD.');
  }
  const raw = files[PROJECT_FILE];
  if (!raw) throw new Error('Sauvegarde de projet invalide (projet.json absent).');
  const data = parseProject(strFromU8(raw));
  let date: number | undefined;
  try {
    date = (JSON.parse(strFromU8(files['sauvegarde.json'] ?? strToU8('{}'))) as Partial<ArchiveManifest>).date;
  } catch {
    /* sans date */
  }
  return { data, files, date };
}

/** Restaure une sauvegarde dans un nouveau dossier `parent/nom` ; renvoie ce dossier. */
export async function restoreArchive(fs: ProjectFs, parent: string, bytes: Uint8Array, name?: string): Promise<string> {
  const { data, files } = readArchive(bytes);
  if (name?.trim()) data.name = name.trim();
  const dir = joinPath(parent, data.name);
  if ((await fs.stat(joinPath(dir, PROJECT_FILE))).exists) throw new Error(`Un projet existe déjà dans « ${dir} » : choisissez un autre nom ou un autre dossier.`);
  for (const d of [PLANS_DIR, LOCKS_DIR, PRESENCE_DIR]) await fs.mkdir(joinPath(dir, d));
  for (const { node } of allPlans(data)) {
    const content = files[node.file!];
    if (content) await fs.write(joinPath(dir, node.file!), content);
  }
  await fs.write(joinPath(dir, PROJECT_FILE), utf8(serializeProject(data)));
  return dir;
}
