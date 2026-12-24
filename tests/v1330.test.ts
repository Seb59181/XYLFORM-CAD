/** 1.33.0 : guides pas à pas (PASAPAS) et aide mise à jour. */
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { askHelp } from '../src/app/help';
import { firstTodo, TUTORIALS, tutorialById, tutorialStates, tutorialText } from '../src/app/tutorials';
import { runScript } from '../src/app/commands/script';

const metierApp = () => {
  const app = new AppHost(registerAll);
  app.settings.metier = true;
  app.registry.setModule('metier', true);
  return app;
};

describe('guides pas à pas', () => {
  it('chaque étape cite des commandes qui existent', () => {
    const app = metierApp();
    for (const t of TUTORIALS)
      for (const s of t.steps) {
        for (const c of s.cmds) expect(app.registry.resolve(c), `${t.id} › ${s.title} → ${c}`).not.toBeNull();
        for (const m of s.text.matchAll(/`([A-Z0-9]{2,})`/g)) expect(app.registry.resolve(m[1]!), `${t.id} › ${s.title} → ${m[1]}`).not.toBeNull();
      }
    expect(new Set(TUTORIALS.map((t) => t.id)).size).toBe(TUTORIALS.length);
  });

  it('les étapes du guide plan se vérifient dans le dessin', () => {
    const app = new AppHost(registerAll);
    const t = tutorialById('plan-implantation')!;
    let st = tutorialStates(app, t);
    expect(st[0]).toEqual({ done: false, info: 'Module métier désactivé.' });
    expect(st[3]).toBeNull(); // sans module métier, pas de lecture à vérifier
    expect(firstTodo(t, st)).toBe(0);
    app.settings.metier = true;
    app.registry.setModule('metier', true);
    st = tutorialStates(app, t);
    expect(st[0]!.done).toBe(true);
    expect(st[1]!.done).toBe(false); // bibliothèque facultative : ne bloque pas
    expect(firstTodo(t, st)).toBe(2); // ouvrir le plan
    expect(st[3]!.info).toMatch(/Pas encore/);
  });

  it('PASAPAS sans fenêtre écrit le guide choisi', async () => {
    const app = metierApp();
    const rep = await runScript(app, 'PASAPAS Plan');
    expect(rep.errors, JSON.stringify(rep.lines)).toBe(0);
    expect(rep.lines[0]!.messages.join('\n')).toMatch(/Du plan DWG[\s\S]*4\. Lire le plan/);
    expect(tutorialText(app, tutorialById('assistant-ia')!)).toMatch(/1\. Démarrer la connexion IA/);
  });
});

describe('aide mise à jour', () => {
  const app = metierApp();
  const cases: [string, RegExp][] = [
    ['comment detecter les murs et les pieces d un plan dwg', /plan|DETECTERPLAN/i],
    ['implantation automatique des prises', /IMPLANTERAUTO|Équiper automatiquement/i],
    ['piece en orange', /pièce mal lue|LOCAL/i],
    ['importer un fichier xlib', /xlib/i],
    ['par ou commencer', /[Gg]uide/],
    ['tutoriel', /[Gg]uide/],
  ];
  for (const [q, re] of cases)
    it(q, () => {
      const a = askHelp(app.registry, q).answers[0]!;
      expect(`${a.title} ${a.cmds.join(' ')}`).toMatch(re);
    });

  it('une fiche guide ouvre son guide', () => {
    const a = askHelp(app.registry, 'guide pas a pas implantation plan dwg').answers.find((x) => x.tutorial);
    expect(a?.tutorial).toBe('plan-implantation');
  });
});
