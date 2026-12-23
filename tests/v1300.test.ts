/**
 * 1.30.0 : bibliothèques pilotées par script et par un assistant IA (MCP) — valeurs nommées des
 * fenêtres (clé=valeur), fichier= / dossier=, pose d'un symbole par son nom avec options et
 * variante, outil bibliothèque, état du dessin avec les symboles posés, suppressions confirmées à
 * l'écran.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportXlib, libraries, loadLibraries, PERSO_LIB_ID, primeLibraries, resetBiblioCache, saveLibrary, findSymbol } from '../src/app/biblio';
import { AppHost, type FormSpec, type UiApi } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import type { BiblioFamily, BiblioLibrary } from '../src/core/biblio/library';
import type { Entity, NewEntity } from '../src/core/document/Document';
import type { KernelClient } from '../src/kernel/KernelClient';
import { parseScript, tokenize } from '../src/app/script/scriptParser';
import { answerForm, FieldBag, fieldKey } from '../src/app/script/scriptForms';
import { setScriptFileSource, formatReport } from '../src/app/script/ScriptRunner';
import { handleMcp } from '../src/app/mcp/mcpTools';
import { biblioInfo } from '../src/app/mcp/mcpBiblio';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

const kernel = { status: 'idle', busy: 0, generation: 0, onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const P = (x: number, y: number) => ({ x, y, z: 0 });
const square = { type: 'POLYLINE', points: [P(-5, 0), P(5, 0), P(5, 10), P(-5, 10)], closed: true, layer: 'SYM' } as NewEntity;
const disc = { type: 'CIRCLE', center: P(0, 0), radius: 4, layer: 'SYM' } as NewEntity;

/** Bibliothèque CVC de test : une bouche à deux variantes, un radiateur, deux « Té » homonymes. */
function cvc(): BiblioLibrary {
  const fam = (id: string, name: string, extra: Partial<BiblioFamily> = {}): BiblioFamily =>
    ({ id, name, trade: 'ventilation', type: 'Bouches', heightMm: 0, params: [], symbols: [{ block: id, variant: {}, layer: 'V_BOUCHES', entities: [square] }], ...extra }) as unknown as BiblioFamily;
  return {
    id: 'cvc',
    name: 'CVC',
    source: 'cvc.dwg',
    importedAt: 0,
    units: 4,
    layers: [{ name: 'V_BOUCHES', color: '#00ff00' }],
    families: [
      fam('bouche', 'Bouche hygro', {
        heightMm: 2200,
        tags: ['VMC'],
        params: [{ label: 'Alimentation', options: ['12V', '230V'] }],
        symbols: [
          { block: 'BOUCHE_HB_12V', variant: { Alimentation: '12V' }, layer: 'V_BOUCHES', entities: [square] },
          { block: 'BOUCHE_HB_230V', variant: { Alimentation: '230V' }, layer: 'V_BOUCHES', entities: [disc] },
        ],
      }),
      fam('radiateur', 'Radiateur acier', { trade: 'chauffage', type: 'Émetteurs' } as Partial<BiblioFamily>),
      fam('te1', 'Té égal'),
      fam('te2', 'Té égal'),
    ],
  } as BiblioLibrary;
}

type Insert = Extract<Entity, { type: 'UNDERLAY' }>;
const inserts = (app: AppHost) => app.doc.all().filter((e): e is Insert => e.type === 'UNDERLAY');
const blockOf = (app: AppHost, e: Insert) => app.doc.underlays[e.ref]!.name;

function newApp(): { app: AppHost; asked: { message: string; destructive?: boolean }[]; answer: { value: boolean } } {
  const app = new AppHost(registerAll, kernel);
  const asked: { message: string; destructive?: boolean }[] = [];
  const answer = { value: false };
  const ui: UiApi = {
    ...app.ui,
    confirm: async (message, _t, _l, opts) => {
      asked.push({ message, destructive: opts?.destructive });
      return answer.value;
    },
    form: async () => {
      throw new Error('fenêtre affichée pendant un script sans interface');
    },
  };
  app.ui = ui;
  return { app, asked, answer };
}

