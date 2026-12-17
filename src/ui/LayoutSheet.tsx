/**
 * Dessin sur la feuille d'une présentation : calque d'édition posé sur la feuille (outils Choisir,
 * Ligne, Polyligne, Rectangle, Cercle, Texte) et réglages des objets choisis. Les objets sont en
 * mm papier et enregistrés avec la présentation (Ctrl+Z annule chaque modification).
 *
 * Accrochage aux extrémités, sommets, milieux et centres des objets de la feuille et aux coins du
 * cadre ; Maj = horizontal / vertical depuis le point précédent ; sinon pas de 0,5 mm.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppHost } from '../app/AppHost';
import { LAYOUT_MARGIN, defaultLogo, setDefaultLogo } from '../app/layouts';
import { loadImageSource, removeImage, updateImage, withImage } from '../app/sheetImages';
import { paperSize } from '../app/drawing';
import {
  addSheetObjects,
  dragSheetGrip,
  moveSheetObject,
  removeSheetObjects,
  restoreTitleBlock,
  sheetEntities,
  sheetGrips,
  sheetHit,
  sheetInWindow,
  sheetOf,
  unlockTitleBlock,
  updateSheetObjects,
} from '../app/sheetObjects';
import type { Entity, NewEntity, PrintLayout, TextAlign } from '../core/document/Document';
import { curvePoints, textBox } from '../core/entities/geometry';
import { Icon } from './icons';

export type SheetTool = 'select' | 'line' | 'pline' | 'rect' | 'circle' | 'text';

export const SHEET_TOOLS: { tool: SheetTool; icon: string; label: string; tip: string }[] = [
  { tool: 'select', icon: 'selectall', label: 'Choisir', tip: 'Choisir un objet de la feuille (clic, ou fenêtre en glissant), le déplacer en le glissant, l’étirer par ses poignées bleues ; Suppr pour l’effacer, double-clic sur un texte pour le modifier' },
  { tool: 'line', icon: 'line', label: 'Ligne', tip: 'Lignes enchaînées : cliquez les points ; Entrée, Échap ou clic droit pour finir' },
  { tool: 'pline', icon: 'pline', label: 'Polyligne', tip: 'Cliquez les sommets ; double-clic ou Entrée pour finir, clic sur le premier point pour fermer' },
  { tool: 'rect', icon: 'rectangle', label: 'Rectangle', tip: 'Deux coins opposés' },
  { tool: 'circle', icon: 'circle', label: 'Cercle', tip: 'Centre puis un point du cercle' },
  { tool: 'text', icon: 'text', label: 'Texte', tip: 'Cliquez le point de départ du texte, puis tapez-le (champs %<TITRE>%, %<ECHELLE>%, %<DATE>%… acceptés)' },
];

type P = { x: number; y: number };
type SDrag = { kind: 'move'; a: P; b: P } | { kind: 'grip'; handle: string; index: number; b: P } | { kind: 'window'; a: P; b: P };

const V = (p: P) => ({ x: p.x, y: p.y, z: 0 });
const same = (a: P, b: P) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;

/** Contour (mm papier) d'un objet pour la surbrillance et les aperçus. */
function outline(e: Entity): P[][] {
  return e.type === 'TEXT' ? [[...textBox(e), textBox(e)[0]!]] : curvePoints(e);
}

/** Objet en cours de tracé d'après les points cliqués et le curseur. */
function draft(tool: SheetTool, pts: P[], cur: P | null): NewEntity | null {
  const all = cur ? [...pts, cur] : pts;
  if (!pts.length || all.length < 2) return null;
  const [a, b] = [all[0]!, all[all.length - 1]!];
  switch (tool) {
    case 'line':
      return { type: 'LINE', layer: '0', start: V(all[all.length - 2]!), end: V(b) } as NewEntity;
    case 'pline':
      return { type: 'POLYLINE', layer: '0', points: all.map(V), closed: false } as NewEntity;
    case 'rect':
      return { type: 'POLYLINE', layer: '0', points: [V(a), V({ x: b.x, y: a.y }), V(b), V({ x: a.x, y: b.y })], closed: true } as NewEntity;
    case 'circle':
      return { type: 'CIRCLE', layer: '0', center: V(a), radius: Math.max(0.1, Math.hypot(b.x - a.x, b.y - a.y)) } as NewEntity;
    default:
      return null;
  }
}

