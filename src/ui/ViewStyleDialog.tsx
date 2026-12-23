/**
 * Fenêtre « Style de la vue » (ARETES, SOLEIL, BROUILLARD) : arêtes du style courant, soleil réel
 * (lieu, date, heure, ombres en direct) et brouillard de profondeur. Chaque réglage s'affiche
 * aussitôt dans la vue, qui reste utilisable ; OK garde les réglages (soleil et brouillard sont
 * enregistrés dans le dessin en une étape d'annulation), Annuler revient à l'état d'avant.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { EDGE_STYLE_DEFAULTS, edgeStyleFor, type EdgeStyle, type EdgeStyleKey } from '../core/edgeStyle';
import { fogOf, sanitizeFog, sunOf, type FogSettings, type RenderEnvironment } from '../core/render';
import { formatMinutes, sanitizeSun, SUN_PLACES, sunDirection, sunriseSunset, type SunSettings } from '../core/sun';
import { useApp } from './context';
import { Frame, useKeys } from './Dialogs';
import { Slider } from './RenderDialog';

export type ViewStyleTab = 'edges' | 'sun' | 'fog';

export interface ViewStyleResult {
  env: RenderEnvironment;
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];

export function ViewStyleDialog({ tab: initialTab, onDone }: { tab: ViewStyleTab; onDone: (v: ViewStyleResult | null) => void }) {
  const app = useApp();
  const [tab, setTab] = useState<ViewStyleTab>(initialTab);
  const startEnv = useRef(app.doc.renderEnv);
  const startEdges = useRef(app.settings.edgeStyles);
  const [sun, setSun] = useState<SunSettings>(() => sanitizeSun(sunOf(app.doc.renderEnv)));
  const [fog, setFog] = useState<FogSettings>(() => sanitizeFog(fogOf(app.doc.renderEnv)));
  const style = app.settings.visualStyle;
  const edgeKey: EdgeStyleKey | null = style === 'realistic' || style === 'shaded' || style === 'sketch' ? style : null;
  const [edges, setEdges] = useState<EdgeStyle | null>(() => edgeStyleFor(style, app.settings.edgeStyles));

  const env = useMemo<RenderEnvironment>(() => ({ ...startEnv.current, sun, fog }), [sun, fog]);

  // aperçu en direct du soleil et du brouillard
  useEffect(() => {
    app.viewport?.previewRender({ lights: app.doc.lights, env });
  }, [app, env]);

  // arêtes : réglage de l'interface (pas du dessin), appliqué après un court délai (reconstruction de la vue)
  useEffect(() => {
    if (!edgeKey || !edges) return;
    const t = setTimeout(() => app.set('edgeStyles', { ...(app.settings.edgeStyles ?? {}), [edgeKey]: edges }), 120);
    return () => clearTimeout(t);
  }, [app, edgeKey, edges]);

  const ok = () => onDone({ env });
  const cancel = () => {
    if (startEdges.current !== app.settings.edgeStyles) app.set('edgeStyles', startEdges.current);
    onDone(null);
  };
  useKeys(null, cancel);

  const setS = (p: Partial<SunSettings>) => setSun((s) => sanitizeSun({ ...s, ...p }));
  const setF = (p: Partial<FogSettings>) => setFog((f) => sanitizeFog({ ...f, ...p }));
  const setE = (p: Partial<EdgeStyle>) => setEdges((e) => (e ? { ...e, ...p } : e));
  const pos = sun.enabled ? sunDirection(sun) : null;
  const day = sun.enabled ? sunriseSunset(sun) : null;

  return (
    <Frame
      title="Style de la vue"
      onClose={cancel}
      className="render-panel view-style-panel"
      footer={
        <>
          <button className="primary" onClick={ok}>
            OK
          </button>
          <button onClick={cancel}>Annuler</button>
        </>
      }
    >
      <div className="vs-tabs" role="tablist">
        {(
          [
            ['edges', 'Arêtes'],
            ['sun', 'Soleil et ombres'],
            ['fog', 'Brouillard'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'edges' &&
        (edges && edgeKey ? (
          <div className="form-grid rp-grid">
            <p className="modal-message rp-intro form-span">Réglages du style {edgeKey === 'realistic' ? 'Réaliste' : edgeKey === 'shaded' ? 'Ombré' : 'Croquis'} (gardés pour les prochaines séances).</p>
            <label className="check form-span">
              <input type="checkbox" checked={edges.show} onChange={(e) => setE({ show: e.target.checked })} />
              Afficher les arêtes
            </label>
            <label>Couleur</label>
            <select value={edges.color} onChange={(e) => setE({ color: e.target.value as EdgeStyle['color'] })}>
              <option value="auto">Teinte foncée de l’objet</option>
              <option value="object">Couleur de l’objet</option>
              <option value="ink">Noir (encre)</option>
            </select>
            <label>Épaisseur</label>
            <Slider value={edges.width} min={0.5} max={6} step={0.25} unit="px" onChange={(v) => setE({ width: v })} />
            <label title="Contour du volume vu, plus épais que les autres arêtes">Profils</label>
            <Slider value={edges.profile} min={0} max={12} step={0.5} unit="px" onChange={(v) => setE({ profile: v })} />
            <label title="Les traits dépassent un peu aux coins, comme un dessin fait à la main">Dépassement</label>
            <Slider value={edges.extension} min={0} max={40} step={1} unit="px" onChange={(v) => setE({ extension: v })} />
            <label title="Traits légèrement tremblés, différents pour chaque arête">Main levée</label>
            <Slider value={edges.jitter} min={0} max={6} step={0.1} unit="px" onChange={(v) => setE({ jitter: v })} />
            <label className="check form-span">
              <input type="checkbox" checked={edges.double} onChange={(e) => setE({ double: e.target.checked })} />
              Trait doublé (avec dépassement ou main levée)
            </label>
            <label className="check form-span">
              <input type="checkbox" checked={edges.back} onChange={(e) => setE({ back: e.target.checked })} />
              Arêtes cachées en tirets
            </label>
            <div className="form-span">
              <button onClick={() => setEdges({ ...EDGE_STYLE_DEFAULTS[edgeKey] })}>Valeurs par défaut du style</button>
            </div>
          </div>
        ) : (
          <p className="modal-message rp-intro">Les arêtes se règlent dans les styles Réaliste, Ombré et Croquis. Le style courant ({style}) a son propre tracé.</p>
        ))}

      {tab === 'sun' && (
        <div className="form-grid rp-grid">
          <label className="check form-span">
            <input type="checkbox" checked={sun.enabled} onChange={(e) => setS({ enabled: e.target.checked })} />
            Soleil réel (lieu, date et heure)
          </label>
          <label>Lieu</label>
          <select
            value={SUN_PLACES.some((p) => p.name === sun.place) ? sun.place : ''}
            onChange={(e) => {
              const p = SUN_PLACES.find((x) => x.name === e.target.value);
              if (p) setS({ place: p.name, latitude: p.latitude, longitude: p.longitude, utcOffset: p.utcOffset, dst: p.utcOffset === 1 });
            }}
          >
            <option value="">Personnalisé</option>
            {SUN_PLACES.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
          <label>Latitude, longitude</label>
          <div className="rp-vec vs-two">
            <input type="number" step="0.01" title="Latitude (°, nord positif)" value={sun.latitude} onChange={(e) => setS({ latitude: Number(e.target.value), place: 'Personnalisé' })} />
            <input type="number" step="0.01" title="Longitude (°, est positif)" value={sun.longitude} onChange={(e) => setS({ longitude: Number(e.target.value), place: 'Personnalisé' })} />
          </div>
          <label>Fuseau (hiver)</label>
          <div className="vs-inline">
            <input type="number" step="0.5" value={sun.utcOffset} onChange={(e) => setS({ utcOffset: Number(e.target.value) })} />
            <label className="check">
              <input type="checkbox" checked={sun.dst} onChange={(e) => setS({ dst: e.target.checked })} />
              heure d’été
            </label>
          </div>
          <label>Date</label>
          <input type="date" value={sun.date} onChange={(e) => e.target.value && setS({ date: e.target.value })} />
          <label>Heure</label>
          <div className="rp-slider">
            <input type="range" min={0} max={1439} step={5} value={sun.minutes} onChange={(e) => setS({ minutes: Number(e.target.value) })} />
            <span className="vs-time">{formatMinutes(sun.minutes)}</span>
            <span />
          </div>
          <label title="Direction du nord sur le plan : 0 = nord vers le haut de l’écran en vue de dessus, compté dans le sens des aiguilles d’une montre">Angle du nord</label>
          <Slider value={sun.north} min={0} max={359} step={1} unit="°" onChange={(v) => setS({ north: v })} />
          <label className="check form-span">
            <input type="checkbox" checked={sun.liveShadows} onChange={(e) => setS({ liveShadows: e.target.checked })} />
            Ombres aussi dans les styles Réaliste, Ombré et Croquis
          </label>
          {pos && (
            <p className="modal-message rp-intro form-span">
              Soleil : hauteur {pos.elevation.toFixed(1).replace('.', ',')}°, direction {COMPASS[Math.round(pos.azimuth / 22.5) % 16]} ({Math.round(pos.azimuth)}°)
              {pos.elevation < 0 ? ' — sous l’horizon, pas d’ombres' : ''}.
              {day ? ` Lever ${formatMinutes(day.rise)}, coucher ${formatMinutes(day.set)}.` : ''}
            </p>
          )}
          {!sun.enabled && <p className="modal-message rp-intro form-span">Sans soleil réel, le soleil est placé par rapport à la vue (ombres toujours visibles, styles Rendu et Photoréaliste).</p>}
        </div>
      )}

      {tab === 'fog' && (
        <div className="form-grid rp-grid">
          <label className="check form-span">
            <input type="checkbox" checked={fog.on} onChange={(e) => setF({ on: e.target.checked })} />
            Brouillard de profondeur
          </label>
          <label title="0 % = avant du modèle, 100 % = arrière du modèle">Début</label>
          <Slider value={fog.start} min={-50} max={150} step={5} onChange={(v) => setF({ start: v })} />
          <label title="Au-delà, les objets disparaissent dans le fond">Fin</label>
          <Slider value={fog.end} min={10} max={400} step={5} onChange={(v) => setF({ end: v })} />
          <label>Couleur</label>
          <div className="vs-inline">
            <label className="check">
              <input type="checkbox" checked={!fog.color} onChange={(e) => setF({ color: e.target.checked ? '' : '#c8ced6' })} />
              couleur du fond
            </label>
            {fog.color && <input type="color" value={fog.color} onChange={(e) => setF({ color: e.target.value })} />}
          </div>
        </div>
      )}
    </Frame>
  );
}
