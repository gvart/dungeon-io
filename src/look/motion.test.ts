import { describe, expect, it } from 'vitest';
import { inRanks, pawnTurn, placeOf, rest, type Walk, walkTo } from './motion';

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

describe('walkTo and rest', () => {
  const start = { x: 1.5, z: 1.5 };
  const walk = (): Walk => ({ from: start, to: start, walking: false, walked: 0, trail: [start] });
  it('goes from the last place to the new one and remembers the way', () => {
    const w = walk();
    walkTo(w, { x: 1.6, z: 1.5 });
    walkTo(w, { x: 1.7, z: 1.5 });
    expect(w.from).toEqual({ x: 1.6, z: 1.5 });
    expect(w.walking).toBe(true);
    expect(w.walked).toBeCloseTo(0.2);
    expect(w.trail).toHaveLength(3);
  });
  it('lets a unit that fell while walking lie at its last place', () => {
    const w = walk();
    walkTo(w, { x: 1.6, z: 1.5 });
    rest(w);
    expect(w.from).toEqual({ x: 1.6, z: 1.5 });
    expect(w.to).toEqual({ x: 1.6, z: 1.5 });
    expect(w.walking).toBe(false);
  });
});

describe('inRanks', () => {
  const trail = [0, 1, 2, 3].map((z) => ({ x: 4.5, z: z + 0.5 }));
  it('keeps nine units on one cell apart, none ahead of its place', () => {
    const off = inRanks(Array.from({ length: 9 }, () => trail));
    off.forEach((a, i) => {
      expect(a.z).toBeLessThanOrEqual(0);
      expect(Math.hypot(a.x, a.z)).toBeLessThan(1.5);
      for (const b of off.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.5);
      }
    });
  });
  it('leaves everybody on a cell of their own in its middle', () => {
    for (const off of inRanks([trail, trail.slice(0, 3)])) expect(Math.hypot(off.x, off.z)).toBe(0);
  });
  it('sets two who never walked beside each other, so that none covers the other', () => {
    const stood = [{ x: 4.5, z: 4.5 }];
    const [a, b] = inRanks([stood, stood]);
    expect(Math.abs(a.x - b.x)).toBeGreaterThan(0.5);
    expect(a.z).toBeCloseTo(b.z);
  });
});
