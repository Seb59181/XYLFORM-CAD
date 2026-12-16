/**
 * Éditeur de présentation (mise en page d'impression) : la feuille à l'échelle avec son cadre,
 * son cartouche et ses fenêtres ; à droite, les réglages de la page et de la fenêtre choisie.
 * Une fenêtre se déplace et se redimensionne à la souris ; en mode « Cadrer », glisser déplace
 * le dessin dans la fenêtre et la molette change d'échelle.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppHost } from '../app/AppHost';
import { exportLayoutsPdf, printLayouts } from '../app/commands/layouts';
import { PAPER_GROUPS, paperLabel, paperSize } from '../app/drawing';
import {
  clearTitleBlock,
  fillPage,
  frameRegion,
  screenRegion,
  layoutPlotStyle,
  ensureProjections,
  fitViewport,
  HlrCancelled,
  LAYOUT_SCALES,
  layoutArea,
  reformatLayout,
  layoutPage,
  layoutScaleLabel,
  missingProjections,
  mmPerUnit,
  newViewport,
  pageSvg,
  ratioLabel,
  VIEW_LABEL,
} from '../app/layouts';
import type { LayoutViewport, PaperFormat, PrintLayout } from '../core/document/Document';
import { blockDefs } from '../app/commands/blocks';
import { createTitleBlock, editDrawingProps, editLayoutFields } from '../app/commands/templates';
import { TITLE_BLOCK_MODELS } from '../app/titleBlocks';
import { plotStyleNames } from '../core/plotStyles';
import { useHost } from './context';
import { Icon } from './icons';
import { SHEET_TOOLS, SheetLayer, SheetSettings, type SheetTool } from './LayoutSheet';

export function LayoutEditor() {
  const app = useHost(['tabs', 'doc']);
  const layout = app.layoutOpen ? app.doc.printLayout(app.layoutOpen) : undefined;
  if (!layout) return null;
  return <Editor key={`${app.tab.id}:${layout.id}`} app={app} layout={layout} />;
}

type Drag =
  | { kind: 'move' | 'resize' | 'pan'; id: string; x: number; y: number; start: LayoutViewport; corner?: 'nw' | 'ne' | 'sw' | 'se'; dx: number; dy: number }
  | { kind: 'add'; x: number; y: number; px: number; py: number; ex: number; ey: number };

function Editor({ app, layout }: { app: AppHost; layout: PrintLayout }) {
  const [selId, setSelId] = useState<string | null>(layout.viewports[0]?.id ?? null);
  const [userZoom, setUserZoom] = useState(1);
  const [fitZoom, setFitZoom] = useState(2);
  const [mode, setMode] = useState<'edit' | 'frame' | 'add' | 'sheet'>('edit');
  const [tool, setTool] = useState<SheetTool>('select');
  const [sheetSel, setSheetSel] = useState<string[]>([]);
  const [textHeight, setTextHeight] = useState(3.5);
  const [addView, setAddView] = useState<LayoutViewport['view']>('plan');
  const [drag, setDrag] = useState<Drag | null>(null);
  const [projVersion, setProjVersion] = useState(0);
  const [computing, setComputing] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const [W, H] = paperSize(layout.format, layout.landscape);
  const z = fitZoom * userZoom;
  const sel = layout.viewports.find((v) => v.id === selId) ?? null;
  const has3d = app.doc.all().some((e) => e.type === '3DSOLID');

  // zoom « feuille entière » d'après la place disponible
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const fit = () => setFitZoom(Math.max(0.3, Math.min((el.clientWidth - 48) / W, (el.clientHeight - 48) / H)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [W, H]);

  // projections des vues 3D manquantes (modèle modifié, vue ajoutée…) : calcul avec avancement
  const docVersion = app.doc.version;
  useEffect(() => {
    if (!missingProjections(app, layout).length) return;
    const ac = new AbortController();
    const task = app.beginTask('Présentation : calcul des vues…', () => ac.abort());
    setComputing(true);
    let alive = true;
    void ensureProjections(app, layout.viewports, { signal: ac.signal, progress: (f, m) => task.progress(f, m) })
      .then(() => task('ok', 'Vues à jour'))
      .catch((e) => {
        if (e instanceof HlrCancelled || ac.signal.aborted) task('cancel');
        else {
          task('error');
          app.ui.toast(`Vues de la présentation : ${(e as Error).message}`, 'error');
        }
      })
      .finally(() => {
        if (!alive) return;
        setComputing(false);
        setProjVersion((n) => n + 1);
      });
    return () => {
      alive = false;
      ac.abort();
      task('cancel');
    };
  }, [app, layout, docVersion]);

  const svg = useMemo(() => pageSvg(layoutPage(app, layout, { editor: true })), [app, layout, docVersion, projVersion]);

  const put = (l: PrintLayout, label?: string) => app.doc.putLayout(l, label);
  const putVp = (vp: LayoutViewport) => put({ ...layout, viewports: layout.viewports.map((v) => (v.id === vp.id ? vp : v)) });
  const patch = (p: Partial<PrintLayout>) => put({ ...layout, ...p });

  // papier ↔ écran
  const toPaper = (e: { clientX: number; clientY: number }) => {
    const r = wrap.current!.querySelector('.le-sheet')!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / z, y: H - (e.clientY - r.top) / z };
  };

  const onDown = (e: React.PointerEvent, vp: LayoutViewport | null, corner?: 'nw' | 'ne' | 'sw' | 'se') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const p = toPaper(e);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (mode === 'add') {
      setDrag({ kind: 'add', x: e.clientX, y: e.clientY, px: p.x, py: p.y, ex: p.x, ey: p.y });
      return;
    }
    if (!vp) return setSelId(null);
    setSelId(vp.id);
    setDrag({ kind: corner ? 'resize' : mode === 'frame' ? 'pan' : 'move', id: vp.id, x: e.clientX, y: e.clientY, start: vp, corner, dx: 0, dy: 0 });
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    if (drag.kind === 'add') {
      const p = toPaper(e);
      setDrag({ ...drag, ex: p.x, ey: p.y });
      return;
    }
    setDrag({ ...drag, dx: (e.clientX - drag.x) / z, dy: -(e.clientY - drag.y) / z });
  };
  const onUp = () => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    if (d.kind === 'add') {
      const x = Math.min(d.px, d.ex), y = Math.min(d.py, d.ey), w = Math.abs(d.ex - d.px), h = Math.abs(d.ey - d.py);
      setMode('edit');
      if (w < 10 || h < 10) return app.ui.toast('Tracez un rectangle d’au moins 1 cm sur la feuille pour la nouvelle vue.', 'info');
      const screen = addView === 'custom' ? screenRegion(app) : null;
      const vp = screen ? frameRegion(app, newViewport(app, { x, y, w, h }, 'plan'), screen) : newViewport(app, { x, y, w, h }, addView === 'custom' ? 'plan' : addView);
      put({ ...layout, viewports: [...layout.viewports, vp] }, 'Ajouter une vue');
      setSelId(vp.id);
      return;
    }
    if (Math.abs(d.dx) < 0.2 && Math.abs(d.dy) < 0.2) return;
    putVp(applyDrag(d));
  };
  const applyDrag = (d: Extract<Drag, { kind: 'move' | 'resize' | 'pan' }>): LayoutViewport => {
    const s = d.start;
    if (d.kind === 'move') return { ...s, x: s.x + d.dx, y: s.y + d.dy };
    if (d.kind === 'pan') return { ...s, cx: s.cx - d.dx * s.k, cy: s.cy - d.dy * s.k };
    let { x, y, w, h } = s;
    if (d.corner === 'ne' || d.corner === 'se') w = Math.max(10, w + d.dx);
    if (d.corner === 'nw' || d.corner === 'sw') (w = Math.max(10, w - d.dx)), (x = s.x + s.w - w);
    if (d.corner === 'ne' || d.corner === 'nw') h = Math.max(10, h + d.dy);
    if (d.corner === 'se' || d.corner === 'sw') (h = Math.max(10, h - d.dy)), (y = s.y + s.h - h);
    return { ...s, x, y, w, h };
  };
  // molette en mode Cadrer : échelle suivante / précédente
  const onWheel = (e: React.WheelEvent, vp: LayoutViewport) => {
    if (mode !== 'frame') return;
    e.stopPropagation();
    const mpu = mmPerUnit(app);
    const r = vp.k * mpu;
    // molette vers soi : échelle plus petite (1:100 → 1:200), vers l'avant : plus grande
    const next = e.deltaY > 0 ? LAYOUT_SCALES.find((s) => s.r > r * (1 + 1e-9)) : [...LAYOUT_SCALES].reverse().find((s) => s.r < r * (1 - 1e-9));
    if (next && Math.abs(next.r - r) > 1e-9) putVp({ ...vp, k: next.r / mpu });
  };

  const close = () => app.openLayout(null);
  const doPrint = () => void printLayouts(app, [layout]).catch((e) => app.ui.toast((e as Error).message, 'error'));
  const doPdf = (all = false) =>
    void exportLayoutsPdf(app, all ? app.doc.layouts : [layout])
      .then((n) => n && app.ui.toast(`PDF enregistré : ${n}`, 'success'))
      .catch((e) => app.ui.toast((e as Error).message, 'error'));
  const remove = async () => {
    if (!(await app.ui.confirm(`Supprimer la présentation « ${layout.name} » ? (Ctrl+Z pour revenir)`, 'Présentation', { ok: 'Supprimer', cancel: 'Annuler' }))) return;
    app.doc.removeLayout(layout.id);
    app.openLayout(null);
  };

  const live = (vp: LayoutViewport) => (drag && drag.kind !== 'add' && drag.id === vp.id ? applyDrag(drag) : vp);
  const area = layoutArea(layout);

  return (
    <div className="layout-editor" onContextMenu={(e) => e.stopPropagation()}>
      <div className="le-toolbar">
        <Icon name="layout-page" size={20} />
        <input className="le-name" value={layout.name} onChange={(e) => patch({ name: e.target.value })} title="Nom de la présentation (onglet de la barre d’état)" />
        <span className="le-sep" />
        <button className={mode === 'edit' ? 'on' : ''} onClick={() => setMode('edit')} title="Choisir, déplacer et redimensionner les vues">
          Disposer
        </button>
        <button className={mode === 'frame' ? 'on' : ''} onClick={() => setMode('frame')} title="Glisser dans une vue : déplacer le dessin ; molette : échelle (double-clic sur une vue aussi)">
          <Icon name="pan" size={14} /> Cadrer
        </button>
        <button className={mode === 'sheet' ? 'on' : ''} onClick={() => setMode(mode === 'sheet' ? 'edit' : 'sheet')} title="Dessiner et écrire directement sur la feuille (traits, rectangles, cercles, textes) et modifier la forme du cartouche">
          <Icon name="pline" size={14} /> Dessiner sur la feuille
        </button>
        <span className="le-sep" />
        <select value={addView} onChange={(e) => setAddView(e.target.value as LayoutViewport['view'])} title="Type de la vue à ajouter">
          {(Object.keys(VIEW_LABEL) as LayoutViewport['view'][]).filter((v) => has3d || v === 'plan' || v === 'custom').map((v) => (
            <option key={v} value={v}>
              {v === 'custom' ? 'Vue de l’écran (telle qu’affichée)' : VIEW_LABEL[v]}
            </option>
          ))}
        </select>
        <button className={mode === 'add' ? 'on' : ''} onClick={() => setMode(mode === 'add' ? 'edit' : 'add')} title="Tracez un rectangle sur la feuille pour y placer une nouvelle vue">
          <Icon name="plus" size={13} /> Ajouter une vue
        </button>
        <span className="le-sep" />
        <button onClick={() => setUserZoom((v) => Math.max(0.25, v / 1.25))} title="Zoom arrière">
          −
        </button>
        <button onClick={() => setUserZoom(1)} title="Feuille entière">
          {Math.round(userZoom * 100)} %
        </button>
        <button onClick={() => setUserZoom((v) => Math.min(8, v * 1.25))} title="Zoom avant">
          +
        </button>
        <span className="le-grow" />
        {computing && <span className="le-busy">Calcul des vues…</span>}
        <button onClick={() => app.run('GESTMEP')} title="Gestionnaire de mise en page : papier, orientation, zone, échelle, centrage, épaisseurs (GESTMEP)">
          <Icon name="layout-page" size={16} /> Mise en page
        </button>
        <button onClick={doPrint} title="Imprimer cette présentation avec sa mise en page">
          <Icon name="printer" size={16} /> Imprimer
        </button>
        <button onClick={() => doPdf(false)} title="Exporter cette présentation en PDF vectoriel à l’échelle">
          <Icon name="pdf" size={16} /> PDF
        </button>
        {app.doc.layouts.length > 1 && (
          <button onClick={() => doPdf(true)} title="Toutes les présentations dans un seul PDF (une page chacune)">
            PDF de tout ({app.doc.layouts.length})
          </button>
        )}
        <button className="le-close" onClick={close} title="Revenir au dessin (espace objet)">
          <Icon name="close" size={12} /> Fermer
        </button>
      </div>
      {mode === 'sheet' && (
        <div className="le-toolbar le-sheet-tools">
          {SHEET_TOOLS.map((t) => (
            <button key={t.tool} className={tool === t.tool ? 'on' : ''} onClick={() => setTool(t.tool)} title={t.tip}>
              <Icon name={t.icon} size={15} /> {t.label}
            </button>
          ))}
          <span className="le-sep" />
          <span className="le-note">Accrochage aux extrémités, milieux, centres et coins du cadre ; Maj = horizontal / vertical ; Ctrl+Z annule.</span>
        </div>
      )}
      <div className="le-body">
        <div
          className={`le-wrap mode-${mode}`}
          ref={wrap}
          onPointerDown={(e) => (mode === 'add' ? onDown(e, null) : setSelId(null))}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onWheel={(e) => {
            if (!e.ctrlKey) return;
            setUserZoom((v) => Math.max(0.25, Math.min(8, v * (e.deltaY > 0 ? 1 / 1.15 : 1.15))));
          }}
        >
          <div className="le-sheet" style={{ width: W * z, height: H * z }}>
            <div className="le-svg" dangerouslySetInnerHTML={{ __html: svg }} />
            {mode !== 'add' && (
              <div className="le-hint-area" style={{ left: area.x0 * z, top: (H - area.y1) * z, width: (area.x1 - area.x0) * z, height: (area.y1 - area.y0) * z }} />
            )}
            {layout.viewports.map((v0) => {
              const v = live(v0);
              const on = v.id === selId && mode !== 'sheet';
              return (
                <div
                  key={v.id}
                  className={`le-vp ${on ? 'sel' : ''}`}
                  style={{ left: v.x * z, top: (H - v.y - v.h) * z, width: v.w * z, height: v.h * z, ...(mode === 'sheet' && { pointerEvents: 'none' }) }}
                  onPointerDown={(e) => onDown(e, v0)}
                  onPointerMove={onMove}
                  onPointerUp={onUp}
                  onWheel={(e) => onWheel(e, v0)}
                  onDoubleClick={() => setMode(mode === 'frame' ? 'edit' : 'frame')}
                  title={`${v.title || VIEW_LABEL[v.view]} — ${layoutScaleLabel(app, v.k)}${mode === 'frame' ? ' (glisser : cadrer, molette : échelle)' : ' (double-clic : cadrer le dessin)'}`}
                >
                  {drag && drag.kind === 'pan' && drag.id === v.id && <div className="le-pan-hint">↔ {Math.round(Math.hypot(drag.dx, drag.dy) * v.k * mmPerUnit(app))} mm</div>}
                  {on &&
                    mode === 'edit' &&
                    (['nw', 'ne', 'sw', 'se'] as const).map((c) => (
                      <span key={c} className={`le-grip ${c}`} onPointerDown={(e) => onDown(e, v0, c)} onPointerMove={onMove} onPointerUp={onUp} />
                    ))}
                </div>
              );
            })}
            {mode === 'sheet' && <SheetLayer app={app} layout={layout} z={z} tool={tool} textHeight={textHeight} sel={sheetSel} setSel={setSheetSel} put={put} toPaper={toPaper} />}
            {drag?.kind === 'add' && (
              <div
                className="le-add"
                style={{ left: Math.min(drag.px, drag.ex) * z, top: (H - Math.max(drag.py, drag.ey)) * z, width: Math.abs(drag.ex - drag.px) * z, height: Math.abs(drag.ey - drag.py) * z }}
              />
            )}
          </div>
        </div>
        <aside className="le-side">
          {mode === 'sheet' && <SheetSettings app={app} layout={layout} tool={tool} textHeight={textHeight} setTextHeight={setTextHeight} sel={sheetSel} setSel={setSheetSel} put={put} />}
          <PageSettings app={app} layout={layout} patch={patch} remove={() => void remove()} />
          {mode === 'sheet' ? null : sel ? (
            <ViewportSettings
              app={app}
              layout={layout}
              vp={sel}
              put={putVp}
              remove={() => {
                put({ ...layout, viewports: layout.viewports.filter((v) => v.id !== sel.id) }, 'Supprimer la vue');
                setSelId(null);
              }}
            />
          ) : (
            <p className="le-tip">
              Cliquez une vue pour régler son type, son échelle et ses calques. « Ajouter une vue » puis tracez un rectangle sur la feuille ; « Cadrer » (ou double-clic sur une vue) pour déplacer le dessin dedans et changer d’échelle à la molette. « Dessiner sur la feuille » pour ajouter traits et textes ou modifier le cartouche. Ctrl + molette : zoom sur la feuille.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="le-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function Text({ value, onCommit, placeholder }: { value: string; onCommit: (v: string) => void; placeholder?: string }) {
  const [t, setT] = useState(value);
  useEffect(() => setT(value), [value]);
  return <input value={t} placeholder={placeholder} onChange={(e) => setT(e.target.value)} onBlur={() => t !== value && onCommit(t)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />;
}

function PageSettings({ app, layout, patch, remove }: { app: AppHost; layout: PrintLayout; patch: (p: Partial<PrintLayout>) => void; remove: () => void }) {
  // changer de format garde les vues à leur place relative dans la zone utile
  const reformat = (format: PaperFormat, landscape: boolean) => patch(reformatLayout(layout, format, landscape));
  return (
    <section className="le-section">
      <h4>Feuille</h4>
      <div className="le-row2">
        <Field label="Format">
          <select value={layout.format} onChange={(e) => reformat(e.target.value as PaperFormat, layout.landscape)}>
            {PAPER_GROUPS.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.formats.map((f) => (
                  <option key={f} value={f}>
                    {paperLabel(f)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </Field>
        <Field label="Orientation">
          <select value={layout.landscape ? 'l' : 'p'} onChange={(e) => reformat(layout.format, e.target.value === 'l')}>
            <option value="l">Paysage</option>
            <option value="p">Portrait</option>
          </select>
        </Field>
      </div>
      <label className="le-check">
        <input type="checkbox" checked={layout.frame} onChange={(e) => patch({ frame: e.target.checked })} /> Cadre et cartouche
      </label>
      <Field label="Style de tracé">
        <div className="le-row2">
          <select value={layoutPlotStyle(app, layout).name} onChange={(e) => patch({ plotStyle: e.target.value, mono: e.target.value === 'Noir et blanc' })} title="Couleurs, épaisseurs et tramages du papier ; calques non imprimés">
            {plotStyleNames(app.doc.plotStyles).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <button onClick={() => app.run('STYLESTRACE')} title="Créer ou modifier un style de tracé (par calque : couleur, épaisseur, tramage, ne pas imprimer)">
            Styles…
          </button>
        </div>
      </Field>
      {layout.frame && (
        <>
          <Field label="Cartouche">
            <select
              value={layout.titleBlock && app.doc.underlays[layout.titleBlock] ? layout.titleBlock : ''}
              onChange={(e) => {
                const v = e.target.value;
                if (v.startsWith('model:')) {
                  const model = TITLE_BLOCK_MODELS.find((m) => m.name === v.slice(6));
                  const id = createTitleBlock(app, model);
                  app.doc.putLayout(clearTitleBlock(app, { ...layout, titleBlock: id }));
                } else if (v) app.doc.putLayout(clearTitleBlock(app, { ...layout, titleBlock: v }));
                else {
                  const { titleBlock: _t, ...rest } = layout;
                  app.doc.putLayout(rest);
                }
              }}
              disabled={!!layout.titleOnSheet}
              title={layout.titleOnSheet ? 'Cartouche modifié sur la feuille (Dessiner sur la feuille › Cartouche d’origine pour en choisir un autre)' : 'Cartouche de la feuille : standard, ou bloc du dessin à attributs (MODIFBLOC pour le personnaliser)'}
            >
              <option value="">Standard (intégré)</option>
              {blockDefs(app).length > 0 && (
                <optgroup label="Blocs du dessin">
                  {blockDefs(app).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Nouveau cartouche à champs">
                {TITLE_BLOCK_MODELS.filter((m) => !blockDefs(app).some((b) => b.name === m.name)).map((m) => (
                  <option key={m.name} value={`model:${m.name}`}>
                    {m.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </Field>
          <div className="le-row2">
            <button onClick={() => void editLayoutFields(app, layout)} title="Valeurs des attributs du cartouche propres à cette feuille">
              Valeurs du cartouche…
            </button>
            <button onClick={() => void editDrawingProps(app)} title="Titre, projet, client, auteur, indice… communs à toutes les feuilles (champs %<NOM>%)">
              Propriétés du dessin…
            </button>
          </div>
          <Field label="Titre">
            <Text value={layout.title} placeholder={app.doc.props.TITRE || undefined} onCommit={(v) => patch({ title: v })} />
          </Field>
          <Field label="Projet / client">
            <Text value={layout.project ?? ''} placeholder={app.doc.props.PROJET || undefined} onCommit={(v) => patch({ project: v || undefined })} />
          </Field>
          <div className="le-row2">
            <Field label="Dessiné par">
              <Text value={layout.author ?? ''} placeholder={app.doc.props.AUTEUR || undefined} onCommit={(v) => patch({ author: v || undefined })} />
            </Field>
            <Field label="Date">
              <Text value={layout.date ?? ''} onCommit={(v) => patch({ date: v || undefined })} />
            </Field>
          </div>
          <Field label="N° de feuille">
            <Text value={layout.sheetNo ?? ''} placeholder="automatique" onCommit={(v) => patch({ sheetNo: v || undefined })} />
          </Field>
        </>
      )}
      <button className="le-danger" onClick={remove}>
        <Icon name="trash" size={13} /> Supprimer la présentation
      </button>
      <p className="le-note">{app.doc.layouts.length} présentation(s) dans ce dessin, enregistrées avec lui.</p>
    </section>
  );
}

function ViewportSettings({ app, layout, vp, put, remove }: { app: AppHost; layout: PrintLayout; vp: LayoutViewport; put: (v: LayoutViewport) => void; remove: () => void }) {
  const mpu = mmPerUnit(app);
  const r = vp.k * mpu;
  const std = LAYOUT_SCALES.find((s) => Math.abs(s.r - r) < 1e-9 * Math.max(1, r));
  const [custom, setCustom] = useState(String(+r.toFixed(3)));
  useEffect(() => setCustom(String(+r.toFixed(3))), [r]);
  const off = new Set(vp.layersOff ?? []);
  const has3d = app.doc.all().some((e) => e.type === '3DSOLID');
  return (
    <section className="le-section">
      <h4>Vue sélectionnée</h4>
      <Field label="Type de vue">
        <select
          value={vp.view}
          onChange={(e) => {
            const { dir: _d, xDir: _x, ...rest } = vp;
            put(fitViewport(app, { ...rest, view: e.target.value as LayoutViewport['view'] }));
          }}
        >
          {(Object.keys(VIEW_LABEL) as LayoutViewport['view'][]).filter((v) => (has3d || v === 'plan' || v === vp.view) && (v !== 'custom' || v === vp.view)).map((v) => (
            <option key={v} value={v}>
              {VIEW_LABEL[v]}
            </option>
          ))}
        </select>
      </Field>
      <div className="le-row2">
        <Field label="Échelle">
          <select value={std ? String(std.r) : 'custom'} onChange={(e) => e.target.value !== 'custom' && put({ ...vp, k: Number(e.target.value) / mpu })}>
            {!std && <option value="custom">{ratioLabel(r)}</option>}
            {LAYOUT_SCALES.map((s) => (
              <option key={s.r} value={s.r}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Libre 1:">
          <input
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            onBlur={() => {
              const v = Number(custom.replace(',', '.'));
              if (v > 0 && Math.abs(v - r) > 1e-9) put({ ...vp, k: v / mpu });
            }}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        </Field>
      </div>
      <div className="le-row2">
        <button onClick={() => put(fitViewport(app, vp))} title="Échelle normalisée la plus grande qui montre tout, centrée">
          Cadrer tout le dessin
        </button>
        <button
          onClick={() => {
            const r = screenRegion(app);
            if (r) put(frameRegion(app, vp, r));
          }}
          title="Reprend ce que montre l’écran (direction de vue, centre) à l’échelle normalisée qui le fait tenir dans la fenêtre. Réglez la vue dans l’onglet Objet, puis revenez ici."
        >
          Vue de l’écran
        </button>
      </div>
      <button onClick={() => put(fillPage(layout, vp))} title="La fenêtre occupe toute la zone dans le cadre de la feuille (même centre, même échelle)">
        Page entière
      </button>
      <Field label="Titre sous la vue">
        <Text value={vp.title ?? ''} placeholder={vp.title === null ? '(aucun)' : VIEW_LABEL[vp.view]} onCommit={(v) => put({ ...vp, title: v })} />
      </Field>
      <label className="le-check">
        <input type="checkbox" checked={vp.title !== null} onChange={(e) => put({ ...vp, title: e.target.checked ? '' : null })} /> Afficher le titre et l’échelle
      </label>
      <label className="le-check">
        <input type="checkbox" checked={!!vp.border} onChange={(e) => put({ ...vp, border: e.target.checked })} /> Imprimer le cadre de la vue
      </label>
      {vp.view === 'plan' && has3d && (
        <label className="le-check">
          <input type="checkbox" checked={vp.solids !== false} onChange={(e) => put({ ...vp, solids: e.target.checked })} /> Solides 3D vus de dessus
        </label>
      )}
      {vp.view !== 'plan' && vp.view !== 'iso' && (
        <label className="le-check">
          <input type="checkbox" checked={!!vp.hidden} onChange={(e) => put({ ...vp, hidden: e.target.checked })} /> Lignes cachées (tirets)
        </label>
      )}
      <details className="le-layers">
        <summary>Calques de cette vue ({app.doc.layers.length - off.size}/{app.doc.layers.length})</summary>
        {app.doc.layers.map((l) => (
          <label key={l.name} className="le-check" title={l.frozen || !l.visible ? 'Calque gelé ou désactivé dans le dessin' : undefined}>
            <input
              type="checkbox"
              checked={!off.has(l.name)}
              disabled={l.frozen || !l.visible}
              onChange={(e) => {
                const s = new Set(off);
                if (e.target.checked) s.delete(l.name);
                else s.add(l.name);
                put({ ...vp, layersOff: [...s] });
              }}
            />
            <span className="swatch" style={{ background: l.color }} /> {l.name}
          </label>
        ))}
      </details>
      <div className="le-row2">
        <Field label="Largeur (mm)">
          <input type="number" value={Math.round(vp.w)} min={10} onChange={(e) => Number(e.target.value) >= 10 && put({ ...vp, w: Number(e.target.value) })} />
        </Field>
        <Field label="Hauteur (mm)">
          <input type="number" value={Math.round(vp.h)} min={10} onChange={(e) => Number(e.target.value) >= 10 && put({ ...vp, h: Number(e.target.value) })} />
        </Field>
      </div>
      <button className="le-danger" onClick={remove}>
        <Icon name="trash" size={13} /> Retirer cette vue
      </button>
    </section>
  );
}
