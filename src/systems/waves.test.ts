import { describe, expect, it } from 'vitest';
import { ENEMIES } from '../data/enemies';
import { LOOT } from '../data/loot';
import { WAVES } from '../data/waves';
import { createInitialFortress, type FortressState, indexOf } from './grid';
import { createStarterRoster, type Hero } from './hero';
import { takeCard } from './loot';
import { isStanding } from './morale';
import { isWalkable } from './pathfind';
import { castSkill, type RaidEvent } from './raid';
import { commandGuard } from './task';
import { generateTerrain, type TerrainType } from './terrain';
import {
  callNextWave,
  chooseCard,
  isBreak,
  runFelled,
  type RunState,
  startRun,
  tickRun,
  waveCounts,
  waveGroups,
  waveStrength,
  waveToughness,
} from './waves';

const TICK = 100;
const SEEDS = Array.from({ length: 20 }, (_, seed) => seed);

/** Changes the fortress or the orders before a run begins. */
type Setup = (game: {
  state: FortressState;
  terrain: TerrainType[];
  heroes: Hero[];
  hold: { col: number; row: number };
}) => void;

/** A run of the starter team, placed as the game places it. */
function starterRun(seed: number, setup: Setup = () => undefined) {
  const state = createInitialFortress(seed);
  const terrain = generateTerrain(seed, state.cols, state.rows);
  const fromCenter = (p: { col: number; row: number }): number =>
    Math.abs(p.col - state.cols / 2) + Math.abs(p.row - state.rows / 2);
  const near = state.cells
    .map((_, i) => ({ col: i % state.cols, row: Math.floor(i / state.cols) }))
    .filter(({ col, row }) => isWalkable(state, terrain, col, row))
    .sort((a, b) => fromCenter(a) - fromCenter(b));
  const heroes = createStarterRoster(seed);
  heroes.forEach((h, i) => Object.assign(h, near[i]));
  state.cells[indexOf(state, near[3].col, near[3].row)] = { structureId: 'stronghold' };
  setup({ state, terrain, heroes, hold: near[3] });
  const run = startRun(state, terrain, heroes, seed)!;
  /** Without loot, unless a test wants the cards. */
  const tick = (takeCards = false): RaidEvent[] => {
    const events = tickRun(run, state, terrain, TICK);
    if (!takeCards) run.cards = null;
    return events;
  };
  return { run, state, terrain, heroes, tick };
}

/** Play until `done`, if given, or until the fortress falls. */
function play(
  game: ReturnType<typeof starterRun>,
  withSkills = false,
  done: (run: RunState) => boolean = () => false
): RaidEvent[] {
  const { run, state, tick } = game;
  const events: RaidEvent[] = [];
  for (let t = 0; t < 3_600_000 && !run.over && !done(run); t += TICK) {
    events.push(...tick());
    if (!withSkills) continue;
    castSkill(run.raid, state, 'volley');
    if (run.raid.fighters.some((f) => f.hp > 0 && f.hp < f.maxHp / 2)) {
      castSkill(run.raid, state, 'rally');
    }
  }
  return events;
}

