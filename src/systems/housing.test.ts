import { describe, expect, it } from 'vitest';
import { createInitialFortress, type FortressState } from './grid';
import { createStarterRoster, type Hero } from './hero';
import { hasHeroPlace, heroPlaces, noPlaceReason, sendAway } from './housing';

function fortress(level: number, keeps = 0): FortressState {
  const state = createInitialFortress(1);
  state.level = level;
  for (let i = 0; i < keeps; i++) state.cells[i] = { structureId: 'keep' };
  return state;
}

const roster = (n: number): Hero[] =>
  Array.from({ length: n }, (_, i) => ({ ...createStarterRoster(1)[0], id: `h${i}` }));

describe('places for heroes', () => {
  it.each([
    [1, 0, 4],
    [2, 0, 5],
    [3, 0, 6],
    [3, 1, 7],
    [3, 2, 8],
    [3, 5, 8],
  ])('level %i with %i keeps has %i', (level, keeps, places) => {
    expect(heroPlaces(fortress(level, keeps))).toBe(places);
  });

  it('counts a keep only once it is finished', () => {
    const state = fortress(3);
    state.cells[0] = { structureId: 'keep', build: 0.99 };
    expect(heroPlaces(state)).toBe(6);
  });

  it('has room below the limit only, also for a roster above it', () => {
    const state = fortress(1);
    expect([3, 4, 9].map((n) => hasHeroPlace(state, roster(n)))).toEqual([true, false, false]);
  });

  it('does not advise to build more when that would not help', () => {
    const all = 'No room: send a hero away, raise the level or build a Keep';
    expect(noPlaceReason(fortress(1))).toBe(all);
    expect(noPlaceReason(fortress(2, 1))).toBe(all);
    expect(noPlaceReason(fortress(3, 1))).toBe('No room: send a hero away or build a Keep');
    expect(noPlaceReason(fortress(3, 2))).toBe('No room: send a hero away');
  });
});

describe('sending a hero away', () => {
  it('takes out just that hero', () => {
    const heroes = roster(3);
    expect(sendAway(heroes, 'h1')).toBe(true);
    expect(heroes.map((h) => h.id)).toEqual(['h0', 'h2']);
  });

  it('refuses the last one and strangers', () => {
    const heroes = roster(2);
    expect(sendAway(heroes, 'nobody')).toBe(false);
    sendAway(heroes, 'h0');
    expect(sendAway(heroes, 'h1')).toBe(false);
    expect(heroes).toHaveLength(1);
  });
});
