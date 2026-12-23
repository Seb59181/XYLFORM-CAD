/** 1.27.0 : rendu de la vue 3D (soleil réel, brouillard, arêtes, style Croquis). */
import { describe, expect, it } from 'vitest';
import { AppHost } from '../src/app/AppHost';
import { registerAll } from '../src/app/commands';
import { edgeStyleFor, EDGE_STYLE_DEFAULTS, sanitizeEdgeStyle, sketchFaceColor } from '../src/core/edgeStyle';
import { fogOf, sanitizeEnv, sanitizeFog, sunOf } from '../src/core/render';
import { effectiveOffset, europeanSummerTime, formatMinutes, parseMinutes, sanitizeSun, sunDirection, sunPosition, sunriseSunset, sunTint, DEFAULT_SUN } from '../src/core/sun';
import type { KernelClient } from '../src/kernel/KernelClient';

const kernel = { status: 'idle', busy: 0, generation: 0, onStatus: () => () => undefined, onProgress: () => () => undefined, start: async () => undefined, call: async () => undefined } as unknown as KernelClient;
const tick = () => new Promise((r) => setTimeout(r, 0));
async function run(app: AppHost, ...inputs: string[]) {
  for (const s of inputs) {
    app.processor.submit(s);
    await tick();
    await tick();
  }
}

describe('soleil réel', () => {
  const lille = { ...DEFAULT_SUN, enabled: true };

  it('heure d’été européenne', () => {
    expect(europeanSummerTime('2026-01-15')).toBe(false);
    expect(europeanSummerTime('2026-03-28')).toBe(false); // samedi avant le dernier dimanche (29/03)
    expect(europeanSummerTime('2026-03-29')).toBe(true);
    expect(europeanSummerTime('2026-10-24')).toBe(true);
    expect(europeanSummerTime('2026-10-25')).toBe(false); // dernier dimanche d'octobre
    expect(effectiveOffset({ utcOffset: 1, dst: true, date: '2026-07-01' })).toBe(2);
    expect(effectiveOffset({ utcOffset: 1, dst: false, date: '2026-07-01' })).toBe(1);
  });

  it('midi solaire au solstice d’été à Lille : plein sud, ~62,8° de haut', () => {
    // midi solaire ≈ 13 h 48 (heure d'été, longitude 3° E)
    let best = { m: 0, el: -90, az: 0 };
    for (let m = 12 * 60; m <= 15 * 60; m++) {
      const p = sunPosition({ ...lille, date: '2026-06-21', minutes: m });
      if (p.elevation > best.el) best = { m, el: p.elevation, az: p.azimuth };
    }
    expect(best.el).toBeGreaterThan(62.2);
    expect(best.el).toBeLessThan(63.4);
    expect(Math.abs(best.az - 180)).toBeLessThan(3);
    expect(best.m).toBeGreaterThan(13 * 60 + 35);
    expect(best.m).toBeLessThan(14 * 60);
  });

  it('solstice d’hiver : soleil bas, jour court', () => {
    const noon = Math.max(...Array.from({ length: 240 }, (_, i) => sunPosition({ ...lille, date: '2026-12-21', minutes: 11 * 60 + i }).elevation));
    expect(noon).toBeGreaterThan(15.4);
    expect(noon).toBeLessThan(16.5);
    const d = sunriseSunset({ ...lille, date: '2026-12-21' })!;
    expect(d.rise).toBeGreaterThan(8 * 60 + 30);
    expect(d.rise).toBeLessThan(8 * 60 + 55);
    expect(d.set).toBeGreaterThan(16 * 60 + 25);
    expect(d.set).toBeLessThan(16 * 60 + 50);
  });

  it('matin à l’est, soir à l’ouest ; nuit sous l’horizon', () => {
    expect(sunPosition({ ...lille, date: '2026-09-22', minutes: 8 * 60 }).azimuth).toBeLessThan(120);
    expect(sunPosition({ ...lille, date: '2026-09-22', minutes: 19 * 60 }).azimuth).toBeGreaterThan(250);
    expect(sunPosition({ ...lille, date: '2026-09-22', minutes: 23 * 60 }).elevation).toBeLessThan(0);
    expect(sunTint(-3).strength).toBe(0);
    expect(sunTint(45).strength).toBeCloseTo(1, 5);
  });

  it('direction dans le plan selon l’angle du nord', () => {
    // midi : soleil au sud ; nord vers +Y → le soleil est du côté −Y
    const s = { ...lille, date: '2026-06-21', minutes: 13 * 60 + 48 };
    const a = sunDirection(s).dir;
    expect(a.y).toBeLessThan(-0.4);
    expect(Math.abs(a.x)).toBeLessThan(0.05);
    expect(a.z).toBeGreaterThan(0.85);
    // nord tourné de 90° (sens horaire) : nord vers +X, donc sud vers −X
    const b = sunDirection({ ...s, north: 90 }).dir;
    expect(b.x).toBeLessThan(-0.4);
    expect(Math.abs(b.y)).toBeLessThan(0.05);
    expect(Math.hypot(b.x, b.y, b.z)).toBeCloseTo(1, 6);
  });

  it('saisie et valeurs bornées', () => {
    expect(parseMinutes('14:30')).toBe(870);
    expect(parseMinutes('9h05')).toBe(545);
    expect(parseMinutes('7')).toBe(420);
    expect(parseMinutes('25:00')).toBeNull();
    expect(formatMinutes(545)).toBe('09:05');
    const s = sanitizeSun({ latitude: 120, minutes: 5000, north: -90, date: 'demain' });
    expect(s.latitude).toBe(90);
    expect(s.minutes).toBe(1439);
    expect(s.north).toBe(270);
    expect(s.date).toBe(DEFAULT_SUN.date);
    expect(s.enabled).toBe(false);
  });
});

