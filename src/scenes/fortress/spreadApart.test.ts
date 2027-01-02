import { describe, expect, it } from 'vitest';
import { CELL, type Point } from './cells';
import { spreadApart } from './spreadApart';

const apart = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

describe('drawing units apart', () => {
  it('leaves those alone who have room', () => {
    const points = [
      { x: 0, y: 0 },
      { x: CELL, y: 0 },
      { x: 0, y: CELL },
    ];
    expect(spreadApart(points)).toEqual(points);
  });

  it('parts two on the same spot, and always in the same way', () => {
    const points = [
      { x: 100, y: 100 },
      { x: 100, y: 100 },
    ];
    const [a, b] = spreadApart(points);
    expect(apart(a, b)).toBeGreaterThan(40);
    expect(spreadApart(points)).toEqual([a, b]);
  });

  it('keeps everyone near the true place, also in a crowd', () => {
    const points = Array.from({ length: 12 }, () => ({ x: 100, y: 100 }));
    const spread = spreadApart(points);
    for (const p of spread) expect(apart(p, points[0])).toBeLessThan(CELL / 2);
    const gaps = spread.flatMap((p, i) => spread.slice(i + 1).map((q) => apart(p, q)));
    expect(Math.min(...gaps)).toBeGreaterThan(3);
  });
});
