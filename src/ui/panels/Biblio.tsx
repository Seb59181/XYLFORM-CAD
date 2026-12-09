/**
 * Palette « Bibliothèques » (module métier) : symboles des bibliothèques importées, classés par
 * métier (Électricité, CVC, Commun) puis par type. Un symbole se choisit dans sa famille par ses
 * variantes (gamme, puissance, alimentation…), avec ses réglages de pose (hauteur Z, échelle,
 * rotation, calque). ★ garde le symbole et ses réglages en favori. Double-clic : pose directe.
 * ⚙ : bibliothèques installées (exporter une ou toutes, supprimer après confirmation) et
 * sauvegardes datées faites à chaque suppression ou remplacement, à restaurer ou exporter.
 */
import { useEffect, useMemo, useState } from 'react';
import { backupReasonLabel, exportBackup, exportBiblio, removeLibraryConfirmed, requestPlacement, restoreBackupConfirmed } from '../../app/commands/biblio';
import { addFavorite, backupDate, backups, deleteBackup, libraries, loadBackups, loadLibraries, moveFavorite, onBiblioChange, readFavorites, readRecents, removeFavorite, renameFavorite, resolveFavorite, settingsLabel, symbolThumb, type BiblioBackupInfo, type BiblioFavorite, type PlacementSettings } from '../../app/biblio';
import { CVC_TRADES, fold, tradeLabel, type TradeId } from '../../core/biblio/classify';
import { symbolCount, symbolFor, type BiblioFamily, type BiblioLibrary, type BiblioSymbol } from '../../core/biblio/library';
import { useHost } from '../context';

type Tab = 'fav' | 'elec' | 'cvc' | 'commun';
const TABS: { id: Tab; label: string }[] = [
  { id: 'fav', label: '★ Favoris' },
  { id: 'elec', label: 'Électricité' },
  { id: 'cvc', label: 'CVC' },
  { id: 'commun', label: 'Commun' },
];
const tabOf = (t: TradeId): Tab => (t === 'elec' ? 'elec' : CVC_TRADES.includes(t) ? 'cvc' : 'commun');

const FOLD_KEY = 'xylform.biblio.folds';
const TAB_KEY = 'xylform.biblio.tab';

interface Item {
  lib: BiblioLibrary;
  family: BiblioFamily;
  key: string;
}

function Thumb({ s, size = 52 }: { s: BiblioSymbol; size?: number }) {
  const t = useMemo(() => symbolThumb(s), [s]);
  return (
    <svg className="bb-thumb" viewBox={t.viewBox} width={size} height={size}>
      {t.fills.map((d, i) => (
        <path key={`f${i}`} d={d} fill="currentColor" stroke="none" />
      ))}
      {t.strokes.map((d, i) => (
        <path key={`s${i}`} d={d} fill="none" stroke="currentColor" strokeWidth={1.1} vectorEffect="non-scaling-stroke" />
      ))}
      {t.texts.map((x, i) => (
        <text key={`t${i}`} x={x.x} y={x.y} fontSize={x.size} textAnchor={x.anchor} fill="currentColor" transform={x.rotate ? `rotate(${x.rotate} ${x.x} ${x.y})` : undefined}>
          {x.text}
        </text>
      ))}
    </svg>
  );
}

const defaults = (f: BiblioFamily): PlacementSettings => ({ variant: { ...(f.symbols[0]?.variant ?? {}) }, heightMm: f.heightMm, scale: 1, rotation: 0 });

