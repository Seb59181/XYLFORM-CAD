/**
 * 1.38.0 : projets partagés (arborescence, verrous par plan, lecture seule, sauvegarde .xprojet,
 * sortir / rentrer, sauvegarde automatique). Les verrous sont testés sur un vrai dossier avec le
 * module du processus principal (electron/projectFs.cjs), comme sur un partage réseau.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { addFolder, addPlan, allPlans, DEFAULT_TEMPLATE, findByPath, fileSlug, locate, moveNode, nameProblem, parseProject, projectFromTemplate, removeNode, renameNode, templateOf, treeText } from '../src/core/project/model';
import { isStale, lockText, STALE_MS } from '../src/core/project/locks';
import { MemoryFs, joinPath, type ProjectFs } from '../src/io/projectFs';
import { LockLostError, ProjectSession, readArchive, restoreArchive } from '../src/app/project/session';

const require = createRequire(import.meta.url);
const node = require('../electron/projectFs.cjs') as { ops: Record<string, (...a: unknown[]) => Promise<unknown>> };

/** Vrai dossier, avec un nom de personne imposé (deux « postes » dans le même test). */
function diskFs(user: string, host: string): ProjectFs {
  const o = node.ops;
  return {
    kind: 'desktop',
    read: (p) => o.read!(p) as Promise<Uint8Array>,
    write: (p, d) => o.write!(p, d) as Promise<void>,
    createExclusive: (p, d) => o.createExclusive!(p, d) as Promise<boolean>,
    remove: (p) => o.remove!(p) as Promise<void>,
    rename: (a, b) => o.rename!(a, b) as Promise<void>,
    mkdir: (p) => o.mkdir!(p) as Promise<void>,
    stat: (p) => o.stat!(p) as ReturnType<ProjectFs['stat']>,
    list: (p) => o.list!(p) as ReturnType<ProjectFs['list']>,
    identity: async () => ({ user, host }),
  };
}

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'xyl-projet-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array | null) => (b ? new TextDecoder().decode(b) : null);
const planId = (s: ProjectSession, path: string) => findByPath(s.data, path)!.id;

describe('arborescence du projet', () => {
  it('modèle de départ : Plans Archi, Plan Elec, Plan CVC et leurs plans', () => {
    const p = projectFromTemplate('Maison Dupont');
    expect(treeText(p)).toBe(['Maison Dupont', '  ▸ Plans Archi', '    - fdp 1', '    - fdp 2', '  ▸ Plan Elec', '    - Elec1', '    - Elec2', '  ▸ Plan CVC', '    - CVC1', '    - CVC2'].join('\n'));
    expect(allPlans(p).every((x) => x.node.file!.startsWith('plans/') && x.node.file!.endsWith('.xcad'))).toBe(true);
    expect(new Set(allPlans(p).map((x) => x.node.file)).size).toBe(6);
    expect(templateOf(p)).toEqual(DEFAULT_TEMPLATE);
  });

  it('dossiers, sous-dossiers, plans : créer, renommer, ranger, supprimer', () => {
    let p = projectFromTemplate('P');
    const elec = findByPath(p, 'Plan Elec')!;
    const sub = addFolder(p, elec.id, 'RDC');
    p = sub.project;
    const sub2 = addFolder(p, sub.node.id, 'Tableau');
    p = sub2.project;
    const plan = addPlan(p, sub2.node.id, 'TGBT');
    p = plan.project;
    expect(findByPath(p, 'plan elec / rdc / tableau / tgbt')?.id).toBe(plan.node.id);
    // même nom dans le même dossier : numéroté
    expect(addFolder(p, elec.id, 'RDC').node.name).toBe('RDC (2)');
    p = renameNode(p, plan.node.id, 'TGBT principal');
    expect(findByPath(p, 'TGBT principal')?.file).toBe(plan.node.file); // le fichier ne change pas
    // un dossier ne peut pas aller dans son propre sous-dossier
    expect(() => moveNode(p, sub.node.id, sub2.node.id)).toThrow(/sous-dossiers/);
    p = moveNode(p, plan.node.id, null, 0);
    expect(p.root[0]!.id).toBe(plan.node.id);
    const r = removeNode(p, elec.id);
    expect(r.plans.map((n) => n.name)).toEqual(['Elec1', 'Elec2']);
    expect(locate(r.project, sub2.node.id)).toBeNull();
    expect(nameProblem('a/b')).toMatch(/ne peut pas/);
    expect(fileSlug('Plan Électricité RDC')).toBe('plan-electricite-rdc');
  });

  it('projet.json abîmé ou écrit à la main : réparé à la lecture', () => {
    const p = parseProject(JSON.stringify({ format: 'xylform-projet', name: 'X', root: [{ id: 'a', kind: 'folder', name: 'A', children: [{ id: 'b', kind: 'plan', name: 'B', file: 'plans/b.xcad' }, { id: 'b', kind: 'plan', name: 'Doublon', file: 'x' }, { kind: 'plan' }] }] }));
    expect(treeText(p)).toBe('X\n  ▸ A\n    - B');
    expect(() => parseProject('{"format":"autre"}')).toThrow(/pas un projet/);
  });
});