beforeEach(async () => {
  store.clear();
  resetBiblioCache();
  setScriptFileSource(null);
  // base IndexedDB vidée entre les tests
  await new Promise<void>((res) => {
    const r = indexedDB.deleteDatabase('xylform-biblio');
    r.onsuccess = r.onerror = r.onblocked = () => res();
  });
  resetBiblioCache();
});

describe('valeurs nommées dans les scripts', () => {
  it('clé=valeur et clé="valeur avec espaces" sont mises à part, les textes entre guillemets non', () => {
    const t = tokenize('BIBLIOAJOUTER $a 0,0 nom="Coude 45" onglet=CVC "L=120" 12"');
    expect(t.tokens).toEqual(['BIBLIOAJOUTER', '$a', '0,0', 'nom=Coude 45', 'onglet=CVC', 'L=120', '12"']);
    expect(t.quoted).toEqual([false, false, false, false, false, true, false]);
    const p = parseScript('x = BIBLIOAJOUTER $a 0,0 nom="Coude 45" onglet=CVC "L=120"');
    expect(p.lines[0]).toMatchObject({ name: 'x', command: 'BIBLIOAJOUTER', args: ['$a', '0,0', 'nom=Coude 45', 'onglet=CVC', 'L=120'], fields: { nom: 'Coude 45', onglet: 'CVC' }, fieldArgs: { 2: 'nom', 3: 'onglet' } });
    // chemins Windows entre guillemets
    expect(parseScript('BIBLIOIMPORT fichier="C:\\Plans\\Ma biblio.dwg"').lines[0]!.fields).toEqual({ fichier: 'C:\\Plans\\Ma biblio.dwg' });
    // les lignes sans valeur nommée ne changent pas
    expect(parseScript('TEXTE 0,0 5 0 "a = b"').lines[0]).toMatchObject({ args: ['0,0', '5', '0', 'a = b'] });
    expect(parseScript('TEXTE 0,0 5 0 "a = b"').lines[0]!.fields).toBeUndefined();
  });

  it('« clé=valeur » à une invite de texte reste une réponse (TEXTE 0,0 5 0 L=120)', async () => {
    const { app } = newApp();
    const r = await app.script.run('TEXTE 0,0 5 0 L=120', { headless: true });
    expect(formatReport(r)).toContain('sans erreur');
    expect(app.doc.all().find((e) => e.type === 'TEXT')).toMatchObject({ text: 'L=120' });
    // ailleurs qu'à une invite de texte, une valeur nommée qu'aucune fenêtre ne prend est signalée
    const bad = await app.script.run('CERCLE 0,0 rayon=5 5', { headless: true });
    expect(bad.lines[0]!.error).toMatch(/inutilisée\(s\) : rayon=.*aucune fenêtre/);
  });

  it('fenêtre remplie par clé (début du libellé), liste par libellé, case oui/non ; compte rendu des clés', () => {
    const spec: FormSpec = {
      title: 'Essai',
      fields: [
        { key: 'name', label: 'Nom', type: 'text', value: '' },
        { key: 'tab', label: 'Onglet', type: 'select', value: 'new', options: [{ value: 'T1', label: 'CVC' }, { value: 'new', label: 'Nouvel onglet…' }] },
        { key: 'newTab', label: 'Nom du nouvel onglet', type: 'text', value: 'Mes symboles' },
        { key: 'tags', label: 'Mots-clés (séparés par des virgules)', type: 'text', value: '' },
        { key: 'height', label: 'Hauteur Z de pose (mm)', type: 'number', value: 0, min: 0 },
        { key: 'others', label: 'Compter aussi les blocs hors bibliothèques', type: 'checkbox', value: false },
      ],
    };
    expect(spec.fields.map((f) => fieldKey(f, spec.fields))).toEqual(['nom', 'onglet', 'nomnouvel', 'mots', 'hauteur', 'compter']);
    const bag = new FieldBag({ nom: 'Coude 45', Onglet: 'cvc', motscles: 'pvc, évacuation', hauteur: '2,5', compter: 'oui' });
    const { values, report } = answerForm(spec, bag);
    expect(values).toEqual({ name: 'Coude 45', tab: 'T1', newTab: 'Mes symboles', tags: 'pvc, évacuation', height: 2.5, others: true });
    expect(bag.unused()).toEqual([]);
    expect(report).toContain('nom="Coude 45"');
    expect(report).toContain('nomnouvel="Mes symboles"');
    expect(() => answerForm(spec, new FieldBag({ onglet: 'Plomberie' }))).toThrow(/choix possibles « CVC », « Nouvel onglet… »/);
    expect(() => answerForm(spec, new FieldBag({ hauteur: '-1' }))).toThrow(/minimum/);
    expect(() => answerForm(spec, new FieldBag({ compter: 'peut-être' }))).toThrow(/oui ou non/);
  });
});

