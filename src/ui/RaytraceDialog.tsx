/**
 * Fenêtre « Rendu lancer de rayons » : l'image se calcule passe après passe et s'affine sous les
 * yeux (bruitée au départ, nette ensuite). Réglages à gauche, image à droite ; Enregistrer écrit
 * le PNG à la taille réelle à tout moment, même avant la fin.
 *
 * Rien n'est calculé à l'ouverture ni quand un réglage change : le bouton « Lancer le calcul »
 * démarre l'image avec les réglages affichés, « Arrêter » la termine (l'image reste et peut être
 * enregistrée). Un seul calcul à la fois : le bouton est grisé tant que le précédent tourne.
 * Rebonds, exposition, lissage du bruit et nombre de passes s'appliquent aussi au calcul en cours.
 */
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { zipSync } from 'fflate';
import type { AppHost, RaytraceBackground, RaytraceFloor, RaytraceJob, RaytraceSettings, RaytraceToneMapping } from '../app/AppHost';
import { restoreNamedView } from '../app/commands/utility';
import { sanitizeSun } from '../core/sun';
import { sunOf, type RenderEnvironment } from '../core/render';
import { applyPhotoFx, isNeutralFx, NEUTRAL_FX, type PhotoFx } from '../render/photoFx';
import { baseName, saveFile } from '../io/fileAccess';
import { remainingMs } from '../render/raytraceMath';
import { useApp } from './context';
import { Frame, useKeys } from './Dialogs';

export const RT_SIZES: { value: string; label: string; size: [number, number] | null }[] = [
  { value: 'view', label: 'Vue actuelle', size: null },
  { value: 'hd720', label: '1280 × 720', size: [1280, 720] },
  { value: 'hd', label: 'Full HD 1920 × 1080', size: [1920, 1080] },
  { value: 'qhd', label: '2560 × 1440', size: [2560, 1440] },
  { value: 'uhd', label: '4K 3840 × 2160', size: [3840, 2160] },
  { value: 'square', label: 'Carré 2048 × 2048', size: [2048, 2048] },
  { value: 'a4', label: 'A4 paysage 3508 × 2480', size: [3508, 2480] },
];

export const RT_QUALITY: { value: number; label: string }[] = [
  { value: 32, label: 'Aperçu (32 passes)' },
  { value: 128, label: 'Bonne (128 passes)' },
  { value: 512, label: 'Haute (512 passes)' },
  { value: 2048, label: 'Très haute (2048 passes)' },
  { value: 0, label: 'Sans fin (jusqu’à l’arrêt)' },
];

const BACKGROUNDS: { value: RaytraceBackground; label: string }[] = [
  { value: 'environment', label: 'Environnement (flou)' },
  { value: 'sky', label: 'Ciel physique (suit le soleil)' },
  { value: 'studio', label: 'Studio (dégradé clair)' },
  { value: 'white', label: 'Blanc' },
  { value: 'screen', label: 'Couleur de l’écran' },
  { value: 'transparent', label: 'Transparent (PNG)' },
];

const FLOORS: { value: RaytraceFloor; label: string }[] = [
  { value: 'studio', label: 'Gris studio mat' },
  { value: 'white', label: 'Blanc mat' },
  { value: 'dark', label: 'Sombre mat' },
  { value: 'gloss', label: 'Noir brillant (reflets)' },
  { value: 'wood', label: 'Bois' },
  { value: 'none', label: 'Aucun sol' },
];

const TONES: { value: RaytraceToneMapping; label: string }[] = [
  { value: 'aces', label: 'Photo (conseillé)' },
  { value: 'agx', label: 'Douce (ciels, contre-jour)' },
  { value: 'neutral', label: 'Neutre (couleurs exactes)' },
];

/** Profondeur de champ : ouverture de l'objectif (nombre f) ; 0 = tout net. */
const APERTURES: { value: number; label: string }[] = [
  { value: 0, label: 'Désactivée (tout net)' },
  { value: 1.4, label: 'f/1,4 (flou très marqué)' },
  { value: 2.8, label: 'f/2,8 (portrait)' },
  { value: 5.6, label: 'f/5,6' },
  { value: 11, label: 'f/11 (léger)' },
];

