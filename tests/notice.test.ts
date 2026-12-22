/**
 * Notice d'utilisation (docs/NOTICE.md) : son index des commandes reste à jour.
 * Régénérer l'index après l'ajout d'une commande : `NOTICE_WRITE=1 npx vitest run tests/notice.test.ts`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { registerAll } from '../src/app/commands';
import { CommandRegistry } from '../src/core/commands';
import { MENUS, type MenuEntry } from '../src/ui/MenuBar';

const FILE = new URL('../docs/NOTICE.md', import.meta.url);
const START = '<!-- INDEX-DEBUT : généré, ne pas modifier à la main -->';
const END = '<!-- INDEX-FIN -->';

function commandIndex(): string {
  const r = new CommandRegistry();
  registerAll(r);
  r.setModule('metier', true);
  // menu principal de chaque commande (premier menu qui la cite)
  const menuOf = new Map<string, string>();
  const walk = (items: (MenuEntry | '-')[], top: string) => {
    for (const e of items) {
      if (e === '-') continue;
      if (e.children) walk(e.children, top);
      const c = Array.isArray(e.cmd) ? e.cmd[0] : e.cmd;
      const def = c ? r.resolve(c)?.def : undefined;
      if (def && !menuOf.has(def.localName)) menuOf.set(def.localName, top);
    }
  };
  for (const m of MENUS) walk(m.items, m.label);
  const groups = new Map<string, { name: string; aliases: string[]; desc: string; module: boolean }[]>();
  const order = [...MENUS.map((m) => m.label), 'Autres commandes (ligne de commande)'];
  for (const d of [...r.all()].sort((a, b) => a.localName.localeCompare(b.localName, 'fr'))) {
    const g = menuOf.get(d.localName) ?? 'Autres commandes (ligne de commande)';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push({ name: d.localName, aliases: (d.aliases ?? []).filter((a) => /^[A-Z]/.test(a)).slice(0, 4), desc: (d.description ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim(), module: !!d.module });
  }
  const out: string[] = [START, ''];
  out.push(`${[...r.all()].length} commandes, rangées par menu. Les commandes marquées ◆ appartiennent au module métier (Outils › Options › Module métier).`, '');
  for (const g of order) {
    const list = groups.get(g);
    if (!list?.length) continue;
    out.push(`### ${g}`, '', '| Commande | Alias | Rôle |', '|---|---|---|');
    for (const c of list) out.push(`| \`${c.name}\`${c.module ? ' ◆' : ''} | ${c.aliases.map((a) => `\`${a}\``).join(', ')} | ${c.desc} |`);
    out.push('');
  }
  out.push(END);
  return out.join('\n');
}

describe('notice d’utilisation', () => {
  it('toutes les commandes citées existent', () => {
    const r = new CommandRegistry();
    registerAll(r);
    r.setModule('metier', true);
    const text = readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n');
    const body = text.slice(0, text.indexOf(START));
    const cited = [...body.matchAll(/`([A-Z][A-Z0-9]{1,})`/g)].map((m) => m[1]!);
    const unknown = [...new Set(cited)].filter((c) => !r.resolve(c) && !/^F\d+$/.test(c));
    expect(unknown).toEqual([]);
  });

  it('l’index des commandes de docs/NOTICE.md est à jour', () => {
    const text = readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n');
    const i = text.indexOf(START), j = text.indexOf(END);
    expect(i).toBeGreaterThan(0);
    expect(j).toBeGreaterThan(i);
    const fresh = commandIndex();
    if (process.env.NOTICE_WRITE) {
      writeFileSync(FILE, text.slice(0, i) + fresh + text.slice(j + END.length));
      return;
    }
    expect(text.slice(i, j + END.length)).toBe(fresh);
  });
});
