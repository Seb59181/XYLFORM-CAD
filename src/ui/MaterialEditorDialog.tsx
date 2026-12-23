/**
 * Éditeur de matériaux (EDITMATIERE) : matériaux personnels du dessin, réglés à partir d'un
 * matériau de la bibliothèque ou de zéro — couleur, rugosité, métal, vernis, transparence (verre,
 * indice de réfraction), matière lumineuse — avec un aperçu sur une sphère éclairée en studio.
 * Les matériaux sont enregistrés dans le dessin ; OK les applique aux solides choisis.
 */
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MATERIALS, newUserMaterialId, sanitizeUserMaterial, type RenderMaterial } from '../core/materials';
import { useApp } from './context';
import { Frame, useKeys } from './Dialogs';
import { Slider } from './RenderDialog';

export interface MaterialEditorResult {
  materials: RenderMaterial[];
  /** Matériau à appliquer aux solides choisis (null = aucun changement). */
  apply: string | null;
}

/** Matériau Three.js d'aperçu (mêmes règles que la vue Photoréaliste). */
export function previewMaterial(m: RenderMaterial, objectColor = '#b8bec6'): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: m.color ?? objectColor,
    metalness: m.metalness,
    roughness: m.roughness,
    clearcoat: m.clearcoat ?? 0,
    clearcoatRoughness: m.clearcoatRoughness ?? 0.15,
    transmission: m.transmission ?? 0,
    thickness: m.transmission ? 0.6 : 0,
    ior: m.ior ?? 1.5,
    ...(m.emissive ? { emissive: m.color ?? objectColor, emissiveIntensity: m.emissive / 4 } : {}),
  });
}

/** Sphère d'aperçu sur fond de studio, dans un canevas à part. */
function useSpherePreview(canvas: React.RefObject<HTMLCanvasElement | null>, m: RenderMaterial) {
  const ctx = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; sphere: THREE.Mesh } | null>(null);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: c, antialias: true, alpha: false });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(c.clientWidth || 220, c.clientHeight || 220, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    scene.environment = env;
    scene.background = new THREE.Color('#3b4250');
    // damier au sol : fait voir la transparence et les reflets
    const tex = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255, 90, 90, 90, 255, 90, 90, 90, 255, 200, 200, 200, 255]), 2, 2);
    tex.magFilter = THREE.NearestFilter;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 6);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1;
    scene.add(floor);
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), previewMaterial(m));
    scene.add(sphere);
    const key = new THREE.DirectionalLight(0xffffff, 1.2);
    key.position.set(-2, 3, 2);
    scene.add(key);
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    camera.position.set(0, 0.9, 4.2);
    camera.lookAt(0, -0.1, 0);
    ctx.current = { renderer, scene, camera, sphere };
    renderer.render(scene, camera);
    return () => {
      ctx.current = null;
      sphere.geometry.dispose();
      (sphere.material as THREE.Material).dispose();
      floor.geometry.dispose();
      (floor.material as THREE.Material).dispose();
      tex.dispose();
      env.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    };
  }, [canvas]);
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    (c.sphere.material as THREE.Material).dispose();
    c.sphere.material = previewMaterial(m);
    c.renderer.render(c.scene, c.camera);
  }, [m]);
}