describe('pose d’un symbole par son nom (INSERERSYMBOLE, BIBLIOPOSER)', () => {
  it('nom exact, « Bibliothèque › Nom », nom de bloc, mots cherchés ; erreur si introuvable ou ambigu', () => {
    primeLibraries([cvc()]);
    const ok = (t: string) => {
      const r = findSymbol(t);
      if ('error' in r) throw new Error(r.error);
      return `${r.family.name}${r.symbol ? ` / ${r.symbol.block}` : ''}`;
    };
    expect(ok('bouche HYGRO')).toBe('Bouche hygro');
    expect(ok('CVC › Bouche hygro')).toBe('Bouche hygro');
    expect(ok('bouche_hb_230v')).toBe('Bouche hygro / BOUCHE_HB_230V');
    expect(ok('radiateur acier')).toBe('Radiateur acier');
    expect(ok('acier')).toBe('Radiateur acier');
    expect(ok('vmc')).toBe('Bouche hygro');
    expect((findSymbol('Té égal') as { error: string }).error).toMatch(/désigne 2 symboles/);
    expect((findSymbol('Chaudière') as { error: string }).error).toMatch(/introuvable/);
  });

  it('options R, H, E, V et plusieurs points, sur une seule ligne de script', async () => {
    const { app } = newApp();
    primeLibraries([cvc()]);
    const r = await app.script.run('b = INSERERSYMBOLE "CVC › Bouche hygro" R 90 H 2500 V 230V 100,0 200,0 ""', { headless: true });
    expect(formatReport(r)).toContain('sans erreur');
    const ins = inserts(app);
    expect(ins).toHaveLength(2);
    expect(ins.map((e) => e.position)).toEqual([{ x: 100, y: 0, z: 2500 }, { x: 200, y: 0, z: 2500 }]);
    expect(ins[0]!.rotation).toBeCloseTo(Math.PI / 2);
    expect(ins.map((e) => blockOf(app, e))).toEqual(['BOUCHE_HB_230V', 'BOUCHE_HB_230V']);
    expect(ins[0]!.layer).toBe('V_BOUCHES');
    expect(app.script.names.get('b')).toEqual(ins.map((e) => e.handle));
  });

  it('BIBLIOPOSER demande le nom quand rien n’est choisi dans la palette ; erreur visible si introuvable', async () => {
    const { app } = newApp();
    primeLibraries([cvc()]);
    let r = await app.script.run('BIBLIOPOSER BOUCHE_HB_12V 0,0 ""', { headless: true });
    expect(r.ok).toBe(true);
    expect(blockOf(app, inserts(app)[0]!)).toBe('BOUCHE_HB_12V');
    expect(inserts(app)[0]!.position.z).toBe(2200);
    r = await app.script.run('INSERERSYMBOLE "Chaudière murale" 0,0', { headless: true });
    expect(r.ok).toBe(false);
    expect(r.lines[0]!.error).toMatch(/introuvable/);
    r = await app.script.run('INSERERSYMBOLE "Té égal" 0,0', { headless: true });
    expect(r.lines[0]!.error).toMatch(/désigne 2 symboles/);
    r = await app.script.run('INSERERSYMBOLE "Bouche hygro" V 400V 0,0', { headless: true });
    expect(r.lines[0]!.error).toMatch(/Variante « 400V » introuvable/);
  });
});

