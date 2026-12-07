import { describe, expect, it } from 'vitest';
import { DrawingDocument, type Entity } from '../src/core/document/Document';
import { textLayout, textLines, textWidth } from '../src/core/entities/geometry';
import { writeDxf2000 } from '../src/io/dxf2000';
import { readDxf } from '../src/io/dxf';
import { textEditState, textFields } from '../src/app/commands/draw';

type Text = Extract<Entity, { type: 'TEXT' }>;

describe('Texte multiligne', () => {
  it('retour à la ligne automatique à la largeur du cadre', () => {
    const e = { text: 'Mur porteur en béton armé de vingt centimètres\nDeuxième paragraphe', height: 2.5, boxWidth: 40 };
    const lines = textLines(e);
    expect(lines.length).toBeGreaterThan(2);
    expect(lines[lines.length - 1]).toBe('Deuxième paragraphe');
    for (const l of lines.slice(0, -1)) expect(textWidth(l, 2.5) <= 40 * 1.02 || !l.includes(' ')).toBe(true);
    expect(textLayout(e).lines).toEqual(lines);
    // sans cadre : paragraphes tels quels
    expect(textLines({ ...e, boxWidth: undefined })).toHaveLength(2);
  });

  it('éditeur : aller-retour des champs, valeurs par défaut non stockées', () => {
    const st = textEditState({ text: 'a\nb', height: 3, bold: true, boxWidth: 50, rotation: Math.PI / 2 });
    expect(st.rotation).toBeCloseTo(90);
    const f = textFields(st);
    expect(f.bold).toBe(true);
    expect(f.italic).toBeUndefined();
    expect(f.align).toBeUndefined();
    expect(f.boxWidth).toBe(50);
    expect(f.rotation).toBeCloseTo(Math.PI / 2);
  });

  it('DXF 2000 : MTEXT avec cadre, gras, souligné, relu à l’identique', () => {
    const doc = new DrawingDocument();
    doc.addEntity({ type: 'TEXT', position: { x: 0, y: 0, z: 0 }, height: 2.5, rotation: 0, valign: 'top', text: 'Un texte assez long pour être coupé dans son cadre {é}', boxWidth: 30, bold: true, underline: true });
    const dxf = writeDxf2000({ entities: doc.all(), layers: doc.layers });
    expect(dxf).toContain('MTEXT');
    expect(dxf).toContain('\\fArial|b1|i0');
    const t = readDxf(dxf).entities.find((e) => e.type === 'TEXT') as Text;
    expect(t.text).toBe('Un texte assez long pour être coupé dans son cadre {é}');
    expect(t.boxWidth).toBe(30);
    expect(t.bold).toBe(true);
    expect(t.underline).toBe(true);
    expect(t.italic).toBeUndefined();
    expect(t.valign).toBe('top');
  });
});
