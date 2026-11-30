/**
 * Bulle d'aperçu d'un calque au survol d'une liste de calques (Gestionnaire, liste du ruban) :
 * nom, couleur, type et épaisseur de ligne, nombre d'objets et état ; les objets du calque
 * sont mis en évidence dans la vue pendant le survol.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AppHost } from '../app/AppHost';
import { LINETYPES } from '../core/linetypes';

interface Tip {
  name: string;
  x: number;
  y: number;
}

/** Échantillon du type de ligne (SVG, tirets à l'échelle de la bulle). */
function LinetypeSample({ dash, color }: { dash: number[]; color: string }) {
  const total = dash.reduce((s, d) => s + Math.abs(d), 0);
  const k = total > 0 ? 18 / total : 1;
  const arr = dash.map((d) => (d === 0 ? 1 : Math.max(1, Math.abs(d) * k))).join(' ');
  return (
    <svg width="54" height="8" viewBox="0 0 54 8" aria-hidden>
      <line x1="0" y1="4" x2="54" y2="4" stroke={color} strokeWidth="2" strokeDasharray={dash.length ? arr : undefined} />
    </svg>
  );
}

export function useLayerTip(app: AppHost) {
  const [tip, setTip] = useState<Tip | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
      app.setHoverLayer(null);
    },
    [app],
  );
  const handlers = (name: string) => ({
    onMouseEnter: (e: React.MouseEvent) => {
      const x = e.clientX, y = e.clientY;
      if (timer.current) window.clearTimeout(timer.current);
      // court délai : pas de clignotement quand on traverse la liste
      timer.current = window.setTimeout(() => {
        setTip({ name, x, y });
        app.setHoverLayer(name);
      }, 180);
    },
    onMouseMove: (e: React.MouseEvent) => {
      const x = e.clientX, y = e.clientY;
      setTip((t) => (t && t.name === name ? { name, x, y } : t));
    },
    onMouseLeave: () => {
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = null;
      setTip(null);
      app.setHoverLayer(null);
    },
  });
  const hide = () => {
    if (timer.current) window.clearTimeout(timer.current);
    setTip(null);
    app.setHoverLayer(null);
  };
  const bubble = tip ? <LayerBubble app={app} tip={tip} /> : null;
  return { handlers, bubble, hide };
}

function LayerBubble({ app, tip }: { app: AppHost; tip: Tip }) {
  const l = app.doc.layer(tip.name);
  if (!l) return null;
  let count = 0;
  for (const e of app.doc.all()) if (e.layer === l.name) count++;
  const lt = LINETYPES[l.linetype ?? 'CONTINUOUS'];
  const state = [!l.visible && 'désactivé', l.frozen && 'gelé', l.locked && 'verrouillé'].filter(Boolean).join(', ');
  const W = 230, H = 120;
  const x = Math.min(tip.x + 16, window.innerWidth - W - 8);
  const y = tip.y + 18 + H > window.innerHeight ? tip.y - H - 8 : tip.y + 18;
  return createPortal(
    <div className="layer-tip" style={{ left: x, top: y }}>
      <div className="lt-name">
        <span className="swatch" style={{ background: l.color }} />
        <b>{l.name}</b>
        {app.doc.currentLayer === l.name && <em>courant</em>}
      </div>
      <div className="lt-row">
        <span>Couleur</span>
        <span>{l.color.toUpperCase()}</span>
      </div>
      <div className="lt-row">
        <span>Type de ligne</span>
        <span className="lt-lt">
          <LinetypeSample dash={lt?.pattern ?? []} color={l.color} />
          {lt?.label ?? 'Continu'}
        </span>
      </div>
      <div className="lt-row">
        <span>Épaisseur</span>
        <span>{l.lineweight.toFixed(2)} mm</span>
      </div>
      <div className="lt-row">
        <span>Objets</span>
        <span>
          {count}
          {count > 0 && l.visible && !l.frozen ? ' (en évidence)' : ''}
        </span>
      </div>
      {state && <div className="lt-state">{state}</div>}
    </div>,
    document.body,
  );
}
