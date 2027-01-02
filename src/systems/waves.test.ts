import { describe, expect, it } from 'vitest';
import { WAVES } from '../data/waves';
import { createInitialFortress, type FortressState, indexOf } from './grid';
import { createStarterRoster, type Hero } from './hero';
import { isWalkable } from './pathfind';
import { castSkill, type RaidEvent } from './raid';
import { commandGuard } from './task';
import { generateTerrain, type TerrainType } from './terrain';
import {
  callNextWave,
  isBreak,
  runFelled,
  type RunState,
  startRun,
  tickRun,
  waveCounts,
  waveGroups,
  waveStrength,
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
  const tick = (): RaidEvent[] => tickRun(run, state, terrain, TICK);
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

  it('enters in three parts, ten seconds apart', () => {
    const groups = waveGroups(3, 12);
    const total = waveCounts(3, 12);
    for (const [enemyId, count] of Object.entries(total)) {
      const own = groups.filter((g) => g.enemyId === enemyId);
      expect(own.map((g) => g.atMs)).toEqual([0, 10_000, 20_000]);
      expect(own.reduce((n, g) => n + g.count, 0)).toBe(count);
    }
  });
});

describe('a run', () => {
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
  const beaten = (tower: boolean): number => {
    const waves = SEEDS.map((seed) => {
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
}, 60_000);
