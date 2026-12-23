/**
 * Ligne de commande flottante : historique, invite avec options cliquables,
 * autocomplétion des commandes et des options, historique des saisies (↑ ↓).
 * Hauteur de l'historique : bord du haut à tirer à la souris (gardée d'une session à l'autre,
 * double-clic = 3 lignes), F2 ou ▴ pour l'agrandir d'un coup.
 */
import { biblioTab } from '../app/commands/biblio';
import { dynLayout, tabDyn } from '../core/commands/dynInput';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Keyword } from '../core/commands/types';
import { useHost } from './context';

let inputEl: HTMLInputElement | null = null;

/** Hauteur d'une ligne d'historique (px, cf. .cmd-history). */
export const HISTORY_LINE_PX = 16;
/** Nombre de lignes d'historique le plus grand : 70 % de la fenêtre, au plus 60. */
export const maxHistoryLines = (windowHeight: number): number => Math.max(1, Math.min(60, Math.floor((windowHeight * 0.7) / HISTORY_LINE_PX)));
/** Lignes visibles après avoir tiré le bord du haut de `dy` px (vers le haut = négatif). */
export const draggedLines = (start: number, dy: number, windowHeight: number): number =>
  Math.max(1, Math.min(maxHistoryLines(windowHeight), Math.round(start - dy / HISTORY_LINE_PX)));

/** Donne le focus à la ligne de commande (frappe au clavier n'importe où). */
export function focusCommandLine(): void {
  inputEl?.focus();
}

export function isCommandLine(el: EventTarget | null): boolean {
  return !!el && el === inputEl;
}

/** Découpe l'invite en texte et options « [A/B/C] » cliquables. */
export function PromptText({ text, keywords, onKeyword }: { text: string; keywords?: Keyword[]; onKeyword: (k: string) => void }) {
  const m = /^(.*?)\[([^\]]+)\](.*)$/s.exec(text);
  if (!m || !keywords?.length) return <span>{text}</span>;
  const tokens = m[2]!.split('/');
  return (
    <span>
      {m[1]}[
      {tokens.map((t, i) => (
        <span key={i}>
          {i > 0 && '/'}
          <span className="kw" onMouseDown={(e) => e.preventDefault()} onClick={() => onKeyword(t)} title={keywords.find((k) => k.local === t)?.description}>
            {t}
          </span>
        </span>
      ))}
      ]{m[3]}
    </span>
  );
}