export function MaterialEditorDialog({ solids, initial, onDone }: { solids: number; initial: string | null; onDone: (v: MaterialEditorResult | null) => void }) {
  const app = useApp();
  const [list, setList] = useState<RenderMaterial[]>(() => app.doc.renderEnv.materials ?? []);
  const [sel, setSel] = useState<string | null>(() => (initial && list.some((m) => m.id === initial) ? initial : (list[0]?.id ?? null)));
  const [base, setBase] = useState('steel');
  const cur = list.find((m) => m.id === sel) ?? null;
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = cur ?? sanitizeUserMaterial({ id: 'apercu', label: '', metalness: 0, roughness: 0.5, color: '#b8bec6' });
  useSpherePreview(canvas, shown);

  const patch = (p: Partial<RenderMaterial>) => cur && setList((ls) => ls.map((m) => (m.id === cur.id ? sanitizeUserMaterial({ ...m, ...p }) : m)));
  const create = () => {
    const from = MATERIALS.find((m) => m.id === base) ?? list.find((m) => m.id === base);
    const id = newUserMaterialId(list);
    const m = sanitizeUserMaterial({ ...(from ?? { metalness: 0, roughness: 0.5 }), color: from?.color ?? '#b8bec6', id, label: from ? `${from.label} (perso)` : `Matériau ${id.slice(1)}` });
    setList((ls) => [...ls, m]);
    setSel(id);
  };
  const remove = () => {
    if (!cur) return;
    const rest = list.filter((m) => m.id !== cur.id);
    setList(rest);
    setSel(rest[0]?.id ?? null);
  };
  const ok = (apply: boolean) => onDone({ materials: list, apply: apply && cur ? cur.id : null });
  const cancel = () => onDone(null);
  useKeys(null, cancel);

  return (
    <Frame
      title="Éditeur de matériaux"
      onClose={cancel}
      className="render-panel mat-editor"
      footer={
        <>
          {solids > 0 && (
            <button className="primary" onClick={() => ok(true)} disabled={!cur} title="Enregistre les matériaux et applique celui-ci aux solides choisis">
              Appliquer à {solids} solide(s)
            </button>
          )}
          <button className={solids > 0 ? '' : 'primary'} onClick={() => ok(false)}>
            Enregistrer
          </button>
          <button onClick={cancel}>Annuler</button>
        </>
      }
    >
      <div className="me-top">
        <canvas ref={canvas} className="me-preview" width={220} height={220} aria-label="Aperçu du matériau" />
        <div className="me-list">
          <div className="rp-list" role="listbox" aria-label="Matériaux personnels">
            {list.length === 0 && <div className="rp-empty">Aucun matériau personnel : créez-en un d’après la bibliothèque.</div>}
            {list.map((m) => (
              <div key={m.id} role="option" aria-selected={m.id === sel} className={`rp-item ${m.id === sel ? 'on' : ''}`} onClick={() => setSel(m.id)}>
                <span className="rp-swatch" style={{ background: m.color ?? '#b8bec6' }} />
                <span className="rp-name">{m.label}</span>
              </div>
            ))}
          </div>
          <div className="me-new">
            <select value={base} onChange={(e) => setBase(e.target.value)} title="Matériau de départ">
              {MATERIALS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.group} — {m.label}
                </option>
              ))}
            </select>
            <button onClick={create}>+ Nouveau</button>
            <button onClick={remove} disabled={!cur}>
              Supprimer
            </button>
          </div>
        </div>
      </div>
      {cur && (
        <div className="form-grid rp-grid">
          <label>Nom</label>
          <input value={cur.label} onChange={(e) => patch({ label: e.target.value })} />
          <label>Couleur</label>
          <div className="vs-inline">
            <label className="check">
              <input type="checkbox" checked={!cur.color} onChange={(e) => patch({ color: e.target.checked ? undefined : '#b8bec6' })} />
              couleur de l’objet
            </label>
            {cur.color && <input type="color" value={cur.color} onChange={(e) => patch({ color: e.target.value })} />}
          </div>
          <label title="0 = poli miroir, 100 = mat">Rugosité</label>
          <Slider value={Math.round(cur.roughness * 100)} min={0} max={100} onChange={(v) => patch({ roughness: v / 100 })} />
          <label title="0 = matière isolante (plastique, bois, peinture), 100 = métal">Métal</label>
          <Slider value={Math.round(cur.metalness * 100)} min={0} max={100} onChange={(v) => patch({ metalness: v / 100 })} />
          <label title="Couche de vernis brillante par-dessus (peinture laquée, carrosserie)">Vernis</label>
          <Slider value={Math.round((cur.clearcoat ?? 0) * 100)} min={0} max={100} onChange={(v) => patch({ clearcoat: v / 100 })} />
          <label title="Part de lumière qui traverse : verre, plexiglas, plastique translucide">Transparence</label>
          <Slider value={Math.round((cur.transmission ?? 0) * 100)} min={0} max={100} onChange={(v) => patch({ transmission: v / 100 })} />
          {!!cur.transmission && (
            <>
              <label title="Verre 1,5 ; eau 1,33 ; plexiglas 1,49 ; diamant 2,42">Indice de réfraction</label>
              <Slider value={cur.ior ?? 1.5} min={1} max={2.5} step={0.01} unit="" onChange={(v) => patch({ ior: v })} />
            </>
          )}
          <label title="La pièce éclaire la scène (LED, néon, écran) dans le lancer de rayons">Lumineux</label>
          <Slider value={cur.emissive ?? 0} min={0} max={20} step={0.5} unit="" onChange={(v) => patch({ emissive: v })} />
        </div>
      )}
    </Frame>
  );
}