describe('what comes in a wave', () => {
  it('grows by a fifth each time', () => {
    expect(waveStrength(1)).toBe(5);
    expect(waveStrength(6) / waveStrength(5)).toBeCloseTo(1.2, 5);
  });

  it('is the same for the same seed, and differs between seeds', () => {
    const waves = (seed: number) => [5, 6, 7, 8, 9].map((w) => waveGroups(seed, w));
    expect(waves(7)).toEqual(waves(7));
    expect(waves(7)).not.toEqual(waves(8));
  });

  it('brings runners from wave 3 and brutes from wave 5', () => {
    for (const seed of SEEDS) {
      for (const w of [1, 2]) expect(waveCounts(seed, w)).toMatchObject({ runner: 0, brute: 0 });
      expect(waveCounts(seed, 3).runner).toBeGreaterThanOrEqual(2);
      expect(waveCounts(seed, 4).brute).toBe(0);
      expect(waveCounts(seed, 5).brute).toBeGreaterThanOrEqual(1);
      for (let w = 1; w <= 15; w++) {
        const { raider, runner, brute } = waveCounts(seed, w);
        expect(raider).toBeGreaterThanOrEqual(1);
        const { cost } = WAVES;
        const spent = raider * cost.raider + runner * cost.runner + brute * cost.brute;
        expect(Math.abs(spent - waveStrength(w))).toBeLessThanOrEqual(1);
      }
    }
  });

  it('never brings more than about 30, and makes up for it with their health', () => {
    for (const seed of SEEDS) {
      for (let w = 1; w <= 25; w++) {
        const counts = waveCounts(seed, w);
        const wanted = Object.values(counts).reduce((sum, n) => sum + n, 0);
        const groups = waveGroups(seed, w);
        const coming = groups.reduce((sum, g) => sum + g.count, 0);
        if (wanted <= 30) {
          expect(coming).toBe(wanted);
          expect(waveToughness(seed, w)).toBe(1);
          expect(groups.every((g) => !('toughness' in g))).toBe(true);
          continue;
        }
        expect(Math.abs(coming - 30)).toBeLessThanOrEqual(1);
        expect(new Set(groups.map((g) => g.enemyId)).size).toBe(
          Object.values(counts).filter((n) => n > 0).length
        );
        expect(waveToughness(seed, w)).toBeCloseTo((wanted / 30) ** 1.25, 10);
        expect(groups.every((g) => g.toughness === waveToughness(seed, w))).toBe(true);
      }
    }
  });

  it('enters in three parts, ten seconds apart', () => {
    const groups = waveGroups(3, 9);
    const total = waveCounts(3, 9);
    for (const [enemyId, count] of Object.entries(total)) {
      const own = groups.filter((g) => g.enemyId === enemyId);
      // One or two of a kind are too few for three parts: they come later.
      const times = count < 3 ? [10_000, 20_000].slice(0, count) : [0, 10_000, 20_000];
      expect(own.map((g) => g.atMs)).toEqual(times);
      expect(own.reduce((n, g) => n + g.count, 0)).toBe(count);
    }
  });
});

describe('a run', () => {
  it('gives the raiders of a large wave more health, and leaves the catalog alone', () => {
    const { run, state, terrain } = starterRun(1);
    const usual = structuredClone(ENEMIES);
    run.wave = 14;
    run.raid.outcome = 'won';
    run.breakLeftMs = TICK;
    tickRun(run, state, terrain, TICK);
    expect(run.wave).toBe(15);
    const factor = waveToughness(1, 15);
    expect(factor).toBeGreaterThan(1.5);
    expect(run.raid.raiders.length).toBeGreaterThan(0);
    for (const r of run.raid.raiders) {
      expect(r.maxHp).toBe(Math.round(r.def.hp * factor));
      expect(r.hp).toBe(r.maxHp);
    }
    expect(ENEMIES).toEqual(usual);
  });

  const toBreak = (seed = 1) => {
    const game = starterRun(seed);
    play(game, true, isBreak);
    return game;
  };

  it('has a break of 20 s, then the next wave with both skills ready', () => {
    const { run, state, tick } = toBreak();
    expect(run).toMatchObject({ wave: 1, beaten: 1, breakLeftMs: WAVES.breakMs });
    for (let t = TICK; t < WAVES.breakMs; t += TICK) tick();
    expect(isBreak(run)).toBe(true);
    const before = state.resources;
    tick();
    expect(run).toMatchObject({ wave: 2, breakLeftMs: 0 });
    expect(run.raid.outcome).toBeNull();
    expect(run.raid.skillReadyAtMs.size).toBe(0);
    expect(state.resources).toBe(before);
  });

  it('pays 10 resources for calling the next wave early, in a break only', () => {
    const { run, state, terrain } = toBreak();
    const before = state.resources;
    expect(callNextWave(run, state, terrain)).toBe(true);
    expect(run.wave).toBe(2);
    expect(callNextWave(run, state, terrain)).toBe(false);
    expect(state.resources).toBe(before + WAVES.earlyBonus);
  });

  it('gives the standing 40% back in the break, and leaves the fallen down', () => {
    const game = starterRun(1);
    const { run, state, terrain, tick } = game;
    const [a, b] = run.raid.fighters;
    for (const r of run.raid.raiders) r.hp = 0;
    run.raid.groups = [];
    a.hp = a.maxHp * 0.3;
    b.hp = 0;
    tick();
    expect(a.hp).toBeCloseTo(a.maxHp * 0.7, 5);
    expect(b.hp).toBe(0);
    callNextWave(run, state, terrain);
    const next = run.raid.fighters;
    expect(next[0].hp).toBeCloseTo(a.hp, 5);
    expect(next[1].hp).toBe(0);
  });

  it('does not count a wave that withdrew, and goes on', () => {
    const { run, state, tick } = starterRun(1);
    const before = state.resources;
    run.raid.clockMs = 180_000;
    tick();
    expect(run.raid.outcome).toBe('withdrawn');
    expect(run).toMatchObject({ beaten: 0, over: false });
    expect(state.resources).toBe(before);
    for (let t = 0; t < WAVES.breakMs; t += TICK) tick();
    expect(run.wave).toBe(2);
  });

  it('is over when the fortress falls, and then stands still', () => {
    const game = starterRun(2);
    const events = play(game);
    expect(game.run.over).toBe(true);
    expect(game.run.raid.outcome).toBe('lost');
    expect(runFelled(game.run)).toBe(events.filter((e) => e.type === 'raiderFell').length);
    const { clockMs } = game.run;
    expect(game.tick()).toEqual([]);
    expect(game.run.clockMs).toBe(clockMs);
  });

  it('is over when the stronghold is gone at the next wave', () => {
    const { run, state, terrain } = toBreak();
    state.cells.fill(null);
    expect(callNextWave(run, state, terrain)).toBe(false);
    expect(run.over).toBe(true);
  });

  it('goes the same way for the same seed', () => {
    const [a, b] = [starterRun(11), starterRun(11)];
    expect(play(a)).toEqual(play(b));
    expect(a.run.clockMs).toBe(b.run.clockMs);
  });
});

