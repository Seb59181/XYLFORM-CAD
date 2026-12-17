// 1.24.0 : assistant d'aide par IA (option) — requête, erreurs, commandes citées, clé locale.
import { afterEach, describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { AI_DEFAULT_MODEL, AiError, aiContext, askAi, readAiConfig, writeAiConfig } from '../src/app/aiHelp';
import type { KernelClient } from '../src/kernel/KernelClient';

const kernel = { status: 'idle', busy: 0, generation: 0, ready: Promise.resolve(), onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const cfg = { key: 'cle-de-test', model: AI_DEFAULT_MODEL };

describe('Assistant d’aide par IA', () => {
  const app = new AppHost(registerAll, kernel);

  it('le contexte contient les commandes réelles et les fiches proches, jamais le dessin', () => {
    app.addEntity({ type: 'LINE', start: { x: 0, y: 0, z: 0 }, end: { x: 123456, y: 0, z: 0 } });
    const { system, commands } = aiContext(app.registry, 'comment coter vite plusieurs points');
    expect(commands).toContain('COTRAP');
    expect(system).toContain('COTRAP');
    expect(system).toContain('Fiches d’aide proches');
    expect(system).not.toContain('123456');
  });

  it('envoie la question avec la clé et le modèle, renvoie le texte et les commandes qui existent', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const f = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ content: [{ type: 'text', text: 'Utilisez `COTRAP`, puis `COMMANDEINEXISTANTE`.' }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await askAi(app.registry, 'coter vite', cfg, { fetchImpl: f });
    expect(r.cmds).toEqual(['COTRAP']);
    expect(r.text).toContain('COTRAP');
    expect(seen!.url).toMatch(/^https:\/\//);
    const h = seen!.init.headers as Record<string, string>;
    expect(h['x-api-key']).toBe('cle-de-test');
    const body = JSON.parse(seen!.init.body as string);
    expect(body.model).toBe(AI_DEFAULT_MODEL);
    expect(body.messages[0]).toEqual({ role: 'user', content: 'coter vite' });
  });

  it('erreurs : clé refusée, quota, modèle inconnu, réseau, réponse vide, question vide', async () => {
    await expect(askAi(app.registry, 'x y', cfg, { fetchImpl: reply(401, {}) })).rejects.toThrow(/Clé refusée/);
    await expect(askAi(app.registry, 'x y', cfg, { fetchImpl: reply(429, {}) })).rejects.toThrow(/Trop de demandes/);
    await expect(askAi(app.registry, 'x y', cfg, { fetchImpl: reply(404, {}) })).rejects.toThrow(/introuvable/);
    await expect(askAi(app.registry, 'x y', cfg, { fetchImpl: reply(500, {}) })).rejects.toThrow(/erreur \(500\)/);
    await expect(askAi(app.registry, 'x y', cfg, { fetchImpl: reply(200, { content: [] }) })).rejects.toThrow(/rien répondu/);
    await expect(askAi(app.registry, '   ', cfg)).rejects.toBeInstanceOf(AiError);
    const down = (async () => {
      throw new TypeError('network');
    }) as unknown as typeof fetch;
    await expect(askAi(app.registry, 'x y', cfg, { fetchImpl: down })).rejects.toThrow(/connexion internet/);
  });
});

describe('Clé de l’assistant, gardée sur le poste', () => {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  afterEach(() => store.clear());

  it('enregistrée, relue, effacée ; modèle par défaut si vide', () => {
    expect(readAiConfig()).toBeNull();
    writeAiConfig({ key: '  abc  ', model: '' });
    expect(readAiConfig()).toEqual({ key: 'abc', model: AI_DEFAULT_MODEL });
    writeAiConfig({ key: 'abc', model: 'autre-modele' });
    expect(readAiConfig()?.model).toBe('autre-modele');
    writeAiConfig(null);
    expect(readAiConfig()).toBeNull();
  });

  it('une clé vide n’est pas enregistrée', () => {
    writeAiConfig({ key: '   ', model: 'm' });
    expect(readAiConfig()).toBeNull();
  });
});
