/**
 * Gestionnaire de mise en page : liste des présentations du dessin (créer, renommer, dupliquer,
 * supprimer, ordre) et, pour celle choisie, sa mise en page d'impression (sortie, papier,
 * orientation, unités, zone imprimée, échelle ou ajustement au papier, centrage, épaisseurs de
 * ligne, style de tracé). Les mises en page peuvent être enregistrées sous un nom et appliquées à
 * d'autres présentations. Tout est enregistré avec le dessin (.xcad).
 */
import { useMemo, useState } from 'react';
import type { PageSetupResult } from '../app/AppHost';
import { duplicateLayout, extentRegion, layoutFromRegion, layoutPage, layoutPlotStyle, newLayout, pageSvg, reformatLayout, screenRegion } from '../app/layouts';
import { applyPageSetup, dimLabel, freeSetupName, MM_PER_INCH, pageSetupOf, plotPlacement, plotScaleLabel, sanitizePageSetup } from '../app/pageSetup';
import { PAPER_GROUPS, paperLabel } from '../app/drawing';
import type { PageSetup, PaperFormat, PrintLayout } from '../core/document/Document';
import { plotStyleNames } from '../core/plotStyles';
import { useHost } from './context';
import { Frame, useKeys } from './Dialogs';

export function PageSetupDialog({ initial, onDone }: { initial?: string; onDone: (v: PageSetupResult | null) => void }) {
  const app = useHost(['doc']);
  const doc = app.doc;
  const layouts = doc.layouts;
  const [selId, setSelId] = useState<string | undefined>(initial ?? app.layoutOpen ?? layouts[0]?.id);
  const sel = layouts.find((l) => l.id === selId) ?? layouts[0];
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [named, setNamed] = useState<string>('');
  const [namedEdit, setNamedEdit] = useState<{ mode: 'save' | 'rename'; text: string } | null>(null);

  useKeys(null, () => (renaming || namedEdit ? (setRenaming(null), setNamedEdit(null)) : onDone(null)));

  const put = (l: PrintLayout, label = 'Mise en page') => doc.putLayout(l, label);
  const setup = sel ? pageSetupOf(sel) : null;
  const patchSetup = (p: Partial<PageSetup>) => {
    if (!sel) return;
    // un réglage modifié à la main détache la présentation de sa mise en page nommée
    const { name: _n, ...cur } = pageSetupOf(sel);
    put({ ...sel, setup: sanitizePageSetup({ ...cur, ...p }) });
  };

  // --- présentations ----------------------------------------------------------------------
  const create = () => {
    const screen = screenRegion(app);
    const region = (screen && extentRegion(doc, screen)) || extentRegion(doc, { view: 'plan' });
    const title = doc.fileName.replace(/\.[^.]+$/, '');
    const l = region ? layoutFromRegion(app, region, { format: 'A3', landscape: 'auto', ratio: null, fill: 'page', title }).layout : newLayout(app, { title });
    put(l, 'Nouvelle présentation');
    setSelId(l.id);
    setRenaming(l.id);
  };
  const duplicate = () => {
    if (!sel) return;
    const c = duplicateLayout(doc, sel);
    put(c, 'Dupliquer la présentation');
    setSelId(c.id);
  };
  const rename = (id: string, name: string) => {
    setRenaming(null);
    const l = doc.printLayout(id);
    const n = name.trim();
    if (l && n && n !== l.name) put({ ...l, name: n }, 'Renommer la présentation');
  };
  const remove = (id: string) => {
    setConfirmDel(null);
    const i = layouts.findIndex((l) => l.id === id);
    if (app.layoutOpen === id) app.openLayout(null);
    doc.removeLayout(id);
    const rest = doc.layouts;
    setSelId(rest[Math.min(i, rest.length - 1)]?.id);
  };
  const idx = sel ? layouts.indexOf(sel) : -1;

  // --- mises en page nommées -------------------------------------------------------------
  const setups = doc.pageSetups;
  const namedSel = setups.find((p) => p.name === named);
  const saveNamed = (name: string) => {
    setNamedEdit(null);
    const n = name.trim();
    if (!n || !setup) return;
    const { name: _old, ...s } = setup;
    const entry = { ...s, name: n };
    doc.setPageSetups(setups.some((p) => p.name === n) ? setups.map((p) => (p.name === n ? entry : p)) : [...setups, entry], 'Enregistrer la mise en page');
    if (sel) put({ ...sel, setup: entry });
    setNamed(n);
  };
  const renameNamed = (name: string) => {
    setNamedEdit(null);
    const n = name.trim();
    if (!namedSel || !n || n === namedSel.name || setups.some((p) => p.name === n)) return;
    const old = namedSel.name;
    doc.setPageSetups(setups.map((p) => (p.name === old ? { ...p, name: n } : p)), 'Renommer la mise en page');
    for (const l of doc.layouts) if (l.setup?.name === old) put({ ...l, setup: sanitizePageSetup({ ...l.setup, name: n }) });
    setNamed(n);
  };
  const deleteNamed = () => {
    if (!namedSel) return;
    doc.setPageSetups(setups.filter((p) => p !== namedSel), 'Supprimer la mise en page');
    setNamed('');
  };
  const applyNamed = (all: boolean) => {
    if (!namedSel) return;
    const entry = sanitizePageSetup(namedSel);
    for (const l of all ? doc.layouts : sel ? [sel] : []) put({ ...l, setup: entry }, 'Appliquer la mise en page');
  };

  // --- aperçu ------------------------------------------------------------------------------
  const preview = useMemo(() => {
    if (!sel) return null;
    try {
      const page = layoutPage(app, sel);
      const placed = applyPageSetup(sel, page);
      return { svg: pageSvg(placed), placement: plotPlacement(sel, page) };
    } catch {
      return null;
    }
  }, [app, sel, doc.version]);

  const mm = setup?.units === 'in' ? MM_PER_INCH : 1;
  const unit = setup?.units === 'in' ? 'in' : 'mm';
  const num = (v: string) => Number(v.replace(',', '.'));

  return (
    <Frame
      title="Gestionnaire de mise en page"
      onClose={() => onDone(null)}
      wide
      className="psm"
      footer={
        <>
          <span className="psm-foot-info">Les présentations et leurs mises en page sont enregistrées avec le dessin.</span>
          <button disabled={!sel} onClick={() => sel && onDone({ action: 'open', ids: [sel.id] })} title="Ouvrir la présentation dans l’éditeur (vues, échelles, cartouche)">
            Ouvrir
          </button>
          <button disabled={!sel} onClick={() => sel && onDone({ action: 'pdf', ids: [sel.id] })} title="Exporter la présentation choisie en PDF avec sa mise en page">
            PDF
          </button>
          <button disabled={!sel} onClick={() => sel && onDone({ action: 'print', ids: [sel.id] })} title="Imprimer la présentation choisie avec sa mise en page">
            Imprimer
          </button>
          <button className="primary" onClick={() => onDone(null)}>
            Fermer
          </button>
        </>
      }
    >
      <div className="psm-grid">
        <div className="psm-left">
          <div className="psm-title">Présentations</div>
          <ul className="psm-list" role="listbox" aria-label="Présentations">
            {layouts.map((l) => (
              <li key={l.id} role="option" aria-selected={l.id === sel?.id} className={l.id === sel?.id ? 'on' : ''} onClick={() => setSelId(l.id)} onDoubleClick={() => setRenaming(l.id)} title="Double-clic : renommer">
                {renaming === l.id ? (
                  <input
                    autoFocus
                    defaultValue={l.name}
                    onFocus={(e) => e.currentTarget.select()}
                    onBlur={(e) => rename(l.id, e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') rename(l.id, e.currentTarget.value);
                      if (e.key === 'Escape') (e.stopPropagation(), setRenaming(null));
                    }}
                  />
                ) : (
                  <>
                    <span className="psm-name">{l.name}</span>
                    <span className="psm-sub">
                      {l.format.replace('x', '×')} {l.landscape ? 'paysage' : 'portrait'}
                      {l.setup?.name ? ` · ${l.setup.name}` : ''}
                    </span>
                  </>
                )}
              </li>
            ))}
            {!layouts.length && <li className="psm-empty">Aucune présentation : « Nouvelle » en crée une à partir de la vue de l’écran.</li>}
          </ul>
          <div className="psm-buttons">
            <button onClick={create} title="Nouvelle présentation A3 ajustée au dessin (vue de l’écran)">
              Nouvelle
            </button>
            <button disabled={!sel} onClick={() => sel && setRenaming(sel.id)}>
              Renommer
            </button>
            <button disabled={!sel} onClick={duplicate}>
              Dupliquer
            </button>
            {confirmDel && confirmDel === sel?.id ? (
              <button className="psm-danger" onClick={() => remove(confirmDel)} onBlur={() => setConfirmDel(null)} autoFocus>
                Confirmer ?
              </button>
            ) : (
              <button disabled={!sel} onClick={() => sel && setConfirmDel(sel.id)} title="Supprimer la présentation (Ctrl+Z pour revenir)">
                Supprimer
              </button>
            )}
            <button disabled={idx <= 0} onClick={() => sel && doc.moveLayout(sel.id, idx - 1)} title="Monter (onglet plus à gauche)">
              ↑
            </button>
            <button disabled={idx < 0 || idx >= layouts.length - 1} onClick={() => sel && doc.moveLayout(sel.id, idx + 1)} title="Descendre (onglet plus à droite)">
              ↓
            </button>
          </div>

          <div className="psm-title">Mises en page nommées</div>
          <select size={4} className="psm-named" value={named} onChange={(e) => setNamed(e.target.value)} aria-label="Mises en page nommées">
            {setups.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
          {!setups.length && <div className="psm-hint">Enregistrez les réglages de droite sous un nom pour les appliquer à d’autres présentations.</div>}
          {namedEdit ? (
            <div className="psm-buttons">
              <input
                autoFocus
                value={namedEdit.text}
                onChange={(e) => setNamedEdit({ ...namedEdit, text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') namedEdit.mode === 'save' ? saveNamed(namedEdit.text) : renameNamed(namedEdit.text);
                  if (e.key === 'Escape') (e.stopPropagation(), setNamedEdit(null));
                }}
              />
              <button onClick={() => (namedEdit.mode === 'save' ? saveNamed(namedEdit.text) : renameNamed(namedEdit.text))}>OK</button>
            </div>
          ) : (
            <div className="psm-buttons">
              <button disabled={!sel} onClick={() => setNamedEdit({ mode: 'save', text: sel?.setup?.name ?? freeSetupName(setups) })} title="Enregistrer les réglages de la présentation choisie sous un nom (remplace une mise en page du même nom)">
                Enregistrer sous…
              </button>
              <button disabled={!namedSel || !sel} onClick={() => applyNamed(false)} title="Appliquer à la présentation choisie">
                Appliquer
              </button>
              <button disabled={!namedSel || !layouts.length} onClick={() => applyNamed(true)} title="Appliquer à toutes les présentations">
                À toutes
              </button>
              <button disabled={!namedSel} onClick={() => namedSel && setNamedEdit({ mode: 'rename', text: namedSel.name ?? '' })}>
                Renommer
              </button>
              <button disabled={!namedSel} onClick={deleteNamed}>
                Supprimer
              </button>
            </div>
          )}
        </div>

        {sel && setup ? (
          <div className="psm-right">
            <div className="psm-title">
              Mise en page de « {sel.name} »{setup.name ? <span className="psm-sub"> — {setup.name}</span> : null}
            </div>
            <div className="psm-form">
              <label>Sortie</label>
              <select value={setup.device} onChange={(e) => patchSetup({ device: e.target.value as PageSetup['device'] })}>
                <option value="pdf">Fichier PDF (vectoriel)</option>
                <option value="printer">Imprimante du système</option>
              </select>

              <label>Feuille</label>
              <div className="psm-inline">
                <select value={sel.format} onChange={(e) => put({ ...sel, ...reformatLayout(sel, e.target.value as PaperFormat, sel.landscape) })} title="Format de la feuille dessinée (cadre, cartouche, vues)">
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
                <select value={sel.landscape ? 'l' : 'p'} onChange={(e) => put({ ...sel, ...reformatLayout(sel, sel.format, e.target.value === 'l') })}>
                  <option value="l">Paysage</option>
                  <option value="p">Portrait</option>
                </select>
              </div>

              <label>Format du papier</label>
              <select value={setup.paper} onChange={(e) => patchSetup({ paper: e.target.value as PageSetup['paper'] })} title="Papier de l’imprimante ; une feuille plus grande se réduit avec « Ajuster au papier »">
                <option value="sheet">Identique à la feuille ({sel.format.replace('x', '×')})</option>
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

              <label>Orientation</label>
              <div className="psm-radios">
                {(
                  [
                    ['sheet', 'Comme la feuille'],
                    ['portrait', 'Portrait'],
                    ['landscape', 'Paysage'],
                  ] as const
                ).map(([v, t]) => (
                  <label key={v}>
                    <input type="radio" name="psm-orient" checked={setup.orientation === v} onChange={() => patchSetup({ orientation: v })} /> {t}
                  </label>
                ))}
              </div>

              <label>Unités du papier</label>
              <div className="psm-radios">
                <label>
                  <input type="radio" name="psm-units" checked={setup.units === 'mm'} onChange={() => patchSetup({ units: 'mm' })} /> Millimètres
                </label>
                <label>
                  <input type="radio" name="psm-units" checked={setup.units === 'in'} onChange={() => patchSetup({ units: 'in' })} /> Pouces
                </label>
              </div>

              <label>Zone d’impression</label>
              <select value={setup.area} onChange={(e) => patchSetup({ area: e.target.value as PageSetup['area'] })}>
                <option value="layout">Feuille entière</option>
                <option value="extents">Étendue (contenu de la feuille)</option>
              </select>

              <span />
              <label className="psm-check">
                <input type="checkbox" checked={setup.fit} onChange={(e) => patchSetup({ fit: e.target.checked })} /> Ajuster au papier
              </label>

              <label>Échelle</label>
              <div className="psm-inline">
                <input
                  key={`${sel.id}-${setup.scale}`}
                  className="psm-num"
                  disabled={setup.fit}
                  defaultValue={String(Math.round(setup.scale * 10000) / 100).replace('.', ',')}
                  onBlur={(e) => {
                    const v = num(e.currentTarget.value);
                    if (v > 0) patchSetup({ scale: v / 100 });
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                />
                <span className="psm-sub">% de la feuille{preview ? ` — ${plotScaleLabel(preview.placement, setup.fit)}` : ''}</span>
              </div>

              <span />
              <label className="psm-check">
                <input type="checkbox" checked={setup.center} onChange={(e) => patchSetup({ center: e.target.checked })} /> Centrer sur le papier
              </label>

              {!setup.center && (
                <>
                  <label>Décalage X / Y</label>
                  <div className="psm-inline">
                    {(['offsetX', 'offsetY'] as const).map((k) => (
                      <input
                        key={`${sel.id}-${k}-${setup[k] ?? 0}-${unit}`}
                        className="psm-num"
                        defaultValue={String(Math.round(((setup[k] ?? 0) / mm) * 100) / 100).replace('.', ',')}
                        onBlur={(e) => {
                          const v = num(e.currentTarget.value);
                          if (Number.isFinite(v)) patchSetup({ [k]: v * mm });
                        }}
                        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                      />
                    ))}
                    <span className="psm-sub">{unit}, depuis le coin bas gauche</span>
                  </div>
                </>
              )}

              <span />
              <label className="psm-check">
                <input type="checkbox" checked={setup.lineweights} onChange={(e) => patchSetup({ lineweights: e.target.checked })} /> Imprimer les épaisseurs de ligne
              </label>

              <span />
              <label className="psm-check">
                <input type="checkbox" disabled={!setup.lineweights} checked={!!setup.scaleLineweights} onChange={(e) => patchSetup({ scaleLineweights: e.target.checked })} /> Épaisseurs à l’échelle d’impression
              </label>

              <label>Style de tracé</label>
              <div className="psm-inline">
                <select value={layoutPlotStyle(app, sel).name} onChange={(e) => put({ ...sel, plotStyle: e.target.value, mono: e.target.value === 'Noir et blanc' })} title="Couleurs, épaisseurs et tramages du papier ; calques non imprimés">
                  {plotStyleNames(doc.plotStyles).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {preview && (
              <div className="psm-preview">
                <div className="psm-paper" style={{ aspectRatio: `${preview.placement.paper.w} / ${preview.placement.paper.h}` }} dangerouslySetInnerHTML={{ __html: preview.svg.replace(/width="[^"]*mm" height="[^"]*mm"/, 'width="100%" height="100%"') }} />
                <div className="psm-dims">
                  Papier : {dimLabel(preview.placement.paper.w, preview.placement.paper.h, setup.units)}
                  {preview.placement.clipped && <div className="psm-warn">La zone dépasse du papier : cochez « Ajuster au papier » ou réduisez l’échelle.</div>}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="psm-right psm-empty">Créez une présentation pour régler sa mise en page.</div>
        )}
      </div>
    </Frame>
  );
}