describe('balance over 20 starter teams without building', () => {
  it('wave 1 is always beaten, nobody gets past 12, and skills bring a wave more', () => {
    const beaten = (withSkills: boolean): number[] =>
      SEEDS.map((seed) => {
        const game = starterRun(seed);
        play(game, withSkills);
        expect(game.run.over).toBe(true);
        return game.run.beaten;
      });
    const mean = (n: number[]): number => n.reduce((a, b) => a + b, 0) / n.length;
    const without = beaten(false);
    const withSkills = beaten(true);
    expect(Math.min(...without)).toBeGreaterThanOrEqual(2);
    expect(Math.max(...without, ...withSkills)).toBeLessThanOrEqual(12);
    expect(mean(withSkills) - mean(without)).toBeGreaterThanOrEqual(1);
  }, 60_000);
});

it('beats at least a wave more with a tower beside the guard', () => {
  // Over 20 seeds the gain is only known to half a wave, which is too rough for this.
  const seeds = Array.from({ length: 60 }, (_, seed) => seed);
  const beaten = (tower: boolean): number => {
    const waves = seeds.map((seed) => {
      const game = starterRun(seed, ({ state, terrain, heroes, hold }) => {
        const free = (col: number, row: number) => isWalkable(state, terrain, col, row);
        const around = [-1, 0, 1].flatMap((dr) => [-1, 0, 1].map((dc) => [dc, dr]));
        const [dc, dr] = around.find(([c, r]) => !(c && r) && free(hold.col + c, hold.row + r))!;
        const [col, row] = [hold.col + dc, hold.row + dr];
        if (tower) state.cells[indexOf(state, col, row)] = { structureId: 'tower' };
        const post = around.find(([c, r]) => (c || r) && free(col + c, row + r))!;
        commandGuard(state, terrain, heroes[0], col + post[0], row + post[1]);
      });
      play(game);
      return game.run.beaten;
    });
    return waves.reduce((a, b) => a + b) / waves.length;
  };
  expect(beaten(true)).toBeGreaterThanOrEqual(beaten(false) + 1);
}, 120_000);

