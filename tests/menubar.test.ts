/** Barre de menus (Xylform CAD 1.8.0) : chaque entrée lance une commande qui existe. */
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { MENUS, menuItems, type MenuEntry } from '../src/ui/MenuBar';

function* walk(items: (MenuEntry | '-')[]): Generator<MenuEntry> {
  for (const e of items) {
    if (e === '-') continue;
    yield e;
    if (e.children) yield* walk(e.children);
  }
}

describe('barre de menus', () => {
  const app = new AppHost(registerAll);

  it('menus dans l’ordre habituel', () => {
    expect(MENUS.filter((m) => !m.module).map((m) => m.label)).toEqual(['Fichier', 'Édition', 'Vue', 'Insertion', 'Bibliothèques', 'Format', 'Outils', 'Dessin', 'Cotation', 'Modifier', 'Fenêtre', 'Aide']);
    expect(MENUS.filter((m) => m.module).map((m) => m.label)).toEqual(['Métier', 'Implantation']);
  });

  it('chaque commande des menus existe', () => {
    const missing: string[] = [];
    let n = 0;
    app.registry.setModule('metier', true);
    for (const m of MENUS)
      for (const e of walk(m.items)) {
        if (!e.cmd) continue;
        n++;
        const name = Array.isArray(e.cmd) ? e.cmd[0]! : e.cmd;
        if (!app.registry.resolve(name)) missing.push(`${m.label} › ${e.label} (${name})`);
      }
    expect(missing).toEqual([]);
    expect(n).toBeGreaterThan(120);
  });

  it('chaque entrée fait quelque chose, sans séparateur en double', () => {
    for (const m of MENUS) for (const e of walk(m.items)) expect(!!(e.cmd || e.action || e.children?.length), `${m.label} › ${e.label}`).toBe(true);
    app.settings.workspace = '2d';
    const flat = menuItems(app, MENUS.find((m) => m.label === 'Dessin')!.items);
    expect(flat.some((i) => i.label === 'Modélisation')).toBe(false); // 3D seulement
    expect(flat.at(-1)?.separator).toBeFalsy();
    for (let i = 1; i < flat.length; i++) expect(flat[i]!.separator && flat[i - 1]!.separator).toBeFalsy();
    app.settings.workspace = '3d';
    expect(menuItems(app, MENUS.find((m) => m.label === 'Dessin')!.items).some((i) => i.label === 'Modélisation')).toBe(true);
  });
});