describe('travail à plusieurs sur un dossier partagé', () => {
  it('un plan ouvert est verrouillé, visible et lisible par les autres', async () => {
    const share = tmp();
    const paul = await ProjectSession.create(diskFs('Paul', 'PC-1'), share, 'Maison Dupont');
    const seb = await ProjectSession.open(diskFs('Sébastien', 'PC-2'), joinPath(share, 'Maison Dupont'));
    expect(seb.presence.map((p) => p.user)).toEqual(['Paul']);
    const elec1 = planId(paul, 'Plan Elec/Elec1');
    expect(await paul.lockPlan(elec1)).toEqual({ ok: true });
    await paul.savePlan(elec1, bytes('version 1'));
    // l'autre poste voit le cadenas au tour suivant
    expect(await seb.refresh()).toBe(true);
    const holder = seb.lockedByOther(elec1)!;
    expect(holder.user).toBe('Paul');
    expect(lockText(holder)).toMatch(/^Paul \(PC-1\), depuis \d\d h \d\d$/);
    // il ne peut pas le prendre, mais peut le lire
    const r = await seb.lockPlan(elec1);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.stale).toBe(false);
    expect(text(await seb.readPlan(elec1))).toBe('version 1');
    // ni l'enregistrer
    await expect(seb.savePlan(elec1, bytes('pirate'))).rejects.toBeInstanceOf(LockLostError);
    // nouvelle version : la date du plan change chez le lecteur
    const before = seb.planMtimes.get(elec1);
    await new Promise((res) => setTimeout(res, 20));
    await paul.savePlan(elec1, bytes('version 2'));
    await seb.refresh();
    expect(seb.planMtimes.get(elec1)).not.toBe(before);
    // Paul ferme : le plan se libère
    await paul.unlockPlan(elec1);
    await seb.refresh();
    expect(seb.lockedByOther(elec1)).toBeNull();
    expect((await seb.lockPlan(elec1)).ok).toBe(true);
    await paul.close();
    await seb.refresh();
    expect(seb.presence).toEqual([]);
  });

  it('deux postes demandent le même plan au même instant : un seul l’obtient', async () => {
    const share = tmp();
    const a = await ProjectSession.create(diskFs('A', 'PC-A'), share, 'P');
    const sessions = [a, ...(await Promise.all(['B', 'C', 'D'].map((u) => ProjectSession.open(diskFs(u, `PC-${u}`), joinPath(share, 'P')))))];
    const id = planId(a, 'Plans Archi/fdp 1');
    const results = await Promise.all(sessions.map((s) => s.lockPlan(id)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  it('verrou orphelin (poste planté) : forcé après 5 minutes, jamais avant', async () => {
    const share = tmp();
    let t = Date.now();
    const now = () => t;
    const paul = await ProjectSession.create(diskFs('Paul', 'PC-1'), share, 'P', { now });
    const seb = await ProjectSession.open(diskFs('Seb', 'PC-2'), joinPath(share, 'P'), { now });
    const id = planId(paul, 'Plan CVC/CVC1');
    await paul.lockPlan(id);
    expect((await seb.forceLock(id)).ok).toBe(false);
    // Paul envoie des signes de vie : jamais orphelin
    t += 4 * 60_000;
    await paul.heartbeat();
    t += 4 * 60_000;
    let r = await seb.lockPlan(id);
    expect(r.ok === false && r.stale).toBe(false);
    // plus de nouvelles depuis 5 min : orphelin
    t += STALE_MS + 1000;
    r = await seb.lockPlan(id);
    expect(r.ok === false && r.stale).toBe(true);
    expect(r.ok === false && isStale(r.holder, t)).toBe(true);
    expect((await seb.forceLock(id)).ok).toBe(true);
    // Paul revient : il ne peut plus écrire par-dessus, son signe de vie n'écrase pas le verrou
    await expect(paul.savePlan(id, bytes('x'))).rejects.toThrow(/repris par Seb/);
    await paul.heartbeat();
    await seb.refresh();
    expect(seb.mine.has(id)).toBe(true);
    expect(paul.mine.has(id)).toBe(false);
  });

  it('arborescence changée à deux en même temps : aucune modification perdue', async () => {
    const share = tmp();
    const a = await ProjectSession.create(diskFs('A', 'PC-A'), share, 'P');
    const b = await ProjectSession.open(diskFs('B', 'PC-B'), joinPath(share, 'P'));
    const elec = planId(a, 'Plan Elec');
    await Promise.all([
      a.mutate((p) => addFolder(p, elec, 'Étage 1')),
      b.mutate((p) => addFolder(p, elec, 'Étage 2')),
      a.mutate((p) => addPlan(p, null, 'Notes')),
    ]);
    await a.refresh();
    await b.refresh();
    for (const s of [a, b]) {
      expect(findByPath(s.data, 'Plan Elec/Étage 1')).not.toBeNull();
      expect(findByPath(s.data, 'Plan Elec/Étage 2')).not.toBeNull();
      expect(findByPath(s.data, 'Notes')).not.toBeNull();
    }
  });

  it('suppression : refusée si un plan est ouvert par un autre, sinon plans dans la corbeille', async () => {
    const share = tmp();
    const a = await ProjectSession.create(diskFs('A', 'PC-A'), share, 'P');
    const b = await ProjectSession.open(diskFs('B', 'PC-B'), joinPath(share, 'P'));
    const e1 = planId(a, 'Plan Elec/Elec1');
    await a.lockPlan(e1);
    await a.savePlan(e1, bytes('elec'));
    await expect(b.removeToTrash(planId(b, 'Plan Elec'))).rejects.toThrow(/ouvert par A/);
    await a.unlockPlan(e1);
    expect(await b.removeToTrash(planId(b, 'Plan Elec'))).toBe(1);
    const trash = await diskFs('B', '').list(joinPath(share, 'P', 'corbeille'));
    expect(trash).toHaveLength(1);
    expect(trash[0]!.name).toMatch(/Elec1_elec1-.*\.xcad$/);
  });
});

describe('sauvegarde du projet en un fichier', () => {
  it('sauvegarder puis restaurer : arborescence et plans identiques', async () => {
    const share = tmp();
    const a = await ProjectSession.create(diskFs('A', 'PC-A'), share, 'Maison');
    const id = planId(a, 'Plans Archi/fdp 1');
    await a.lockPlan(id);
    await a.savePlan(id, bytes('fond de plan'));
    const { bytes: zip, plans, missing } = await a.archive();
    expect(plans).toBe(1);
    expect(missing).toHaveLength(5); // plans jamais enregistrés
    expect(a.archiveName()).toMatch(/^Maison \d{4}-\d\d-\d\d \d\dh\d\d\.xprojet$/);
    const { data } = readArchive(zip);
    expect(treeText(data)).toBe(treeText(a.data));
    // restaurée ailleurs, sous un autre nom (en mémoire : navigateur)
    const mem = new MemoryFs();
    const dir = await restoreArchive(mem, 'restaurations', zip, 'Maison copie');
    const r = await ProjectSession.open(mem, dir);
    expect(r.name).toBe('Maison copie');
    expect(text(await r.readPlan(planId(r, 'Plans Archi/fdp 1')))).toBe('fond de plan');
    await expect(restoreArchive(mem, 'restaurations', zip, 'Maison copie')).rejects.toThrow(/existe déjà/);
    expect(() => readArchive(bytes('pas un zip'))).toThrow(/pas une sauvegarde/);
  });

  it('sauvegarde automatique : une par jour, les 10 dernières gardées', async () => {
    const mem = new MemoryFs();
    let t = new Date(2027, 0, 1, 8, 0).getTime();
    const s = await ProjectSession.create(mem, 'NAS', 'P', { now: () => t });
    expect(await s.autoBackup(3)).toMatch(/sauvegardes\/P 2027-01-01 08h00\.xprojet$/);
    expect(await s.autoBackup(3)).toBeNull(); // déjà faite aujourd'hui
    for (let d = 2; d <= 6; d++) {
      t = new Date(2027, 0, d, 9, 0).getTime();
      await s.autoBackup(3);
    }
    const names = (await mem.list('NAS/P/sauvegardes')).map((e) => e.name);
    expect(names).toEqual(['P 2027-01-04 09h00.xprojet', 'P 2027-01-05 09h00.xprojet', 'P 2027-01-06 09h00.xprojet']);
  });

  it('sortir puis rentrer le projet : lecture seule pour les autres pendant la sortie', async () => {
    const share = tmp();
    const bureau = await ProjectSession.create(diskFs('Seb', 'PC-BUREAU'), share, 'P');
    const collegue = await ProjectSession.open(diskFs('Paul', 'PC-2'), joinPath(share, 'P'));
    const id = planId(bureau, 'Plan Elec/Elec1');
    const out = await bureau.checkOut();
    expect('bytes' in out).toBe(true);
    await collegue.refresh();
    const r = await collegue.lockPlan(id);
    expect(r.ok === false && r.holder.checkout).toBe(true);
    // à la maison : le projet sorti est modifié (restauré en mémoire, un plan enregistré)
    const mem = new MemoryFs({ user: 'Seb', host: 'PORTABLE' });
    const dir = await restoreArchive(mem, 'maison', (out as { bytes: Uint8Array }).bytes);
    const portable = await ProjectSession.open(mem, dir, { userName: 'Seb' });
    await portable.lockPlan(planId(portable, 'Plan Elec/Elec1'));
    await portable.savePlan(planId(portable, 'Plan Elec/Elec1'), bytes('fait à la maison'));
    await portable.mutate((p) => addFolder(p, null, 'Chantier'));
    const back = (await portable.archive()).bytes;
    // Paul ne peut pas rentrer le projet de Seb
    await expect(collegue.checkIn(back)).rejects.toThrow(/sorti par Seb/);
    expect(await bureau.checkIn(back)).toBe(1);
    await collegue.refresh();
    expect(findByPath(collegue.data, 'Chantier')).not.toBeNull();
    expect(text(await collegue.readPlan(id))).toBe('fait à la maison');
    expect((await collegue.lockPlan(id)).ok).toBe(true);
  });
});
