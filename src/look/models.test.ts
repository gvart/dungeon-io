import { describe, expect, it } from 'vitest';
import { ARMOURS, WEAPONS } from './gear';
import { buildModel, type ModelName, MODELS } from './models';
import { PALETTE } from './palette';
import { TEXTURE_NAMES } from './pixelArt';

const FIGURES: ModelName[] = ['hero', 'raider', 'runner', 'brute'];
/** Drawn together with a hero. */
const PIECES: ModelName[] = [
  ...(['blade', 'woodcutter', 'miner', 'builder'] as const),
  ...WEAPONS,
  ...ARMOURS,
];
const names = Object.keys(MODELS) as ModelName[];

describe('models', () => {
  it.each(names)('%s is light enough for a phone and stands on the ground', (name) => {
    const { position, index } = buildModel(MODELS[name]);
    const most = PIECES.includes(name) ? 80 : FIGURES.includes(name) ? 200 : 300;
    expect(index.length / 3).toBeLessThanOrEqual(most);
    const heights = position.filter((_, i) => i % 3 === 1);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(0);
  });

  it.each(names)('%s only uses skins that exist', (name) => {
    for (const skin of buildModel(MODELS[name]).skins) {
      const known = skin.startsWith('#')
        ? Object.keys(PALETTE).includes(skin.slice(1))
        : (TEXTURE_NAMES as string[]).includes(skin);
      expect(known, skin).toBe(true);
    }
  });

  it('turns every face outward', () => {
    const { position: p, normal, index } = buildModel(MODELS.hero);
    const at = (i: number) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [at(index[t]), at(index[t + 1]), at(index[t + 2])];
      const u = b.map((v, i) => v - a[i]);
      const v = c.map((w, i) => w - a[i]);
      const cross = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ];
      const n = normal.slice(index[t] * 3, index[t] * 3 + 3);
      expect(cross[0] * n[0] + cross[1] * n[1] + cross[2] * n[2]).toBeGreaterThan(0);
    }
  });
});

/** Relative luminance (WCAG), which is what is left in a greyscale picture. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe('colours of the two sides', () => {
  it('differ in brightness from the ground and from each other', () => {
    for (const ground of [PALETTE.grass, PALETTE.dirt, PALETTE.stone]) {
      expect(contrast(PALETTE.oursPale, ground)).toBeGreaterThan(2.4);
      expect(contrast(PALETTE.theirsDeep, ground)).toBeGreaterThan(3);
    }
    expect(contrast(PALETTE.oursPale, PALETTE.theirsDeep)).toBeGreaterThan(8);
  });
});
