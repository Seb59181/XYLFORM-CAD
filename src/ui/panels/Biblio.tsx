/**
 * Palette « Bibliothèques » : vos symboles rangés dans VOS onglets. Les onglets se créent (+),
 * se renomment (double-clic), se réordonnent (glisser un onglet sur un autre, ou clic droit) et
 * se suppriment (corbeille). Un onglet peut suivre des métiers (ses symboles y apparaissent
 * seuls, comme Électricité, CVC, Commun au départ) et recevoir des symboles choisis : glisser
 * un symbole sur un onglet l'y range (Ctrl : l'y copie), clic droit pour le copier, le déplacer,
 * le renommer, lui donner des mots-clés, le retirer ou le supprimer. Glisser un symbole sur le
 * dessin le pose à cet endroit. ★ Favoris et Récent : réglages de pose gardés. La recherche
 * couvre toutes les bibliothèques (noms, types, variantes, mots-clés). ⚙ : bibliothèques
 * installées, sauvegardes datées et corbeille.
 */
import { useEffect, useMemo, useState } from 'react';
import { backupReasonLabel, copiesOf, exportBackup, exportBiblio, removeLibraryConfirmed, requestAddToTab, requestPlacement, requestRedefine, requestReplace, restoreBackupConfirmed, selectCopies, takeFromDrawing, updateCopies } from '../../app/commands/biblio';
import { blockDefs } from '../../app/commands/blocks';
import {
  addFavorite,
  backupDate,
  backups,
  BIBLIO_DRAG,
  defaultSettings,
  deleteBackup,
  editFamily,
  libraries,
  loadBackups,
  loadLibraries,
  loadTrash,
  moveFavorite,
  onBiblioChange,
  purgeTrash,
  readFavorites,
  readRecents,
  readTabs,
  removeFavorite,
  renameFavorite,
  resetTabs,
  resolveFavorite,
  restoreTrash,
  settingsLabel,
  symbolThumb,
  trash,
  trashFamily,
  trashLabel,
  trashTab,
  takeWantedTab,
  setWallMode,
  wallMode,
  updateTabs,
  type BiblioBackupInfo,
  type BiblioDrag,
  type BiblioFavorite,
  type PlacementSettings,
} from '../../app/biblio';
import { tradeLabel, TRADES, type TradeId } from '../../core/biblio/classify';
import { symbolCount, symbolFor, type BiblioFamily, type BiblioLibrary, type BiblioSymbol } from '../../core/biblio/library';
import { addTab, addToTab, moveTab, moveToTab, parseTags, removeFromTab, renameTab, searchFamilies, setTabLayer, setTabTrades, tabEntries, type BiblioTab, type TabRef } from '../../core/biblio/tabs';
import type { MenuItem } from '../../app/AppHost';
import { useHost } from '../context';

const FAV = 'fav';
const RECENT = 'recent';
const FOLD_KEY = 'xylform.biblio.folds';
const TAB_KEY = 'xylform.biblio.tab';
/** Onglet glissé (pour le réordonner). */
const TAB_DRAG = 'application/x-xylform-biblio-tab';

interface Item {
  lib: BiblioLibrary;
  family: BiblioFamily;
  key: string;
  manual?: boolean;
}

function Thumb({ s, size = 52 }: { s: BiblioSymbol; size?: number }) {
  const t = useMemo(() => symbolThumb(s), [s]);
  return (
    <svg className="bb-thumb" viewBox={t.viewBox} width={size} height={size}>
      {s.solids?.length ? (
        <text x={98} y={98} fontSize={18} textAnchor="end" fill="currentColor" opacity={0.7}>
          <title>Pièce 3D : posée en solide indépendant</title>
          3D
        </text>
      ) : null}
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

const saveLocal = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* stockage indisponible */
  }
};

/** Données d'un symbole glissé (null si ce n'en est pas un). */
function dragged(e: React.DragEvent): BiblioDrag | null {
  try {
    const raw = e.dataTransfer.getData(BIBLIO_DRAG);
    return raw ? (JSON.parse(raw) as BiblioDrag) : null;
  } catch {
    return null;
  }
}
const carries = (e: React.DragEvent, type: string) => [...e.dataTransfer.types].includes(type);