describe('walls two cells from the stronghold', () => {
  /**
   * Mean waves beaten with `count` walls on the raiders' side, mended in every break.
   * With `calledIn`, heroes stand beside the stronghold whenever walls are mended.
   */
  const beaten = (count: number, calledIn = false): number => {
    const waves = SEEDS.map((seed) => {
      const game = starterRun(seed);
      const { run, state, terrain, heroes } = game;
      const at = (cell: number) => ({
        col: cell % state.cols,
        row: Math.floor(cell / state.cols),
      });
      const apart = (a: number, b: number): number =>
        Math.abs(at(a).col - at(b).col) + Math.abs(at(a).row - at(b).row);
      const { distance, starts } = run.raid;
      const hold = at(distance.indexOf(0));
      const ring = distance
        .map((_, cell) => cell)
        .filter((cell) => {
          const { col, row } = at(cell);
          const out = Math.max(Math.abs(col - hold.col), Math.abs(row - hold.row));
          return out === 2 && isWalkable(state, terrain, col, row);
        });
      // Where the raiders' way, which leads from cell to cell nearer, meets the ring.
      let entry = starts[0];
      while (!ring.includes(entry)) {
        const here = entry;
        entry = distance.findIndex((d, c) => d === distance[here] - 1 && apart(c, here) === 1);
      }
      const spots = ring.sort((a, b) => apart(a, entry) - apart(b, entry)).slice(0, count);
      const inner = distance
        .map((_, cell) => at(cell))
        .filter(({ col, row }) => {
          const out = Math.max(Math.abs(col - hold.col), Math.abs(row - hold.row));
          return out === 1 && isWalkable(state, terrain, col, row);
        });
      const mend = (): void => {
        if (calledIn && inner.length > 0) {
          heroes.forEach((h, i) => Object.assign(h, inner[i % inner.length]));
        }
        for (const cell of spots) {
          if (heroes.some((h) => indexOf(state, h.col, h.row) === cell)) continue;
          state.cells[cell] = { structureId: 'wall' };
        }
      };
      while (!run.over) {
        mend();
        play(game, false, isBreak);
        for (let wave = run.wave; !run.over && run.wave === wave; ) game.tick();
      }
      return run.beaten;
    });
    return waves.reduce((a, b) => a + b) / waves.length;
  };

  it('bring at least a wave more with five, or with a ring around the heroes', () => {
    const without = beaten(0);
    expect(beaten(5)).toBeGreaterThanOrEqual(without + 1);
    expect(beaten(24, true)).toBeGreaterThanOrEqual(without + 1);
    // Heroes left outside a closed ring are locked out: it helps nothing then, but
    // costs no more than chance does over so few seeds (60 seeds: 4.3 with and without).
    expect(beaten(24)).toBeGreaterThanOrEqual(without - 0.5);
  }, 120_000);
});

it('beats more waves with a card after each, and more still with the best one', () => {
  /** What the team is worth with a card: blows dealt times blows taken. */
  const worth = ({ raid, cards, worn }: RunState, state: FortressState, index: number): number => {
    const team = raid.fighters.map((f) => ({ ...f }));
    takeCard(cards![index], team, new Map(worn), { ...state });
    return team.reduce((n, f) => n + (isStanding(f) ? f.hp * f.attack : 0), 0);
  };
  const beaten = (choose: ((values: number[], seed: number) => number) | null): number => {
    const waves = Array.from({ length: 60 }, (_, seed) => {
      const { run, state, tick } = starterRun(seed);
      for (let t = 0; t < 3_600_000 && !run.over; t += TICK) {
        tick(choose !== null);
        if (!choose || !run.cards) continue;
        const values = [0, 1, 2].map((i) => worth(run, state, i));
        chooseCard(run, state, choose(values, seed + run.wave));
      }
      return run.beaten;
    });
    return waves.reduce((a, b) => a + b) / waves.length;
  };
  const any = beaten((_, n) => n % LOOT.cards);
  const best = beaten((values) => values.indexOf(Math.max(...values)));
  expect(best).toBeGreaterThanOrEqual(beaten(null) + 1);
  expect(best).toBeGreaterThanOrEqual(any + 0.5);
}, 120_000);
