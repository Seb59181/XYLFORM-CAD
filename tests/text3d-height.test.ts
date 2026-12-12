/** Hauteur des majuscules de TEXTE3D et du texte flip : celle demandée (1.19.0, avant : +39 %). */
import { describe, expect, it } from 'vitest';
import { glyphShape } from '../src/core/geometry/fontOutlines';
import { FONT_LABEL, loadFont, textRegions, type FontName } from '../src/core/geometry/text3d';

const height = (ys: number[]) => Math.max(...ys) - Math.min(...ys);

describe('hauteur des lettres', () => {
  for (const name of Object.keys(FONT_LABEL) as FontName[])
    it(`${FONT_LABEL[name]} : un « H » de 10 mesure 10`, async () => {
      const font = await loadFont(name);
      expect(height(textRegions(font, 'H', 10).flatMap((r) => r.outer.map((p) => p[1])))).toBeCloseTo(10, 1);
      const g = glyphShape({ kind: 'three', font }, 'H', 25);
      expect(height(g.regions.flatMap((r) => r.outer.map((p) => p[1])))).toBeCloseTo(25, 1);
    });
});
