/**
 * Barre Projet, à gauche de la vue : arborescence du projet partagé (dossiers, sous-dossiers,
 * plans), cadenas des plans ouverts par les autres, personnes connectées. Masquable (bouton ‹ ou
 * commande PROJET), redimensionnable par son bord droit. Double-clic sur un plan : ouverture dans un
 * onglet (verrouillé pour moi, ou en lecture seule s'il est pris). Clic droit : menus ;
 * glisser-déposer : ranger, ou déposer des fichiers DWG / DXF / PDF comme nouveaux plans.
 */
import { useRef, useState, type DragEvent, type MouseEvent as ReactMouseEvent } from 'react';
import type { AppHost, MenuItem } from '../app/AppHost';
import { lockText } from '../core/project/locks';
import { locate, type ProjectNode } from '../core/project/model';
import { duplicatePlan, importAsPlans, moveItem, newFolder, newPlan, removeItem, renameItem, PLAN_IMPORT } from '../app/project/actions';
import { openPlan, openProject, reloadPlanTab, saveAsProjectCopy, takeOverPlan } from '../app/project/controller';
import { useHost } from './context';
import { Icon } from './icons';

const NODE_MIME = 'application/x-xylform-projet';

async function guard(app: AppHost, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    app.ui.toast((e as Error).message, 'error');
  }
}

async function ask(app: AppHost, title: string, initial: string, label: string): Promise<string | null> {
  const v = await app.ui.prompt(title, initial, label);
  return v && v.trim() ? v.trim() : null;
}

