/**
 * Couche d'interface modale : boîtes de dialogue (saisie, confirmation, export maillé, aide),
 * menu contextuel et notifications. `UiRoot` implémente `UiApi` et l'installe sur l'hôte.
 */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FormSpec, FormValues, MenuItem, MeshExportSettings, PageSetupResult, RaytraceSettings, ScriptEditorResult, ScriptEditorState, TextEditState, TextureLibraryChoice, UiApi } from '../app/AppHost';
import { TextureLibraryDialog } from './TextureLibraryDialog';
import { PageSetupDialog } from './PageSetupDialog';
import { TextEditorDialog } from './TextEditorDialog';
import { RaytraceDialog } from './RaytraceDialog';
import { ScriptDialog } from './ScriptDialog';
import { McpDialog } from './McpDialog';
import { MaterialEditorDialog, type MaterialEditorResult } from './MaterialEditorDialog';
import { ViewStyleDialog, type ViewStyleResult, type ViewStyleTab } from './ViewStyleDialog';
import { RenderDialog, type RenderPanelResult } from './RenderDialog';
import { Icon } from './icons';
import { CustomizeDialog } from './Customize';
import { useApp } from './context';
import { desktop } from '../io/desktop';
import { APP_VERSION } from '../app/changelog';
import { askHelp, SHORTCUTS, SYNTAX, type HelpAnswer } from '../app/help';
import { firstTodo, TUTORIALS, tutorialById, tutorialStates, type StepState } from '../app/tutorials';
import { AI_DEFAULT_MODEL, askAi, readAiConfig, writeAiConfig, type AiAnswer } from '../app/aiHelp';

let modalOpen = false;
/** Vrai quand une boîte de dialogue ou un menu capte le clavier. */
export function isModalOpen(): boolean {
  return modalOpen;
}

type Dialog =
  | { id: number; kind: 'prompt'; title: string; label?: string; initial: string; resolve: (v: string | null) => void }
  | { id: number; kind: 'confirm'; title: string; message: string; labels?: { ok: string; cancel: string }; resolve: (v: boolean) => void }
  | { id: number; kind: 'mesh'; format: 'stl' | '3mf'; solids: number; unit?: MeshExportSettings['unit']; resolve: (v: MeshExportSettings | null) => void }
  | { id: number; kind: 'help'; question?: string }
  | { id: number; kind: 'news'; notes: NewsNotes[]; previous: string | null; resolve: () => void }
  | { id: number; kind: 'customize' }
  | { id: number; kind: 'form'; spec: FormSpec; resolve: (v: FormValues | null) => void }
  | { id: number; kind: 'choose'; title: string; message: string; buttons: string[]; resolve: (v: number) => void }
  | { id: number; kind: 'mcp' }
  | { id: number; kind: 'render'; initial: RenderPanelResult; resolve: (v: RenderPanelResult | null) => void }
  | { id: number; kind: 'viewstyle'; tab: ViewStyleTab; resolve: (v: ViewStyleResult | null) => void }
  | { id: number; kind: 'matedit'; solids: number; initial: string | null; resolve: (v: MaterialEditorResult | null) => void }
  | { id: number; kind: 'raytrace'; initial: RaytraceSettings; resolve: () => void }
  | { id: number; kind: 'script'; state: ScriptEditorState; resolve: (v: ScriptEditorResult | null) => void }
  | { id: number; kind: 'texlib'; initial: TextureLibraryChoice & { solids: number }; resolve: (v: TextureLibraryChoice | null) => void }
  | { id: number; kind: 'text'; title: string; initial: TextEditState; resolve: (v: TextEditState | null) => void }
  | { id: number; kind: 'pagesetup'; initial?: string; resolve: (v: PageSetupResult | null) => void };

interface Toast {
  id: number;
  message: string;
  kind: 'info' | 'success' | 'error';
}

let nextId = 1;

