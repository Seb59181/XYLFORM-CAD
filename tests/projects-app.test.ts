/**
 * 1.38.0 : projet partagé dans l'application — deux postes ouvrent le même projet : le premier
 * qui ouvre un plan le verrouille, l'autre le voit en lecture seule (modifications refusées),
 * est prévenu des nouvelles versions, recharge, puis passe en modification quand le plan est
 * libéré. Fonds de plan liés entre plans, enregistrement d'une copie, outil IA.
 */
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { outdatedLinks, refreshLinkedUnderlays } from '../src/app/commands/project';
import { projectMcp } from '../src/app/mcp/mcpProject';
import { newFolder, newPlan, renameItem } from '../src/app/project/actions';
import { closeProject, createProject, openPlan, openProject, poll, reloadPlanTab, saveAsProjectCopy, savePlanTab, takeOverPlan } from '../src/app/project/controller';
import { ReadOnlyError } from '../src/core/document/Document';
import { findByPath, treeText } from '../src/core/project/model';
import { MemoryFs, type ProjectFs } from '../src/io/projectFs';
import type { KernelClient } from '../src/kernel/KernelClient';

const kernel = {
  status: 'idle',
  busy: 0,
  generation: 0,
  onStatus: () => () => undefined,
  onProgress: () => () => undefined,
  start: async () => undefined,
  call: async () => undefined,
} as unknown as KernelClient;