export function BiblioPanel() {
  const app = useHost(['doc']);
  const [, setRev] = useState(0);
  useEffect(() => {
    const off = onBiblioChange(() => setRev((r) => r + 1));
    void loadLibraries();
    return off;
  }, []);
  const libs = libraries();
  const [tab, setTabState] = useState<Tab>(() => (localStorage.getItem(TAB_KEY) as Tab | null) ?? 'elec');
  const setTab = (t: Tab) => {
    setTabState(t);
    try {
      localStorage.setItem(TAB_KEY, t);
    } catch {
      /* stockage indisponible */
    }
  };
  const [sub, setSub] = useState<TradeId | null>(null);
  const [query, setQuery] = useState('');
  const [folds, setFolds] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(FOLD_KEY) ?? '{}') as Record<string, boolean>;
    } catch {
      return {};
    }
  });
  const toggleFold = (k: string) => {
    const n = { ...folds, [k]: !folds[k] };
    setFolds(n);
    try {
      localStorage.setItem(FOLD_KEY, JSON.stringify(n));
    } catch {
      /* stockage indisponible */
    }
  };
  const [selKey, setSelKey] = useState<string | null>(null);
  const [settings, setSettings] = useState<PlacementSettings | null>(null);
  const [layer, setLayer] = useState('');
  const [showLibs, setShowLibs] = useState(false);
  const [showBackups, setShowBackups] = useState(false);
  useEffect(() => {
    if (showLibs) void loadBackups();
  }, [showLibs]);
  const baks = backups();

  const items: Item[] = useMemo(() => (libs ?? []).flatMap((lib) => lib.families.map((family) => ({ lib, family, key: `${lib.id}::${family.id}` }))), [libs]);
  const sel = items.find((i) => i.key === selKey) ?? null;
  const favorites = readFavorites();
  const recents = readRecents();

  if (!libs) return <p className="pt-hint bb-pad">Lecture des bibliothèques…</p>;
  if (!libs.length)
    return (
      <div className="bb bb-pad">
        <p className="pt-hint">Aucune bibliothèque. Ajoutez vos bibliothèques de symboles (DWG ou DXF de blocs, ou fichier .xlib) : les symboles sont classés par métier puis par type, et restent identiques à ceux du fichier.</p>
        <div className="pt-actions">
          <button className="primary" onClick={() => app.run('BIBLIOIMPORT')}>
            Ajouter une bibliothèque…
          </button>
        </div>
        <EmptyBackups />
      </div>
    );

  const choose = (it: Item) => {
    setSelKey(it.key);
    setSettings(defaults(it.family));
    setLayer('');
  };
  const place = (it: Item, s: PlacementSettings, lay?: string) => requestPlacement(app, { lib: it.lib.id, family: it.family.id, settings: s, ...(lay?.trim() ? { layer: lay.trim() } : {}) });
  const placeFav = (f: BiblioFavorite) => {
    const r = resolveFavorite(f);
    if (!r) return app.ui.toast('La bibliothèque de ce favori a été retirée.', 'error');
    requestPlacement(app, { lib: f.lib, family: f.family, settings: { variant: f.variant, heightMm: f.heightMm, scale: f.scale, rotation: f.rotation } });
  };
  const isFav = (it: Item) => favorites.some((f) => f.lib === it.lib.id && f.family === it.family.id);
  const starToggle = (it: Item) => {
    const mine = favorites.filter((f) => f.lib === it.lib.id && f.family === it.family.id);
    if (mine.length) mine.forEach((f) => removeFavorite(f.id));
    else addFavorite(it.lib.id, it.family, defaults(it.family));
  };

  // familles de l'onglet, filtrées par la recherche (sur tous les métiers si l'on cherche)
  const q = fold(query.trim());
  const shown = items.filter((it) => {
    if (q) return fold(`${it.family.name} ${it.family.type} ${tradeLabel(it.family.trade)} ${it.family.symbols.map((s) => Object.values(s.variant).join(' ')).join(' ')}`).includes(q);
    if (tabOf(it.family.trade) !== tab) return false;
    return !sub || it.family.trade === sub;
  });
  const groups = new Map<string, Item[]>();
  for (const it of shown) {
    const g = tab === 'cvc' || q ? `${tradeLabel(it.family.trade)} › ${it.family.type}` : it.family.type;
    groups.set(g, [...(groups.get(g) ?? []), it]);
  }
  const cvcTrades = CVC_TRADES.filter((t) => items.some((i) => i.family.trade === t));

  const sym = sel && settings ? symbolFor(sel.family, settings.variant) : null;
  const setVariant = (label: string, value: string) => {
    if (!sel || !settings) return;
    // le symbole le plus proche du choix ; ses valeurs deviennent le choix (combinaisons existantes)
    const s = symbolFor(sel.family, { ...settings.variant, [label]: value }, label);
    setSettings({ ...settings, variant: { ...s.variant } });
  };
  const num = (v: string, d: number) => {
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) ? n : d;
  };

  return (
    <div className="bb">
      <div className="bb-tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id && !q ? 'on' : ''} onClick={() => (setTab(t.id), setSub(null), setQuery(''))}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="lp-toolbar sy-bar">
        <input className="pp-input" placeholder="Rechercher (prise, BAES, chaudière, Ø125…)" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button title="Bibliothèques installées : ajouter, partager, retirer" className={showLibs ? 'on' : ''} onClick={() => setShowLibs(!showLibs)}>
          ⚙
        </button>
      </div>
      {showLibs && (
        <div className="bb-libs">
          {libs.map((l) => (
            <div key={l.id} className="bb-lib">
              <span title={`Importée de ${l.source} le ${new Date(l.importedAt).toLocaleDateString('fr-FR')}`}>
                {l.name} <em>({l.families.length} familles, {symbolCount(l)} symboles)</em>
              </span>
              <span className="sy-tools">
                <button title="Exporter : enregistrer cette bibliothèque et ses favoris en fichier .xlib" onClick={() => void exportBiblio(app, l)}>
                  ⤓
                </button>
                <button title="Supprimer cette bibliothèque de l’ordinateur (après confirmation ; une sauvegarde datée est gardée pour la restaurer)" onClick={() => void removeLibraryConfirmed(app, l)}>
                  ✕
                </button>
              </span>
            </div>
          ))}
          <div className="pt-actions">
            <button onClick={() => app.run('BIBLIOIMPORT')}>Ajouter une bibliothèque…</button>
            {libs.length > 1 && (
              <button title="Enregistre toutes les bibliothèques et leurs favoris dans un seul fichier .xlib" onClick={() => void exportBiblio(app, libs)}>
                Tout exporter…
              </button>
            )}
          </div>
          <BackupList open={showBackups} toggle={() => setShowBackups(!showBackups)} list={baks} />
        </div>
      )}

      {sel && settings && sym && (
        <div className="bb-detail">
          <div className="bb-detail-head">
            <Thumb s={sym} size={72} />
            <div>
              <div className="pt-name">{sel.family.name}</div>
              <div className="pt-desc">
                {tradeLabel(sel.family.trade)} › {sel.family.type}
              </div>
              <div className="pt-desc" title="Nom du bloc d’origine">
                {sym.block}
              </div>
            </div>
            <button className="sy-more" title="Fermer" onClick={() => setSelKey(null)}>
              ✕
            </button>
          </div>
          <div className="pt-form">
            {sel.family.params.map((p) => (
              <label key={p.label} className="pt-row">
                <span>{p.label}</span>
                <select value={settings.variant[p.label] ?? ''} onChange={(e) => setVariant(p.label, e.target.value)}>
                  {p.options.map((o) => {
                    const exists = sel.family.symbols.some((s) => s.variant[p.label] === o && sel.family.params.every((q2) => q2.label === p.label || s.variant[q2.label] === settings.variant[q2.label]));
                    return (
                      <option key={o} value={o}>
                        {o}
                        {exists ? '' : ' •'}
                      </option>
                    );
                  })}
                </select>
              </label>
            ))}
            <label className="pt-row" title="Hauteur du symbole au-dessus du point cliqué, pour la maquette 3D (sans effet sur la vue de dessus)">
              <span>Hauteur Z</span>
              <span className="pt-num">
                <input type="number" step={50} value={settings.heightMm} onChange={(e) => setSettings({ ...settings, heightMm: num(e.target.value, settings.heightMm) })} />
                <em>mm</em>
              </span>
            </label>
            <label className="pt-row">
              <span>Échelle</span>
              <span className="pt-num">
                <input type="number" step={0.1} min={0.01} value={settings.scale} onChange={(e) => setSettings({ ...settings, scale: Math.max(0.01, num(e.target.value, settings.scale)) })} />
                <em>×</em>
              </span>
            </label>
            <label className="pt-row" title="Angle de départ ; pendant la pose, Tab tourne de 90°">
              <span>Rotation</span>
              <span className="pt-num">
                <input type="number" step={90} value={settings.rotation} onChange={(e) => setSettings({ ...settings, rotation: num(e.target.value, settings.rotation) })} />
                <em>°</em>
              </span>
            </label>
            <label className="pt-row" title="Vide : calque du symbole dans la bibliothèque">
              <span>Calque</span>
              <input className="pp-input" placeholder={sym.layer} value={layer} onChange={(e) => setLayer(e.target.value)} list="bb-layers" />
            </label>
            <datalist id="bb-layers">
              {app.doc.layers.map((l) => (
                <option key={l.name} value={l.name} />
              ))}
            </datalist>
          </div>
          <div className="pt-actions">
            <button className="primary" title="Pose libre avec les accrochages aux objets ; Tab = +90°, Entrée pour terminer" onClick={() => place(sel, settings, layer)}>
              Insérer
            </button>
            <button title="Garde ce symbole et ces réglages dans les favoris" onClick={() => (addFavorite(sel.lib.id, sel.family, settings), app.ui.toast(`★ ${settingsLabel(sel.family, settings)}`, 'success'))}>
              ★ Garder en favori
            </button>
          </div>
        </div>
      )}

      {tab === 'cvc' && !q && cvcTrades.length > 1 && (
        <div className="bb-chips">
          <button className={!sub ? 'on' : ''} onClick={() => setSub(null)}>
            Tout
          </button>
          {cvcTrades.map((t) => (
            <button key={t} className={sub === t ? 'on' : ''} onClick={() => setSub(t)}>
              {tradeLabel(t)}
            </button>
          ))}
        </div>
      )}

      {tab === 'fav' && !q ? (
        <div className="bb-list">
          <div className="pt-cat-title">Favoris</div>
          {!favorites.length && <p className="pt-hint">Aucun favori : ★ sur un symbole, ou « Garder en favori » après avoir réglé ses variantes et sa hauteur.</p>}
          {favorites.map((f, i) => {
            const r = resolveFavorite(f);
            const s = r && symbolFor(r.family, f.variant);
            return (
              <div key={f.id} className="bb-fav">
                <button className="bb-fav-main" title={`${f.label} : Z ${f.heightMm} mm, échelle ${f.scale}, ${f.rotation}° — cliquez puis posez`} onClick={() => placeFav(f)} disabled={!r}>
                  {s ? <Thumb s={s} size={36} /> : <span className="bb-missing">?</span>}
                  <span>
                    {f.label}
                    <em>
                      {' '}
                      Z {f.heightMm} mm{f.scale !== 1 ? `, ×${f.scale}` : ''}
                      {f.rotation ? `, ${f.rotation}°` : ''}
                    </em>
                  </span>
                </button>
                <span className="sy-tools">
                  <button title="Monter" disabled={!i} onClick={() => moveFavorite(f.id, favorites[i - 1]!.id)}>
                    ▲
                  </button>
                  <button
                    title="Renommer"
                    onClick={async () => {
                      const v = await app.ui.form({ title: 'Renommer le favori', fields: [{ key: 'v', label: 'Nom', type: 'text', value: f.label }], ok: 'Valider' });
                      const n = v ? String(v.v ?? '').trim() : '';
                      if (n) renameFavorite(f.id, n);
                    }}
                  >
                    ✎
                  </button>
                  <button title="Retirer des favoris" onClick={() => removeFavorite(f.id)}>
                    ✕
                  </button>
                </span>
              </div>
            );
          })}
          {!!recents.length && <div className="pt-cat-title">Derniers posés</div>}
          {recents.map((f) => {
            const r = resolveFavorite(f);
            const s = r && symbolFor(r.family, f.variant);
            if (!r || !s) return null;
            return (
              <div key={f.id} className="bb-fav">
                <button className="bb-fav-main" title="Reposer avec les mêmes réglages" onClick={() => placeFav(f)}>
                  <Thumb s={s} size={36} />
                  <span>
                    {f.label}
                    <em> Z {f.heightMm} mm</em>
                  </span>
                </button>
                <span className="sy-tools">
                  <button title="Garder en favori" onClick={() => addFavorite(f.lib, r.family, f)}>
                    ★
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bb-list">
          {!shown.length && <p className="pt-hint">{q ? 'Aucun symbole trouvé.' : 'Aucun symbole de ce métier dans vos bibliothèques.'}</p>}
          {[...groups].map(([g, list]) => {
            const folded = !q && folds[`${tab}|${g}`];
            return (
              <div key={g} className="pt-cat">
                <div className="pt-cat-title sy-head">
                  <button className="sy-fold" onClick={() => toggleFold(`${tab}|${g}`)}>
                    {folded ? '▸' : '▾'} {g} <em>({list.length})</em>
                  </button>
                </div>
                {!folded && (
                  <div className="pt-grid bb-grid">
                    {list.map((it) => (
                      <div key={it.key} className={`sy-cell ${selKey === it.key ? 'on' : ''}`}>
                        <button className="pt-card sy-card" title={`${it.family.name}${it.family.symbols.length > 1 ? ` : ${it.family.symbols.length} variantes` : ''}\nClic : réglages — double-clic : poser`} onClick={() => choose(it)} onDoubleClick={() => place(it, defaults(it.family))}>
                          <Thumb s={it.family.symbols[0]!} />
                          <span>{it.family.name}</span>
                          {it.family.symbols.length > 1 && <em className="bb-count">{it.family.symbols.length} variantes</em>}
                        </button>
                        <button className={`sy-more bb-star ${isFav(it) ? 'on' : ''}`} title={isFav(it) ? 'Retirer des favoris' : 'Ajouter aux favoris'} onClick={() => starToggle(it)}>
                          {isFav(it) ? '★' : '☆'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <p className="pt-hint bb-pad">Pose libre avec les accrochages aux objets. Pendant la pose : Tab = +90°, H = hauteur Z. Symbole posé sélectionné : Tab le tourne de 90°.</p>
    </div>
  );
}

/** Sauvegardes datées (une à chaque suppression ou remplacement) : restaurer, exporter, effacer. */
function BackupList({ open, toggle, list }: { open: boolean; toggle: () => void; list: BiblioBackupInfo[] | null }) {
  const app = useHost([]);
  const n = list?.length ?? 0;
  return (
    <div className="bb-backups">
      <button className="sy-fold" title="Copies datées faites à chaque suppression ou remplacement d’une bibliothèque" onClick={toggle}>
        {open ? '▾' : '▸'} Sauvegardes {list ? `(${n})` : ''}
      </button>
      {open &&
        (!n ? (
          <p className="pt-hint">Aucune sauvegarde : une copie datée est faite à chaque suppression ou remplacement d’une bibliothèque.</p>
        ) : (
          list!.map((b) => (
            <div key={b.id} className="bb-lib">
              <span title={`${b.families} familles, ${b.symbols} symboles, ${b.favorites} favori(s)`}>
                {b.name} <em>— {backupDate(b.at)} ({backupReasonLabel(b.reason)})</em>
              </span>
              <span className="sy-tools">
                <button title="Restaurer cette sauvegarde (avec ses favoris)" onClick={() => void restoreBackupConfirmed(app, b.id).catch((e: Error) => app.ui.toast(e.message, 'error'))}>
                  ↺
                </button>
                <button title="Exporter cette sauvegarde en fichier .xlib" onClick={() => void exportBackup(b.id).catch((e: Error) => app.ui.toast(e.message, 'error'))}>
                  ⤓
                </button>
                <button
                  title="Effacer définitivement cette sauvegarde"
                  onClick={async () => {
                    if (await app.ui.confirm(`Effacer définitivement la sauvegarde de « ${b.name} » du ${backupDate(b.at)} ?\n\nElle ne pourra plus être restaurée (exportez-la d’abord pour en garder une copie).`, 'Effacer une sauvegarde', { ok: 'Effacer', cancel: 'Annuler' })) await deleteBackup(b.id);
                  }}
                >
                  ✕
                </button>
              </span>
            </div>
          ))
        ))}
    </div>
  );
}

/** Palette vide : les sauvegardes restent accessibles (après la suppression de la dernière bibliothèque). */
function EmptyBackups() {
  const [open, setOpen] = useState(true);
  const [, setRev] = useState(0);
  useEffect(() => {
    const off = onBiblioChange(() => setRev((r) => r + 1));
    void loadBackups();
    return off;
  }, []);
  const list = backups();
  if (!list?.length) return null;
  return (
    <div className="bb-libs">
      <BackupList open={open} toggle={() => setOpen(!open)} list={list} />
    </div>
  );
}
