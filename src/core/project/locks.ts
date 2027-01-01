/**
 * Verrous d'un projet partagé : un petit fichier JSON par plan ouvert en modification
 * (`verrous/<plan>.lock`), créé de façon exclusive. Son propriétaire le rafraîchit chaque minute ;
 * sans nouvelles depuis `STALE_MS`, il est « orphelin » (poste planté, réseau coupé) et peut être
 * forcé après confirmation.
 */

export interface LockInfo {
  /** Nom affiché (nom de session Windows, ou celui des Options). */
  user: string;
  /** Nom du poste. */
  host: string;
  /** Instance de Xylform CAD qui tient le verrou (deux fenêtres du même poste restent distinctes). */
  session: string;
  /** Prise du verrou et dernier signe de vie (ms). */
  since: number;
  beat: number;
  /** Plan verrouillé (ou `projet` : projet sorti du bureau). */
  plan: string;
  /** Nom lisible du plan au moment du verrou. */
  label?: string;
  /** Projet sorti : rentré par la même personne avec PROJETRENTRER. */
  checkout?: boolean;
  app?: string;
}

/** Signe de vie du propriétaire d'un verrou. */
export const BEAT_MS = 60_000;
/** Verrou considéré comme orphelin sans signe de vie depuis ce délai. */
export const STALE_MS = 5 * 60_000;
/** Relecture des verrous et de l'arborescence par les autres postes. */
export const POLL_MS = 5_000;
/** Verrou court de l'arborescence (écriture de projet.json). */
export const TREE_LOCK = '_arbre';
export const TREE_LOCK_STALE_MS = 15_000;
/** Projet sorti du bureau (PROJETSORTIR). */
export const CHECKOUT_LOCK = '_projet';

export const lockFile = (plan: string) => `${plan}.lock`;

export function isStale(l: LockInfo, now = Date.now(), staleMs = STALE_MS): boolean {
  return now - (Number(l.beat) || 0) > staleMs;
}

export function parseLock(text: string): LockInfo | null {
  try {
    const l = JSON.parse(text) as Partial<LockInfo>;
    if (typeof l.user !== 'string' || typeof l.session !== 'string' || typeof l.plan !== 'string') return null;
    return {
      user: l.user,
      host: typeof l.host === 'string' ? l.host : '',
      session: l.session,
      since: Number(l.since) || 0,
      beat: Number(l.beat) || Number(l.since) || 0,
      plan: l.plan,
      ...(typeof l.label === 'string' ? { label: l.label } : {}),
      ...(l.checkout ? { checkout: true } : {}),
      ...(typeof l.app === 'string' ? { app: l.app } : {}),
    };
  } catch {
    return null;
  }
}

const hhmm = (t: number) => {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')} h ${String(d.getMinutes()).padStart(2, '0')}`;
};

/** « Paul (PC-BUREAU), depuis 08 h 12 » ; la date si ce n'est pas aujourd'hui. */
export function lockText(l: LockInfo, now = Date.now()): string {
  const d = new Date(l.since), today = new Date(now);
  const day = d.toDateString() === today.toDateString() ? '' : ` le ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  return `${l.user}${l.host ? ` (${l.host})` : ''}, depuis${day} ${hhmm(l.since)}`;
}

/** Durée sans signe de vie, en minutes arrondies. */
export const silentMinutes = (l: LockInfo, now = Date.now()) => Math.max(0, Math.round((now - l.beat) / 60_000));

/** Personne qui a le projet ouvert (fichier `presence/<session>.json`). */
export interface Presence {
  user: string;
  host: string;
  session: string;
  since: number;
  beat: number;
}

export function parsePresence(text: string): Presence | null {
  const l = parseLock(JSON.stringify({ ...safeJson(text), plan: '' }));
  return l ? { user: l.user, host: l.host, session: l.session, since: l.since, beat: l.beat } : null;
}

function safeJson(text: string): object {
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
