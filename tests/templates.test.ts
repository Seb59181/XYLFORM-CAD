/**
 * Champs %<NOM>%, propriétés du dessin, cartouche à champs des présentations, gabarits.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { createTitleBlock } from '../src/app/commands/templates';
import { frameItems, layoutResolver, newLayout, titleBlockEntities } from '../src/app/layouts';
import { applyTemplate, BUILTIN_TEMPLATES, putTemplate, readTemplates, templateBytes, toBase64 } from '../src/app/templates';
import type { Entity } from '../src/core/document/Document';
import { expandFields, fieldResolver, hasFields } from '../src/core/fields';
import { textLines } from '../src/core/entities/geometry';
import { loadProject, saveProject } from '../src/io/project';
import { writeDxf2000 } from '../src/io/dxf2000';
import type { KernelClient } from '../src/kernel/KernelClient';

const kernel = { status: 'idle', busy: 0, generation: 0, onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;

type Text = Extract<Entity, { type: 'TEXT' }>;

beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined') {
    const m = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, String(v)),
      removeItem: (k: string) => void m.delete(k),
      clear: () => m.clear(),
    };
  }
});

describe('Champs', () => {
  it('remplace les codes, alias anglais, inconnu = ####, propriété vide = rien', () => {
    const r = fieldResolver({ TITRE: 'Maison Dupont', INDICE: 'B', LOT: 'CVC' }, 'plan-rdc.xcad', new Date(2026, 11, 7));
    expect(expandFields('%<TITRE>% — ind. %<rev>%', r)).toBe('Maison Dupont — ind. B');
    expect(expandFields('%<FICHIER>% / %<NOMFICHIER>%', r)).toBe('plan-rdc / plan-rdc.xcad');
    expect(expandFields('%<DATE>% %<ANNEE>%', r)).toBe('07/12/2026 2026');
    expect(expandFields('%<lot>%', r)).toBe('CVC');
    expect(expandFields('[%<CLIENT>%]', r)).toBe('[]');
    expect(expandFields('%<NIMPORTE>%', r)).toBe('####');
    expect(hasFields('100 %')).toBe(false);
    expect(expandFields('sans champ', r)).toBe('sans champ');
  });

  it('les textes du dessin affichent les propriétés, et les suivent', () => {
    const app = new AppHost(registerAll, kernel);
    app.doc.setProps({ TITRE: 'Chaufferie' });
    const t = { type: 'TEXT' as const, text: 'Plan : %<TITRE>%', height: 2.5 };
    expect(textLines(t)).toEqual(['Plan : Chaufferie']);
    app.doc.setProps({ TITRE: 'Sous-station' });
    expect(textLines(t)).toEqual(['Plan : Sous-station']);
    app.doc.undo();
    expect(app.doc.props.TITRE).toBe('Chaufferie');
  });

  it('export DXF : valeurs des champs écrites', () => {
    const app = new AppHost(registerAll, kernel);
    app.doc.setProps({ AUTEUR: 'S. L.' });
    app.addEntity({ type: 'TEXT', position: { x: 0, y: 0, z: 0 }, height: 2.5, text: 'Auteur : %<AUTEUR>%', rotation: 0 });
    const dxf = writeDxf2000({ entities: app.doc.all(), layers: app.doc.layers });
    expect(dxf).toContain('Auteur : S. L.');
    expect(dxf).not.toContain('%<AUTEUR>%');
  });
});

describe('Cartouche à champs', () => {
  it('se remplit avec la feuille et les propriétés ; valeurs propres à la feuille', () => {
    const app = new AppHost(registerAll, kernel);
    app.doc.setProps({ TITRE: 'Plan de chauffage', CLIENT: 'Mairie', INDICE: 'C', NUMERO: 'CH-01' });
    const id = createTitleBlock(app);
    const l = { ...newLayout(app, { format: 'A3' }), title: '', titleBlock: id };
    app.doc.putLayout(l);
    const texts = () => titleBlockEntities(app, app.doc.printLayout(l.id)!, app.doc.underlays[id]!, '2/3').filter((e): e is Text => e.type === 'TEXT').map((e) => e.text);
    const t = texts();
    expect(t).toContain('Plan de chauffage');
    expect(t).toContain('Mairie');
    expect(t).toContain('C');
    expect(t).toContain('CH-01');
    expect(t).toContain('A3');
    expect(t).toContain('2 / 3');
    expect(t.some((s) => s.includes('%<'))).toBe(false);
    // valeur propre à cette feuille
    app.doc.putLayout({ ...app.doc.printLayout(l.id)!, fields: { TITRE: 'Plan du sous-sol' } });
    expect(texts()).toContain('Plan du sous-sol');
    // titre de la présentation prioritaire sur celui du dessin
    app.doc.putLayout({ ...app.doc.printLayout(l.id)!, fields: {}, title: 'Étage' });
    expect(texts()).toContain('Étage');
    // le cartouche est posé au coin bas droit du cadre (420 − 10, 10)
    const frame = titleBlockEntities(app, app.doc.printLayout(l.id)!, app.doc.underlays[id]!).find((e) => e.type === 'POLYLINE') as Extract<Entity, { type: 'POLYLINE' }>;
    expect(Math.max(...frame.points.map((p) => p.x))).toBeCloseTo(410, 3);
    expect(Math.min(...frame.points.map((p) => p.y))).toBeCloseTo(10, 3);
    expect(frameItems(app, app.doc.printLayout(l.id)!, '1/1').some((it) => it.kind === 'text' && it.text === 'Étage')).toBe(true);
    expect(layoutResolver(app, app.doc.printLayout(l.id)!)('FORMAT')).toBe('A3');
  });

  it('cartouche standard : champs du dessin (titre, indice)', () => {
    const app = new AppHost(registerAll, kernel);
    app.doc.setProps({ TITRE: 'Réseau EU', INDICE: 'A' });
    const l = { ...newLayout(app, {}), title: '' };
    const texts = frameItems(app, l, '1/1').flatMap((it) => (it.kind === 'text' ? [it.text] : []));
    expect(texts).toContain('Réseau EU');
    expect(texts.some((s) => s.includes('Ind. A'))).toBe(true);
  });

  it('propriétés, cartouche et valeurs de feuille relus depuis le .xcad', async () => {
    const app = new AppHost(registerAll, kernel);
    app.doc.setProps({ TITRE: 'X', PHASE: 'DCE' });
    const id = createTitleBlock(app);
    app.doc.putLayout({ ...newLayout(app, {}), titleBlock: id, fields: { NUMERO: '12' } });
    const other = new AppHost(registerAll, kernel);
    await loadProject(other, await saveProject(app), 'y.xcad');
    expect(other.doc.props).toEqual({ TITRE: 'X', PHASE: 'DCE' });
    expect(other.doc.layouts[0]?.titleBlock).toBe(id);
    expect(other.doc.layouts[0]?.fields).toEqual({ NUMERO: '12' });
    expect(other.doc.underlays[id]?.name).toBe('Cartouche');
  });
});

describe('Gabarits', () => {
  it('gabarits fournis : calques, cartouche, feuille, dessin « non modifié »', async () => {
    const app = new AppHost(registerAll, kernel);
    for (const b of BUILTIN_TEMPLATES.filter((t) => t.build)) {
      app.newTab();
      expect(await applyTemplate(app, b.name)).toBe(true);
      expect(app.doc.layouts).toHaveLength(1);
      const l = app.doc.layouts[0]!;
      expect(l.titleBlock && app.doc.underlays[l.titleBlock]?.kind).toBe('block');
      expect(app.doc.layers.length).toBeGreaterThan(4);
      expect(app.doc.dirty).toBe(false);
      expect(app.doc.canUndo).toBe(false);
    }
  });

  it('enregistrer comme gabarit sans les objets, puis nouveau dessin', async () => {
    const app = new AppHost(registerAll, kernel);
    app.doc.addLayer('Gaines');
    app.addEntity({ type: 'LINE', start: { x: 0, y: 0, z: 0 }, end: { x: 10, y: 0, z: 0 } });
    app.doc.setProps({ SOCIETE: 'Bureau d’études' });
    const id = createTitleBlock(app);
    app.doc.putLayout({ ...newLayout(app, {}), titleBlock: id });
    const data = await templateBytes(app, false);
    expect(putTemplate({ name: 'BE fluides', data: toBase64(data), savedAt: 1 })).toBe(true);
    expect(readTemplates().map((t) => t.name)).toContain('BE fluides');
    app.newTab();
    const name = app.doc.fileName;
    expect(await applyTemplate(app, 'BE fluides')).toBe(true);
    expect(app.doc.fileName).toBe(name);
    expect(app.doc.size).toBe(0);
    expect(app.doc.props.SOCIETE).toBe('Bureau d’études');
    expect(app.doc.layouts[0]?.titleBlock).toBe(id);
    expect(app.doc.dirty).toBe(false);
  });
});
