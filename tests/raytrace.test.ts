/** Xylform CAD 1.5.0 : rendu par lancer de rayons (calculs purs, matériaux, commande). */
import { describe, expect, it } from 'vitest';
import { plateThickness, remainingMs, tilesFor } from '../src/render/raytraceMath';
import { denoiseStrength } from '../src/render/GuidedDenoiser';
import { MATERIALS, materialById } from '../src/core/materials';
import { renderCommands, raytraceDefaults } from '../src/app/commands/render';
import { RT_QUALITY, RT_SIZES } from '../src/ui/RaytraceDialog';

describe('lancer de rayons', () => {
  it('découpe les grandes images en tuiles', () => {
    expect(tilesFor(800, 600)).toBe(1);
    expect(tilesFor(1920, 1080)).toBe(2);
    expect(tilesFor(3840, 2160)).toBe(3);
    expect(tilesFor(20000, 20000)).toBe(4);
  });

  it('estime la durée restante', () => {
    expect(remainingMs(0, 100, 0)).toBeNull();
    expect(remainingMs(10, 0, 5000)).toBeNull(); // sans fin
    expect(remainingMs(25, 100, 10000)).toBe(30000);
    expect(remainingMs(100, 100, 40000)).toBe(0);
  });

  it('matériaux transparents et lumineux', () => {
    const glass = materialById('glass')!;
    expect(glass.transmission).toBe(1);
    expect(glass.ior).toBeCloseTo(1.5);
    expect(materialById('frosted')!.roughness).toBeGreaterThan(glass.roughness);
    expect(materialById('petg')!.transmission).toBeGreaterThan(0);
    expect(materialById('emissive')!.emissive).toBeGreaterThan(0);
    for (const m of MATERIALS) {
      if (m.transmission !== undefined) {
        expect(m.transmission).toBeGreaterThan(0);
        expect(m.transmission).toBeLessThanOrEqual(1);
        expect(m.ior ?? 1.5).toBeGreaterThan(1);
      }
    }
    expect(new Set(MATERIALS.map((m) => m.id)).size).toBe(MATERIALS.length);
  });

  it('commande RAYONS et réglages de départ', () => {
    const c = renderCommands.find((x) => x.name === 'RAYTRACE');
    expect(c).toBeTruthy();
    const fake = { viewport: { viewSize: () => ({ w: 1000, h: 600 }) }, doc: { renderEnv: { background: 'environment', ground: true, exposure: 120 } } };
    const d = raytraceDefaults(fake as never, { width: 1920, height: 1080 });
    expect(d).toMatchObject({ width: 1920, height: 1080, background: 'environment', floor: 'studio', exposure: 120, bounces: 5 });
    expect(d.maxSamples).toBeGreaterThan(0);
    const d2 = raytraceDefaults({ ...fake, doc: { renderEnv: { background: 'screen', ground: false, exposure: 100 } } } as never);
    expect(d2).toMatchObject({ width: 1000, height: 600, background: 'screen', floor: 'none' });
    expect(RT_SIZES.find((s) => s.value === 'uhd')!.size).toEqual([3840, 2160]);
    expect(RT_QUALITY.some((q) => q.value === 0)).toBe(true);
  });

  it('épaisseur réelle d’un vitrage, quelle que soit son orientation', () => {
    // plaque 1000 × 800 × 6 tournée de 30° autour de Z
    const a = Math.PI / 6, c = Math.cos(a), sn = Math.sin(a);
    const corners: number[] = [];
    for (const z of [0, 800]) for (const [x, y] of [[0, 0], [1000, 0], [1000, 6], [0, 6]] as const) corners.push(x * c - y * sn, x * sn + y * c, z);
    // 12 triangles d'une boîte (sommets 0-3 en bas, 4-7 en haut), orientés vers l'extérieur
    const idx = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
    const t = plateThickness(corners, idx)!;
    expect(t).toBeGreaterThan(5.9);
    expect(t).toBeLessThan(6.1);
    expect(plateThickness(corners, idx, 2)!).toBeCloseTo(2 * t, 6);
    // surface ouverte (un seul triangle) : pas d'épaisseur
    expect(plateThickness([0, 0, 0, 1, 0, 0, 0, 1, 0], null)).toBeUndefined();
  });

  it('débruitage : plus fort au début, presque nul à la fin', () => {
    const a = denoiseStrength(1), b = denoiseStrength(64), c = denoiseStrength(4096);
    expect(a.sigmaColor).toBeGreaterThan(b.sigmaColor);
    expect(b.sigmaColor).toBeGreaterThan(c.sigmaColor);
    expect(a.iterations).toBeGreaterThanOrEqual(b.iterations);
    expect(a.blend).toBe(0);
    expect(c.blend).toBeGreaterThan(0);
    expect(a.fireflyRatio).toBeGreaterThan(0);
    expect(c.fireflyRatio).toBe(0);
  });

  it('réglages de qualité photo par défaut : tonalité photo, tout net', () => {
    const fake = { viewport: { viewSize: () => ({ w: 1000, h: 600 }) }, doc: { renderEnv: { background: 'environment', ground: true, exposure: 100 } } };
    expect(raytraceDefaults(fake as never)).toMatchObject({ toneMapping: 'aces', fStop: 0, denoise: true });
  });
});
