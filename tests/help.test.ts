/** Aide par questions (1.13.0) : recherche plein texte hors ligne. */
import { describe, expect, it } from 'vitest';
import { CommandRegistry } from '../src/core/commands';
import { registerAll } from '../src/app/commands';
import { AppHost } from '../src/app/AppHost';
import { askHelp, guideAnswers, newsAnswers, suggestCommands } from '../src/app/help';
import { FAQ } from '../src/core/help/faq';
import { editDistance, fold, stem, TextIndex, tokenize } from '../src/core/help/textSearch';
import { locateCommand } from '../src/ui/helpLocate';

const reg = new CommandRegistry();
registerAll(reg);
const top = (q: string) => askHelp(reg, q).answers[0];

describe('recherche plein texte', () => {
  it('normalise accents, ligatures et terminaisons', () => {
    expect(fold('Perçage ŒUVRE')).toBe('percage oeuvre');
    expect(stem('exporter')).toBe(stem('export'));
    expect(stem('exportation')).toBe(stem('exporter'));
    expect(stem('cercles')).toBe(stem('cercle'));
    expect(tokenize('Comment est-ce que je fais un trou ?')).toEqual(['trou']);
  });

  it('distance d’édition avec transpositions', () => {
    expect(editDistance('zoom', 'zomo')).toBe(1);
    expect(editDistance('ressort', 'resort')).toBe(1);
    expect(editDistance('abc', 'xyz', 1)).toBeGreaterThan(1);
  });

  it('synonymes et fautes de frappe', () => {
    const idx = new TextIndex([
      { item: 'effacer', fields: { title: 'Effacer des objets' } },
      { item: 'zoom', fields: { title: 'Zoomer sur la vue' } },
    ]);
    expect(idx.search('supprimer')[0]?.item).toBe('effacer');
    expect(idx.search('zommer')[0]?.item).toBe('zoom');
    expect(idx.search('le la les')).toEqual([]);
  });
});

describe('aide par questions', () => {
  it('chaque fiche cite des commandes qui existent', () => {
    const app = new AppHost(registerAll);
    app.registry.setModule('metier', true);
    for (const f of FAQ) for (const c of f.cmds) expect(app.registry.resolve(c), `${f.id} → ${c}`).not.toBeNull();
    for (const f of FAQ) for (const m of f.a.matchAll(/`([A-Z0-9]{2,})`/g)) expect(app.registry.resolve(m[1]!), `${f.id} → ${m[1]}`).not.toBeNull();
  });

  it('le guide et les notes de version alimentent l’index', () => {
    expect(guideAnswers().length).toBeGreaterThan(30);
    expect(guideAnswers().some((g) => /publier|signpath/i.test(g.title))).toBe(false);
    expect(newsAnswers().length).toBeGreaterThan(50);
  });

  const cases: [string, RegExp][] = [
    ['comment exporter en stl ?', /STL/],
    ['exporer en stl', /STL/],
    ['Comment faire un trou ?', /trou|PERCAGE/i],
    ['arrondir les angles', /Arrondir/],
    ['comment passer en 3d', /3D/],
    ['changer la couleur d’un objet', /couleur/i],
    ['comment faire un resort', /ressort/i],
    ['graver mon nom', /gravé|TEXTE3D/],
    ['la grille ne s’affiche pas', /Grille/i],
    ['quelle version ai-je', /version/i],
    ['zomer', /Zoom/i],
    ['imprimer le plan en PDF', /PDF/],
    ['combien de filament', /filament/i],
    ['faire une boîte creuse', /coque/i],
    ['récupérer mon dessin après un plantage', /plantage|RECUP/i],
    ['travailler à plusieurs sur le même projet', /PROJET/],
    ['le plan est en lecture seule', /lecture seule/i],
    ['sauvegarder tout le projet dans un seul fichier', /PROJETSAUVER/],
  ];
  for (const [q, re] of cases)
    it(`« ${q} »`, () => {
      const r = askHelp(reg, q);
      expect(r.confident).toBe(true);
      expect(`${r.answers[0]!.title} ${r.answers[0]!.text}`).toMatch(re);
      expect(r.answers.length).toBeGreaterThan(1);
    });

  it('propose les commandes à lancer', () => {
    expect(top('exporter en STL')!.cmds).toContain('EXPORTSTL');
    expect(top('percer une pièce')!.cmds[0]).toBe('PERCAGE');
  });

  it('pas de fausse certitude sur une question sans rapport', () => {
    expect(askHelp(reg, 'blabla truc machin').confident).toBe(false);
    expect(askHelp(reg, '   ').answers).toEqual([]);
  });

  it('indique où trouver une commande', () => {
    expect(locateCommand('EXPORTSTL')).toMatch(/Fichier › Exporter/);
    expect(askHelp(reg, 'EXPORTSTL', locateCommand).answers.find((a) => a.kind === 'command')?.source).toMatch(/menu Fichier/);
  });

  it('saisie inconnue : commandes proches', () => {
    expect(suggestCommands(reg, 'trou')).toContain('PERCAGE');
    const app = new AppHost(registerAll);
    app.processor.submit('arrondir');
    expect(app.lines.join('\n')).toMatch(/Commandes proches : .*RACCORD/);
  });

  it('commande QUESTION : ouvre l’aide sur la question', async () => {
    const app = new AppHost(registerAll);
    let asked: string | undefined;
    app.ui = { ...app.ui, showHelp: (q?: string) => void (asked = q) };
    app.processor.submit('QUESTION');
    await new Promise((r) => setTimeout(r, 0));
    app.processor.submit('comment faire un trou');
    await new Promise((r) => setTimeout(r, 0));
    expect(asked).toBe('comment faire un trou');
  });
});
