import { describe, expect, it } from 'vitest';
import { pawnTurn, placeOf, spreadOut } from './motion';

describe('placeOf', () => {
  it('stands in the middle of its cell', () => {
    expect(placeOf({ col: 3, row: 2 }, null, 16)).toEqual({ x: 3.5, z: 2.5 });
  });
  it('is part of the way into the next cell, in a raid step and on an order', () => {
    expect(placeOf({ col: 3, row: 2 }, { to: 2 * 16 + 4, frac: 0.5 }, 16)).toEqual({
      x: 4,
      z: 2.5,
    });
    const order = { path: [35, 51], stepFrac: 0.25 };
    expect(placeOf({ col: 3, row: 2 }, order, 16)).toEqual({ x: 3.5, z: 2.75 });
  });
});

describe('pawnTurn', () => {
  const here = { x: 5, z: 5 };
  const settle = (foes: { x: number; z: number }[], start = 0): number => {
    let turn = start;
    for (let i = 0; i < 60; i++) {
      turn = pawnTurn(turn, { from: here, to: here, walking: false }, foes);
    }
    return turn;
  };
  it('faces the nearest foe within reach', () => {
    expect(settle([{ x: 6, z: 5 }])).toBeCloseTo(Math.PI / 2);
  });
  it('keeps its direction when nobody is near', () => {
    expect(settle([{ x: 12, z: 5 }], 1)).toBe(1);
  });
});

describe('spreadOut', () => {
  it('keeps nine units on one cell apart, and near their place', () => {
    const off = spreadOut(Array.from({ length: 9 }, () => ({ x: 4.5, z: 4.5 })));
    off.forEach((a, i) => {
      expect(Math.hypot(a.x, a.z)).toBeLessThan(0.7);
      for (const b of off.slice(i + 1))
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.25);
    });
  });
  it('gives everybody on a cell of their own the first place', () => {
    const [a, b] = spreadOut([
      { x: 1.5, z: 1.5 },
      { x: 2.5, z: 1.5 },
    ]);
    expect(a).toEqual(b);
  });
});
