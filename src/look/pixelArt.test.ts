import { describe, expect, it } from 'vitest';
import { PALETTE } from './palette';
import { paint, TEXELS, TEXTURE_NAMES } from './pixelArt';

const coloursOf = (pixels: Uint8ClampedArray): Set<string> => {
  const found = new Set<string>();
  for (let i = 0; i < pixels.length; i += 4) {
    const hex = [...pixels.slice(i, i + 3)].map((v) => v.toString(16).padStart(2, '0')).join('');
    found.add(`#${hex}`);
  }
  return found;
};

describe('pixelArt', () => {
  it.each(TEXTURE_NAMES)('paints %s in 2 to 4 palette colours, without holes', (name) => {
    const pixels = paint(name);
    expect(pixels).toHaveLength(TEXELS * TEXELS * 4);
    for (let i = 3; i < pixels.length; i += 4) expect(pixels[i]).toBe(255);
    const colours = coloursOf(pixels);
    expect(colours.size).toBeGreaterThanOrEqual(2);
    expect(colours.size).toBeLessThanOrEqual(4);
    const palette = new Set<string>(Object.values(PALETTE));
    for (const colour of colours) expect(palette).toContain(colour);
  });

  it('paints the same pixels every time', () => {
    expect(paint('grass')).toEqual(paint('grass'));
  });
});
