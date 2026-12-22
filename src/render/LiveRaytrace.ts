/**
 * Rendu interactif dans la vue (RAYONSDIRECT) : le lancer de rayons tourne directement par-dessus
 * la vue 3D, à résolution réduite. Orbite, panoramique et zoom restent disponibles : l'image
 * repart de zéro à chaque mouvement (grossière pendant le geste) puis s'affine à l'arrêt. Une
 * modification du dessin reconstruit la scène après un court délai.
 */
import type * as THREE from 'three';
import type { CadViewport } from './CadViewport';
import type { RayTracer } from './RayTracer';

export class LiveRaytrace {
  private job: RayTracer | null = null;
  private readonly overlay: HTMLDivElement;
  private readonly badge: HTMLDivElement;
  private lastCam = '';
  private rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private stopped = false;
  private readonly onAfter = () => this.checkCamera();
  private readonly resize: ResizeObserver;

  constructor(
    private readonly vp: CadViewport,
    private readonly make: (width: number, height: number) => Promise<RayTracer>,
    /** Résolution du calcul par rapport à la vue (0,5 = un pixel sur deux). */
    private readonly scale = 0.5,
  ) {
    this.overlay = document.createElement('div');
    this.overlay.className = 'live-rt';
    this.badge = document.createElement('div');
    this.badge.className = 'live-rt-badge';
    this.badge.textContent = 'Rendu interactif : préparation…';
    this.overlay.appendChild(this.badge);
    vp.container.appendChild(this.overlay);
    vp.afterRender.add(this.onAfter);
    this.resize = new ResizeObserver(() => this.scheduleRebuild(300));
    this.resize.observe(vp.container);
    void this.rebuild();
  }

  /** Dessin modifié : scène reconstruite après un délai (plusieurs modifications groupées). */
  scheduleRebuild(ms = 600): void {
    if (this.stopped) return;
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.rebuildTimer = setTimeout(() => void this.rebuild(), ms);
  }

  dispose(): void {
    this.stopped = true;
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.resize.disconnect();
    this.vp.afterRender.delete(this.onAfter);
    this.job?.dispose();
    this.job = null;
    this.overlay.remove();
  }

  private camKey(): string {
    const c = this.vp.activeCamera as THREE.Camera & { zoom?: number };
    c.updateMatrixWorld();
    return `${c.matrixWorld.elements.map((v) => v.toFixed(5)).join(',')}|${c.zoom ?? 1}`;
  }

  private checkCamera(): void {
    const k = this.camKey();
    if (k === this.lastCam) return;
    this.lastCam = k;
    this.job?.syncCamera();
  }

  private async rebuild(): Promise<void> {
    const gen = ++this.generation;
    const w = Math.max(32, Math.round(this.vp.container.clientWidth * this.scale));
    const h = Math.max(32, Math.round(this.vp.container.clientHeight * this.scale));
    let job: RayTracer;
    try {
      job = await this.make(w, h);
    } catch (e) {
      this.badge.textContent = `Rendu interactif indisponible : ${e instanceof Error ? e.message : String(e)}`;
      return;
    }
    if (this.stopped || gen !== this.generation) {
      job.dispose();
      return;
    }
    job.setInteractive(true);
    job.canvas.className = 'live-rt-canvas';
    job.onUpdate = () => {
      if (job.status === 'error') this.badge.textContent = `Rendu interactif : ${job.error ?? 'échec'}`;
      else if (job.status === 'building') this.badge.textContent = 'Rendu interactif : préparation…';
      else this.badge.textContent = `Rendu interactif · passe ${job.samples}${job.maxSamples > 0 ? ` / ${job.maxSamples}` : ''}`;
    };
    await job.start();
    if (this.stopped || gen !== this.generation) {
      job.dispose();
      return;
    }
    const old = this.job;
    this.job = job;
    this.lastCam = this.camKey();
    this.overlay.insertBefore(job.canvas, this.badge);
    old?.dispose();
    old?.canvas.remove();
  }
}