export function CommandLine() {
  const app = useHost(['log', 'prompt', 'input', 'command', 'settings']);
  const [expanded, setExpanded] = useState(false);
  const [sel, setSel] = useState(-1);
  const ref = useRef<HTMLInputElement>(null);
  const histRef = useRef<HTMLDivElement>(null);
  const proc = app.processor;
  const spec = app.activeSpec;
  const value = app.input;

  useEffect(() => {
    inputEl = ref.current;
    return () => {
      inputEl = null;
    };
  }, []);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        setExpanded((x) => !x);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  useEffect(() => {
    if (histRef.current) histRef.current.scrollTop = histRef.current.scrollHeight;
  }, [app.lines.length, expanded]);

  const suggestions = useMemo(() => (value.trim() ? proc.suggest(value).slice(0, 8) : []), [value, spec, proc]);
  useEffect(() => setSel(-1), [value, spec]);

  const submit = (raw: string) => {
    let text = raw;
    if (proc.isIdle && text.trim() && !text.trim().startsWith("'")) {
      if (!app.registry.resolve(text.trim()) && suggestions.length) text = suggestions[sel >= 0 ? sel : 0]!.insert;
    } else if (sel >= 0 && suggestions[sel]) text = suggestions[sel].insert;
    app.setInput('');
    proc.history.reset();
    proc.submit(text);
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || (e.key === ' ' && spec?.kind !== 'string')) {
      e.preventDefault();
      submit(value);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      // module métier : Tab tourne de 90° le symbole en cours de pose ou les symboles sélectionnés
      if (!value.trim() && !e.shiftKey && biblioTab(app)) return;
      // saisie dynamique à deux cases : Tab passe de la longueur à l'angle (ou de X à Y)
      const layout = app.settings.dyn ? dynLayout(spec, app.settings.dynRelative) : null;
      if (layout && (!suggestions.length || /^[\d.\-+(]/.test(value.trim()))) {
        app.setInput(tabDyn(value, layout.mode));
        return;
      }
      const s = suggestions[sel >= 0 ? sel : 0];
      if (s) app.setInput(s.insert);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (suggestions.length && value.trim()) {
        setSel((i) => (e.key === 'ArrowDown' ? (i + 1) % suggestions.length : (i - 1 + suggestions.length) % suggestions.length));
        return;
      }
      const h = e.key === 'ArrowUp' ? proc.history.previous(value) : proc.history.next();
      if (h !== undefined) app.setInput(h);
    }
  };

  const lines = Math.max(1, Math.round(app.settings.historyLines) || 3);
  const visible = expanded ? app.lines.slice(-200) : app.lines.slice(-lines);
  /** Bord du haut tiré à la souris : nombre de lignes d'historique (réglage gardé). */
  const onGrip = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const y0 = e.clientY;
    // depuis l'historique agrandi (F2) : on part de sa hauteur affichée
    const start = expanded && histRef.current ? Math.max(1, Math.round(histRef.current.clientHeight / HISTORY_LINE_PX)) : lines;
    setExpanded(false);
    let last = lines;
    const move = (ev: PointerEvent) => {
      const n = draggedLines(start, ev.clientY - y0, window.innerHeight);
      if (n !== last) app.set('historyLines', (last = n));
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  return (
    <div className={`cmdline ${expanded ? 'expanded' : ''}`} style={{ ['--hist-lines' as string]: lines }} onMouseDown={(e) => e.target !== ref.current && e.preventDefault()}>
      <div className="cmd-grip" title="Tirer pour changer la hauteur de l’historique (double-clic : 3 lignes)" onPointerDown={onGrip} onDoubleClick={() => app.set('historyLines', 3)} />
      <div className="cmd-history" ref={histRef} onClick={() => ref.current?.focus()}>
        {visible.map((l, i) => (
          <div key={app.lines.length - visible.length + i} className={l.startsWith('Commande:') ? 'h-cmd' : l.startsWith('Erreur') || l.startsWith('Commande inconnue') ? 'h-err' : ''}>
            {l}
          </div>
        ))}
      </div>
      {suggestions.length > 0 && (
        <div className="cmd-suggest">
          {suggestions.map((s, i) => (
            <div
              key={s.name + s.insert}
              className={i === sel ? 'on' : ''}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                app.setInput('');
                proc.submit(s.insert);
              }}
            >
              <b>{s.insert}</b>
              {'matchedAlias' in s && s.matchedAlias && <span className="alias">({s.matchedAlias})</span>}
              {s.description && <span className="desc">{s.description}</span>}
            </div>
          ))}
        </div>
      )}
      <div className="cmd-input">
        <button className="cmd-btn" title="Annuler la commande (Échap)" onClick={() => proc.cancel()}>
          ✕
        </button>
        <button className="cmd-btn" title="Historique (F2)" onClick={() => setExpanded(!expanded)}>
          {expanded ? '▾' : '▴'}
        </button>
        <div className="cmd-prompt">
          {spec ? <PromptText text={app.promptText} keywords={spec.keywords} onKeyword={(k) => proc.submit(k)} /> : <span className="idle">Entrez une commande</span>}
        </div>
        <input
          ref={ref}
          value={value}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => app.setInput(e.target.value)}
          onKeyDown={onKey}
          placeholder={spec ? '' : 'ex. L, C, BOITE, EXTRUSION…'}
        />
      </div>
    </div>
  );
}
