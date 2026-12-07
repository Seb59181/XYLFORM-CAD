/**
 * Éditeur de texte multiligne (MTEXT, MODIFTEXTE, double-clic sur un texte) : contenu sur
 * plusieurs paragraphes, hauteur, largeur du cadre (retour à la ligne automatique), gras,
 * italique, souligné, justification (9 points), interligne, facteur de largeur, masque de fond.
 * Ctrl+Entrée valide, Échap annule ; Entrée seule passe à la ligne.
 */
import { useEffect, useRef, useState } from 'react';
import type { TextEditState } from '../app/AppHost';
import type { TextAlign, TextVAlign } from '../core/document/Document';
import { Frame, useKeys } from './Dialogs';
import { AUTO_FIELDS, DRAWING_PROPS, fieldCode, LAYOUT_FIELDS } from '../core/fields';

const SYMBOLS: [string, string][] = [
  ['Ø', 'Diamètre'],
  ['°', 'Degré'],
  ['±', 'Plus ou moins'],
  ['²', 'Carré'],
  ['³', 'Cube'],
  ['≈', 'Environ'],
  ['≤', 'Inférieur ou égal'],
  ['≥', 'Supérieur ou égal'],
  ['×', 'Multiplié'],
  ['µ', 'Micro'],
  ['€', 'Euro'],
];

const V_ROWS: TextVAlign[] = ['top', 'middle', 'bottom'];
const H_COLS: TextAlign[] = ['left', 'center', 'right'];
const V_LABEL: Record<TextVAlign, string> = { top: 'haut', middle: 'milieu', bottom: 'bas', baseline: 'ligne de base' };
const H_LABEL: Record<TextAlign, string> = { left: 'gauche', center: 'centre', right: 'droite' };

export function TextEditorDialog({ initial, title, onDone }: { initial: TextEditState; title: string; onDone: (v: TextEditState | null) => void }) {
  const [st, setSt] = useState<TextEditState>(initial);
  const area = useRef<HTMLTextAreaElement>(null);
  const set = <K extends keyof TextEditState>(k: K, v: TextEditState[K]) => setSt((s) => ({ ...s, [k]: v }));
  const num = (k: 'height' | 'boxWidth' | 'lineSpacing' | 'widthFactor' | 'rotation', min: number) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = parseFloat(e.target.value.replace(',', '.'));
    if (Number.isFinite(v) && v >= min) set(k, v);
  };
  useEffect(() => {
    area.current?.focus();
    area.current?.select();
  }, []);
  const ok = () => st.text.trim() && onDone(st);
  // Entrée dans un champ (hors zone de texte) ou Ctrl+Entrée partout : valider
  useKeys(ok, () => onDone(null));
  const insert = (s: string) => {
    const t = area.current;
    if (!t) return set('text', st.text + s);
    const a = t.selectionStart, b = t.selectionEnd;
    const next = st.text.slice(0, a) + s + st.text.slice(b);
    set('text', next);
    requestAnimationFrame(() => {
      t.focus();
      t.selectionStart = t.selectionEnd = a + s.length;
    });
  };
  const preview: React.CSSProperties = {
    fontWeight: st.bold ? 700 : 400,
    fontStyle: st.italic ? 'italic' : 'normal',
    textDecoration: st.underline ? 'underline' : 'none',
    textAlign: st.align,
    lineHeight: `${(5 / 3) * st.lineSpacing * 0.716}em`,
  };
  return (
    <Frame
      title={title}
      wide
      className="text-editor"
      onClose={() => onDone(null)}
      footer={
        <>
          <span className="te-hint">Ctrl+Entrée pour valider</span>
          <button className="primary" disabled={!st.text.trim()} onClick={ok}>
            OK
          </button>
          <button onClick={() => onDone(null)}>Annuler</button>
        </>
      }
    >
      <div className="te-bar">
        <button className={st.bold ? 'on' : ''} title="Gras" onClick={() => set('bold', !st.bold)}>
          <b>G</b>
        </button>
        <button className={st.italic ? 'on' : ''} title="Italique" onClick={() => set('italic', !st.italic)}>
          <i>I</i>
        </button>
        <button className={st.underline ? 'on' : ''} title="Souligné" onClick={() => set('underline', !st.underline)}>
          <u>S</u>
        </button>
        <span className="te-sep" />
        <span className="te-lbl">Accroche</span>
        <div className="te-just" title="Point d'accroche (justification)">
          {V_ROWS.map((v) =>
            H_COLS.map((h) => (
              <button
                key={`${v}${h}`}
                className={(st.valign === v || (v === 'bottom' && st.valign === 'baseline')) && st.align === h ? 'on' : ''}
                title={`En ${V_LABEL[v]} à ${H_LABEL[h]}`}
                onClick={() => setSt((s) => ({ ...s, align: h, valign: v }))}
              />
            )),
          )}
        </div>
        <span className="te-sep" />
        <select value="" title="Insérer un symbole" onChange={(e) => e.target.value && insert(e.target.value)}>
          <option value="">Symbole…</option>
          {SYMBOLS.map(([c, l]) => (
            <option key={c} value={c}>
              {c} {l}
            </option>
          ))}
        </select>
        <select value="" title="Insérer un champ : valeur mise à jour toute seule (propriétés du dessin, fichier, date ; échelle et feuille dans un cartouche)" onChange={(e) => e.target.value && insert(fieldCode(e.target.value))}>
          <option value="">Champ…</option>
          {[...DRAWING_PROPS, ...AUTO_FIELDS, ...LAYOUT_FIELDS].map((f) => (
            <option key={f.key} value={f.key}>
              {f.label}
            </option>
          ))}
        </select>
        <label className={`te-check ${st.mask ? 'on' : ''}`} title="Le texte cache ce qui est derrière lui">
          <input type="checkbox" checked={st.mask} onChange={(e) => set('mask', e.target.checked)} /> Masque de fond
        </label>
      </div>
      <div className="te-fields">
        <label>
          Hauteur
          <input type="number" min={0.01} step={0.5} defaultValue={st.height} onChange={num('height', 0.001)} />
        </label>
        <label title="0 : pas de retour à la ligne automatique">
          Largeur du cadre
          <input type="number" min={0} step={10} defaultValue={st.boxWidth} onChange={num('boxWidth', 0)} />
        </label>
        <label>
          Interligne
          <input type="number" min={0.25} max={4} step={0.1} defaultValue={st.lineSpacing} onChange={num('lineSpacing', 0.25)} />
        </label>
        <label>
          Largeur des caractères
          <input type="number" min={0.1} max={4} step={0.05} defaultValue={st.widthFactor} onChange={num('widthFactor', 0.1)} />
        </label>
        <label>
          Rotation (°)
          <input type="number" step={15} defaultValue={st.rotation} onChange={num('rotation', -3600)} />
        </label>
      </div>
      <textarea
        ref={area}
        className="te-area"
        style={preview}
        value={st.text}
        spellCheck
        rows={8}
        placeholder="Tapez le texte ; Entrée passe à la ligne."
        onChange={(e) => set('text', e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            ok();
          }
        }}
      />
    </Frame>
  );
}
