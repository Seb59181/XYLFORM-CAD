/**
 * Où trouver une commande dans l'interface, pour l'aide par questions : chemin dans la barre de
 * menus (« Fichier › Exporter › STL ») et onglet du ruban.
 */
import { setHelpLocator } from '../app/help';
import { MENUS, type MenuEntry } from './MenuBar';
import { ribbonCommands } from './Ribbon';

let table: Map<string, string> | null = null;

function build(): Map<string, string> {
  const menus = new Map<string, string>();
  const walk = (items: (MenuEntry | '-')[], path: string[]) => {
    for (const e of items) {
      if (e === '-') continue;
      const label = e.label.replace(/…$/, '');
      if (e.children) walk(e.children, [...path, label]);
      const cmd = Array.isArray(e.cmd) ? e.cmd[0] : e.cmd;
      if (cmd && !menus.has(cmd)) menus.set(cmd, [...path, label].join(' › '));
    }
  };
  for (const m of MENUS) walk(m.items, [m.label]);
  const tabs = new Map<string, string>();
  for (const r of ribbonCommands()) {
    const cmd = r.cmd.split(/\s+/)[0]!;
    if (!tabs.has(cmd)) tabs.set(cmd, r.tab);
  }
  const out = new Map<string, string>();
  for (const cmd of new Set([...menus.keys(), ...tabs.keys()])) {
    const parts = [menus.has(cmd) ? `menu ${menus.get(cmd)}` : '', tabs.has(cmd) ? `onglet ${tabs.get(cmd)} du ruban` : ''].filter(Boolean);
    out.set(cmd, parts.join(', '));
  }
  return out;
}

/** Emplacement d'une commande (nom local), ou undefined si elle n'est que tapable. */
export function locateCommand(cmd: string): string | undefined {
  table ??= build();
  return table.get(cmd);
}

export function installHelpLocator(): void {
  setHelpLocator(locateCommand);
}
