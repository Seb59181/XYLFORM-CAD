/**
 * Assistant d'aide par IA (option) : la question posée dans l'aide est envoyée, avec la liste des
 * commandes et les fiches d'aide les plus proches, au service d'IA choisi par l'utilisateur, avec SA clé.
 * La clé reste sur ce poste (stockage local, jamais dans un dessin ni sur GitHub). Rien du dessin n'est envoyé.
 */
import type { CommandRegistry } from '../core/commands';
import { askHelp } from './help';

const KEY = 'xylform.ai';
export const AI_ENDPOINT = 'https://api.anthropic.com/v1/messages';
export const AI_DEFAULT_MODEL = 'claude-sonnet-5-5';

export interface AiConfig {
  key: string;
  model: string;
}

export function readAiConfig(): AiConfig | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (v && typeof v.key === 'string' && v.key.trim()) return { key: v.key.trim(), model: typeof v.model === 'string' && v.model.trim() ? v.model.trim() : AI_DEFAULT_MODEL };
  } catch {
    /* illisible : comme si rien n'était réglé */
  }
  return null;
}

export function writeAiConfig(c: AiConfig | null): void {
  try {
    if (c && c.key.trim()) localStorage.setItem(KEY, JSON.stringify({ key: c.key.trim(), model: c.model.trim() || AI_DEFAULT_MODEL }));
    else localStorage.removeItem(KEY);
  } catch {
    /* stockage refusé : l'assistant reste simplement non configuré */
  }
}

/** Consignes et contexte envoyés avec la question : commandes réelles du logiciel et fiches d'aide proches. */
export function aiContext(registry: CommandRegistry, question: string): { system: string; commands: string[] } {
  const defs = [...registry.all()].sort((a, b) => a.localName.localeCompare(b.localName, 'fr'));
  const list = defs.map((c) => `${c.localName}${c.description ? ` : ${c.description}` : ''}`);
  const near = askHelp(registry, question, undefined, 4).answers.map((a) => `- ${a.title} : ${a.text.replace(/\s+/g, ' ').slice(0, 600)}`);
  const system = [
    'Tu es l’assistant d’aide de Xylform CAD, un logiciel de CAO 2D/3D de bureau. Réponds en français, de façon courte et concrète, en étapes numérotées si utile.',
    'Ne propose QUE des commandes de la liste ci-dessous, écrites exactement ainsi, entre accents graves (par exemple `COTRAP`). N’invente jamais de commande ni d’option : si la liste ne permet pas de répondre, dis-le simplement.',
    'Si la question concerne autre chose que le logiciel, dis que tu ne peux aider que pour Xylform CAD.',
    '',
    'Fiches d’aide proches de la question :',
    ...(near.length ? near : ['(aucune)']),
    '',
    'Commandes disponibles :',
    ...list,
  ].join('\n');
  return { system, commands: defs.map((c) => c.localName) };
}

export interface AiAnswer {
  text: string;
  /** Commandes citées par l'IA qui existent vraiment (`NOM`), pour les boutons. */
  cmds: string[];
}

export class AiError extends Error {}

/** Demande une réponse à l'IA. Les erreurs sont des AiError au message prêt à afficher. */
export async function askAi(registry: CommandRegistry, question: string, cfg: AiConfig, opts: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {}): Promise<AiAnswer> {
  const q = question.trim();
  if (!q) throw new AiError('Posez d’abord une question.');
  const { system, commands } = aiContext(registry, q);
  const f = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await f(AI_ENDPOINT, {
      method: 'POST',
      signal: opts.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': cfg.key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model: cfg.model, max_tokens: 900, system, messages: [{ role: 'user', content: q }] }),
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new AiError('Impossible de joindre le service d’IA : vérifiez la connexion internet.');
  }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new AiError('Clé refusée par le service d’IA : vérifiez-la dans les réglages de l’assistant.');
    if (res.status === 429) throw new AiError('Trop de demandes ou quota atteint : réessayez dans un moment.');
    if (res.status === 404) throw new AiError(`Modèle « ${cfg.model} » introuvable : changez-le dans les réglages de l’assistant.`);
    throw new AiError(`Le service d’IA a répondu par une erreur (${res.status}).`);
  }
  let data: { content?: { type: string; text?: string }[] };
  try {
    data = await res.json();
  } catch {
    throw new AiError('Réponse illisible du service d’IA.');
  }
  const text = (data.content ?? []).filter((b) => b.type === 'text' && b.text).map((b) => b.text!).join('\n').trim();
  if (!text) throw new AiError('Le service d’IA n’a rien répondu.');
  const known = new Set(commands.map((c) => c.toUpperCase()));
  const cmds: string[] = [];
  for (const m of text.matchAll(/`([^`\s]{2,40})`/g)) {
    const c = m[1]!.toUpperCase();
    if (known.has(c) && !cmds.includes(c)) cmds.push(c);
  }
  return { text, cmds: cmds.slice(0, 5) };
}
