import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { META } from '../data/meta';
import { createInitialFortress, indexOf } from './grid';
import { createStarterRoster, heroStats } from './hero';
import { buyRank, loadMeta, META_KEY, nextPrice, NO_RANKS, payForRun } from './meta';
import type { TerrainType } from './terrain';
import { chooseCard, startRun, tickRun } from './waves';

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('crowns', () => {
  it('are paid for each wave beaten, and add up', () => {
    expect(loadMeta()).toEqual({ crowns: 0, ranks: NO_RANKS });
    expect(payForRun(7)).toBe(7);
    expect(payForRun(0)).toBe(0);
    expect(payForRun(2)).toBe(2);
    expect(loadMeta()).toEqual({ crowns: 9, ranks: NO_RANKS });
  });

  it('buy ranks at a rising price, up to the top', () => {
    expect([0, 1, 2, 3, 4, 5].map(nextPrice)).toEqual([3, 6, 9, 12, 15, null]);
    payForRun(50);
    for (let rank = 1; rank <= META.maxRank; rank++) expect(buyRank('hardy')).toBe(true);
    expect(loadMeta()).toEqual({ crowns: 5, ranks: { hardy: 5, sharp: 0 } });
    expect(buyRank('hardy')).toBe(false);
    expect(buyRank('sharp')).toBe(true);
    expect(buyRank('sharp')).toBe(false); // 2 are left, and the next one costs 6
    expect(loadMeta()).toEqual({ crowns: 2, ranks: { hardy: 5, sharp: 1 } });
  });

  it('are none when their save is missing or broken, and no other save is touched', () => {
    store.set('fortgion.heroes.v1', 'theirs');
    const ranks = { hardy: 1, sharp: 0 };
    for (const broken of [
      '{',
      'null',
      '7',
      JSON.stringify({ v: 2, crowns: 5, ranks }),
      JSON.stringify({ v: 1, crowns: -1, ranks }),
      JSON.stringify({ v: 1, crowns: 1.5, ranks }),
      JSON.stringify({ v: 1, crowns: 5 }),
      JSON.stringify({ v: 1, crowns: 5, ranks: { hardy: 1 } }),
      JSON.stringify({ v: 1, crowns: 5, ranks: { hardy: 6, sharp: 0 } }),
    ]) {
      store.set(META_KEY, broken);
      expect(loadMeta()).toEqual({ crowns: 0, ranks: NO_RANKS });
    }
    payForRun(4);
    expect(loadMeta().crowns).toBe(4);
    expect(store.get('fortgion.heroes.v1')).toBe('theirs');
  });

  it('are not spent when the purchase cannot be kept', () => {
    payForRun(5);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: () => {
        throw new Error('full');
      },
    });
    expect(buyRank('sharp')).toBe(false);
    expect(loadMeta()).toEqual({ crowns: 5, ranks: NO_RANKS });
  });
});

describe('ranks', () => {
  it('multiply the finished health and attack, and nothing else', () => {
    const [hero] = createStarterRoster(1);
    hero.stars = 2;
    const worn = { gear: {}, suppers: 1 };
    const plain = heroStats(hero, worn);
    const ranked = heroStats(hero, worn, { hardy: 5, sharp: 2 });
    expect(ranked.hp).toBeCloseTo(plain.hp * 1.4);
    expect(ranked.attack).toBeCloseTo(plain.attack * 1.16);
    expect({ ...ranked, hp: 0, attack: 0 }).toEqual({ ...plain, hp: 0, attack: 0 });
  });

  it('count for everybody in every wave of a run, whatever card is taken', () => {
    const state = createInitialFortress(1);
    state.cells[indexOf(state, 8, 12)] = { structureId: 'stronghold' };
    const terrain = new Array<TerrainType>(state.cells.length).fill('grass');
    const heroes = createStarterRoster(1);
    heroes.forEach((h, i) => Object.assign(h, { col: 7 + i, row: 13, level: 4 }));
    const ranks = { hardy: 3, sharp: 4 };
    for (let card = 0; card < 3; card++) {
      const run = startRun(state, terrain, heroes, 5, ranks)!;
      for (let wave = 1; wave <= 4; wave++) {
        expect(run.wave).toBe(wave);
        for (const f of run.raid.fighters) {
          const { hp, attack } = heroStats(f.hero, run.worn.get(f.hero.id), ranks);
          expect(f).toMatchObject({ maxHp: hp, attack });
        }
        run.raid.groups = [];
        for (const r of run.raid.raiders) r.hp = 0;
        tickRun(run, state, terrain, 100);
        expect(chooseCard(run, state, card)).toBe(true);
        for (const f of run.raid.fighters) {
          const { hp, attack } = heroStats(f.hero, run.worn.get(f.hero.id), ranks);
          expect(f).toMatchObject({ maxHp: hp, attack });
        }
        run.breakLeftMs = 100;
        tickRun(run, state, terrain, 100);
      }
    }
  });
});