export function UiRoot() {
  const app = useApp();
  const [dialogs, setDialogs] = useState<Dialog[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [guide, setGuide] = useState<{ id: number; tutorial?: string } | null>(null);
  const [busy, setBusy] = useState<{ id: number; message: string; state: 'run' | 'ok'; fraction?: number | null; cancel?: () => void } | null>(null);

  useEffect(() => {
    const push = (d: Dialog) => setDialogs((ds) => [...ds, d]);
    const api: UiApi = {
      toast: (message, kind = 'info') => {
        const id = nextId++;
        setToasts((ts) => [...ts.slice(-4), { id, message, kind }]);
        setTimeout(() => setToasts((ts) => ts.filter((t) => t.id !== id)), kind === 'error' ? 7000 : 4000);
      },
      busy: (message) => {
        const id = nextId++;
        const t0 = performance.now();
        setBusy({ id, message, state: 'run' });
        let ended = false;
        const end = (outcome: 'ok' | 'cancel' | 'error', doneMessage?: string) => {
          if (ended) return;
          ended = true;
          // le cercle reste au moins 1 s : on voit que l'action a eu lieu
          const wait = Math.max(0, 1000 - (performance.now() - t0));
          window.setTimeout(() => {
            if (outcome !== 'ok') return setBusy((b) => (b?.id === id ? null : b));
            setBusy((b) => (b?.id === id ? { id, message: doneMessage ?? b.message, state: 'ok', fraction: b.fraction == null ? b.fraction : 1 } : b));
            window.setTimeout(() => setBusy((b) => (b?.id === id ? null : b)), 900);
          }, wait);
        };
        return Object.assign(end, {
          progress: (fraction: number | null, msg?: string) => {
            if (ended) return;
            const f = fraction == null ? null : Math.max(0, Math.min(1, fraction));
            setBusy((b) => (b?.id === id ? { ...b, fraction: f, message: msg ?? b.message } : b));
          },
          cancellable: (fn: (() => void) | null) => {
            if (ended) return;
            setBusy((b) => (b?.id === id ? { ...b, cancel: fn ?? undefined } : b));
          },
        });
      },
      openFile: (accept) =>
        new Promise((resolve) => {
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = accept;
          input.style.display = 'none';
          let done = false;
          const finish = (f: File | null) => {
            if (done) return;
            done = true;
            input.remove();
            resolve(f);
          };
          input.addEventListener('change', () => finish(input.files?.[0] ?? null));
          input.addEventListener('cancel', () => finish(null));
          document.body.appendChild(input);
          input.click();
        }),
      openFiles: (accept, opts) =>
        new Promise((resolve) => {
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = accept;
          input.multiple = true;
          if (opts?.directory) input.setAttribute('webkitdirectory', '');
          input.style.display = 'none';
          let done = false;
          const finish = (f: File[]) => {
            if (done) return;
            done = true;
            input.remove();
            resolve(f);
          };
          input.addEventListener('change', () => finish([...(input.files ?? [])]));
          input.addEventListener('cancel', () => finish([]));
          document.body.appendChild(input);
          input.click();
        }),
      prompt: (title, initial = '', label) => new Promise((resolve) => push({ id: nextId++, kind: 'prompt', title, initial, label, resolve })),
      confirm: (message, title = 'Xylform CAD', labels) => new Promise((resolve) => push({ id: nextId++, kind: 'confirm', title, message, labels, resolve })),
      meshExport: (format, solids, unit) => new Promise((resolve) => push({ id: nextId++, kind: 'mesh', format, solids, unit, resolve })),
      showHelp: (question) => push({ id: nextId++, kind: 'help', question }),
      showGuide: (tutorial) => setGuide({ id: nextId++, tutorial }),
      showNews: (notes, previous) => new Promise((resolve) => push({ id: nextId++, kind: 'news', notes, previous, resolve })),
      customize: () => push({ id: nextId++, kind: 'customize' }),
      contextMenu: (x, y, items) => setMenu({ x, y, items }),
      form: (spec) => new Promise((resolve) => push({ id: nextId++, kind: 'form', spec, resolve })),
      choose: (message, title, buttons) => new Promise((resolve) => push({ id: nextId++, kind: 'choose', title, message, buttons, resolve })),
      mcpPanel: () => push({ id: nextId++, kind: 'mcp' }),
      renderPanel: (initial) => new Promise((resolve) => push({ id: nextId++, kind: 'render', initial, resolve })),
      viewStylePanel: (tab) => new Promise((resolve) => push({ id: nextId++, kind: 'viewstyle', tab, resolve })),
      materialEditor: (solids, initial) => new Promise((resolve) => push({ id: nextId++, kind: 'matedit', solids, initial, resolve })),
      raytracePanel: (initial) => new Promise((resolve) => push({ id: nextId++, kind: 'raytrace', initial, resolve })),
      scriptEditor: (state) => new Promise((resolve) => push({ id: nextId++, kind: 'script', state, resolve })),
      textureLibrary: (initial) => new Promise((resolve) => push({ id: nextId++, kind: 'texlib', initial, resolve })),
      textEditor: (title, initial) => new Promise((resolve) => push({ id: nextId++, kind: 'text', title, initial, resolve })),
      pageSetupManager: (initial) => new Promise((resolve) => push({ id: nextId++, kind: 'pagesetup', initial, resolve })),
    };
    const previous = app.ui;
    app.ui = api;
    return () => {
      app.ui = previous;
    };
  }, [app]);

  const top = dialogs[dialogs.length - 1];
  modalOpen = !!top || !!menu;
  const close = (id: number) => setDialogs((ds) => ds.filter((d) => d.id !== id));

  return (
    <>
      {guide && <GuidePanel key={guide.id} initial={guide.tutorial} onClose={() => setGuide(null)} />}
      {top && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && top.kind === 'help' && close(top.id)}>
          {top.kind === 'prompt' && (
            <PromptDialog
              key={top.id}
              d={top}
              onDone={(v) => {
                close(top.id);
                top.resolve(v);
              }}
            />
          )}
          {top.kind === 'confirm' && (
            <ConfirmDialog
              key={top.id}
              d={top}
              onDone={(v) => {
                close(top.id);
                top.resolve(v);
              }}
            />
          )}
          {top.kind === 'choose' && (
            <ChooseDialog
              key={top.id}
              d={top}
              onDone={(v) => {
                close(top.id);
                top.resolve(v);
              }}
            />
          )}
          {top.kind === 'mesh' && (
            <MeshExportDialog
              key={top.id}
              format={top.format}
              solids={top.solids}
              drawingUnit={top.unit}
              onDone={(v) => {
                close(top.id);
                top.resolve(v);
              }}
            />
          )}
          {top.kind === 'help' && <HelpDialog key={top.id} question={top.question} onClose={() => close(top.id)} />}
          {top.kind === 'mcp' && <McpDialog key={top.id} onClose={() => close(top.id)} />}
          {top.kind === 'matedit' && (
            <MaterialEditorDialog
              key={top.id}
              solids={top.solids}
              initial={top.initial}
              onDone={(v) => {
                close(top.id);
                top.resolve(v);
              }}
            />
          )}
          {top.kind === 'viewstyle' && (
            <ViewStyleDialog
              key={top.id}
              tab={top.tab}
              onDone={(v) => {
                close(top.id);
                top.resolve(v);
              }}
            />
          )}
          {top.kind === 'render' && (
            <RenderDialog
              key={top.id}
              initial={top.initial}
              onDone={(v) => {
                close(top.id);
                top.resolve(v);
              }}
            />
          )}
          {top.kind === 'text' && (
            <TextEditorDialog
              key={top.id}
              title={top.title}
              initial={top.initial}
              onDone={(v) => {
                close(top.id);
                top.resolve(v);
              }}
            />
          )}
          {top.kind === 'pagesetup' && (
            <PageSetupDialog
              key={top.id}
              initial={top.initial}
              onDone={(v) => {
                close(top.id);
                top.resolve(v);
              }}
            />
          )}
          {top.kind === 'texlib' && (
            <TextureLibraryDialog
              key={top.id}
              initial={top.initial}
              onDone={(v) => {
                close(top.id);
                top.resolve(v);
              }}
            />
          )}
          {top.kind === 'raytrace' && (
            <RaytraceDialog
              key={top.id}
              initial={top.initial}
              onClose={() => {
                close(top.id);
                top.resolve();
              }}
            />
          )}
          {top.kind === 'script' && (
            <ScriptDialog
              key={top.id}
              state={top.state}
              onDone={(v) => {
                close(top.id);
                top.resolve(v);
              }}
            />
          )}
          {top.kind === 'news' && (
            <NewsDialog
              key={top.id}
              d={top}
              onClose={() => {
                close(top.id);
                top.resolve();
              }}
            />
          )}
          {top.kind === 'customize' && <CustomizeDialog key={top.id} app={app} onClose={() => close(top.id)} />}
          {top.kind === 'form' && (
            <FormDialog
              key={top.id}
              spec={top.spec}
              onDone={(v) => {
                close(top.id);
                top.resolve(v);
              }}
            />
          )}
        </div>
      )}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {busy && (
        <div className={`busy-overlay ${busy.state}`} role="status" aria-live="polite">
          <div className="busy-box">
            {busy.state === 'ok' ? (
              <svg className="busy-check" viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">
                <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            ) : (
              <span className="busy-spinner" aria-hidden="true" />
            )}
            <div className="busy-text">
              <span>{busy.message}</span>
              {busy.fraction != null && (
                <div className="busy-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(busy.fraction * 100)}>
                  <div className="busy-bar-fill" style={{ width: `${(busy.fraction * 100).toFixed(1)}%` }} />
                  <span className="busy-pct">{Math.round(busy.fraction * 100)} %</span>
                </div>
              )}
              {busy.cancel && busy.state === 'run' && (
                <button className="busy-cancel" onClick={() => busy.cancel?.()} title="Arrêter ce calcul (Échap)">
                  Annuler
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} onClick={() => setToasts((ts) => ts.filter((x) => x.id !== t.id))}>
            {t.message}
          </div>
        ))}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------

type NewsNotes = { version: string; date: string; body: string };

/** Mise en forme minimale du Markdown du CHANGELOG : gras, code, liens. */
function inline(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`|<(https?:\/\/[^>]+)>|\[([^\]]+)\]\((https?:[^)]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) out.push(<b key={m.index}>{inline(m[1])}</b>);
    else if (m[2] !== undefined) out.push(<code key={m.index}>{m[2]}</code>);
    else {
      const href = m[3] ?? m[5];
      out.push(
        <a key={m.index} href={href} target="_blank" rel="noreferrer">
          {m[4] ?? href}
        </a>,
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Listes à puces (deux niveaux) et paragraphes. */
function Markdown({ text }: { text: string }) {
  const blocks: React.ReactNode[] = [];
  let items: { text: string; sub: string[] }[] = [];
  let paraOpen = false;
  let paraText = '';
  const flush = () => {
    if (!items.length) return;
    blocks.push(
      <ul key={blocks.length}>
        {items.map((it, i) => (
          <li key={i}>
            {inline(it.text)}
            {it.sub.length > 0 && (
              <ul>
                {it.sub.map((x, j) => (
                  <li key={j}>{inline(x)}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>,
    );
    items = [];
  };
  for (const line of text.split(/\r?\n/)) {
    const top = /^- (.*)$/.exec(line);
    const sub = /^\s{2,}- (.*)$/.exec(line);
    const last = items[items.length - 1];
    if (top) items.push({ text: top[1] ?? '', sub: [] });
    else if (sub && last) last.sub.push(sub[1] ?? '');
    else if (/^\s*$/.test(line)) {
      paraOpen = false;
      continue;
    }
    else if (/^#{2,4} /.test(line)) {
      flush();
      blocks.push(<h4 key={blocks.length}>{inline(line.replace(/^#+ /, ''))}</h4>);
    } else if (/^\s+\S/.test(line) && last) {
      if (last.sub.length) last.sub[last.sub.length - 1] += ` ${line.trim()}`;
      else last.text += ` ${line.trim()}`;
    } else {
      flush();
      // lignes consécutives d'un même paragraphe
      const prev = blocks[blocks.length - 1];
      if (paraOpen && prev) blocks[blocks.length - 1] = <p key={blocks.length - 1}>{inline(`${paraText} ${line.trim()}`)}</p>;
      else blocks.push(<p key={blocks.length}>{inline(line.trim())}</p>);
      paraText = paraOpen ? `${paraText} ${line.trim()}` : line.trim();
      paraOpen = true;
      continue;
    }
    paraOpen = false;
  }
  flush();
  return <>{blocks}</>;
}

function NewsDialog({ d, onClose }: { d: Extract<Dialog, { kind: 'news' }>; onClose: () => void }) {
  useKeys(onClose, onClose);
  const first = d.notes[0];
  return (
    <Frame
      title={first ? `Quoi de neuf dans Xylform CAD ${first.version}` : 'Quoi de neuf'}
      onClose={onClose}
      footer={
        <>
          <a className="news-all" href="https://github.com/Seb59181/XYLFORM-CAD/releases" target="_blank" rel="noreferrer">
            Toutes les versions
          </a>
          <button className="btn primary" autoFocus onClick={onClose}>
            Continuer
          </button>
        </>
      }
    >
      <div className="news">
        <img className="news-banner" src="/logo-xylform.jpg" alt="" />
        {d.previous && <p className="news-from">Mise à jour depuis la version {d.previous}.</p>}
        {d.notes.map((n) => (
          <section key={n.version}>
            <h3>
              Version {n.version} {n.date && <small>— {n.date}</small>}
            </h3>
            <Markdown text={n.body} />
          </section>
        ))}
      </div>
    </Frame>
  );
}

export function Frame({ title, onClose, children, footer, wide, className }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean; className?: string }) {
  return (
    <div className={`modal ${wide ? 'wide' : ''} ${className ?? ''}`} role="dialog" aria-label={title}>
      <div className="modal-head">
        <span>{title}</span>
        <button className="modal-x" onClick={onClose} title="Fermer (Échap)">
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="modal-body">{children}</div>
      {footer && <div className="modal-foot">{footer}</div>}
    </div>
  );
}

/** Échap / Entrée pour la boîte de dialogue active. */
export function useKeys(onEnter: (() => void) | null, onEscape: () => void) {
  const ref = useRef({ onEnter, onEscape });
  ref.current = { onEnter, onEscape };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        ref.current.onEscape();
      } else if (e.key === 'Enter' && ref.current.onEnter && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        e.stopPropagation();
        ref.current.onEnter();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, []);
}

function PromptDialog({ d, onDone }: { d: Extract<Dialog, { kind: 'prompt' }>; onDone: (v: string | null) => void }) {
  const [value, setValue] = useState(d.initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  useKeys(
    () => onDone(value),
    () => onDone(null),
  );
  return (
    <Frame
      title={d.title}
      onClose={() => onDone(null)}
      footer={
        <>
          <button className="primary" onClick={() => onDone(value)}>
            OK
          </button>
          <button onClick={() => onDone(null)}>Annuler</button>
        </>
      }
    >
      {d.label && <label className="modal-label">{d.label}</label>}
      <input ref={ref} className="modal-input" value={value} spellCheck={false} onChange={(e) => setValue(e.target.value)} />
    </Frame>
  );
}

function ConfirmDialog({ d, onDone }: { d: Extract<Dialog, { kind: 'confirm' }>; onDone: (v: boolean) => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  useEffect(() => ok.current?.focus(), []);
  useKeys(
    () => onDone(true),
    () => onDone(false),
  );
  return (
    <Frame
      title={d.title}
      onClose={() => onDone(false)}
      footer={
        <>
          <button ref={ok} className="primary" onClick={() => onDone(true)}>
            {d.labels?.ok ?? 'Continuer'}
          </button>
          <button onClick={() => onDone(false)}>{d.labels?.cancel ?? 'Annuler'}</button>
        </>
      }
    >
      <p className="modal-message">{d.message}</p>
    </Frame>
  );
}

/** Choix entre plusieurs boutons (Enregistrer / Ne pas enregistrer / Annuler) ; Échap = dernier. */
function ChooseDialog({ d, onDone }: { d: Extract<Dialog, { kind: 'choose' }>; onDone: (v: number) => void }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  const cancel = d.buttons.length - 1;
  useKeys(
    () => onDone(0),
    () => onDone(cancel),
  );
  return (
    <Frame
      title={d.title}
      onClose={() => onDone(cancel)}
      footer={
        <>
          {d.buttons.map((b, i) => (
            <button key={b} ref={i === 0 ? first : undefined} className={i === 0 ? 'primary' : ''} onClick={() => onDone(i)}>
              {b}
            </button>
          ))}
        </>
      }
    >
      <p className="modal-message">{d.message}</p>
    </Frame>
  );
}

function FormDialog({ spec, onDone }: { spec: FormSpec; onDone: (v: FormValues | null) => void }) {
  const [v, setV] = useState<FormValues>(() => Object.fromEntries(spec.fields.map((f) => [f.key, f.value])));
  const first = useRef<HTMLElement | null>(null);
  useEffect(() => first.current?.focus(), []);
  useKeys(
    () => onDone(v),
    () => onDone(null),
  );
  return (
    <Frame
      title={spec.title}
      onClose={() => onDone(null)}
      footer={
        <>
          <button className="primary" onClick={() => onDone(v)}>
            {spec.ok ?? 'OK'}
          </button>
          <button onClick={() => onDone(null)}>Annuler</button>
        </>
      }
    >
      {spec.intro && <p className="modal-message">{spec.intro}</p>}
      <div className="form-grid">
        {spec.fields.map((f, i) => {
          const set = (x: string | number | boolean) => setV((o) => ({ ...o, [f.key]: x }));
          const reg = (el: HTMLElement | null) => {
            if (i === 0) first.current = el;
          };
          if (f.type === 'checkbox')
            return (
              <label key={f.key} className="check form-span" title={f.hint}>
                <input ref={reg} type="checkbox" checked={!!v[f.key]} onChange={(e) => set(e.target.checked)} />
                {f.label}
              </label>
            );
          return (
            <Fragment key={f.key}>
              <label title={f.hint}>{f.label}</label>
              {f.type === 'color' ? (
                <div className="rp-color">
                  <input ref={reg} type="color" value={String(v[f.key])} onChange={(e) => set(e.target.value)} aria-label={f.label} />
                  {f.options && (
                    <select value={f.options.some((o) => o.value === String(v[f.key]).toLowerCase()) ? String(v[f.key]).toLowerCase() : ''} onChange={(e) => e.target.value && set(e.target.value)}>
                      <option value="">Couleur libre</option>
                      {f.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ) : f.type === 'select' ? (
                <select ref={reg} value={String(v[f.key])} onChange={(e) => set(e.target.value)}>
                  {f.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  ref={reg}
                  type={f.type === 'number' ? 'number' : 'text'}
                  min={f.min}
                  max={f.max}
                  step={f.step ?? 'any'}
                  spellCheck={false}
                  value={String(v[f.key])}
                  onChange={(e) => set(f.type === 'number' ? Number(e.target.value.replace(',', '.')) : e.target.value)}
                />
              )}
            </Fragment>
          );
        })}
      </div>
    </Frame>
  );
}

// ---------------------------------------------------------------------------
// Export pour l'impression 3D
// ---------------------------------------------------------------------------

const PRESETS = [
  { id: 'draft', label: 'Brouillon', linear: 0.1, angular: 20, hint: 'Fichier léger, facettes visibles sur les courbes' },
  { id: 'standard', label: 'Standard', linear: 0.05, angular: 15, hint: 'Bon compromis pour la plupart des impressions FDM' },
  { id: 'fine', label: 'Fin', linear: 0.01, angular: 8, hint: 'Courbes lisses, résine ou petites pièces' },
  { id: 'ultra', label: 'Très fin', linear: 0.005, angular: 5, hint: 'Très nombreux triangles, fichiers volumineux' },
] as const;

const UNITS: { id: MeshExportSettings['unit']; label: string }[] = [
  { id: 'mm', label: 'Millimètres (recommandé)' },
  { id: 'cm', label: 'Centimètres' },
  { id: 'm', label: 'Mètres' },
  { id: 'in', label: 'Pouces' },
  { id: 'ft', label: 'Pieds' },
];

const MESH_KEY = 'sebcad.meshExport';

/** Réglages mémorisés ; l'unité, elle, est toujours celle du dessin. */
function loadMeshSettings(unit: MeshExportSettings['unit'] = 'mm'): MeshExportSettings {
  const def: MeshExportSettings = { unit, linearDeflection: 0.05, angularDeflection: 15, repair: true, separate: true, check: true, minWall: 0.8, overhang: 45 };
  try {
    const raw = localStorage.getItem(MESH_KEY);
    if (raw) return { ...def, ...(JSON.parse(raw) as Partial<MeshExportSettings>), unit };
  } catch {
    /* stockage indisponible */
  }
  return def;
}

function MeshExportDialog({ format, solids, drawingUnit, onDone }: { format: 'stl' | '3mf'; solids: number; drawingUnit?: MeshExportSettings['unit']; onDone: (v: MeshExportSettings | null) => void }) {
  const [s, setS] = useState(() => loadMeshSettings(drawingUnit));
  const preset = PRESETS.find((p) => p.linear === s.linearDeflection && p.angular === s.angularDeflection);
  const valid = s.linearDeflection > 0 && s.angularDeflection > 0 && s.angularDeflection <= 45 && (!s.check || ((s.minWall ?? 0) >= 0 && (s.overhang ?? 45) > 0 && (s.overhang ?? 45) < 90));
  const ok = () => {
    if (!valid) return;
    try {
      localStorage.setItem(MESH_KEY, JSON.stringify(s));
    } catch {
      /* ignoré */
    }
    onDone(s);
  };
  useKeys(ok, () => onDone(null));
  const num = (v: string) => Number(v.replace(',', '.'));
  return (
    <Frame
      title={`Exporter en ${format.toUpperCase()} pour l’impression 3D`}
      onClose={() => onDone(null)}
      footer={
        <>
          <button className="primary" disabled={!valid} onClick={ok}>
            Exporter
          </button>
          <button onClick={() => onDone(null)}>Annuler</button>
        </>
      }
    >
      <p className="modal-message">
        {solids} solide{solids > 1 ? 's' : ''} à exporter{format === 'stl' && solids > 1 ? ' (réunis dans un seul fichier STL)' : ''}.
      </p>
      <div className="modal-label">Qualité de facettisation</div>
      <div className="seg">
        {PRESETS.map((p) => (
          <button key={p.id} className={preset?.id === p.id ? 'on' : ''} onClick={() => setS({ ...s, linearDeflection: p.linear, angularDeflection: p.angular })} title={p.hint}>
            {p.label}
          </button>
        ))}
        <button className={!preset ? 'on' : ''} disabled>
          Personnalisé
        </button>
      </div>
      {preset && <div className="modal-hint">{preset.hint}</div>}
      <div className="form-grid">
        <label>Déviation de corde (mm)</label>
        <input type="number" step="0.001" min="0.0001" value={s.linearDeflection} onChange={(e) => setS({ ...s, linearDeflection: num(e.target.value) })} />
        <label>Déviation angulaire (°)</label>
        <input type="number" step="0.5" min="0.5" max="45" value={s.angularDeflection} onChange={(e) => setS({ ...s, angularDeflection: num(e.target.value) })} />
        <label>Unités du dessin</label>
        <select value={s.unit} onChange={(e) => setS({ ...s, unit: e.target.value as MeshExportSettings['unit'] })}>
          {UNITS.map((u) => (
            <option key={u.id} value={u.id}>
              {u.label}
              {u.id === drawingUnit ? ' (dessin)' : ''}
            </option>
          ))}
        </select>
      </div>
      {s.unit !== 'mm' && <div className="modal-hint">Le fichier sera écrit en millimètres (unité des trancheurs) : 1 unité du dessin = {s.unit === 'cm' ? '10' : s.unit === 'm' ? '1000' : s.unit === 'in' ? '25,4' : '304,8'} mm.</div>}
      <label className="check">
        <input type="checkbox" checked={s.repair} onChange={(e) => setS({ ...s, repair: e.target.checked })} />
        Réparer le maillage (soudure des sommets, triangles dégénérés, orientation des normales)
      </label>
      {format === '3mf' && (
        <label className="check">
          <input type="checkbox" checked={s.separate} onChange={(e) => setS({ ...s, separate: e.target.checked })} />
          Un objet par solide (nommés et colorés comme dans le dessin)
        </label>
      )}
      <label className="check">
        <input type="checkbox" checked={!!s.check} onChange={(e) => setS({ ...s, check: e.target.checked })} />
        Contrôler l’imprimabilité : solides qui se chevauchent, parois trop fines, porte-à-faux (zones colorées dans la vue)
      </label>
      {s.check && (
        <div className="form-grid">
          <label>Paroi minimale (mm)</label>
          <input type="number" step="0.1" min="0" value={s.minWall ?? 0.8} onChange={(e) => setS({ ...s, minWall: num(e.target.value) })} title="Environ 2 largeurs de ligne : 0,8 mm avec une buse de 0,4" />
          <label>Porte-à-faux maximal (°)</label>
          <input type="number" step="1" min="1" max="89" value={s.overhang ?? 45} onChange={(e) => setS({ ...s, overhang: num(e.target.value) })} title="Inclinaison depuis la verticale au-delà de laquelle il faut des supports" />
        </div>
      )}
      <div className="modal-hint">L’étanchéité (maillage manifold) est vérifiée avant l’écriture. Les logiciels de tranchage attendent des millimètres.</div>
    </Frame>
  );
}

// ---------------------------------------------------------------------------
// Aide
// ---------------------------------------------------------------------------

/** Texte d'une réponse : **gras** et `COMMANDE` (bouton qui lance la commande). */
function RichText({ text, onRun }: { text: string; onRun: (cmd: string) => void }) {
  const app = useApp();
  return (
    <>
      {text.split('\n').map((line, li) => (
        <p key={li}>
          {line.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, i) => {
            if (part.startsWith('**') && part.endsWith('**')) return <b key={i}>{part.slice(2, -2)}</b>;
            if (part.startsWith('`') && part.endsWith('`')) {
              const name = part.slice(1, -1);
              const def = /^[A-Z0-9_-]+$/.test(name) ? app.registry.resolve(name)?.def : undefined;
              return def ? (
                <button key={i} className="help-chip" title={`${def.description ?? ''} — cliquer pour lancer`} onClick={() => onRun(def.localName)}>
                  {name}
                </button>
              ) : (
                <code key={i}>{name}</code>
              );
            }
            return <Fragment key={i}>{part}</Fragment>;
          })}
        </p>
      ))}
    </>
  );
}

/** Réponse affichée en grand : texte, commandes à lancer et où les trouver. */
function AnswerCard({ a, onRun, onGuide }: { a: HelpAnswer; onRun: (cmd: string) => void; onGuide?: (id: string) => void }) {
  const app = useApp();
  return (
    <div className="help-answer-card">
      <div className="help-answer-title">{a.kind === 'command' ? a.cmds[0] : a.title}</div>
      <div className="help-answer-source">{a.source}</div>
      <div className="help-answer-text">
        <RichText text={a.text} onRun={onRun} />
      </div>
      {(a.cmds.length > 0 || a.tutorial) && (
        <div className="help-answer-actions">
          {a.tutorial && (
            <button className="btn primary" onClick={() => (onGuide ? onGuide(a.tutorial!) : app.ui.showGuide?.(a.tutorial))}>
              ▶ Ouvrir le guide
            </button>
          )}
          {a.cmds.slice(0, 5).map((c, i) => {
            const def = app.registry.resolve(c)?.def;
            return (
              <button key={c} className={`btn${i === 0 && !a.tutorial ? ' primary' : ''}`} title={def?.description} onClick={() => onRun(c)}>
                ▶ {c}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Assistant d'aide par IA (option) : clé personnelle gardée sur ce poste, la question et la liste des commandes sont seules envoyées. */
function AiAssistant({ question, onRun }: { question: string; onRun: (cmd: string) => void }) {
  const app = useApp();
  const [cfg, setCfg] = useState(() => readAiConfig());
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState(cfg?.key ?? '');
  const [model, setModel] = useState(cfg?.model ?? AI_DEFAULT_MODEL);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ans, setAns] = useState<AiAnswer | null>(null);
  const ask = async () => {
    if (!cfg) return setEditing(true);
    setBusy(true), setErr(''), setAns(null);
    try {
      setAns(await askAi(app.registry, question, cfg));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="help-ai">
      <div className="help-ai-bar">
        <button className="btn" disabled={busy || !question.trim()} onClick={ask} title="Envoie votre question (et la liste des commandes, pas votre dessin) au service d’IA avec votre clé">
          {busy ? 'Réflexion…' : '✦ Demander à l’IA'}
        </button>
        <button className="help-answer-link" onClick={() => setEditing(!editing)}>
          {cfg ? 'Réglages de l’assistant' : 'Configurer l’assistant'}
        </button>
      </div>
      {editing && (
        <div className="help-ai-config">
          <p className="help-ai-note">Option facultative. Collez votre clé d’accès au service d’IA : elle reste sur cet ordinateur (jamais dans un dessin). Seules votre question, la liste des commandes et quelques fiches d’aide sont envoyées.</p>
          <input className="modal-input" type="password" placeholder="Clé d’accès" value={key} onChange={(e) => setKey(e.target.value)} />
          <input className="modal-input" placeholder="Modèle" value={model} onChange={(e) => setModel(e.target.value)} />
          <div className="help-answer-actions">
            <button
              className="btn primary"
              onClick={() => {
                writeAiConfig(key.trim() ? { key, model } : null);
                setCfg(readAiConfig());
                setEditing(false);
              }}
            >
              Enregistrer
            </button>
            {cfg && (
              <button
                className="btn"
                onClick={() => {
                  writeAiConfig(null);
                  setCfg(null), setKey(''), setAns(null);
                  setEditing(false);
                }}
              >
                Effacer la clé
              </button>
            )}
          </div>
        </div>
      )}
      {err && <div className="help-answer-unsure">{err}</div>}
      {ans && (
        <div className="help-answer-card">
          <div className="help-answer-title">Réponse de l’assistant</div>
          <div className="help-answer-source">Générée par une IA : vérifiez avant d’agir</div>
          <div className="help-answer-text">
            <RichText text={ans.text} onRun={onRun} />
          </div>
          {ans.cmds.length > 0 && (
            <div className="help-answer-actions">
              {ans.cmds.map((c, i) => (
                <button key={c} className={`btn${i === 0 ? ' primary' : ''}`} onClick={() => onRun(c)}>
                  ▶ {c}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function HelpDialog({ question, onClose }: { question?: string; onClose: () => void }) {
  const app = useApp();
  const [filter, setFilter] = useState(question ?? '');
  const [query, setQuery] = useState(question ?? '');
  const [pick, setPick] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  useKeys(null, onClose);
  // la réponse suit la frappe (petite pause pour ne pas recalculer à chaque lettre)
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(filter);
      setPick(0);
    }, 160);
    return () => clearTimeout(t);
  }, [filter]);
  const commands = useMemo(() => [...app.registry.all()].sort((a, b) => a.localName.localeCompare(b.localName, 'fr')), [app]);
  const result = useMemo(() => (query.trim() ? askHelp(app.registry, query) : null), [app, query]);
  const fold = (s: string) => s.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const f = fold(filter.trim());
  const related = new Set(result?.answers.flatMap((a) => a.cmds) ?? []);
  const shown = f ? commands.filter((c) => related.has(c.localName) || [c.name, c.localName, ...(c.aliases ?? []), c.description ?? ''].some((s) => fold(s).includes(f))) : commands;
  const run = (cmd: string) => {
    onClose();
    app.run(cmd);
  };
  const answers = result?.answers ?? [];
  const main = answers[pick];
  return (
    <Frame title={`Aide de Xylform CAD ${APP_VERSION}, by Seb.`} onClose={onClose} wide>
      <div className="help">
        <div className="help-commands">
          <input
            ref={ref}
            className="modal-input help-ask"
            placeholder="Posez votre question (ex. : comment faire un trou ?) ou cherchez une commande…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setQuery(filter);
                setPick(0);
              }
            }}
          />
          {result && <AiAssistant question={query} onRun={run} />}
          {result && (
            <div className="help-answer">
              {main ? (
                <>
                  {!result.confident && <div className="help-answer-unsure">Pas de réponse sûre : voici ce qui s’en rapproche le plus. Essayez d’autres mots (le nom d’un outil, d’un format…).</div>}
                  <AnswerCard
                    a={main}
                    onRun={run}
                    onGuide={(id) => {
                      onClose();
                      app.ui.showGuide?.(id);
                    }}
                  />
                  {answers.length > 1 && (
                    <div className="help-answer-more">
                      <span className="modal-label">Autres réponses</span>
                      {answers.map((a, i) =>
                        i === pick ? null : (
                          <button key={i} className="help-answer-link" onClick={() => setPick(i)} title={a.source}>
                            {a.title}
                            <span className="help-answer-kind">{a.kind === 'faq' ? 'question' : a.kind === 'command' ? 'commande' : a.kind === 'guide' ? 'guide' : a.kind === 'news' ? 'nouveauté' : 'raccourci'}</span>
                          </button>
                        ),
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="help-answer-unsure">Aucune réponse trouvée. Essayez d’autres mots, par exemple « exporter STL », « percer », « calque ».</div>
              )}
            </div>
          )}
          <div className="help-list">
            <table>
              <tbody>
                {shown.map((c) => (
                  <tr key={c.name} onClick={() => run(c.localName)} title="Cliquer pour lancer la commande">
                    <td className="help-name">{c.localName}</td>
                    <td className="help-alias">{[...(c.aliases ?? []), c.name !== c.localName ? `_${c.name}` : ''].filter(Boolean).join(', ')}</td>
                    <td>{c.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="help-side">
          <AboutBlock onClose={onClose} />
          <div className="modal-label">Guides pas à pas</div>
          <div className="help-guides">
            {TUTORIALS.map((t) => (
              <button
                key={t.id}
                className="help-answer-link"
                title={t.summary}
                onClick={() => {
                  onClose();
                  app.ui.showGuide?.(t.id);
                }}
              >
                {t.title}
              </button>
            ))}
          </div>
          <div className="modal-label">Raccourcis</div>
          <table className="help-keys">
            <tbody>
              {SHORTCUTS.map(([k, v]) => (
                <tr key={k}>
                  <td>
                    <kbd>{k}</kbd>
                  </td>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="modal-label">Saisie des coordonnées</div>
          <table className="help-keys">
            <tbody>
              {SYNTAX.map(([k, v]) => (
                <tr key={k}>
                  <td>
                    <code>{k}</code>
                  </td>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Frame>
  );
}

// ---------------------------------------------------------------------------
// Guide pas à pas (fenêtre flottante, le dessin reste utilisable)
// ---------------------------------------------------------------------------

const GUIDE_KEY = 'xylform.guide';

function readGuidePlace(): { tutorial: string; step: number } | null {
  try {
    const v = JSON.parse(localStorage.getItem(GUIDE_KEY) ?? 'null') as { tutorial?: unknown; step?: unknown } | null;
    return v && typeof v.tutorial === 'string' && typeof v.step === 'number' ? { tutorial: v.tutorial, step: v.step } : null;
  } catch {
    return null;
  }
}

function GuidePanel({ initial, onClose }: { initial?: string; onClose: () => void }) {
  const app = useApp();
  const saved = readGuidePlace();
  const [tid, setTid] = useState(() => (initial && tutorialById(initial) ? initial : (saved && tutorialById(saved.tutorial) ? saved.tutorial : TUTORIALS[0]!.id)));
  const t = tutorialById(tid) ?? TUTORIALS[0]!;
  const [states, setStates] = useState<(StepState | null)[]>(() => tutorialStates(app, t));
  const [step, setStep] = useState(() => (saved && saved.tutorial === t.id && !initial ? Math.min(saved.step, t.steps.length - 1) : firstTodo(t, tutorialStates(app, t))));
  const [small, setSmall] = useState(false);
  // l'état des étapes suit le dessin
  useEffect(() => {
    const refresh = () => setStates(tutorialStates(app, t));
    refresh();
    const timer = window.setInterval(refresh, 1500);
    return () => window.clearInterval(timer);
  }, [app, t]);
  useEffect(() => {
    try {
      localStorage.setItem(GUIDE_KEY, JSON.stringify({ tutorial: t.id, step }));
    } catch {
      /* stockage indisponible */
    }
  }, [t, step]);
  const choose = (id: string) => {
    const nt = tutorialById(id) ?? TUTORIALS[0]!;
    setTid(nt.id);
    const st = tutorialStates(app, nt);
    setStates(st);
    setStep(firstTodo(nt, st));
  };
  const run = (cmd: string) => app.run(cmd);
  const done = states.filter((x) => x?.done).length;
  const checked = states.filter(Boolean).length;
  const s = t.steps[step]!;
  const st = states[step];
  return (
    <div className={`guide-panel${small ? ' small' : ''}`} role="dialog" aria-label={`Guide pas à pas : ${t.title}`}>
      <div className="guide-head">
        <span className="guide-head-title">Guide pas à pas{small ? ` · étape ${step + 1}/${t.steps.length}` : ''}</span>
        <button className="modal-x" onClick={() => setSmall(!small)} title={small ? 'Agrandir le guide' : 'Réduire le guide'}>
          {small ? '▴' : '▾'}
        </button>
        <button className="modal-x" onClick={onClose} title="Fermer le guide">
          <Icon name="close" size={14} />
        </button>
      </div>
      {!small && (
        <div className="guide-body">
          <select className="guide-select" value={t.id} onChange={(e) => choose(e.target.value)}>
            {TUTORIALS.map((x) => (
              <option key={x.id} value={x.id}>
                {x.title}
              </option>
            ))}
          </select>
          <div className="guide-summary">{t.summary}</div>
          {checked > 0 && <div className="guide-progress">{done} étape{done > 1 ? 's' : ''} vérifiée{done > 1 ? 's' : ''} sur {checked} dans ce dessin</div>}
          <ol className="guide-steps">
            {t.steps.map((x, i) => {
              const xs = states[i];
              return (
                <li key={i} className={`${i === step ? 'on' : ''} ${xs ? (xs.done ? 'done' : 'todo') : ''}`}>
                  <button className="guide-step" onClick={() => setStep(i)} title={xs?.info ?? x.title}>
                    <span className="guide-num">{xs?.done ? '✓' : i + 1}</span>
                    <span>
                      {x.title}
                      {x.optional ? ' (facultatif)' : ''}
                    </span>
                  </button>
                  {i === step && (
                    <div className="guide-detail">
                      <div className="help-answer-text">
                        <RichText text={s.text} onRun={run} />
                      </div>
                      {st && <div className={`guide-state ${st.done ? 'ok' : 'todo'}`}>{st.done ? '✓ ' : '• '}{st.info}</div>}
                      <div className="help-answer-actions">
                        {s.cmds.map((c, i) => {
                          const def = app.registry.resolve(c)?.def;
                          return (
                            <button key={c} className={`btn${i === 0 ? ' primary' : ''}`} disabled={!def} onClick={() => run(c)} title={def ? def.description : 'Activez d’abord le module métier (étape 1)'}>
                              ▶ {c}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          <div className="guide-nav">
            <button disabled={step === 0} onClick={() => setStep(step - 1)}>
              ‹ Précédent
            </button>
            <button disabled={step >= t.steps.length - 1} onClick={() => setStep(step + 1)}>
              Suivant ›
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** « À propos » en tête de l'aide : version installée, recherche de mise à jour, nouveautés. */
function AboutBlock({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [info, setInfo] = useState<{ packaged: boolean; portable: boolean; updates: boolean } | null>(null);
  const [state, setState] = useState<{ text: string; kind: 'info' | 'success' | 'error' } | null>(null);
  const [checking, setChecking] = useState(false);
  const [auto, setAuto] = useState(!!app.settings.autoUpdate);
  useEffect(() => {
    let live = true;
    desktop?.appInfo?.().then((i) => live && setInfo(i), () => undefined);
    return () => {
      live = false;
    };
  }, []);
  const edition = !desktop ? 'version navigateur' : !info ? 'version Windows' : info.portable ? 'version portable' : info.packaged ? 'version installée' : 'lancée depuis les sources';
  const check = async () => {
    if (!desktop?.checkUpdates) {
      setState({ text: 'Dans le navigateur, rechargez la page pour avoir la dernière version.', kind: 'info' });
      return;
    }
    setChecking(true);
    setState({ text: 'Recherche d’une mise à jour…', kind: 'info' });
    try {
      const r = await desktop.checkUpdates(true);
      if (!r.ok) setState({ text: `Recherche impossible : ${r.reason ?? 'erreur inconnue'}`, kind: 'error' });
      else if (r.downloaded) setState({ text: `La mise à jour ${r.downloaded} est téléchargée : elle s’installera à la fermeture.`, kind: 'success' });
      else if (r.busy) setState({ text: 'Téléchargement de la mise à jour en cours…', kind: 'info' });
      else setState({ text: 'Recherche terminée : le résultat s’affiche dans une fenêtre.', kind: 'success' });
    } catch (e) {
      setState({ text: `Recherche impossible : ${(e as Error).message ?? e}`, kind: 'error' });
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="help-about">
      <div className="modal-label">À propos</div>
      <div className="help-version">
        Xylform CAD <b>{APP_VERSION}</b> <span className="help-edition">({edition})</span>
      </div>
      <div className="help-about-actions">
        <button className="btn primary" disabled={checking} onClick={() => void check()} title="Vérifie sur GitHub si une version plus récente est publiée">
          Rechercher les mises à jour
        </button>
        <button
          className="btn"
          onClick={() => {
            onClose();
            app.run('QUOIDENEUF');
          }}
        >
          Quoi de neuf
        </button>
        <a className="news-all" href="https://github.com/Seb59181/XYLFORM-CAD/releases" target="_blank" rel="noreferrer">
          Toutes les versions
        </a>
      </div>
      {state && <div className={`help-update help-update-${state.kind}`}>{state.text}</div>}
      {desktop?.checkUpdates && (
        <label className="help-auto">
          <input type="checkbox" checked={auto}
            onChange={(e) => {
              setAuto(e.target.checked);
              app.set('autoUpdate', e.target.checked);
            }}
           /> Vérifier à chaque démarrage
        </label>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Menu contextuel
// ---------------------------------------------------------------------------

export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const t = setTimeout(() => window.addEventListener('mousedown', down, true), 0);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', onClose);
    return () => {
      clearTimeout(t);
      window.removeEventListener('mousedown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  return (
    <div ref={ref} onContextMenu={(e) => e.preventDefault()}>
      <MenuList x={x} y={y} items={items} onClose={onClose} />
    </div>
  );
}

/** Liste d'un menu (ou d'un sous-menu) repositionnée pour rester dans la fenêtre. */
function MenuList({ x, y, items, onClose, sub }: { x: number; y: number; items: MenuItem[]; onClose: () => void; sub?: { left: number } }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [open, setOpen] = useState<{ index: number; x: number; y: number; left: number } | null>(null);
  const timer = useRef(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    // sous-menu : à gauche du parent s'il ne tient pas à droite
    const nx = x + r.width > window.innerWidth - 4 && sub ? sub.left - r.width : Math.min(x, window.innerWidth - r.width - 4);
    setPos({ x: Math.max(4, nx), y: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) });
  }, [x, y, sub]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const openSub = (i: number, el: HTMLElement) => {
    clearTimeout(timer.current);
    const r = el.getBoundingClientRect();
    timer.current = window.setTimeout(() => setOpen({ index: i, x: r.right - 2, y: r.top - 5, left: r.left + 2 }), open ? 120 : 0);
  };
  return (
    <>
      <div className="ctx-menu" ref={ref} style={{ left: pos.x, top: pos.y }}>
        {items.map((it, i) =>
          it.separator ? (
            <div key={i} className="ctx-sep" />
          ) : (
            <button
              key={i}
              disabled={it.disabled}
              className={open?.index === i ? 'open' : ''}
              onMouseEnter={(e) => (it.children ? openSub(i, e.currentTarget) : (clearTimeout(timer.current), (timer.current = window.setTimeout(() => setOpen(null), 150))))}
              onClick={(e) => {
                if (it.children) return openSub(i, e.currentTarget);
                onClose();
                it.action?.();
              }}
            >
              <span className="ctx-ico">{it.checked ? <Icon name="check" size={14} /> : it.icon ? <Icon name={it.icon} size={16} /> : null}</span>
              <span className="ctx-label">{it.label}</span>
              {it.shortcut && <span className="ctx-key">{it.shortcut}</span>}
              {it.children && <span className="ctx-arrow">›</span>}
            </button>
          ),
        )}
      </div>
      {open && items[open.index]?.children && <MenuList key={open.index} x={open.x} y={open.y} items={items[open.index]!.children!} onClose={onClose} sub={{ left: open.left }} />}
    </>
  );
}