/** Même dossier partagé, vu depuis un autre poste (autre nom de session). */
function asUser(shared: MemoryFs, user: string, host: string): ProjectFs {
  return new Proxy(shared, {
    get(target, key) {
      if (key === 'identity') return async () => ({ user, host });
      const v = Reflect.get(target, key, target) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}

const line = (x: number) => ({ type: 'LINE' as const, layer: '0', start: { x, y: 0, z: 0 }, end: { x: x + 10, y: 0, z: 0 } });
const quietLog = () => undefined;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function twoPosts() {
  const nas = new MemoryFs();
  const paul = new AppHost(registerAll, kernel);
  const seb = new AppHost(registerAll, kernel);
  for (const a of [paul, seb]) a.ui = { ...a.ui, toast: () => undefined };
  const s = await createProject(paul, 'NAS', 'Maison Dupont', undefined, asUser(nas, 'Paul', 'PC-1'));
  await openProject(seb, s.dir, asUser(nas, 'Sébastien', 'PC-2'));
  const id = (path: string) => findByPath(s.data, path)!.id;
  return { nas, paul, seb, id };
}

describe('projet partagé dans l’application', () => {
  it('plan verrouillé chez l’un, lecture seule chez l’autre, puis relâché', async () => {
    const { paul, seb, id } = await twoPosts();
    const elec1 = id('Plan Elec/Elec1');
    // Paul ouvre Elec1 (plan neuf) et le dessine
    const tp = (await openPlan(paul, elec1))!;
    expect(tp.plan).toMatchObject({ id: elec1, readOnly: false });
    expect(tp.doc.fileName).toBe('Elec1.xcad');
    paul.doc.transaction('l', () => paul.addEntity(line(0)));
    expect(await savePlanTab(paul, quietLog)).toBe(true);
    expect(paul.doc.dirty).toBe(false);

    // Sébastien l'ouvre : lecture seule, tout changement refusé
    const ts = (await openPlan(seb, elec1))!;
    expect(ts.plan).toMatchObject({ readOnly: true });
    expect(ts.plan!.holder!.user).toBe('Paul');
    expect(seb.doc.size).toBe(1);
    expect(seb.doc.readOnly).toBe('ouvert par Paul');
    expect(() => seb.doc.transaction('x', () => seb.addEntity(line(50)))).toThrow(ReadOnlyError);
    expect(seb.doc.size).toBe(1);
    expect(seb.doc.dirty).toBe(false);
    // une commande qui modifie échoue avec un message clair
    const lines: string[] = [];
    seb.on('log', () => lines.push(seb.lines.at(-1) ?? ''));
    await seb.script.run('LIGNE 0,0 100,0', { headless: true });
    expect(seb.doc.size).toBe(1);
    // enregistrer : seulement une copie
    seb.ui = { ...seb.ui, choose: async () => 1 };
    expect(await savePlanTab(seb, quietLog)).toBe(false);

    // nouvelle version chez Paul : Sébastien est prévenu, puis recharge
    await sleep(5);
    paul.doc.transaction('l', () => paul.addEntity(line(20)));
    await savePlanTab(paul, quietLog);
    await poll(seb);
    expect(ts.plan!.newer).toBe(true);
    expect(ts.plan!.free).toBe(false);
    await reloadPlanTab(seb, ts);
    expect(seb.doc.size).toBe(2);
    expect(seb.doc.readOnly).toBeTruthy();
    expect(ts.plan!.newer).toBe(false);

    // Paul ferme son onglet : le plan se libère, Sébastien passe en modification
    paul.removeTab(tp);
    await sleep(5);
    await poll(seb);
    expect(ts.plan!.free).toBe(true);
    expect(await takeOverPlan(seb, ts)).toBe(true);
    expect(seb.doc.readOnly).toBeNull();
    seb.doc.transaction('x', () => seb.addEntity(line(50)));
    expect(seb.doc.size).toBe(3);
    expect(await savePlanTab(seb, quietLog)).toBe(true);
    // Paul le rouvre : c'est à son tour d'être en lecture seule
    const again = (await openPlan(paul, elec1))!;
    expect(again.plan!.readOnly).toBe(true);
    expect(paul.doc.size).toBe(3);

    await closeProject(paul);
    await closeProject(seb);
  });

  it('copie d’un plan en lecture seule, renommage suivi par l’onglet, arborescence partagée', async () => {
    const { paul, seb, id } = await twoPosts();
    const cvc1 = id('Plan CVC/CVC1');
    await openPlan(paul, cvc1);
    paul.doc.transaction('l', () => paul.addEntity(line(0)));
    await savePlanTab(paul, quietLog);
    await openPlan(seb, cvc1);
    expect(seb.tab.plan!.readOnly).toBe(true);
    expect(await saveAsProjectCopy(seb, quietLog)).toBe(true);
    expect(seb.tab.plan!.readOnly).toBe(false);
    expect(seb.doc.fileName).toBe('CVC1 (copie Sébastien).xcad');
    expect(findByPath(seb.project!.data, 'Plan CVC/CVC1 (copie Sébastien)')).not.toBeNull();
    // Paul range le projet, Sébastien le voit au tour suivant
    const f = await newFolder(paul, id('Plan Elec'), 'RDC');
    await newPlan(paul, f!.id, 'Prises RDC');
    await renameItem(paul, cvc1, 'CVC rez-de-chaussée');
    expect(paul.tab.doc.fileName).toBe('CVC rez-de-chaussée.xcad');
    await poll(seb);
    expect(treeText(seb.project!.data)).toContain('▸ RDC\n      - Prises RDC');
    expect(treeText(seb.project!.data)).toContain('CVC rez-de-chaussée');
    await closeProject(paul);
    await closeProject(seb);
  });

  it('fond de plan lié : le plan élec suit le fond de plan archi', async () => {
    const { paul, seb, id } = await twoPosts();
    const fdp = id('Plans Archi/fdp 1');
    // l'architecte dessine fdp 1
    await openPlan(paul, fdp);
    paul.doc.transaction('murs', () => {
      paul.addEntity(line(0));
      paul.addEntity(line(100));
    });
    await savePlanTab(paul, quietLog);
    // l'électricien attache fdp 1 dans Elec2
    await openPlan(seb, id('Plan Elec/Elec2'));
    const r = await seb.script.run('PROJETFDP "Plans Archi/fdp 1"', { headless: true });
    expect(r.ok).toBe(true);
    const def = Object.values(seb.doc.underlays)[0]!;
    expect(def).toMatchObject({ kind: 'plan', name: 'fdp 1', projectPlan: { id: fdp } });
    expect(def.entities).toHaveLength(2);
    expect(await outdatedLinks(seb)).toEqual([]);
    // fdp 1 change : le lien est signalé puis mis à jour
    await sleep(5);
    paul.doc.transaction('mur', () => paul.addEntity(line(200)));
    await savePlanTab(paul, quietLog);
    expect((await outdatedLinks(seb)).map((d) => d.name)).toEqual(['fdp 1']);
    expect(await refreshLinkedUnderlays(seb)).toBe(1);
    expect(Object.values(seb.doc.underlays)[0]!.entities).toHaveLength(3);
    expect(await outdatedLinks(seb)).toEqual([]);
    await closeProject(paul);
    await closeProject(seb);
  });

  it('outil IA : arborescence, verrous, ouverture en lecture seule signalée', async () => {
    const { paul, seb, id } = await twoPosts();
    await openPlan(paul, id('Plan Elec/Elec1'));
    const t = (await projectMcp(seb, {})).text;
    expect(t).toContain('Projet « Maison Dupont »');
    expect(t).toMatch(/Elec1 — verrouillé : ouvert par Paul \(PC-1\)/);
    expect(t).toContain('Aussi ouvert par : Paul.');
    const o = (await projectMcp(seb, { action: 'ouvrir', plan: 'plan elec/elec1' })).text;
    expect(o).toMatch(/LECTURE SEULE/);
    const n = await projectMcp(seb, { action: 'nouveau_dossier', dans: 'Plan Elec', nom: 'Étage' });
    expect(n.isError).toBeFalsy();
    expect(n.text).toContain('Dossier « Plan Elec / Étage » créé.');
    expect((await projectMcp(seb, { action: 'ouvrir', plan: 'nulle part' })).isError).toBe(true);
    await closeProject(paul);
    await closeProject(seb);
    expect((await projectMcp(seb, {})).isError).toBe(true);
  });
});