export function BiblioPanel() {
  const app = useHost(['doc']);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    const off = onBiblioChange(() => setRev((r) => r + 1));
    void loadLibraries();
    return off;
  }, []);
  const libs = libraries();
  const cfg = readTabs();
  const [tabState, setTabState] = useState<string>(() => takeWantedTab() ?? localStorage.getItem(TAB_KEY) ?? 'elec');
  // onglet demandé par une commande (SYMBOLES, AJOUTSYMBOLE…)
  useEffect(() => {
    const w = takeWantedTab();
    if (w) (setTabState(w), setQuery(''));
  }, [rev]);
  const tab = tabState === FAV || tabState === RECENT || cfg.tabs.some((t) => t.id === tabState) ? tabState : (cfg.tabs[0]?.id ?? FAV);
  const setTab = (t: string) => (setTabState(t), saveLocal(TAB_KEY, t));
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
    saveLocal(FOLD_KEY, JSON.stringify(n));
  };
  const [selKey, setSelKey] = useState<string | null>(null);
  const [settings, setSettings] = useState<PlacementSettings | null>(null);
  const [layer, setLayer] = useState('');
  const [showLibs, setShowLibs] = useState(false);
  const [showBackups, setShowBackups] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [dropOn, setDropOn] = useState<string | null>(null);
  useEffect(() => {
    if (showLibs) void (loadBackups(), loadTrash());
  }, [showLibs]);
  const baks = backups();

  const items: Item[] = useMemo(() => (libs ?? []).flatMap((lib) => lib.families.map((family) => ({ lib, family, key: `${lib.id}::${family.id}` }))), [libs]);
  const sel = items.find((i) => i.key === selKey) ?? null;
  const favorites = readFavorites();
  const recents = readRecents();
  const userTab = cfg.tabs.find((t) => t.id === tab) ?? null;

  if (!libs) return <p className="pt-hint bb-pad">Lecture des bibliothèques…</p>;

  const ask = async (title: string, label: string, value: string): Promise<string | null> => {
    const v = await app.ui.form({ title, fields: [{ key: 'v', label, type: 'text', value }], ok: 'Valider' });
    return v ? String(v.v ?? '').trim() || null : null;
  };

  // ------------------------------------------------------------------ onglets
  const newTab = async () => {
    const name = await ask('Nouvel onglet', 'Nom de l’onglet', 'Nouvel onglet');
    if (!name) return;
    const r = addTab(readTabs(), name);
    updateTabs(() => r.cfg);
    setTab(r.tab.id);
  };
  const renameTabUi = async (t: BiblioTab) => {
    const name = await ask('Renommer l’onglet', 'Nom', t.name);
    if (name) updateTabs((c) => renameTab(c, t.id, name));
  };
  const tabLayerUi = async (t: BiblioTab) => {
    const v = await app.ui.form({
      title: `Calque de pose — ${t.name}`,
      intro: 'Les symboles posés depuis cet onglet vont sur ce calque (créé s’il manque). Vide : calque du symbole.',
      fields: [{ key: 'v', label: 'Calque', type: 'select', value: t.layer ?? '', options: [{ value: '', label: '(calque du symbole)' }, ...app.doc.layers.map((l) => ({ value: l.name, label: l.name })), ...(t.layer && !app.doc.layer(t.layer) ? [{ value: t.layer, label: t.layer }] : [])] }, { key: 'other', label: 'Ou nouveau calque', type: 'text', value: '' }],
      ok: 'Valider',
    });
    if (v) updateTabs((c) => setTabLayer(c, t.id, String(v.other ?? '').trim() || String(v.v ?? '')));
  };
  const tabTradesUi = async (t: BiblioTab) => {
    const v = await app.ui.form({
      title: `Métiers suivis — ${t.name}`,
      intro: 'Les symboles des métiers cochés apparaissent d’eux-mêmes dans l’onglet (y compris ceux des bibliothèques ajoutées plus tard). Sans métier coché, l’onglet ne montre que les symboles que vous y mettez.',
      fields: TRADES.map((x) => ({ key: x.id, label: x.label, type: 'checkbox' as const, value: t.trades.includes(x.id) })),
      ok: 'Valider',
    });
    if (v) updateTabs((c) => setTabTrades(c, t.id, TRADES.map((x) => x.id).filter((id) => v[id] === true)));
  };
  const deleteTab = async (t: BiblioTab) => {
    if (!(await app.ui.confirm(`Supprimer l’onglet « ${t.name} » ?\n\nSes symboles restent dans leurs bibliothèques. L’onglet va à la corbeille (palette › ⚙ › Corbeille) : vous pourrez le remettre en place.`, 'Supprimer un onglet', { ok: 'Supprimer', cancel: 'Annuler' }))) return;
    await trashTab(t.id);
    app.log(`Onglet « ${t.name} » mis à la corbeille.`);
  };
  const tabMenu = (e: React.MouseEvent, t: BiblioTab) => {
    e.preventDefault();
    const i = cfg.tabs.indexOf(t);
    app.ui.contextMenu(e.clientX, e.clientY, [
      { label: 'Renommer…', action: () => void renameTabUi(t) },
      { label: 'Calque de pose…', action: () => void tabLayerUi(t) },
      { label: 'Métiers suivis…', action: () => void tabTradesUi(t) },
      { label: 'Créer un symbole depuis le dessin…', action: () => requestAddToTab(app, t.id) },
      { label: '', separator: true },
      { label: '◂ Déplacer à gauche', disabled: i <= 0, action: () => updateTabs((c) => moveTab(c, t.id, { by: -1 })) },
      { label: 'Déplacer à droite ▸', disabled: i >= cfg.tabs.length - 1, action: () => updateTabs((c) => moveTab(c, t.id, { by: 1 })) },
      { label: '', separator: true },
      { label: 'Nouvel onglet…', action: () => void newTab() },
      { label: 'Supprimer l’onglet…', action: () => void deleteTab(t) },
    ]);
  };
  /** Lâcher sur un onglet : un symbole y est rangé (déplacé depuis un autre onglet ; Ctrl = copie), un onglet y est placé. */
  const dropOnTab = (e: React.DragEvent, target: string) => {
    e.preventDefault();
    setDropOn(null);
    const tabId = e.dataTransfer.getData(TAB_DRAG);
    if (tabId) {
      const at = cfg.tabs.findIndex((t) => t.id === target);
      if (at >= 0 && tabId !== target) updateTabs((c) => moveTab(c, tabId, at));
      return;
    }
    const d = dragged(e);
    if (!d) return;
    const r = resolveFavorite(d);
    if (!r) return;
    if (target === FAV) return void (addFavorite(d.lib, r.family, d.settings ?? defaultSettings(r.family)), app.ui.toast(`★ ${r.family.name}`, 'success'));
    if (target === RECENT) return;
    const ref = { lib: d.lib, family: d.family };
    const fromUser = d.from && cfg.tabs.some((t) => t.id === d.from);
    updateTabs((c) => (fromUser && !e.ctrlKey ? moveToTab(c, d.from!, target, ref) : addToTab(c, target, ref)));
    const name = cfg.tabs.find((t) => t.id === target)?.name ?? '';
    app.ui.toast(`« ${r.family.name} » ${fromUser && !e.ctrlKey && d.from !== target ? 'déplacé' : 'ajouté'} dans « ${name} »`, 'success');
  };
  const tabDropProps = (target: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!carries(e, BIBLIO_DRAG) && !carries(e, TAB_DRAG)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = carries(e, TAB_DRAG) ? 'move' : e.ctrlKey ? 'copy' : 'move';
      setDropOn(target);
    },
    onDragLeave: () => setDropOn((x) => (x === target ? null : x)),
    onDrop: (e: React.DragEvent) => dropOnTab(e, target),
  });

  // ------------------------------------------------------------------ symboles
  const choose = (it: Item) => {
    setSelKey(it.key);
    setSettings(defaultSettings(it.family));
    setLayer('');
  };
  const place = (it: Item, s: PlacementSettings, lay?: string) => requestPlacement(app, { lib: it.lib.id, family: it.family.id, settings: s, ...(lay?.trim() ? { layer: lay.trim() } : {}), ...(userTab ? { tab: userTab.id } : {}) });
  const placeFav = (f: BiblioFavorite) => {
    const r = resolveFavorite(f);
    if (!r) return app.ui.toast('La bibliothèque de ce favori a été retirée.', 'error');
    requestPlacement(app, { lib: f.lib, family: f.family, settings: { variant: f.variant, heightMm: f.heightMm, scale: f.scale, rotation: f.rotation } });
  };
  const isFav = (it: Item) => favorites.some((f) => f.lib === it.lib.id && f.family === it.family.id);
  const starToggle = (it: Item) => {
    const mine = favorites.filter((f) => f.lib === it.lib.id && f.family === it.family.id);
    if (mine.length) mine.forEach((f) => removeFavorite(f.id));
    else addFavorite(it.lib.id, it.family, defaultSettings(it.family));
  };
  const dragStart = (e: React.DragEvent, d: BiblioDrag) => {
    e.dataTransfer.setData(BIBLIO_DRAG, JSON.stringify(d));
    e.dataTransfer.effectAllowed = 'copyMove';
  };
  const renameSymbol = async (it: Item) => {
    const name = await ask('Renommer le symbole', 'Nom', it.family.name);
    if (name) await editFamily(it.lib.id, it.family.id, { name }).catch((err: Error) => app.ui.toast(err.message, 'error'));
  };
  const tagSymbol = async (it: Item) => {
    const v = await app.ui.form({
      title: `Mots-clés — ${it.family.name}`,
      intro: 'Retrouvez ce symbole en tapant l’un de ces mots dans la recherche, quel que soit son onglet.',
      fields: [
        { key: 'tags', label: 'Mots-clés (séparés par des virgules)', type: 'text', value: (it.family.tags ?? []).join(', ') },
        { key: 'h', label: 'Hauteur Z de pose (mm)', type: 'number', value: it.family.heightMm },
      ],
      ok: 'Valider',
    });
    if (v) await editFamily(it.lib.id, it.family.id, { tags: parseTags(String(v.tags ?? '')), heightMm: Number(v.h) }).catch((err: Error) => app.ui.toast(err.message, 'error'));
  };
  const deleteSymbol = async (it: Item) => {
    if (!(await app.ui.confirm(`Supprimer « ${it.family.name} » de la bibliothèque « ${it.lib.name} » ?\n\nIl disparaît de tous les onglets et va à la corbeille (palette › ⚙ › Corbeille) : vous pourrez le remettre en place. Les copies déjà posées restent dans les dessins.`, 'Supprimer un symbole', { ok: 'Supprimer', cancel: 'Annuler' })))
      return;
    await trashFamily(it.lib.id, it.family.id);
    if (selKey === it.key) setSelKey(null);
    app.log(`« ${it.family.name} » mis à la corbeille.`);
  };
  const symbolMenu = (e: React.MouseEvent, it: Item) => {
    e.preventDefault();
    const ref: TabRef = { lib: it.lib.id, family: it.family.id };
    const others = cfg.tabs.filter((t) => t.id !== userTab?.id);
    const to = (move: boolean): MenuItem[] =>
      others.length
        ? others.map((t) => ({ label: t.name, action: () => updateTabs((c) => (move && userTab ? moveToTab(c, userTab.id, t.id, ref) : addToTab(c, t.id, ref))) }))
        : [{ label: '(aucun autre onglet)', disabled: true }];
    const copies = copiesOf(app, it.family).length;
    const inDrawing = it.family.symbols.some((s) => blockDefs(app).some((d) => d.name.toLowerCase() === s.block.toLowerCase()));
    const selInserts = app.selection.list().filter((h) => {
      const x = app.doc.get(h);
      return (x?.type === 'UNDERLAY' && app.doc.underlays[x.ref]?.kind === 'block') || (x?.type === '3DSOLID' && !!x.biblio);
    }).length;
    app.ui.contextMenu(e.clientX, e.clientY, [
      { label: 'Poser', action: () => place(it, defaultSettings(it.family)) },
      { label: 'Réglages de pose…', action: () => choose(it) },
      { label: isFav(it) ? 'Retirer des favoris' : 'Ajouter aux favoris ★', action: () => starToggle(it) },
      { label: '', separator: true },
      { label: 'Copier vers l’onglet', children: to(false) },
      ...(userTab ? [{ label: 'Déplacer vers l’onglet', children: to(true) }] : []),
      ...(userTab ? [{ label: 'Retirer de cet onglet', action: () => updateTabs((c) => removeFromTab(c, userTab.id, ref)) }] : []),
      { label: '', separator: true },
      { label: `Sélectionner les copies du dessin (${copies})`, disabled: !copies, action: () => void selectCopies(app, it.family) },
      { label: selInserts ? `Remplacer la sélection par ce symbole (${selInserts})` : 'Remplacer des symboles posés par celui-ci…', action: () => requestReplace(app, { lib: it.lib.id, family: it.family.id }) },
      { label: 'Mettre à jour les copies du dessin', disabled: !inDrawing, action: () => app.log(`${updateCopies(app, it.lib, it.family)} copie(s) de « ${it.family.name} » mise(s) à jour d’après la bibliothèque.`) },
      {
        label: it.family.symbols.length > 1 ? 'Redéfinir depuis le dessin… (choisir la variante)' : 'Redéfinir depuis le dessin…',
        action: () => (it.family.symbols.length > 1 ? (choose(it), app.ui.toast('Choisissez la variante, puis « Redéfinir… » dans les réglages.', 'info')) : requestRedefine(app, { lib: it.lib.id, family: it.family.id, block: it.family.symbols[0]!.block })),
      },
      { label: 'Reprendre la version modifiée dans le dessin', disabled: !inDrawing, action: () => void takeFromDrawing(app, it.lib, it.family).catch((err: Error) => app.ui.toast(err.message, 'error')) },
      { label: '', separator: true },
      { label: 'Renommer…', action: () => void renameSymbol(it) },
      { label: 'Mots-clés et hauteur…', action: () => void tagSymbol(it) },
      { label: 'Supprimer de la bibliothèque…', action: () => void deleteSymbol(it) },
    ]);
  };
  /** Lâcher sur un symbole d'un onglet : rangé juste avant lui. */
  const dropOnCell = (e: React.DragEvent, it: Item) => {
    if (!userTab || !carries(e, BIBLIO_DRAG)) return;
    e.preventDefault();
    e.stopPropagation();
    const d = dragged(e);
    if (!d || (d.lib === it.lib.id && d.family === it.family.id)) return;
    const ref = { lib: d.lib, family: d.family };
    const before = { lib: it.lib.id, family: it.family.id };
    const fromUser = d.from && cfg.tabs.some((t) => t.id === d.from);
    // le symbole visé devient un ajout manuel pour garder l'ordre choisi
    updateTabs((c) => {
      const c1 = it.manual ? c : addToTab(c, userTab.id, before);
      return fromUser && !e.ctrlKey ? moveToTab(c1, d.from!, userTab.id, ref, before) : addToTab(c1, userTab.id, ref, before);
    });
  };

  // ------------------------------------------------------------------ contenu
  const q = query.trim();
  const shown: Item[] = q ? searchFamilies(libs, q) : userTab ? tabEntries(userTab, libs, cfg) : [];
  const tabTrades = userTab ? TRADES.map((t) => t.id).filter((t) => userTab.trades.includes(t) && shown.some((i) => i.family.trade === t)) : [];
  const filtered = !q && sub && tabTrades.includes(sub) ? shown.filter((i) => i.family.trade === sub) : shown;
  const groups = new Map<string, Item[]>();
  for (const it of filtered) {
    const g = q ? `${it.lib.name} › ${it.family.type}` : tabTrades.length > 1 ? `${tradeLabel(it.family.trade)} › ${it.family.type}` : it.family.type;
    groups.set(g, [...(groups.get(g) ?? []), it]);
  }

  const sym = sel && settings ? symbolFor(sel.family, settings.variant) : null;
  const setVariant = (label: string, value: string) => {
    if (!sel || !settings) return;
    const s = symbolFor(sel.family, { ...settings.variant, [label]: value }, label);
    setSettings({ ...settings, variant: { ...s.variant } });
  };
  const num = (v: string, d: number) => {
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) ? n : d;
  };

  const favRow = (f: BiblioFavorite, i: number, list: BiblioFavorite[], recent: boolean) => {
    const r = resolveFavorite(f);
    const s = r && symbolFor(r.family, f.variant);
    if (recent && (!r || !s)) return null;
    return (
      <div key={f.id} className="bb-fav">
        <button
          className="bb-fav-main"
          draggable={!!r}
          onDragStart={(e) => dragStart(e, { lib: f.lib, family: f.family, settings: { variant: f.variant, heightMm: f.heightMm, scale: f.scale, rotation: f.rotation } })}
          title={`${f.label} : Z ${f.heightMm} mm, échelle ${f.scale}, ${f.rotation}° — cliquez puis posez, ou glissez sur le dessin`}
          onClick={() => placeFav(f)}
          disabled={!r}
        >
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
          {recent ? (
            <button title="Garder en favori" onClick={() => r && addFavorite(f.lib, r.family, f)}>
              ★
            </button>
          ) : (
            <>
              <button title="Monter" disabled={!i} onClick={() => moveFavorite(f.id, list[i - 1]!.id)}>
                ▲
              </button>
              <button
                title="Renommer"
                onClick={async () => {
                  const n = await ask('Renommer le favori', 'Nom', f.label);
                  if (n) renameFavorite(f.id, n);
                }}
              >
                ✎
              </button>
              <button title="Retirer des favoris" onClick={() => removeFavorite(f.id)}>
                ✕
              </button>
            </>
          )}
        </span>
      </div>
    );
  };

  return (
    <div className="bb">
      <div className="bb-tabs">
        {[
          { id: FAV, label: '★ Favoris' },
          { id: RECENT, label: 'Récent' },
        ].map((t) => (
          <button key={t.id} className={`${tab === t.id && !q ? 'on' : ''} ${dropOn === t.id ? 'drop' : ''}`} onClick={() => (setTab(t.id), setQuery(''))} {...(t.id === FAV ? tabDropProps(FAV) : {})}>
            {t.label}
          </button>
        ))}
        {cfg.tabs.map((t) => (
          <button
            key={t.id}
            className={`${tab === t.id && !q ? 'on' : ''} ${dropOn === t.id ? 'drop' : ''}`}
            title={`${t.name}${t.trades.length ? ` — métiers suivis : ${t.trades.map(tradeLabel).join(', ')}` : ''}${t.layer ? ` — calque de pose : ${t.layer}` : ''}\nDouble-clic : renommer — clic droit : options — glisser : réordonner`}
            draggable
            onDragStart={(e) => (e.dataTransfer.setData(TAB_DRAG, t.id), (e.dataTransfer.effectAllowed = 'move'))}
            onClick={() => (setTab(t.id), setSub(null), setQuery(''))}
            onDoubleClick={() => void renameTabUi(t)}
            onContextMenu={(e) => tabMenu(e, t)}
            {...tabDropProps(t.id)}
          >
            {t.name}
          </button>
        ))}
        <button className="bb-tab-add" title="Nouvel onglet" onClick={() => void newTab()}>
          +
        </button>
      </div>
      <div className="lp-toolbar sy-bar">
        <input className="pp-input" placeholder="Rechercher dans tous les onglets (nom, mot-clé…)" value={query} onChange={(e) => setQuery(e.target.value)} />
        {userTab && !q && (
          <button title={`Créer un symbole depuis le dessin, rangé dans « ${userTab.name} »`} onClick={() => requestAddToTab(app, userTab.id)}>
            ＋
          </button>
        )}
        <button title="Bibliothèques installées, sauvegardes, corbeille" className={showLibs ? 'on' : ''} onClick={() => setShowLibs(!showLibs)}>
          ⚙
        </button>
      </div>
      {showLibs && (
        <div className="bb-libs">
          {libs.map((l) => (
            <div key={l.id} className="bb-lib">
              <span title={`Ajoutée depuis ${l.source} le ${new Date(l.importedAt).toLocaleDateString('fr-FR')}`}>
                {l.name} <em>({l.families.length} familles, {symbolCount(l)} symboles)</em>
              </span>
              <span className="sy-tools">
                <button title="Exporter : enregistrer cette bibliothèque, ses favoris et ses onglets en fichier .xlib" onClick={() => void exportBiblio(app, l)}>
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
            <button title="Chaque fichier du dossier devient un symbole : DWG/DXF, ou pièce 3D STEP, IGES, STL, 3MF, OBJ" onClick={() => app.run('BIBLIODOSSIER')}>
              Ajouter un dossier…
            </button>
            {libs.length > 1 && (
              <button title="Enregistre toutes les bibliothèques, leurs favoris et vos onglets dans un seul fichier .xlib" onClick={() => void exportBiblio(app, libs)}>
                Tout exporter…
              </button>
            )}
          </div>
          <div className="pt-actions">
            <button
              title="Remet les onglets Électricité, CVC, Commun ; vos onglets vont à la corbeille"
              onClick={async () => {
                if (await app.ui.confirm('Remettre les onglets de départ (Électricité, CVC, Commun) ?\n\nVos onglets actuels vont à la corbeille : vous pourrez les remettre un par un.', 'Onglets de départ', { ok: 'Remettre', cancel: 'Annuler' })) await resetTabs();
              }}
            >
              Onglets de départ…
            </button>
          </div>
          <TrashList open={showTrash} toggle={() => setShowTrash(!showTrash)} />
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
                {sel.lib.name} › {sel.family.type}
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
            <label className="pt-row" title="Vide : calque de l’onglet s’il en a un, sinon calque du symbole dans la bibliothèque">
              <span>Calque</span>
              <input className="pp-input" placeholder={userTab?.layer ?? sym.layer} value={layer} onChange={(e) => setLayer(e.target.value)} list="bb-layers" />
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
          <div className="pt-actions">
            <button title="Remplace les symboles posés choisis par cette variante (position, rotation, calque gardés)" onClick={() => requestReplace(app, { lib: sel.lib.id, family: sel.family.id, variant: settings.variant })}>
              Remplacer des symboles…
            </button>
            <button title="Redessine cette variante à partir d’objets du dessin ; ses copies suivent (version précédente sauvegardée)" onClick={() => requestRedefine(app, { lib: sel.lib.id, family: sel.family.id, block: sym.block })}>
              Redéfinir…
            </button>
          </div>
        </div>
      )}

      {userTab && !q && tabTrades.length > 1 && (
        <div className="bb-chips">
          <button className={!sub ? 'on' : ''} onClick={() => setSub(null)}>
            Tout
          </button>
          {tabTrades.map((t) => (
            <button key={t} className={sub === t ? 'on' : ''} onClick={() => setSub(t)}>
              {tradeLabel(t)}
            </button>
          ))}
        </div>
      )}

      {!q && tab === FAV ? (
        <div className="bb-list">
          <div className="pt-cat-title">Favoris</div>
          {!favorites.length && <p className="pt-hint">Aucun favori : ★ sur un symbole, « Garder en favori » après l’avoir réglé, ou glissez un symbole sur l’onglet ★ Favoris.</p>}
          {favorites.map((f, i) => favRow(f, i, favorites, false))}
        </div>
      ) : !q && tab === RECENT ? (
        <div className="bb-list">
          <div className="pt-cat-title">Derniers posés</div>
          {!recents.length && <p className="pt-hint">Les derniers symboles posés apparaissent ici, avec leurs réglages.</p>}
          {recents.map((f, i) => favRow(f, i, recents, true))}
        </div>
      ) : (
        <div className="bb-list">
          {!libs.length && !q && (
            <>
              <p className="pt-hint">Aucune bibliothèque. Ajoutez vos symboles : blocs d’un DWG/DXF, dossier de fichiers, fichier .xlib, ou objets du dessin (＋).</p>
              <div className="pt-actions">
                <button className="primary" onClick={() => app.run('BIBLIOIMPORT')}>
                  Ajouter une bibliothèque…
                </button>
              </div>
            </>
          )}
          {!!libs.length && !filtered.length && (
            <p className="pt-hint">{q ? 'Aucun symbole trouvé.' : 'Onglet vide : glissez-y des symboles d’un autre onglet, ou ＋ pour en créer depuis le dessin. Clic droit sur l’onglet : métiers suivis, calque de pose.'}</p>
          )}
          {[...groups].map(([g, list]) => {
            const fk = `${tab}|${g}`;
            const folded = !q && folds[fk];
            return (
              <div key={g} className="pt-cat">
                <div className="pt-cat-title sy-head">
                  <button className="sy-fold" onClick={() => toggleFold(fk)}>
                    {folded ? '▸' : '▾'} {g} <em>({list.length})</em>
                  </button>
                </div>
                {!folded && (
                  <div className="pt-grid bb-grid">
                    {list.map((it) => (
                      <div key={it.key} className={`sy-cell ${selKey === it.key ? 'on' : ''}`} onDragOver={(e) => userTab && !q && carries(e, BIBLIO_DRAG) && e.preventDefault()} onDrop={(e) => !q && dropOnCell(e, it)}>
                        <button
                          className="pt-card sy-card"
                          draggable
                          onDragStart={(e) => dragStart(e, { lib: it.lib.id, family: it.family.id, ...(userTab && !q ? { from: userTab.id } : {}) })}
                          title={`${it.family.name}${it.family.symbols.length > 1 ? ` : ${it.family.symbols.length} variantes` : ''}${it.family.tags?.length ? `\nMots-clés : ${it.family.tags.join(', ')}` : ''}\nClic : réglages — double-clic : poser — glisser : sur le dessin pour poser, sur un onglet pour ranger — clic droit : options`}
                          onClick={() => choose(it)}
                          onDoubleClick={() => place(it, defaultSettings(it.family))}
                          onContextMenu={(e) => symbolMenu(e, it)}
                        >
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
      <div className="bb-pad bb-options">
        <label title="Le symbole se pose sur la ligne la plus proche (mur), tourné face à elle ; aussi pendant la pose : option Mur (M)">
          <input type="checkbox" checked={wallMode()} onChange={(e) => setWallMode(e.target.checked)} /> Coller au mur
        </label>
        <button title="Quantités des symboles posés (tableau ou CSV)" onClick={() => app.run('BIBLIONOMENCLATURE')}>
          Nomenclature…
        </button>
      </div>
      <p className="pt-hint bb-pad">Glissez un symbole sur le dessin pour le poser, sur un onglet pour l’y ranger (Ctrl : copie). Pendant la pose : Tab = +90°, H = hauteur Z, M = coller au mur, S = série. Symbole posé : glissez-le pour le déplacer, Tab le tourne de 90°.</p>
    </div>
  );
}

/** Corbeille : onglets et symboles supprimés, à remettre en place ou effacer définitivement. */
function TrashList({ open, toggle }: { open: boolean; toggle: () => void }) {
  const app = useHost([]);
  const list = trash();
  useEffect(() => {
    if (open) void loadTrash();
  }, [open]);
  const n = list?.length ?? 0;
  return (
    <div className="bb-backups">
      <button className="sy-fold" title="Onglets et symboles supprimés" onClick={toggle}>
        {open ? '▾' : '▸'} Corbeille {list ? `(${n})` : ''}
      </button>
      {open &&
        (!n ? (
          <p className="pt-hint">Corbeille vide : les onglets et symboles supprimés y vont, pour les remettre en place.</p>
        ) : (
          <>
            {list!.map((x) => (
              <div key={x.id} className="bb-lib">
                <span>
                  {trashLabel(x)} <em>— {backupDate(x.at)}</em>
                </span>
                <span className="sy-tools">
                  <button title="Remettre en place" onClick={() => void restoreTrash(x.id).then((l) => app.log(`${l[0]!.toUpperCase()}${l.slice(1)} remis en place.`), (e: Error) => app.ui.toast(e.message, 'error'))}>
                    ↺
                  </button>
                  <button
                    title="Effacer définitivement"
                    onClick={async () => {
                      if (await app.ui.confirm(`Effacer définitivement ${trashLabel(x)} ?\n\nIl ne pourra plus être remis en place.`, 'Corbeille', { ok: 'Effacer', cancel: 'Annuler' })) await purgeTrash(x.id);
                    }}
                  >
                    ✕
                  </button>
                </span>
              </div>
            ))}
            <div className="pt-actions">
              <button
                onClick={async () => {
                  if (await app.ui.confirm(`Vider la corbeille (${n} élément(s)) ?\n\nIls ne pourront plus être remis en place.`, 'Vider la corbeille', { ok: 'Vider', cancel: 'Annuler' })) await purgeTrash();
                }}
              >
                Vider la corbeille…
              </button>
            </div>
          </>
        ))}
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
