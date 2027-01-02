import { describe, expect, it } from 'vitest';
import { groundBelow, keepInside, type View } from './camera';

const [COLS, ROWS] = [12, 20];
const FAR = { x: 99, z: 99 };
const view = (more: Partial<View> = {}): View => ({
  wide: 8,
  aspect: 390 / 844,
  top: 0,
  bottom: 0,
  ...more,
});
/** The line of the screen, from 0 to 1, on which a row's lower edge is seen. */
function lineOf(v: View, z: number, edge: number): number {
  let [lo, hi] = [0, 1];
  for (let i = 0; i < 40; i++) {
    const line = (lo + hi) / 2;
    if (z + groundBelow(v, line) < edge) lo = line;
    else hi = line;
  }
  return lo;
}

describe('groundBelow', () => {
  it('sees the target in the middle, and more ground above it than below', () => {
    expect(groundBelow(view(), 0.5)).toBeCloseTo(0);
    expect(-groundBelow(view(), 0)).toBeGreaterThan(groundBelow(view(), 1));
  });
});

describe('keepInside', () => {
  const covers = [0, 0.16, 0.45];
  for (const wide of [6, 8, 11])
    for (const aspect of [390 / 844, 360 / 640])
      it(`brings the last row above any panel, ${wide} cells wide at ${aspect.toFixed(2)}`, () => {
        for (const bottom of covers) {
          const v = view({ wide, aspect, bottom });
          const line = lineOf(v, keepInside(FAR, v, COLS, ROWS).z, ROWS);
          expect(line).toBeLessThan(1 - bottom);
          expect(line).toBeGreaterThan(1 - bottom - 0.05);
        }
      });

  it('leaves the view alone in the middle of the map', () => {
    const at = { x: 6, z: 11 };
    expect(keepInside(at, view({ wide: 6, bottom: 0.45 }), COLS, ROWS)).toEqual(at);
  });

  it('goes back to its limit when the panel closes', () => {
    const open = keepInside(FAR, view({ bottom: 0.45 }), COLS, ROWS).z;
    expect(keepInside({ x: 6, z: open }, view(), COLS, ROWS).z).toBeLessThan(open);
  });

  it('keeps a map in the middle that is narrower than the view', () => {
    expect(keepInside(FAR, view({ wide: 20 }), COLS, ROWS).x).toBeCloseTo(COLS / 2 + 0.5);
  });
});