type Settings = Omit<RaytraceSettings, 'width' | 'height'>;

/**
 * Préréglages d'ambiance en un clic : réglages du calcul, ambiance du dessin (environnement,
 * soleil) et effets photo, pour les cas les plus courants.
 */
export const RT_PRESETS: { id: string; label: string; tip: string; settings: Partial<Settings>; env: (e: RenderEnvironment) => RenderEnvironment; fx: PhotoFx }[] = [
  {
    id: 'interior-day',
    label: 'Intérieur jour',
    tip: 'Pièce éclairée par la lumière du jour : ciel lumineux, lumière qui rebondit sur les murs, tonalité douce',
    settings: { bounces: 8, background: 'sky', floor: 'none', softness: 40, exposure: 140, toneMapping: 'agx' },
    env: (e) => ({ ...e, environment: 'outdoor', defaultLights: true }),
    fx: { ...NEUTRAL_FX, glare: 15, temperature: 8 },
  },
  {
    id: 'interior-night',
    label: 'Intérieur nuit',
    tip: 'Seules vos lumières éclairent (LUMIERE) : lampes chaudes, halos, beaucoup de rebonds',
    settings: { bounces: 8, background: 'screen', floor: 'none', softness: 30, exposure: 160, toneMapping: 'aces' },
    env: (e) => ({ ...e, environment: 'night', defaultLights: false }),
    fx: { ...NEUTRAL_FX, glare: 35, temperature: 15, vignette: 20 },
  },
  {
    id: 'exterior',
    label: 'Extérieur',
    tip: 'Soleil réel du lieu et de l’heure (SOLEIL), ciel physique, ombres nettes',
    settings: { bounces: 5, background: 'sky', floor: 'none', softness: 12, exposure: 100, toneMapping: 'aces' },
    env: (e) => ({ ...e, environment: 'outdoor', defaultLights: true, sun: sanitizeSun({ ...sunOf(e), enabled: true }) }),
    fx: { ...NEUTRAL_FX, glare: 10, contrast: 5, saturation: 8 },
  },
  {
    id: 'studio',
    label: 'Studio produit',
    tip: 'Objet posé sur un fond clair de studio, ombres très douces, léger vignettage',
    settings: { bounces: 5, background: 'studio', floor: 'studio', softness: 65, exposure: 100, toneMapping: 'aces' },
    env: (e) => ({ ...e, environment: 'studio', defaultLights: true }),
    fx: { ...NEUTRAL_FX, vignette: 25, contrast: 6 },
  },
];

let lastFx: PhotoFx = { ...NEUTRAL_FX };

/** Attend la fin d'un calcul (nombre de passes atteint, arrêt ou erreur). */
function whenDone(job: RaytraceJob, cancelled: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (cancelled() || job.status === 'done' || job.status === 'error') resolve();
      else setTimeout(check, 200);
    };
    check();
  });
}

/** Image PNG d'un canevas. */
function canvasPng(c: HTMLCanvasElement): Promise<Uint8Array | null> {
  return new Promise((resolve) => c.toBlob((b) => (b ? void b.arrayBuffer().then((a) => resolve(new Uint8Array(a))) : resolve(null)), 'image/png'));
}

/** Nom de fichier sûr. */
const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'scene';

/** Derniers réglages (gardés pendant la session). */
let last: Omit<RaytraceSettings, 'width' | 'height'> & { size: string } | null = null;

function fmtTime(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : m ? `${m} min ${String(r).padStart(2, '0')} s` : `${r} s`;
}

