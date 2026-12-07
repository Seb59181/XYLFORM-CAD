/**
 * Palette « Symboles » : bibliothèque personnelle de blocs rangés en groupes repliables, comme
 * une palette d'outils. Un clic pose le symbole (plusieurs fois, Entrée pour terminer) ;
 * « + » ajoute des objets du dessin au groupe ; menu ⋯ d'un symbole : renommer, déplacer vers
 * un autre groupe, retirer. Bibliothèque partageable par fichier (.json).
 */
import { useEffect, useMemo, useState } from 'react';
import { requestAddSymbol, requestSymbol, blockDefs } from '../../app/commands/blocks';
import { DEFAULT_GROUP, exportLibrary, importLibrary, onLibraryChange, putSymbol, readGroups, readLibrary, symbolThumb, writeGroups, writeLibrary, type StoredComponent } from '../../app/symbols';
import { saveFile } from '../../io/fileAccess';
import { useHost } from '../context';

const FOLD_KEY = 'xylform.symbolFolds';

function Thumb({ c }: { c: StoredComponent }) {
  const t = useMemo(() => symbolThumb(c, 48), [c]);
  return (
    <svg className="sy-thumb" viewBox={t.viewBox} width={48} height={48}>
      {t.paths.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="currentColor" strokeWidth={1.2} vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
}

export function SymbolsPanel() {
  const app = useHost(['doc']);
  const [, setRev] = useState(0);
  useEffect(() => onLibraryChange(() => setRev((r) => r + 1)), []);
  const lib = readLibrary();
  const groups = readGroups(lib);
  const [filter, setFilter] = useState('');
  const [folds, setFolds] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(FOLD_KEY) ?? '{}') as Record<string, boolean>;
    } catch {
      return {};
    }
  });
  const toggle = (g: string) => {
    const n = { ...folds, [g]: !folds[g] };
    setFolds(n);
    try {
      localStorage.setItem(FOLD_KEY, JSON.stringify(n));
    } catch {
      /* stockage indisponible */
    }
  };
  const [menu, setMenu] = useState<string | null>(null);

  const ask = async (title: string, label: string, value: string): Promise<string | null> => {
    const v = await app.ui.form({ title, fields: [{ key: 'v', label, type: 'text', value }], ok: 'Valider' });
    const s = v ? String(v.v ?? '').trim() : '';
    return s || null;
  };
  const newGroup = async () => {
    const g = await ask('Nouveau groupe', 'Nom du groupe', 'Nouveau groupe');
    if (g) writeGroups([...groups, g]);
  };
  const renameGroup = async (g: string) => {
    const n = await ask('Renommer le groupe', 'Nouveau nom', g);
    if (!n || n === g) return;
    writeLibrary(lib.map((c) => ((c.group || DEFAULT_GROUP) === g ? { ...c, group: n } : c)));
    writeGroups(groups.map((x) => (x === g ? n : x)));
  };
  const deleteGroup = async (g: string) => {
    const n = lib.filter((c) => (c.group || DEFAULT_GROUP) === g).length;
    if (n && !(await app.ui.confirm?.(`Retirer le groupe « ${g} » et ses ${n} symbole(s) de la bibliothèque ?`))) return;
    writeLibrary(lib.filter((c) => (c.group || DEFAULT_GROUP) !== g));
    writeGroups(groups.filter((x) => x !== g));
  };
  const moveGroup = (g: string, d: -1 | 1) => {
    const i = groups.indexOf(g), j = i + d;
    if (j < 0 || j >= groups.length) return;
    const n = [...groups];
    [n[i], n[j]] = [n[j]!, n[i]!];
    writeGroups(n);
  };
  const rename = async (c: StoredComponent) => {
    const n = await ask('Renommer le symbole', 'Nouveau nom', c.name);
    if (!n || n === c.name) return;
    if (lib.some((x) => x !== c && x.name.toLowerCase() === n.toLowerCase())) return app.ui.toast(`Un symbole « ${n} » existe déjà.`, 'error');
    writeLibrary(lib.map((x) => (x === c ? { ...x, name: n } : x)));
  };
  const move = async (c: StoredComponent) => {
    const v = await app.ui.form({ title: `Déplacer « ${c.name} »`, fields: [{ key: 'g', label: 'Groupe', type: 'select', value: c.group || DEFAULT_GROUP, options: groups.map((g) => ({ value: g, label: g })) }], ok: 'Déplacer' });
    if (v) writeLibrary(lib.map((x) => (x === c ? { ...x, group: String(v.g) } : x)));
  };
  const remove = (c: StoredComponent) => writeLibrary(lib.filter((x) => x !== c));
  const addBlock = async (g: string) => {
    const defs = blockDefs(app);
    if (!defs.length) return app.ui.toast('Aucun bloc dans ce dessin : utilisez « + » pour choisir des objets.', 'info');
    const v = await app.ui.form({ title: `Ajouter un bloc au groupe « ${g} »`, fields: [{ key: 'b', label: 'Bloc du dessin', type: 'select', value: defs[0]!.id, options: defs.map((d) => ({ value: d.id, label: d.name })) }], ok: 'Ajouter' });
    const def = v && app.doc.underlays[String(v.b)];
    if (def?.entities) putSymbol({ name: def.name, group: g, entities: def.entities, layers: def.layers ?? [], savedAt: Date.now() });
  };
  const exportLib = async () => {
    const t = await saveFile(exportLibrary(), { name: 'symboles-xylform.json', mime: 'application/json', description: 'Bibliothèque de symboles', extensions: ['.json'] });
    if (t) app.ui.toast(`Bibliothèque enregistrée : ${t.name}`, 'success');
  };
  const importLib = async () => {
    const f = await app.ui.openFile('.json,application/json');
    if (!f) return;
    try {
      const n = importLibrary(await f.text());
      app.ui.toast(`${n} symbole(s) importé(s).`, 'success');
    } catch (e) {
      app.ui.toast((e as Error).message, 'error');
    }
  };

  const q = filter.trim().toLowerCase();
  return (
    <div className="lp symbols">
      <div className="lp-toolbar sy-bar">
        <input className="pp-input" placeholder="Rechercher un symbole…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button title="Nouveau groupe" onClick={() => void newGroup()}>
          + Groupe
        </button>
        <button title="Importer une bibliothèque (.json)" onClick={() => void importLib()}>
          Importer
        </button>
        <button title="Enregistrer toute la bibliothèque dans un fichier (.json) pour la partager" onClick={() => void exportLib()}>
          Exporter
        </button>
      </div>
      {!groups.length && <p className="pt-hint">Bibliothèque vide : « + Groupe » puis « + » dans le groupe pour y ajouter des objets du dessin.</p>}
      {groups.map((g, gi) => {
        const items = lib.filter((c) => (c.group || DEFAULT_GROUP) === g && (!q || c.name.toLowerCase().includes(q)));
        if (q && !items.length) return null;
        const folded = !q && folds[g];
        return (
          <div key={g} className="pt-cat sy-group">
            <div className="pt-cat-title sy-head">
              <button className="sy-fold" onClick={() => toggle(g)} title={folded ? 'Déplier' : 'Replier'}>
                {folded ? '▸' : '▾'} {g} <em>({items.length})</em>
              </button>
              <span className="sy-tools">
                <button title="Ajouter des objets du dessin à ce groupe" onClick={() => requestAddSymbol(app, g)}>
                  +
                </button>
                <button title="Ajouter un bloc du dessin à ce groupe" onClick={() => void addBlock(g)}>
                  ⧉
                </button>
                <button title="Monter le groupe" disabled={!gi} onClick={() => moveGroup(g, -1)}>
                  ▲
                </button>
                <button title="Descendre le groupe" disabled={gi === groups.length - 1} onClick={() => moveGroup(g, 1)}>
                  ▼
                </button>
                <button title="Renommer le groupe" onClick={() => void renameGroup(g)}>
                  ✎
                </button>
                <button title="Retirer le groupe" onClick={() => void deleteGroup(g)}>
                  ✕
                </button>
              </span>
            </div>
            {!folded && (
              <div className="pt-grid">
                {items.map((c) => (
                  <div key={c.name} className="sy-cell">
                    <button className="pt-card sy-card" title={`${c.name} : cliquez puis posez-le dans le dessin (Entrée pour terminer)`} onClick={() => requestSymbol(app, c.name)}>
                      <Thumb c={c} />
                      <span>{c.name}</span>
                    </button>
                    <button className="sy-more" title="Renommer, déplacer, retirer" onClick={() => setMenu(menu === c.name ? null : c.name)}>
                      ⋯
                    </button>
                    {menu === c.name && (
                      <div className="sy-menu" onMouseLeave={() => setMenu(null)}>
                        <button onClick={() => (setMenu(null), void rename(c))}>Renommer…</button>
                        <button onClick={() => (setMenu(null), void move(c))}>Déplacer vers un groupe…</button>
                        <button onClick={() => (setMenu(null), remove(c))}>Retirer de la bibliothèque</button>
                      </div>
                    )}
                  </div>
                ))}
                {!items.length && <p className="pt-hint">Groupe vide : « + » pour y ajouter des objets du dessin.</p>}
              </div>
            )}
          </div>
        );
      })}
      <p className="pt-hint">La bibliothèque est gardée sur cet ordinateur et sert dans tous vos dessins. Un symbole posé est un bloc : MODIFBLOC le modifie partout dans le dessin.</p>
    </div>
  );
}