/** Barre Projet, ou sa languette quand elle est masquée. */
export function ProjectBar() {
  const app = useHost(['project', 'settings', 'tabs']);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const ref = useRef<HTMLElement>(null);
  if (app.cleanScreen) return null;
  const s = app.project;
  if (!app.settings.projectBar) {
    return (
      <div className="pj-strip" title="Afficher la barre Projet (PROJET)" onClick={() => app.set('projectBar', true)}>
        <Icon name="project" size={18} />
        <span>Projet</span>
      </div>
    );
  }
  const width = Math.max(170, Math.min(600, app.settings.projectBarWidth ?? 250));
  const startResize = (e: ReactMouseEvent) => {
    e.preventDefault();
    const x0 = e.clientX, w0 = width;
    const move = (ev: MouseEvent) => {
      if (ref.current) ref.current.style.width = `${Math.max(170, Math.min(600, w0 + ev.clientX - x0))}px`;
    };
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      app.set('projectBarWidth', Math.max(170, Math.min(600, w0 + ev.clientX - x0)));
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const projectMenu = (): MenuItem[] => [
    { label: 'Nouveau projet…', icon: 'project', action: () => app.run('PROJETNOUVEAU') },
    { label: 'Ouvrir un projet…', icon: 'open', action: () => app.run('PROJETOUVRIR') },
    ...(app.settings.recentProjects?.length
      ? [{ label: 'Projets récents', children: app.settings.recentProjects.map((r) => ({ label: `${r.name} — ${r.dir}`, action: () => void guard(app, () => openProject(app, r.dir)) })) }]
      : []),
    { label: '', separator: true },
    { label: 'Sauvegarder le projet (un fichier .xprojet)…', icon: 'project-save', disabled: !s, action: () => app.run('PROJETSAUVER') },
    { label: 'Restaurer une sauvegarde…', action: () => app.run('PROJETRESTAURER') },
    { label: '', separator: true },
    { label: 'Sortir le projet (travail hors du bureau)…', disabled: !s || s.local, action: () => app.run('PROJETSORTIR') },
    { label: 'Rentrer le projet…', disabled: !s?.checkout, action: () => app.run('PROJETRENTRER') },
    { label: 'Mettre à jour les fonds de plan liés', disabled: !s, action: () => app.run('PROJETMAJFDP') },
    { label: '', separator: true },
    { label: 'Options des projets…', action: () => app.run('PROJETOPTIONS') },
    { label: 'Fermer le projet', disabled: !s, action: () => app.run('PROJETFERMER') },
  ];

  const folderItems = (parentId: string | null): MenuItem[] => [
    { label: 'Nouveau plan', icon: 'plan', action: () => void guard(app, async () => {
      const name = await ask(app, 'Nouveau plan', 'Nouveau plan', 'Nom du plan');
      if (!name) return;
      const n = await newPlan(app, parentId, name);
      if (parentId) setCollapsed((c) => (c.delete(parentId), new Set(c)));
      if (n) setSelected(n.id);
    }) },
    { label: parentId ? 'Nouveau sous-dossier' : 'Nouveau dossier', icon: 'folder', action: () => void guard(app, async () => {
      const name = await ask(app, parentId ? 'Nouveau sous-dossier' : 'Nouveau dossier', 'Nouveau dossier', 'Nom du dossier');
      if (!name) return;
      const n = await newFolder(app, parentId, name);
      if (parentId) setCollapsed((c) => (c.delete(parentId), new Set(c)));
      if (n) setSelected(n.id);
    }) },
    { label: 'Importer des plans (DWG, DXF, PDF, .xcad)…', icon: 'import', action: () => void guard(app, async () => {
      const files = (await app.ui.openFiles?.('.dwg,.dxf,.pdf,.xcad,.png,.jpg,.jpeg')) ?? [];
      if (files.length) await importAsPlans(app, parentId, files);
    }) },
  ];

  const nodeMenu = (n: ProjectNode): MenuItem[] => {
    const other = s?.lockedByOther(n.id);
    const rename: MenuItem = { label: 'Renommer…', action: () => void guard(app, async () => {
      const name = await ask(app, 'Renommer', n.name, 'Nouveau nom');
      if (name && name !== n.name) await renameItem(app, n.id, name);
    }) };
    const del: MenuItem = { label: 'Supprimer…', icon: 'trash', action: () => void guard(app, () => removeItem(app, n.id)) };
    if (n.kind === 'folder') return [...folderItems(n.id), { label: '', separator: true }, rename, del];
    return [
      { label: other ? 'Ouvrir (lecture seule)' : 'Ouvrir', icon: 'open', action: () => void guard(app, () => openPlan(app, n.id)) },
      ...(other ? [] : [{ label: 'Ouvrir en lecture seule', action: () => void guard(app, () => openPlan(app, n.id, { readOnly: true })) }]),
      { label: 'Attacher comme fond de plan lié au dessin actif', icon: 'xref-attach', disabled: app.tab.plan?.id === n.id || !!app.doc.readOnly, action: () => app.runSequence(['PROJETFDP', locate(s!.data, n.id) ? [...locate(s!.data, n.id)!.path, n.name].join('/') : n.id]) },
      { label: 'Dupliquer', action: () => void guard(app, () => duplicatePlan(app, n.id)) },
      { label: '', separator: true },
      rename,
      del,
    ];
  };

  const onDragStart = (e: DragEvent, n: ProjectNode) => {
    e.dataTransfer.setData(NODE_MIME, n.id);
    e.dataTransfer.effectAllowed = 'move';
  };
  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(NODE_MIME) || e.dataTransfer.types.includes('Files');
  /** Dépôt sur un dossier : dedans ; sur un plan : juste avant lui ; ailleurs : à la racine. */
  const onDrop = (e: DragEvent, target: ProjectNode | null) => {
    e.preventDefault();
    e.stopPropagation();
    setDropOn(null);
    if (!s) return;
    const loc = target ? locate(s.data, target.id) : null;
    const parentId = target ? (target.kind === 'folder' ? target.id : (loc?.parent?.id ?? null)) : null;
    const index = target && target.kind === 'plan' ? loc?.index : undefined;
    const files = [...e.dataTransfer.files].filter((f) => PLAN_IMPORT.test(f.name));
    if (files.length) return void guard(app, () => importAsPlans(app, parentId, files));
    const id = e.dataTransfer.getData(NODE_MIME);
    if (id && id !== target?.id) void guard(app, () => moveItem(app, id, parentId, index));
  };

  const row = (n: ProjectNode, depth: number) => {
    const open = !collapsed.has(n.id);
    const other = n.kind === 'plan' ? s?.lockedByOther(n.id) : null;
    const mine = n.kind === 'plan' && !!s?.mine.has(n.id);
    const tab = n.kind === 'plan' ? app.docs.find((t) => t.plan?.id === n.id) : undefined;
    const dirty = !!tab?.doc.dirty;
    const saved = n.kind === 'plan' && (s?.planMtimes.get(n.id) ?? 0) > 0;
    const title =
      n.kind === 'folder'
        ? `${n.name} — double-clic : replier / déplier ; clic droit : nouveau plan, sous-dossier…`
        : other
          ? `${n.name}\nOuvert par ${lockText(other)}${other.checkout ? ' (projet sorti du bureau)' : ''}\nDouble-clic : ouvrir en lecture seule`
          : mine
            ? `${n.name}\nOuvert par vous : verrouillé pour les autres`
            : `${n.name}${saved ? '' : ' (jamais enregistré)'}\nDouble-clic : ouvrir`;
    return (
      <div key={n.id}>
        <div
          className={`pj-row ${selected === n.id ? 'sel' : ''} ${dropOn === n.id ? 'drop' : ''} ${tab && tab === app.tab ? 'active' : ''}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          title={title}
          draggable
          onDragStart={(e) => onDragStart(e, n)}
          onDragOver={(e) => accepts(e) && (e.preventDefault(), e.stopPropagation(), setDropOn(n.id))}
          onDragLeave={() => setDropOn((d) => (d === n.id ? null : d))}
          onDrop={(e) => onDrop(e, n)}
          onClick={() => setSelected(n.id)}
          onDoubleClick={() => {
            if (n.kind === 'folder') setCollapsed((c) => (c.has(n.id) ? c.delete(n.id) : c.add(n.id), new Set(c)));
            else void guard(app, () => openPlan(app, n.id));
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setSelected(n.id);
            app.ui.contextMenu(e.clientX, e.clientY, nodeMenu(n));
          }}
        >
          {n.kind === 'folder' ? (
            <span
              className="pj-twisty"
              onClick={(e) => {
                e.stopPropagation();
                setCollapsed((c) => (c.has(n.id) ? c.delete(n.id) : c.add(n.id), new Set(c)));
              }}
            >
              {open ? '▾' : '▸'}
            </span>
          ) : (
            <span className="pj-twisty" />
          )}
          <Icon name={n.kind === 'folder' ? (open ? 'folder-open' : 'folder') : 'plan'} size={16} />
          <span className={`pj-name ${n.kind === 'plan' && !saved ? 'new' : ''}`}>
            {n.name}
            {dirty && <span className="pj-dirty">*</span>}
          </span>
          {other && (
            <span className="pj-lock other" title={`Ouvert par ${lockText(other)}`}>
              🔒 {other.user}
            </span>
          )}
          {mine && <span className="pj-lock mine" title="Ouvert par vous">✎ moi</span>}
        </div>
        {n.kind === 'folder' && open && (n.children ?? []).map((c) => row(c, depth + 1))}
      </div>
    );
  };

  return (
    <aside ref={ref} className="pj-bar" style={{ width }} onContextMenu={(e) => e.stopPropagation()}>
      <div className="pj-head">
        <Icon name="project" size={18} />
        <b title={s ? `${s.name}\n${s.dir}` : 'Aucun projet ouvert'}>{s ? s.name : 'Projet'}</b>
        <button title="Menu du projet" onClick={(e) => app.ui.contextMenu(e.clientX, e.clientY, projectMenu())}>
          ⋯
        </button>
        <button title="Masquer la barre Projet (PROJET pour la réafficher)" onClick={() => app.set('projectBar', false)}>
          ‹
        </button>
      </div>
      {!s ? (
        <div className="pj-empty">
          <p>Un projet regroupe tous les plans d’une affaire (archi, élec, CVC…) dans un dossier, partageable sur le réseau : chacun ouvre le projet, un plan ouvert est verrouillé pour les autres.</p>
          <button onClick={() => app.run('PROJETNOUVEAU')}>Nouveau projet…</button>
          <button onClick={() => app.run('PROJETOUVRIR')}>Ouvrir un projet…</button>
          <button onClick={() => app.run('PROJETRESTAURER')}>Restaurer une sauvegarde…</button>
          {!!app.settings.recentProjects?.length && (
            <>
              <h4>Projets récents</h4>
              {app.settings.recentProjects.map((r) => (
                <div key={r.dir} className="pj-recent" title={r.dir} onClick={() => void guard(app, () => openProject(app, r.dir))}>
                  <Icon name="project" size={16} /> {r.name}
                </div>
              ))}
            </>
          )}
        </div>
      ) : (
        <>
          {s.checkout && <div className="pj-note">Projet sorti par {lockText(s.checkout)} : {s.checkout.user === s.me.user ? 'à rentrer avec PROJETRENTRER.' : 'lecture seule jusqu’à son retour.'}</div>}
          {s.local && <div className="pj-note">Projet dans ce navigateur (une personne) : pensez à le sauvegarder (⋯ › Sauvegarder).</div>}
          <div
            className={`pj-tree ${dropOn === '' ? 'drop' : ''}`}
            onDragOver={(e) => accepts(e) && (e.preventDefault(), setDropOn(''))}
            onDragLeave={() => setDropOn((d) => (d === '' ? null : d))}
            onDrop={(e) => onDrop(e, null)}
            onContextMenu={(e) => {
              e.preventDefault();
              app.ui.contextMenu(e.clientX, e.clientY, folderItems(null));
            }}
          >
            {s.data.root.map((n) => row(n, 0))}
            {!s.data.root.length && <p className="pj-hint">Clic droit : nouveau dossier, nouveau plan. Déposez ici des DWG ou PDF.</p>}
          </div>
          <div className="pj-people" title="Personnes qui ont ce projet ouvert">
            <span className="me">● {s.me.user}</span>
            {s.presence.map((p) => (
              <span key={p.session} title={`${p.user}${p.host ? ` (${p.host})` : ''}`}>
                ● {p.user}
              </span>
            ))}
          </div>
        </>
      )}
      <div className="pj-resize" onMouseDown={startResize} />
    </aside>
  );
}

/** Bandeau au-dessus de la vue : plan en lecture seule (qui le tient, recharger, passer en modification). */
export function PlanBanner() {
  const app = useHost(['tabs', 'project']);
  const tab = app.tab;
  const p = tab.plan;
  if (!p?.readOnly || app.startPage || app.layoutOpen) return null;
  const name = app.project?.planNode(p.id)?.name ?? tab.doc.fileName;
  return (
    <div className="pj-banner">
      <span>
        🔒 Lecture seule : « {name} »{p.holder ? ` est ouvert par ${lockText(p.holder)}${p.holder.checkout ? ' (projet sorti du bureau)' : ''}` : ''}.
        {p.newer && ' Une nouvelle version a été enregistrée.'}
      </span>
      {p.newer && <button onClick={() => void guard(app, () => reloadPlanTab(app, tab))}>Recharger</button>}
      {p.free && <button onClick={() => void guard(app, () => takeOverPlan(app, tab))}>Passer en modification</button>}
      <button title="Enregistre ce que vous voyez comme nouveau plan du projet (à côté de l’original)" onClick={() => void guard(app, () => saveAsProjectCopy(app, (m) => app.log(m)))}>
        Enregistrer une copie
      </button>
    </div>
  );
}