export function RaytraceDialog({ initial, onClose }: { initial: RaytraceSettings; onClose: () => void }) {
  const app = useApp();
  const view = app.viewport?.viewSize() ?? { w: 1280, h: 720 };
  const [size, setSize] = useState<string>(last?.size ?? 'view');
  const [s, setS] = useState<Omit<RaytraceSettings, 'width' | 'height'>>(() => {
    const { width: _w, height: _h, ...rest } = initial;
    if (!last) return rest;
    const { size: _s, ...l } = last;
    return { ...rest, ...l, exposure: rest.exposure };
  });
  const jobRef = useRef<RaytraceJob | null>(null);
  const holder = useRef<HTMLDivElement>(null);
  const [, setTick] = useState(0);
  const [saving, setSaving] = useState(false);
  const [fx, setFx] = useState<PhotoFx>(lastFx);
  /** Rendu de zone : image entière d'avant (sans effets) sur laquelle la zone vient se poser. */
  const regionRef = useRef<{ base: HTMLCanvasElement; x: number; y: number } | null>(null);
  const [picking, setPicking] = useState(false);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [batch, setBatch] = useState<{ i: number; n: number; name: string } | null>(null);
  const batchCancel = useRef(false);
  /** Image affichée : calcul (ou image entière + zone) avec les effets photo. */
  const disp = useRef<HTMLCanvasElement | null>(null);
  const comp = useRef<HTMLCanvasElement | null>(null);
  const dims = (RT_SIZES.find((x) => x.value === size)?.size ?? [Math.max(64, view.w), Math.max(64, view.h)]) as [number, number];
  const W = dims[0], H = dims[1];

  useEffect(() => {
    last = { ...s, size };
  }, [s, size]);
  useEffect(() => {
    lastFx = fx;
  }, [fx]);

  const [stopped, setStopped] = useState(false);
  /** Réglages du dernier calcul lancé (pour signaler qu'ils ont changé depuis). */
  const [ranWith, setRanWith] = useState<string | null>(null);
  const rafRef = useRef(0);
  const disposeJob = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current), (rafRef.current = 0);
    jobRef.current?.dispose();
    jobRef.current = null;
  };
  // fermeture de la fenêtre : calcul arrêté et mémoire graphique libérée
  useEffect(() => () => disposeJob(), []);

  const settingsKey = JSON.stringify([W, H, s.background, s.floor, s.softness]);
  const launch = async (region?: { x: number; y: number; w: number; h: number }) => {
    const cur = jobRef.current;
    if (cur && !stopped && (cur.status === 'building' || cur.status === 'running' || cur.status === 'paused')) return;
    // zone : l'image entière actuelle sert de fond ; sinon on repart d'une image neuve
    if (region && cur) {
      const base = document.createElement('canvas');
      base.width = W;
      base.height = H;
      base.getContext('2d')?.drawImage(rawSource() ?? cur.canvas, 0, 0, W, H);
      regionRef.current = { base, x: region.x, y: region.y };
    } else regionRef.current = null;
    if (!app.viewport?.raytrace) return;
    if (!app.doc.all().some((e) => e.type === '3DSOLID' && app.doc.isVisible(e))) {
      app.ui.toast('Aucun solide visible à rendre : le lancer de rayons rend les solides et surfaces 3D (calques allumés et non gelés).', 'error');
      return;
    }
    disposeJob();
    setStopped(false);
    let job: RaytraceJob;
    try {
      job = await app.viewport.raytrace(region ? { ...s, width: region.w, height: region.h, region: { ...region, fullW: W, fullH: H } } : { ...s, width: W, height: H });
    } catch (e) {
      app.ui.toast(`Lancer de rayons indisponible : ${e instanceof Error ? e.message : String(e)}`, 'error');
      return;
    }
    jobRef.current = job;
    setRanWith(settingsKey);
    showDisplay();
    job.onUpdate = () => {
      if (!rafRef.current) rafRef.current = requestAnimationFrame(() => ((rafRef.current = 0), setTick((t) => t + 1)));
    };
    setTick((t) => t + 1);
    void job.start();
    return job;
  };

  /** Canevas affiché (créé une fois, placé dans la zone d'image). */
  const showDisplay = () => {
    if (!disp.current) {
      disp.current = document.createElement('canvas');
      disp.current.className = 'rt-canvas';
    }
    disp.current.style.aspectRatio = `${W} / ${H}`;
    if (holder.current && disp.current.parentElement !== holder.current) holder.current.replaceChildren(disp.current);
  };

  /** Image brute du moment : calcul en cours, ou image entière avec la zone recalculée posée dessus. */
  function rawSource(): HTMLCanvasElement | null {
    const job = jobRef.current;
    if (!job) return null;
    const reg = regionRef.current;
    if (!reg) return job.canvas;
    const c = (comp.current ??= document.createElement('canvas'));
    if (c.width !== W) c.width = W;
    if (c.height !== H) c.height = H;
    const g = c.getContext('2d');
    if (!g) return job.canvas;
    g.globalCompositeOperation = 'copy';
    g.drawImage(reg.base, 0, 0);
    g.globalCompositeOperation = 'source-over';
    if (job.status !== 'building') g.drawImage(job.canvas, reg.x, reg.y);
    return c;
  }

  /** Aperçu : image brute + effets, réduite à la taille d'affichage (plein format à l'enregistrement). */
  const present = useCallback(() => {
    const src = rawSource();
    const d = disp.current;
    if (!src || !d) return;
    const box = holder.current?.getBoundingClientRect();
    const k = box && box.width > 0 ? Math.min(1, Math.max(box.width / W, box.height / H) * (window.devicePixelRatio || 1)) : 1;
    const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
    applyPhotoFx(src, w, h, fx, d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fx, W, H]);
  /** Arrêt : plus aucune passe, l'image calculée reste affichée et enregistrable. */
  const stop = () => {
    const job = jobRef.current;
    if (!job) return;
    job.setPaused(true);
    setStopped(true);
  };

  // aperçu redessiné à chaque passe et à chaque changement d'effet
  const lastPresent = useRef(0);
  useEffect(() => {
    const now = performance.now();
    if (now - lastPresent.current < 120 && jobRef.current?.status === 'running') return;
    lastPresent.current = now;
    present();
  });

  // réglages appliqués sans reconstruire
  useEffect(() => {
    jobRef.current?.update({ bounces: s.bounces, denoise: s.denoise, maxSamples: s.maxSamples, exposure: s.exposure, toneMapping: s.toneMapping, fStop: s.fStop });
  }, [s.bounces, s.denoise, s.maxSamples, s.exposure, s.toneMapping, s.fStop]);

  const close = () => onClose();
  useKeys(null, close);

  const job = jobRef.current;
  const set = (p: Partial<RaytraceSettings>) => setS((v) => ({ ...v, ...p }));
  const save = async () => {
    if (!job) return;
    setSaving(true);
    try {
      await job.toBlob(); // dernière passe affichée dans le canevas du calcul
      const data = await finalPng();
      if (!data) return app.ui.toast('L’image n’a pas pu être lue.', 'error');
      const t = await saveFile(data, { name: `${baseName(app.doc.fileName)}-rendu-rayons.png`, mime: 'image/png', description: 'Image PNG', extensions: ['.png'] });
      if (t) app.ui.toast(`Rendu enregistré : ${t.name} (${W} × ${H}, ${job.samples} passes)`, 'success');
    } finally {
      setSaving(false);
    }
  };

  /** Image finale à pleine taille, avec les effets photo. */
  async function finalPng(): Promise<Uint8Array | null> {
    const src = rawSource();
    if (!src) return null;
    if (isNeutralFx(fx) && src.width === W && src.height === H) return canvasPng(src);
    const out = document.createElement('canvas');
    applyPhotoFx(src, W, H, fx, out);
    return canvasPng(out);
  }

  /** Choix d'une zone à la souris sur l'image (coordonnées de l'image entière). */
  const toImage = (e: React.PointerEvent) => {
    const r = disp.current?.getBoundingClientRect();
    if (!r || !r.width) return { x: 0, y: 0 };
    return { x: Math.max(0, Math.min(W, ((e.clientX - r.left) / r.width) * W)), y: Math.max(0, Math.min(H, ((e.clientY - r.top) / r.height) * H)) };
  };
  const pickDown = (e: React.PointerEvent) => {
    if (!picking) return;
    const p = toImage(e);
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
  };
  const pickMove = (e: React.PointerEvent) => {
    if (!picking || !drag) return;
    const p = toImage(e);
    setDrag({ ...drag, x1: p.x, y1: p.y });
  };
  const pickUp = () => {
    if (!picking || !drag) return;
    const x = Math.floor(Math.min(drag.x0, drag.x1)), y = Math.floor(Math.min(drag.y0, drag.y1));
    const w = Math.ceil(Math.abs(drag.x1 - drag.x0)), h = Math.ceil(Math.abs(drag.y1 - drag.y0));
    setDrag(null);
    setPicking(false);
    if (w < 8 || h < 8) return;
    void launch({ x, y, w, h });
  };
  const dragBox = (() => {
    const r = disp.current?.getBoundingClientRect();
    const hb = holder.current?.getBoundingClientRect();
    if (!drag || !r || !hb) return null;
    const sx = r.width / W, sy = r.height / H;
    return { left: r.left - hb.left + Math.min(drag.x0, drag.x1) * sx, top: r.top - hb.top + Math.min(drag.y0, drag.y1) * sy, width: Math.abs(drag.x1 - drag.x0) * sx, height: Math.abs(drag.y1 - drag.y0) * sy };
  })();

  /** Préréglage : réglages du calcul, ambiance du dessin (une étape d'annulation) et effets photo. */
  const applyPreset = (id: string) => {
    const p = RT_PRESETS.find((x) => x.id === id);
    if (!p) return;
    set(p.settings);
    setFx(p.fx);
    app.doc.setRender({ env: p.env(app.doc.renderEnv) }, `Préréglage de rendu : ${p.label}`);
    app.ui.toast(`Préréglage « ${p.label} » appliqué : lancez le calcul.`, 'info');
  };

  /** Rendu par lots : chaque scène (vue nommée) est calculée puis rangée dans une archive ZIP. */
  const renderScenes = async () => {
    const scenes = app.doc.namedViews.map((v) => v.name);
    if (!scenes.length) return app.ui.toast('Aucune scène : enregistrez des vues (onglets de scènes ou VUESNOMMEES) avant le rendu par lots.', 'error');
    batchCancel.current = false;
    const files: Record<string, Uint8Array> = {};
    const max = s.maxSamples > 0 ? s.maxSamples : 128;
    try {
      for (let i = 0; i < scenes.length && !batchCancel.current; i++) {
        setBatch({ i: i + 1, n: scenes.length, name: scenes[i]! });
        restoreNamedView(app as AppHost, scenes[i]!);
        await new Promise((r) => setTimeout(r, 400)); // vue et ambiance de la scène en place
        disposeJob();
        regionRef.current = null;
        setStopped(false);
        const rt = app.viewport?.raytrace;
        if (!rt) break;
        const job = await rt({ ...s, maxSamples: max, width: W, height: H });
        jobRef.current = job;
        showDisplay();
        job.onUpdate = () => {
          if (!rafRef.current) rafRef.current = requestAnimationFrame(() => ((rafRef.current = 0), setTick((t) => t + 1)));
        };
        void job.start();
        await whenDone(job, () => batchCancel.current);
        if (batchCancel.current || job.status === 'error') break;
        await job.toBlob();
        const png = await finalPng();
        if (png) files[`${String(i + 1).padStart(2, '0')}-${safeName(scenes[i]!)}.png`] = png;
      }
    } finally {
      setBatch(null);
    }
    const n = Object.keys(files).length;
    if (!n) return;
    const zip = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [v, { level: 0 }]])));
    const t = await saveFile(zip, { name: `${baseName(app.doc.fileName)}-scenes.zip`, mime: 'application/zip', description: 'Archive ZIP', extensions: ['.zip'] });
    if (t) app.ui.toast(`${n} scène(s) rendue(s) : ${t.name}`, 'success');
  };

  const status = job?.status ?? 'idle';
  const busy = !!job && !stopped && (status === 'building' || status === 'running' || status === 'paused');
  const pct = job && job.maxSamples > 0 ? Math.min(100, (job.samples / job.maxSamples) * 100) : null;
  const rest = job ? remainingMs(job.samples, job.maxSamples, job.elapsedMs) : null;
  let line: string;
  if (!job) line = 'Choisissez les réglages puis cliquez sur « Lancer le calcul ». Rien n’est calculé avant.';
  else if (status === 'building') line = `Préparation de la scène${job && job.progress > 0 ? ` (${Math.round(job.progress * 100)} %)` : ''}… la première passe peut demander quelques secondes.`;
  else if (status === 'error') line = `Échec : ${job.error ?? 'erreur inconnue'}`;
  else {
    line = `Passe ${job.samples}${job.maxSamples > 0 ? ` / ${job.maxSamples}` : ''} · ${fmtTime(job.elapsedMs)}`;
    if (status === 'done') line += ' · terminé';
    else if (stopped) line += ' · arrêté';
    else if (status === 'paused') line += ' · en pause';
    else if (rest !== null && job.samples >= 3) line += ` · reste ≈ ${fmtTime(rest)}`;
    if (regionRef.current) line = `Zone ${job.width} × ${job.height} · ${line}`;
  }
  if (batch) line = `Scène ${batch.i} / ${batch.n} « ${batch.name} » · ${line}`;
  if (picking) line = 'Tracez sur l’image le rectangle à recalculer (glisser).';

  return (
    <Frame
      title="Rendu lancer de rayons"
      onClose={close}
      className="rt-panel"
      footer={
        <>
          <button className="primary" onClick={() => void launch()} disabled={busy || !!batch} title={busy ? 'Un calcul est en cours : arrêtez-le avant d’en lancer un autre' : 'Calcule l’image avec les réglages affichés'}>
            Lancer le calcul
          </button>
          <button
            onClick={() => {
              batchCancel.current = true;
              stop();
            }}
            disabled={!busy && !batch}
            title="Arrête le calcul ; l’image obtenue reste et peut être enregistrée"
          >
            Arrêter
          </button>
          <button onClick={() => setPicking((p) => !p)} disabled={!job || busy || !!batch || status === 'error' || status === 'building'} className={picking ? 'on' : ''} title="Recalcule seulement une zone de l’image (un détail à affiner) : tracez le rectangle sur l’image">
            Zone…
          </button>
          <button onClick={() => void renderScenes()} disabled={busy || !!batch} title="Calcule une image par scène (vue nommée), avec ces réglages, et les range dans une archive ZIP">
            Toutes les scènes…
          </button>
          <button onClick={() => job?.setPaused(status === 'running')} disabled={!busy || (status !== 'running' && status !== 'paused')}>
            {status === 'paused' ? 'Reprendre' : 'Pause'}
          </button>
          <button onClick={save} disabled={!job || status === 'building' || status === 'error' || saving}>
            Enregistrer l’image…
          </button>
          <button onClick={close}>Fermer</button>
        </>
      }
    >
      <div className="rt-body">
        <div className="rt-side">
          <p className="modal-message rp-intro">Lumière globale, reflets et réfractions exacts, ombres douces. L’image s’affine à chaque passe ; enregistrez-la quand elle vous convient.</p>
          <div className="rp-section">Préréglages</div>
          <div className="rt-presets">
            {RT_PRESETS.map((p) => (
              <button key={p.id} onClick={() => applyPreset(p.id)} title={p.tip} disabled={busy || !!batch}>
                {p.label}
              </button>
            ))}
          </div>
          <div className="rp-section">Calcul</div>
          <div className="form-grid rp-grid">
            <label>Taille</label>
            <select value={size} onChange={(e) => setSize(e.target.value)}>
              {RT_SIZES.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.size ? x.label : `${x.label} (${view.w} × ${view.h})`}
                </option>
              ))}
            </select>
            <label>Qualité</label>
            <select value={s.maxSamples} onChange={(e) => set({ maxSamples: Number(e.target.value) })}>
              {RT_QUALITY.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </select>
            <label title="Nombre de rebonds de la lumière entre les objets : plus = éclairage indirect plus complet, plus lent">Rebonds</label>
            <select value={s.bounces} onChange={(e) => set({ bounces: Number(e.target.value) })}>
              {[2, 3, 5, 8, 12].map((b) => (
                <option key={b} value={b}>
                  {b}
                  {b === 5 ? ' (conseillé)' : b === 2 ? ' (rapide)' : b === 12 ? ' (intérieurs, verre)' : ''}
                </option>
              ))}
            </select>
            <label>Fond</label>
            <select value={s.background} onChange={(e) => set({ background: e.target.value as RaytraceBackground })}>
              {BACKGROUNDS.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </select>
            <label>Sol</label>
            <select value={s.floor} onChange={(e) => set({ floor: e.target.value as RaytraceFloor })}>
              {FLOORS.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </select>
            <label title="Taille des lampes et du soleil : ombres nettes à gauche, très douces à droite">Douceur des ombres</label>
            <div className="rp-slider">
              <input type="range" min={0} max={100} step={5} value={s.softness} onChange={(e) => set({ softness: Number(e.target.value) })} />
              <span>{s.softness} %</span>
            </div>
            <label title="Luminosité générale de l’image">Exposition</label>
            <div className="rp-slider">
              <input type="range" min={10} max={300} step={5} value={s.exposure ?? 100} onChange={(e) => set({ exposure: Number(e.target.value) })} />
              <span>{s.exposure ?? 100} %</span>
            </div>
            <label title="Rendu des lumières fortes et des couleurs : photo = couleurs vives et contrastées ; douce = garde le détail des ciels et des zones très éclairées ; neutre = couleurs des matières exactes">Tonalité</label>
            <select value={s.toneMapping ?? 'aces'} onChange={(e) => set({ toneMapping: e.target.value as RaytraceToneMapping })}>
              {TONES.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </select>
            <label title="Flou d'avant-plan et d'arrière-plan d'un objectif photo ; la mise au point se fait sur le centre de la vue (point visé par l'orbite). Vue en perspective seulement.">Profondeur de champ</label>
            <select value={s.fStop ?? 0} onChange={(e) => set({ fStop: Number(e.target.value) })}>
              {APERTURES.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </select>
            <label className="check form-span" title="Débruitage guidé par la géométrie et les matières : lisse le grain en gardant arêtes, ombres et textures nettes">
              <input type="checkbox" checked={s.denoise} onChange={(e) => set({ denoise: e.target.checked })} />
              Débruitage intelligent
            </label>
          </div>
          <div className="rp-section">Effets photo (sans recalcul)</div>
          <div className="form-grid rp-grid">
            {(
              [
                ['glare', 'Éblouissement', 0, 100, 'Halo autour des lampes, du soleil et des reflets très clairs'],
                ['vignette', 'Vignettage', 0, 100, 'Bords de l’image assombris, comme un objectif photo'],
                ['temperature', 'Température', -100, 100, 'Balance des blancs : à gauche plus froid (bleuté), à droite plus chaud (orangé)'],
                ['contrast', 'Contraste', -50, 50, ''],
                ['saturation', 'Saturation', -100, 100, 'Intensité des couleurs (à gauche jusqu’au noir et blanc)'],
              ] as const
            ).map(([k, label, min, max, tip]) => (
              <Fragment key={k}>
                <label title={tip}>{label}</label>
                <div className="rp-slider">
                  <input type="range" min={min} max={max} step={1} value={fx[k]} onChange={(e) => setFx((f) => ({ ...f, [k]: Number(e.target.value) }))} />
                  <span>{fx[k]}</span>
                </div>
              </Fragment>
            ))}
            <div className="form-span">
              <button onClick={() => setFx({ ...NEUTRAL_FX })} disabled={isNeutralFx(fx)}>
                Sans effet
              </button>
            </div>
          </div>
          <p className="rt-hint">Lumières, environnement : LUMIERES · matériaux (verre, métaux, matière lumineuse) : MATERIAU · matières réalistes (pelouse, bois, pierre…) : MATIERES · images sur les faces : TEXTURE. Cadrez la vue avant d’ouvrir cette fenêtre.</p>
        </div>
        <div className="rt-main">
          <div className={`rt-view ${picking ? 'picking' : ''}`} ref={holder} onPointerDown={pickDown} onPointerMove={pickMove} onPointerUp={pickUp}>
            {dragBox && <div className="rt-pick" style={dragBox} />}
          </div>
          <div className="rt-status">
            <div className="rt-bar">
              <div style={{ width: `${pct ?? (status === 'running' ? 100 : 0)}%` }} className={pct === null && status === 'running' ? 'endless' : ''} />
            </div>
            <span>
              {W} × {H} · {line}
              {job && ranWith !== null && ranWith !== settingsKey ? ' · réglages modifiés : relancez le calcul pour les appliquer' : ''}
            </span>
          </div>
        </div>
      </div>
    </Frame>
  );
}