/** Calque d'édition posé sur la feuille (mode « Dessiner sur la feuille »). */
export function SheetLayer({
  app,
  layout,
  z,
  tool,
  textHeight,
  sel,
  setSel,
  put,
  toPaper,
}: {
  app: AppHost;
  layout: PrintLayout;
  z: number;
  tool: SheetTool;
  textHeight: number;
  sel: string[];
  setSel: (hs: string[]) => void;
  put: (l: PrintLayout, label?: string) => void;
  toPaper: (e: { clientX: number; clientY: number }) => P;
}) {
  const [W, H] = paperSize(layout.format, layout.landscape);
  const [pts, setPts] = useState<P[]>([]);
  const [cur, setCur] = useState<P | null>(null);
  const [drag, setDrag] = useState<SDrag | null>(null);
  const [snapped, setSnapped] = useState(false);
  // point du texte : la saisie s'ouvre au relâchement du bouton (sinon le clic lui reprend le focus)
  const textAt = useRef<P | null>(null);
  const raw = sheetOf(layout);
  const shown = useMemo(() => sheetEntities(app, layout), [app, layout]);
  const tol = 6 / z;

  // outil changé : tracé en cours abandonné
  useEffect(() => {
    setPts([]);
    setCur(null);
  }, [tool]);

  // points d'accrochage : poignées des objets de la feuille, coins du cadre et de la feuille
  const snaps = useMemo(() => {
    const M = LAYOUT_MARGIN;
    const out: P[] = [
      { x: M, y: M },
      { x: W - M, y: M },
      { x: W - M, y: H - M },
      { x: M, y: H - M },
    ];
    for (const e of shown) out.push(...sheetGrips(e));
    return out;
  }, [shown, W, H]);

  const snap = (p: P, shift: boolean, base?: P): P => {
    let best: P | null = null, bd = tol * 1.5;
    for (const q of snaps) {
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < bd) (best = q), (bd = d);
    }
    for (const q of pts) {
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < bd) (best = q), (bd = d);
    }
    setSnapped(!!best);
    if (best) return { x: best.x, y: best.y };
    let r = { x: Math.round(p.x * 2) / 2, y: Math.round(p.y * 2) / 2 };
    if (shift && base) r = Math.abs(r.x - base.x) >= Math.abs(r.y - base.y) ? { x: r.x, y: base.y } : { x: base.x, y: r.y };
    return r;
  };

  const commit = (items: NewEntity[], label: string) => {
    const { layout: l, handles } = addSheetObjects(layout, items);
    put(l, label);
    return handles;
  };

  const finish = () => {
    if (tool === 'pline') {
      const clean = pts.filter((p, i) => i === 0 || !same(p, pts[i - 1]!));
      if (clean.length >= 2) {
        const closed = clean.length > 2 && same(clean[0]!, clean[clean.length - 1]!);
        commit([{ type: 'POLYLINE', layer: '0', points: (closed ? clean.slice(0, -1) : clean).map(V), closed } as NewEntity], 'Feuille : polyligne');
      }
    }
    setPts([]);
  };

  const addText = async (p: P) => {
    const t = await app.ui.prompt('Texte sur la feuille', '', 'Texte (champs %<TITRE>%, %<DATE>%… acceptés)');
    if (!t?.trim()) return;
    const hs = commit([{ type: 'TEXT', layer: '0', position: V(p), height: textHeight, text: t, rotation: 0 } as NewEntity], 'Feuille : texte');
    setSel(hs);
  };

  const editText = async (h: string) => {
    const e = raw.find((x) => x.handle === h);
    if (!e || e.type !== 'TEXT') return;
    const t = await app.ui.prompt('Modifier le texte', e.text, 'Texte (champs %<TITRE>%, %<DATE>%… acceptés)');
    if (t === null || t === e.text) return;
    put(t.trim() ? updateSheetObjects(layout, [{ ...e, text: t }]) : removeSheetObjects(layout, [h]), 'Feuille : texte');
  };

  // clavier : Entrée finit, Échap annule, Suppr efface la sélection
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (ev.key === 'Escape' && (pts.length || sel.length)) {
        if (pts.length) setPts([]);
        else setSel([]);
      } else if (ev.key === 'Enter' && pts.length) finish();
      else if ((ev.key === 'Delete' || ev.key === 'Backspace') && sel.length && tool === 'select') {
        put(removeSheetObjects(layout, sel), 'Feuille : effacer');
        setSel([]);
      } else return;
      ev.preventDefault();
      ev.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const onDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button === 2) {
      if (pts.length) finish();
      return;
    }
    if (e.button !== 0) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const p0 = toPaper(e);
    if (tool === 'select') {
      // poignée d'un objet choisi
      for (const h of sel) {
        const ent = shown.find((x) => x.handle === h);
        if (!ent) continue;
        const i = sheetGrips(ent).findIndex((g) => Math.hypot(g.x - p0.x, g.y - p0.y) <= tol);
        if (i >= 0) return setDrag({ kind: 'grip', handle: h, index: i, b: p0 });
      }
      const hit = sheetHit(shown, p0, tol);
      if (hit) {
        if (e.shiftKey) return setSel(sel.includes(hit) ? sel.filter((x) => x !== hit) : [...sel, hit]);
        if (!sel.includes(hit)) setSel([hit]);
        return setDrag({ kind: 'move', a: p0, b: p0 });
      }
      if (!e.shiftKey) setSel([]);
      return setDrag({ kind: 'window', a: p0, b: p0 });
    }
    const p = snap(p0, e.shiftKey, pts[pts.length - 1]);
    if (tool === 'text') {
      textAt.current = p;
      return;
    }
    if (tool === 'pline') {
      if (pts.length > 2 && same(p, pts[0]!)) {
        commit([{ type: 'POLYLINE', layer: '0', points: pts.map(V), closed: true } as NewEntity], 'Feuille : polyligne');
        return setPts([]);
      }
      return setPts([...pts, p]);
    }
    if (!pts.length) return setPts([p]);
    if (same(p, pts[pts.length - 1]!)) return;
    const d = draft(tool, pts, p);
    if (d) commit([d], tool === 'line' ? 'Feuille : ligne' : tool === 'rect' ? 'Feuille : rectangle' : 'Feuille : cercle');
    setPts(tool === 'line' ? [p] : []);
  };

  const onMove = (e: React.PointerEvent) => {
    const p0 = toPaper(e);
    if (drag) {
      const b = drag.kind === 'grip' ? snap(p0, e.shiftKey) : p0;
      return setDrag({ ...drag, b });
    }
    setCur(tool === 'select' ? null : snap(p0, e.shiftKey, pts[pts.length - 1]));
  };

  const live = (): Entity[] => {
    if (!drag || drag.kind === 'window') return shown.filter((x) => sel.includes(x.handle));
    if (drag.kind === 'move') return shown.filter((x) => sel.includes(x.handle)).map((x) => moveSheetObject(x, drag.b.x - drag.a.x, drag.b.y - drag.a.y));
    const ent = shown.find((x) => x.handle === drag.handle);
    return ent ? [dragSheetGrip(ent, drag.index, drag.b)] : [];
  };

  const onUp = () => {
    if (textAt.current) {
      const p = textAt.current;
      textAt.current = null;
      setTimeout(() => void addText(p), 0);
      return;
    }
    const d = drag;
    setDrag(null);
    if (!d) return;
    if (d.kind === 'window') {
      if (Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) < tol) return;
      const inside = sheetInWindow(shown, d.a, d.b);
      setSel([...new Set([...sel, ...inside])]);
      return;
    }
    if (d.kind === 'move') {
      const dx = d.b.x - d.a.x, dy = d.b.y - d.a.y;
      if (Math.hypot(dx, dy) < 0.2) return;
      put(updateSheetObjects(layout, raw.filter((x) => sel.includes(x.handle)).map((x) => moveSheetObject(x, dx, dy))), 'Feuille : déplacer');
      return;
    }
    const ent = raw.find((x) => x.handle === d.handle);
    if (ent) put(updateSheetObjects(layout, [dragSheetGrip(ent, d.index, d.b)]), 'Feuille : étirer');
  };

  const path = (pl: P[]) => pl.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(3)} ${q.y.toFixed(3)}`).join('');
  const hl = live();
  const pre = draft(tool, pts, cur);
  const gs = tol * 0.7;

  return (
    <svg
      className={`le-sheet-layer tool-${tool}`}
      width="100%"
      height="100%"
      viewBox={`0 0 ${W} ${H}`}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerLeave={() => setCur(null)}
      onContextMenu={(e) => e.preventDefault()}
      onDoubleClick={(e) => {
        if (tool === 'pline') return finish();
        if (tool !== 'select') return;
        const h = sheetHit(shown, toPaper(e), tol);
        if (h) void editText(h);
      }}
    >
      <g transform={`matrix(1 0 0 -1 0 ${H})`}>
        {hl.map((e) =>
          outline(e).map((pl, i) => <path key={`${e.handle}-${i}`} d={path(pl)} className="le-sh-sel" vectorEffect="non-scaling-stroke" />),
        )}
        {(!drag || drag.kind !== 'move') &&
          hl.flatMap((e) => sheetGrips(e).map((g, i) => <rect key={`${e.handle}-g${i}`} x={g.x - gs / 2} y={g.y - gs / 2} width={gs} height={gs} className="le-sh-grip" vectorEffect="non-scaling-stroke" />))}
        {pre && outline({ ...pre, handle: 'draft' } as Entity).map((pl, i) => <path key={`pre-${i}`} d={path(pl)} className="le-sh-draft" vectorEffect="non-scaling-stroke" />)}
        {tool === 'pline' && pts.length > 1 && !cur && <path d={path(pts)} className="le-sh-draft" vectorEffect="non-scaling-stroke" />}
        {drag?.kind === 'window' && (
          <rect x={Math.min(drag.a.x, drag.b.x)} y={Math.min(drag.a.y, drag.b.y)} width={Math.abs(drag.b.x - drag.a.x)} height={Math.abs(drag.b.y - drag.a.y)} className="le-sh-window" vectorEffect="non-scaling-stroke" />
        )}
        {cur && tool !== 'select' && <circle cx={cur.x} cy={cur.y} r={snapped ? gs * 0.9 : gs * 0.35} className={snapped ? 'le-sh-snap' : 'le-sh-cursor'} vectorEffect="non-scaling-stroke" />}
      </g>
    </svg>
  );
}

/** Panneau de droite en mode « Dessiner sur la feuille ». */
export function SheetSettings({
  app,
  layout,
  tool,
  textHeight,
  setTextHeight,
  sel,
  setSel,
  put,
}: {
  app: AppHost;
  layout: PrintLayout;
  tool: SheetTool;
  textHeight: number;
  setTextHeight: (v: number) => void;
  sel: string[];
  setSel: (hs: string[]) => void;
  put: (l: PrintLayout, label?: string) => void;
}) {
  const raw = sheetOf(layout);
  const chosen = raw.filter((e) => sel.includes(e.handle));
  const one = chosen.length === 1 ? chosen[0]! : null;
  const text = one?.type === 'TEXT' ? one : null;
  const [draftText, setDraftText] = useState(text?.text ?? '');
  useEffect(() => setDraftText(text?.text ?? ''), [text?.handle, text?.text]);
  const patchText = (p: Partial<Extract<Entity, { type: 'TEXT' }>>) => text && put(updateSheetObjects(layout, [{ ...text, ...p }]), 'Feuille : texte');
  const titleCount = raw.filter((e) => e.handle.startsWith('T')).length;
  return (
    <section className="le-section">
      <h4>Dessin sur la feuille</h4>
      <p className="le-note">{SHEET_TOOLS.find((t) => t.tool === tool)?.tip}</p>
      <label className="le-field">
        <span>Hauteur des nouveaux textes (mm)</span>
        <input type="number" min={0.5} step={0.5} value={textHeight} onChange={(e) => Number(e.target.value) > 0 && setTextHeight(Number(e.target.value))} />
      </label>
      <h4>Cartouche</h4>
      {layout.titleOnSheet ? (
        <>
          <p className="le-note">Le cartouche est modifiable : ses {titleCount} trait(s) et texte(s) se choisissent, se déplacent, s’étirent et s’effacent comme les autres objets de la feuille. Ajoutez des cases avec Ligne ou Rectangle.</p>
          <div className="le-row2">
            <button onClick={() => setSel(raw.filter((e) => e.handle.startsWith('T')).map((e) => e.handle))} title="Choisir tout le cartouche (pour le déplacer d’un bloc)">
              Choisir le cartouche
            </button>
            <button
              onClick={async () => {
                if (!(await app.ui.confirm('Revenir au cartouche d’origine ? Les modifications faites au cartouche sur cette feuille seront perdues (Ctrl+Z pour revenir).', 'Cartouche', { ok: 'Revenir', cancel: 'Annuler' }))) return;
                put(restoreTitleBlock(layout), 'Cartouche d’origine');
                setSel([]);
              }}
              title="Retire le cartouche modifié de la feuille et remet le cartouche choisi dans les réglages de la feuille"
            >
              Cartouche d’origine
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="le-note">Rendez le cartouche modifiable pour changer sa forme sur cette feuille : déplacer ou étirer ses traits, ajouter ou effacer des cases, modifier ses textes. Les champs (titre, échelle, date…) restent remplis automatiquement.</p>
          <button
            onClick={() => {
              const l = unlockTitleBlock(app, layout);
              put(l, 'Cartouche modifiable');
              setSel(sheetOf(l).filter((e) => e.handle.startsWith('T')).map((e) => e.handle));
            }}
            title="Convertit le cartouche de cette feuille en traits et textes modifiables"
          >
            <Icon name="titleblock" size={14} /> Rendre le cartouche modifiable
          </button>
        </>
      )}
      <h4>Images (logo du cartouche)</h4>
      <p className="le-note">Posez le logo de votre société dans la case du cartouche : PNG ou JPEG, fond transparent respecté. Il sort à l’impression et en PDF.</p>
      <button
        onClick={async () => {
          const f = await app.ui.openFile('.png,.jpg,.jpeg,.webp,image/*');
          if (!f) return;
          try {
            const im = await loadImageSource(new Uint8Array(await f.arrayBuffer()), f.type);
            put(withImage(layout, im.src, im.pw, im.ph).layout, 'Feuille : image');
          } catch {
            app.ui.toast('Cette image ne peut pas être lue (PNG ou JPEG attendu).', 'error');
          }
        }}
        title="Ajoute une image (logo) dans le cartouche de la feuille"
      >
        <Icon name="image" size={14} /> Ajouter une image…
      </button>
      {(layout.images ?? []).map((im, i) => (
        <div key={im.id} className="le-image">
          <div className="le-row2">
            <img src={im.src} alt={`Image ${i + 1}`} style={{ maxWidth: 64, maxHeight: 40, background: '#fff', border: '1px solid #556' }} />
            <button className="le-danger" onClick={() => put(removeImage(layout, im.id), 'Feuille : image retirée')} title="Retire l’image de cette feuille">
              Retirer
            </button>
          </div>
          <div className="le-row2">
            <label className="le-field">
              <span>X (mm)</span>
              <input type="number" step={1} value={Math.round(im.x * 10) / 10} onChange={(e) => Number.isFinite(Number(e.target.value)) && put(updateImage(layout, im.id, { x: Number(e.target.value) }), 'Feuille : image')} />
            </label>
            <label className="le-field">
              <span>Y (mm)</span>
              <input type="number" step={1} value={Math.round(im.y * 10) / 10} onChange={(e) => Number.isFinite(Number(e.target.value)) && put(updateImage(layout, im.id, { y: Number(e.target.value) }), 'Feuille : image')} />
            </label>
          </div>
          <div className="le-row2">
            <label className="le-field">
              <span>Largeur (mm)</span>
              <input type="number" min={1} step={1} value={Math.round(im.w * 10) / 10} onChange={(e) => Number(e.target.value) > 0 && put(updateImage(layout, im.id, { w: Number(e.target.value) }, true), 'Feuille : image')} />
            </label>
            <label className="le-field">
              <span>Hauteur (mm)</span>
              <input type="number" min={1} step={1} value={Math.round(im.h * 10) / 10} onChange={(e) => Number(e.target.value) > 0 && put(updateImage(layout, im.id, { h: Number(e.target.value) }, true), 'Feuille : image')} />
            </label>
          </div>
          <button
            onClick={() => {
              setDefaultLogo({ src: im.src, ratio: im.w / im.h });
              app.ui.toast('Logo mémorisé sur ce poste : les nouvelles feuilles le reprendront.', 'success');
            }}
            title="Les nouvelles feuilles reprennent ce logo dans leur cartouche (réglage de ce poste, jamais enregistré dans le dessin partagé)"
          >
            Logo des nouvelles feuilles
          </button>
        </div>
      ))}
      {defaultLogo() && (
        <button onClick={() => (setDefaultLogo(null), app.ui.toast('Logo des nouvelles feuilles retiré.', 'info'))} title="Les nouvelles feuilles n’auront plus de logo">
          Oublier le logo mémorisé
        </button>
      )}
      <h4>Objets choisis ({chosen.length})</h4>
      {text && (
        <>
          <label className="le-field">
            <span>Texte</span>
            <textarea rows={2} value={draftText} onChange={(e) => setDraftText(e.target.value)} onBlur={() => draftText !== text.text && draftText.trim() && patchText({ text: draftText })} />
          </label>
          <div className="le-row2">
            <label className="le-field">
              <span>Hauteur (mm)</span>
              <input type="number" min={0.5} step={0.5} value={text.height} onChange={(e) => Number(e.target.value) > 0 && patchText({ height: Number(e.target.value) })} />
            </label>
            <label className="le-field">
              <span>Alignement</span>
              <select value={text.align ?? 'left'} onChange={(e) => patchText({ align: e.target.value as TextAlign })}>
                <option value="left">Gauche</option>
                <option value="center">Centré</option>
                <option value="right">Droite</option>
              </select>
            </label>
          </div>
          <label className="le-check">
            <input type="checkbox" checked={!!text.bold} onChange={(e) => patchText({ bold: e.target.checked || undefined })} /> Gras
          </label>
        </>
      )}
      {chosen.length > 0 ? (
        <button
          className="le-danger"
          onClick={() => {
            put(removeSheetObjects(layout, sel), 'Feuille : effacer');
            setSel([]);
          }}
        >
          <Icon name="erase" size={13} /> Effacer ({chosen.length})
        </button>
      ) : (
        <p className="le-note">{raw.length} objet(s) sur la feuille. Choisissez-en avec l’outil Choisir (clic, Maj+clic, ou fenêtre).</p>
      )}
    </section>
  );
}
