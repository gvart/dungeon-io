import { describe, expect, it } from 'vitest';
import { below, type Buildable, carve, damaged, damageStep, site, SITE_STEPS } from './carve';
import { type Box, buildModel, MODELS } from './models';

const BUILDABLE: readonly Buildable[] = ['wall', 'gate', 'tower', 'keep'];
const volume = (boxes: readonly Box[]): number =>
  boxes.reduce((sum, { size }) => sum + size[0] * size[1] * size[2], 0);
const top = (boxes: readonly Box[]): number => Math.max(...boxes.map((b) => b.at[1] + b.size[1]));
const CUBE: Box = { at: [0, 0, 0], size: [1, 1, 1], skin: 'stone', top: 'stoneTop' };

describe('carve', () => {
  it('takes out exactly the hole and nothing else', () => {
    const left = carve([CUBE], { from: [-0.2, 0.3, -0.1], to: [0.3, 0.7, 0.4] });
    expect(left).toHaveLength(6);
    expect(volume(left)).toBeCloseTo(1 - 0.5 * 0.4 * 0.5);
  });

  it('leaves boxes alone that it does not touch', () => {
    const hole = { from: [0.5, 0, 0], to: [2, 1, 1] } as const;
    expect(carve([CUBE], hole)).toEqual([CUBE]);
  });

  it('takes a box away that lies inside the hole', () => {
    expect(carve([CUBE], { from: [-1, -1, -1], to: [1, 2, 1] })).toEqual([]);
  });

  it('keeps the skin of the top only where the top is left', () => {
    const [low] = below([CUBE], 0.5);
    expect(low.top).toBeUndefined();
    const sides = carve([CUBE], { from: [-0.1, -1, -1], to: [0.1, 2, 1] });
    expect(sides.map((b) => b.top)).toEqual(['stoneTop', 'stoneTop']);
  });
});

describe('sites and damage', () => {
  it.each(BUILDABLE)('a %s grows with every step, and is never done as a site', (name) => {
    const built = Array.from({ length: SITE_STEPS }, (_, step) =>
      volume(site(name, step).slice(0, -MODELS.scaffold.length))
    );
    expect(built).toEqual([...built].sort((a, b) => a - b));
    expect(new Set(built).size).toBe(SITE_STEPS);
    expect(built[0]).toBeGreaterThan(0);
    expect(built[SITE_STEPS - 1]).toBeLessThan(volume(MODELS[name]));
  });

  it.each([...BUILDABLE, 'stronghold'] as const)('a hurt %s loses more with each step', (name) => {
    const whole = volume(MODELS[name]);
    const first = volume(damaged(name, 1));
    const second = volume(damaged(name, 2).slice(0, -MODELS.rubble.length));
    expect(first).toBeLessThan(whole);
    expect(second).toBeLessThan(first);
    // It still has to block the way, and to look like it does.
    expect(second).toBeGreaterThan(whole * 0.5);
    expect(top(damaged(name, 2))).toBeGreaterThan(top(MODELS[name]) * 0.6);
  });

  it('shows damage from a third of the health lost', () => {
    expect([1, 0.7, 0.6, 0.4, 0.3, 0].map(damageStep)).toEqual([0, 0, 1, 1, 2, 2]);
  });

  it('stays light enough for a phone', () => {
    const all = [
      ...BUILDABLE.flatMap((n) => [0, 1, 2].map((step) => site(n, step))),
      ...([...BUILDABLE, 'stronghold'] as const).flatMap((n) => [damaged(n, 1), damaged(n, 2)]),
    ];
    for (const boxes of all) expect(buildModel(boxes).index.length / 3).toBeLessThanOrEqual(450);
  });
});