describe('ajouter, importer, dossier par script', () => {
  it('BIBLIOAJOUTER : nom, onglet, groupe, mots-clés et hauteur sur la ligne', async () => {
    const { app } = newApp();
    await loadLibraries();
    const r = await app.script.run(
      ['c = CERCLE 10,10 5', 'BIBLIOAJOUTER $c 10,10 nom="Regard Ø100" groupe=Réseaux motscles="regard, pvc" hauteur=0 nomnouvel=Plomberie'].join('\n'),
      { headless: true },
    );
    expect(formatReport(r, true)).toContain('Fenêtre « Nouveau symbole de bibliothèque »');
    expect(r.ok).toBe(true);
    await loadLibraries();
    const fam = libraries()!.find((l) => l.id === PERSO_LIB_ID)!.families.find((f) => f.name === 'Regard Ø100')!;
    expect(fam).toMatchObject({ type: 'Réseaux', tags: ['regard', 'pvc'] });
    expect(JSON.parse(store.get('xylform.biblio.tabs')!).tabs.some((t: { name: string }) => t.name === 'Plomberie')).toBe(true);
    // une clé inconnue est une erreur qui donne les clés possibles
    const bad = await app.script.run('c2 = CERCLE 0,0 5\nBIBLIOAJOUTER $c2 0,0 nom=X couleur=rouge', { headless: true });
    expect(bad.lines[1]!.error).toMatch(/inutilisée\(s\) : couleur= .*nom, onglet, nomnouvel, groupe, mots, hauteur/);
    // sans nom, le symbole n'est pas créé et le compte rendu le dit
    const none = await app.script.run('c3 = CERCLE 0,0 5\nBIBLIOAJOUTER $c3 0,0', { headless: true });
    expect(none.lines[1]!.messages.join('\n')).toMatch(/nom vide/);
  });

  it('BIBLIOIMPORT fichier=… (.xlib) et erreur claire sans chemin', async () => {
    const { app } = newApp();
    const bytes = await exportXlib([cvc()]);
    const read: string[] = [];
    setScriptFileSource({ read: async (p) => (read.push(p), bytes) });
    let r = await app.script.run('BIBLIOIMPORT', { headless: true });
    expect(r.lines[0]!.error).toMatch(/fichier="/);
    r = await app.script.run('BIBLIOIMPORT fichier="C:\\Biblios\\cvc.xlib"', { headless: true });
    expect(formatReport(r)).toContain('sans erreur');
    expect(read).toEqual(['C:\\Biblios\\cvc.xlib']);
    await loadLibraries();
    expect(libraries()!.map((l) => l.name)).toContain('CVC');
    r = await app.script.run('BIBLIOIMPORT fichier="C:\\plan.pdf"', { headless: true });
    expect(r.lines[0]!.error).toMatch(/fichier attendu/);
  });

  it('BIBLIODOSSIER dossier=… : un symbole par fichier, sous-dossiers = groupes', async () => {
    const { app } = newApp();
    const dxf = (r: number) => ['0', 'SECTION', '2', 'ENTITIES', '0', 'CIRCLE', '8', '0', '10', '0', '20', '0', '30', '0', '40', String(r), '0', 'ENDSEC', '0', 'EOF'].join('\n');
    const files: Record<string, string> = { 'Regard.dxf': dxf(5), 'Sanitaires/WC.dxf': dxf(8), 'notes.txt': 'x' };
    setScriptFileSource({
      read: async (p) => new TextEncoder().encode(files[p.replace(/^D:\\Symboles\\/, '').replace(/\\/g, '/')]!),
      list: async (d) => (expect(d).toBe('D:\\Symboles'), Object.keys(files)),
    });
    const r = await app.script.run('BIBLIODOSSIER dossier="D:\\Symboles\\" nom="Réseaux EU"', { headless: true });
    expect(formatReport(r, true)).toContain('sans erreur');
    await loadLibraries();
    const lib = libraries()!.find((l) => l.name === 'Réseaux EU')!;
    expect(lib.families.map((f) => [f.name, f.type]).sort()).toEqual([['Regard', 'Réseaux EU'], ['WC', 'Sanitaires']]);
  });
});

describe('suppressions : toujours confirmées à l’écran', () => {
  it('BIBLIORETIRER par l’IA : la vraie fenêtre s’affiche ; refusée = rien supprimé', async () => {
    const { app, asked, answer } = newApp();
    await saveLibrary(cvc());
    await saveLibrary({ ...cvc(), id: 'elec', name: 'Élec' });
    answer.value = false;
    let r = await app.script.run('BIBLIORETIRER CVC', { headless: true });
    expect(asked).toHaveLength(1);
    expect(asked[0]!).toMatchObject({ destructive: true });
    expect(asked[0]!.message).toMatch(/^Demande de l'assistant IA/);
    expect(r.lines[0]!.messages.join('\n')).toMatch(/Refusé à l’écran/);
    expect((await loadLibraries()).map((l) => l.name).sort()).toEqual(['CVC', 'Élec']);
    answer.value = true;
    r = await app.script.run('BIBLIORETIRER CVC', { headless: true });
    expect((await loadLibraries()).map((l) => l.name)).toEqual(['Élec']);
  });

  it('les autres confirmations (export) restent automatiques sans interface', async () => {
    const { app, asked } = newApp();
    expect(await app.ui.confirm('x')).toBe(false); // l'interface de test
    const r = await app.script.run('ZOOM E', { headless: true });
    expect(r.ok).toBe(true);
    expect(asked).toHaveLength(1);
  });
});

describe('connexion IA : outil bibliothèque et état du dessin', () => {
  it('vue d’ensemble, recherche, onglet, fiche d’un symbole', async () => {
    await saveLibrary(cvc());
    resetBiblioCache();
    const all = await biblioInfo({});
    expect(all.text).toMatch(/« CVC » : 4 symbole\(s\), 5 variante\(s\)/);
    expect(all.text).toMatch(/Onglets de la palette : Électricité \(0\), CVC \(\d+\)/);
    const s = await biblioInfo({ recherche: 'bouche 230v' });
    expect(s.text).toContain('« CVC › Bouche hygro »');
    expect(s.text).toContain('2 variantes (12V ; 230V)');
    const d = await biblioInfo({ symbole: 'Bouche hygro' });
    expect(d.text).toContain('230V — bloc « BOUCHE_HB_230V » : 2D 8 × 8');
    expect(d.text).toContain('INSERERSYMBOLE "CVC › Bouche hygro" R 90 H 2200');
    expect((await biblioInfo({ symbole: 'Té égal' })).isError).toBe(true);
    expect((await biblioInfo({ onglet: 'CVC' })).text).toMatch(/Onglet « CVC »/);
  });

  it('handleMcp : xylform_bibliotheque, puis l’état liste les symboles posés avec leur bibliothèque', async () => {
    const { app } = newApp();
    await saveLibrary(cvc());
    resetBiblioCache();
    const req = (tool: string, args: Record<string, unknown> = {}) => handleMcp(app, { id: 1, tool, args, outputDir: '/tmp' }, null);
    const b = await req('xylform_bibliotheque', { recherche: 'radiateur' });
    expect(b.content[0]).toMatchObject({ type: 'text' });
    expect((b.content[0] as { text: string }).text).toContain('« CVC › Radiateur acier »');
    const r = await req('xylform_executer_script', { script: 'INSERERSYMBOLE "Bouche hygro" 100,50 ""' });
    expect(r.isError).toBe(false);
    const etat = await req('xylform_etat');
    const t = (etat.content[0] as { text: string }).text;
    expect(t).toMatch(/Symboles posés \(blocs\) : 1/);
    expect(t).toMatch(/1 × « CVC › Bouche hygro » \(bloc BOUCHE_HB_12V\), calque V_BOUCHES : \w+ @100,50,2200/);
  });
});

describe('ligne de commande : hauteur réglable à la souris', () => {
  it('le bord tiré change le nombre de lignes, borné à 70 % de la fenêtre (60 au plus)', async () => {
    const { draggedLines, maxHistoryLines } = await import('../src/ui/CommandLine');
    expect(draggedLines(3, -160, 1000)).toBe(13); // 160 px vers le haut = 10 lignes de plus
    expect(draggedLines(3, 200, 1000)).toBe(1);
    expect(maxHistoryLines(1000)).toBe(43);
    expect(maxHistoryLines(3000)).toBe(60);
    expect(draggedLines(3, -5000, 1000)).toBe(43);
  });

  it('le réglage est gardé (réglages enregistrés)', () => {
    const { app } = newApp();
    app.set('historyLines', 12);
    expect(JSON.parse(store.get('sebcad.settings')!).historyLines).toBe(12);
  });
});