describe('brouillard et ambiance', () => {
  it('valeurs par défaut et bornes', () => {
    expect(fogOf({}).on).toBe(false);
    const f = sanitizeFog({ on: true, start: 80, end: 20, color: 'gris' });
    expect(f.end).toBeGreaterThan(f.start);
    expect(f.color).toBe('');
    const e = sanitizeEnv({});
    expect(e.sun?.enabled).toBe(false);
    expect(e.fog?.on).toBe(false);
    expect(sunOf(e).place).toBe('Lille');
  });
});

describe('arêtes et Croquis', () => {
  it('réglages par style', () => {
    expect(edgeStyleFor('technical', undefined)).toBeNull();
    expect(edgeStyleFor('shaded', undefined)!.show).toBe(false);
    const sk = edgeStyleFor('sketch', undefined)!;
    expect(sk.profile).toBeGreaterThan(0);
    expect(sk.extension).toBeGreaterThan(0);
    expect(edgeStyleFor('realistic', { realistic: { profile: 3 } })!.profile).toBe(3);
    const e = sanitizeEdgeStyle('sketch', { profile: 99, jitter: -1, color: 'rouge' as never });
    expect(e.profile).toBe(12);
    expect(e.jitter).toBe(0);
    expect(e.color).toBe('auto');
    expect(EDGE_STYLE_DEFAULTS.realistic.extension).toBe(0);
  });

  it('faces du Croquis adoucies vers le papier', () => {
    expect(sketchFaceColor('#000000')).not.toBe('#000000');
    const c = parseInt(sketchFaceColor('#ff0000').slice(1), 16);
    expect((c >> 16) & 255).toBeGreaterThan(200);
    expect((c >> 8) & 255).toBeGreaterThan(100);
  });
});

describe('commandes', () => {
  it('REGLERSOLEIL règle le soleil du dessin, annulable', async () => {
    const app = new AppHost(registerAll, kernel);
    await run(app, 'REGLERSOLEIL', 'H', '10:15', 'DA', '21/03/2026', 'L', 'Marseille', 'N', '30', 'Q');
    const s = sunOf(app.doc.renderEnv);
    expect(s.enabled).toBe(true);
    expect(s.minutes).toBe(615);
    expect(s.date).toBe('2026-03-21');
    expect(s.place).toBe('Marseille');
    expect(s.north).toBe(30);
    app.doc.undo();
    expect(sunOf(app.doc.renderEnv).north).toBe(0);
  });

  it('REGLERBROUILLARD et STYLEVISUEL Croquis', async () => {
    const app = new AppHost(registerAll, kernel);
    await run(app, 'REGLERBROUILLARD', 'A', '10', '90');
    expect(fogOf(app.doc.renderEnv)).toMatchObject({ on: true, start: 10, end: 90 });
    await run(app, 'STYLEVISUEL', 'C');
    expect(app.settings.visualStyle).toBe('sketch');
  });
});
