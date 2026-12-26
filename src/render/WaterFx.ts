/**
 * Animation de l'eau dans la vue 3D (visuel seulement, rien n'est ajouté au dessin) : surface
 * qui ondule, colonnes de bulles au-dessus des diffuseurs, filets d'eau qui circulent dans les
 * tuyaux (sens de la sortie vers l'entrée), jets des buses et aspiration des bondes et skimmers.
 */
import * as THREE from 'three';
import type { WaterFxScene } from '../app/aquatics';
import { pointAlong } from '../app/aquatics';
import { pathLength } from '../core/components';

interface Host {
  scene: THREE.Scene;
  requestRender(): void;
}

const MAX = 6000;

export class WaterFx {
  private readonly group = new THREE.Group();
  private fx: WaterFxScene | null = null;
  private raf: number | null = null;
  private readonly sphere = new THREE.SphereGeometry(1, 8, 6);
  private readonly bubbleMesh: THREE.InstancedMesh;
  private readonly flowMesh: THREE.InstancedMesh;
  private readonly airMesh: THREE.InstancedMesh;
  private surfaces: { mesh: THREE.Mesh; base: Float32Array; level: number; size: number }[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly t0 = performance.now();

  constructor(private readonly host: Host) {
    this.group.name = 'animation-eau';
    const mat = (color: number, opacity: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
    this.bubbleMesh = new THREE.InstancedMesh(this.sphere, mat(0xeaf6ff, 0.7), MAX);
    this.flowMesh = new THREE.InstancedMesh(this.sphere, mat(0x4fb3ff, 0.85), MAX);
    this.airMesh = new THREE.InstancedMesh(this.sphere, mat(0xffffff, 0.8), MAX);
    for (const im of [this.bubbleMesh, this.flowMesh, this.airMesh]) {
      im.count = 0;
      im.frustumCulled = false;
      im.renderOrder = 5;
      this.group.add(im);
    }
  }

  set(fx: WaterFxScene | null): void {
    this.fx = fx;
    for (const s of this.surfaces) {
      this.group.remove(s.mesh);
      s.mesh.geometry.dispose();
      (s.mesh.material as THREE.Material).dispose();
    }
    this.surfaces = [];
    if (!fx) {
      this.host.scene.remove(this.group);
      if (this.raf !== null) cancelAnimationFrame(this.raf);
      this.raf = null;
      this.host.requestRender();
      return;
    }
    for (const s of fx.surfaces) {
      const w = s.max.x - s.min.x, h = s.max.y - s.min.y;
      const g = new THREE.PlaneGeometry(w, h, 48, 48);
      g.translate((s.min.x + s.max.x) / 2, (s.min.y + s.max.y) / 2, s.level + 0.5);
      const mesh = new THREE.Mesh(g, new THREE.MeshPhongMaterial({ color: 0x8fd3ff, transparent: true, opacity: 0.28, shininess: 120, specular: 0xffffff, depthWrite: false, side: THREE.DoubleSide }));
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.surfaces.push({ mesh, base: Float32Array.from(g.getAttribute('position').array as ArrayLike<number>), level: s.level, size: Math.max(w, h) });
    }
    if (!this.group.parent) this.host.scene.add(this.group);
    if (this.raf === null) this.loop();
  }

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    this.frame((performance.now() - this.t0) / 1000);
    this.host.requestRender();
  };

  /** Une image de l'animation à l'instant `t` (secondes). */
  frame(t: number): void {
    const fx = this.fx;
    if (!fx) return;
    // surface : petites vagues
    for (const s of this.surfaces) {
      const pos = s.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const a = Math.min(6, s.size * 0.002);
      const k = (2 * Math.PI) / Math.max(200, s.size / 6);
      for (let i = 0; i < pos.count; i++) {
        const x = s.base[3 * i]!, y = s.base[3 * i + 1]!;
        pos.setZ(i, s.base[3 * i + 2]! + a * (Math.sin(k * x + t * 1.7) * 0.6 + Math.sin(k * 0.7 * y - t * 1.3) * 0.4));
      }
      pos.needsUpdate = true;
      s.mesh.geometry.computeVertexNormals();
    }
    let nb = 0;
    const put = (im: THREE.InstancedMesh, i: number, x: number, y: number, z: number, r: number) => {
      this.m.makeScale(r, r, r).setPosition(x, y, z);
      im.setMatrixAt(i, this.m);
    };
    // bulles : montent en ondulant jusqu'à la surface
    for (const b of fx.bubbles) {
      const H = Math.max(10, b.top - b.at.z);
      const n = Math.min(80, Math.max(16, Math.round(H / 25)));
      for (let i = 0; i < n && nb < MAX; i++) {
        const ph = (i * 0.618) % 1;
        const u = (t * (220 / H) + ph) % 1;
        const ang = i * 2.39996;
        const rr = b.radius * 0.8 * Math.sqrt(((i * 0.37) % 1));
        const wob = Math.sin(t * 3 + i) * 4;
        put(this.bubbleMesh, nb++, b.at.x + Math.cos(ang) * rr + wob, b.at.y + Math.sin(ang) * rr, b.at.z + u * H, 3 + 3 * u + (i % 3));
      }
    }
    this.bubbleMesh.count = nb;
    this.bubbleMesh.instanceMatrix.needsUpdate = true;
    // circulation : particules le long des tuyaux, jets des buses, aspiration des prises
    let nf = 0, na = 0;
    for (const f of fx.flows) {
      const L = pathLength(f.path);
      if (L <= 0) continue;
      const n = Math.min(120, Math.max(4, Math.round(L / 120)));
      const r = Math.max(2.5, f.dn * 0.16);
      for (let i = 0; i < n; i++) {
        const p = pointAlong(f.path, (t * (400 / L) + i / n) % 1);
        if (f.air) {
          if (na < MAX) put(this.airMesh, na++, p.x, p.y, p.z, r * 0.7);
        } else if (nf < MAX) put(this.flowMesh, nf++, p.x, p.y, p.z, r);
      }
    }
    for (const j of fx.jets) {
      const n = 40;
      for (let i = 0; i < n && nf < MAX; i++) {
        const u = (t * 0.9 + i / n) % 1;
        const spread = u * j.length * 0.12;
        const ang = i * 2.39996;
        const ox = Math.cos(ang) * spread, oy = Math.sin(ang) * spread;
        // dispersion perpendiculaire à la direction du jet
        const d = j.dir;
        const ref = Math.abs(d.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
        const e1 = new THREE.Vector3(d.y * ref.z - d.z * ref.y, d.z * ref.x - d.x * ref.z, d.x * ref.y - d.y * ref.x).normalize();
        const e2 = new THREE.Vector3(d.x, d.y, d.z).cross(e1);
        put(this.flowMesh, nf++, j.at.x + d.x * u * j.length + e1.x * ox + e2.x * oy, j.at.y + d.y * u * j.length + e1.y * ox + e2.y * oy, j.at.z + d.z * u * j.length + e1.z * ox + e2.z * oy, 4 * (1 - u) + 1.5);
      }
    }
    for (const p of fx.intakes) {
      const n = 24;
      for (let i = 0; i < n && nf < MAX; i++) {
        const u = 1 - ((t * 0.6 + i / n) % 1);
        const ang = i * 2.39996;
        const R = 60 + 240 * u;
        const ref = Math.abs(p.dir.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
        const e1 = new THREE.Vector3(p.dir.y * ref.z - p.dir.z * ref.y, p.dir.z * ref.x - p.dir.x * ref.z, p.dir.x * ref.y - p.dir.y * ref.x).normalize();
        const e2 = new THREE.Vector3(p.dir.x, p.dir.y, p.dir.z).cross(e1);
        const c = Math.cos(ang) * R * 0.5, s = Math.sin(ang) * R * 0.5;
        put(this.flowMesh, nf++, p.at.x + p.dir.x * R + e1.x * c + e2.x * s, p.at.y + p.dir.y * R + e1.y * c + e2.y * s, p.at.z + p.dir.z * R + e1.z * c + e2.z * s, 3);
      }
    }
    this.flowMesh.count = nf;
    this.flowMesh.instanceMatrix.needsUpdate = true;
    this.airMesh.count = na;
    this.airMesh.instanceMatrix.needsUpdate = true;
  }

  /** Nombre d'éléments animés (bulles, particules) de la dernière image. */
  get counts(): { bubbles: number; particles: number; surfaces: number } {
    return { bubbles: this.bubbleMesh.count, particles: this.flowMesh.count + this.airMesh.count, surfaces: this.surfaces.length };
  }

  dispose(): void {
    this.set(null);
    this.sphere.dispose();
    for (const im of [this.bubbleMesh, this.flowMesh, this.airMesh]) (im.material as THREE.Material).dispose();
  }
}
