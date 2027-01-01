import { describe, expect, it } from 'vitest';
import { RAID_RULES, type RaidGroup } from '../data/enemies';
import { createInitialFortress, type FortressState, indexOf } from './grid';
import { createStarterRoster, type Hero, makePlayerHero } from './hero';
import {
  canStartRaid,
  occupationLeftMs,
  type RaidEvent,
  type RaidState,
  raidersLeft,
  startRaid,
  tickRaid,
} from './raid';
import { isWalkable } from './pathfind';
import { commandGuard, commandMove } from './task';
import { generateTerrain, type TerrainType } from './terrain';

const TICK = 100;
const band = (count: number): RaidGroup[] => [{ atMs: 0, enemyId: 'raider', count }];
const HOLD = { col: 8, row: 12 };

/** Flat grass with a finished stronghold in the middle. */
function field(): { state: FortressState; terrain: TerrainType[] } {
  const state = createInitialFortress(1);
  state.cells[indexOf(state, HOLD.col, HOLD.row)] = { structureId: 'stronghold' };
  return { state, terrain: new Array<TerrainType>(state.cells.length).fill('grass') };
}

/** One-cell-wide lane from (0,0) down column 0 to a stronghold at (0,10). */
function lane(): { state: FortressState; terrain: TerrainType[] } {
  const state = createInitialFortress(1);
  state.cells[indexOf(state, 0, 10)] = { structureId: 'stronghold' };
  const terrain = state.cells.map(
    (_, i): TerrainType => (i % state.cols === 0 && i / state.cols <= 10 ? 'grass' : 'water')
  );
  return { state, terrain };
}

function hero(id: string, col: number, row: number, points = 8): Hero {
  return makePlayerHero(id, id, { str: points, agi: points, int: 4, vit: points }, col, row);
}

function run(
  raid: RaidState,
  state: FortressState,
  terrain: TerrainType[],
  ms: number
): RaidEvent[] {
  const events: RaidEvent[] = [];
  for (let t = 0; t < ms && !raid.outcome; t += TICK) {
    events.push(...tickRaid(raid, state, terrain, TICK));
  }
  return events;
}

describe('starting a raid', () => {
  it('needs a finished stronghold', () => {
    const { state, terrain } = field();
    expect(canStartRaid(state, terrain)).toBe(true);
    state.cells[indexOf(state, HOLD.col, HOLD.row)] = { structureId: 'stronghold', build: 0.5 };
    expect(canStartRaid(state, terrain)).toBe(false);
    expect(startRaid(state, terrain, [], 1)).toBeNull();
  });

  it('is refused when no raider could get to the stronghold', () => {
    const { state, terrain } = field();
    for (const [c, r] of [
      [8, 11],
      [8, 13],
      [7, 12],
      [9, 12],
    ]) {
      terrain[indexOf(state, c, r)] = 'water';
    }
    expect(canStartRaid(state, terrain)).toBe(false);
  });

  it('is refused when the farthest start is under 8 steps away', () => {
    const { state, terrain } = lane();
    expect(canStartRaid(state, terrain)).toBe(true);
    terrain[indexOf(state, 0, 2)] = 'tree'; // leaves 7 steps
    expect(canStartRaid(state, terrain)).toBe(false);
    terrain[indexOf(state, 0, 2)] = 'grass';
    terrain[indexOf(state, 0, 1)] = 'tree'; // leaves 8
    expect(canStartRaid(state, terrain)).toBe(true);
  });

  it('brings 2, 3 and 4 raiders, ten seconds apart', () => {
    const { state, terrain } = field();
    const raid = startRaid(state, terrain, [], 1)!;
    const counts = [raid.raiders.length];
    for (let i = 0; i < 2; i++) {
      run(raid, state, terrain, 10_000 - TICK);
      counts.push(raid.raiders.length);
      tickRaid(raid, state, terrain, TICK);
      counts.push(raid.raiders.length);
    }
    expect(counts).toEqual([2, 2, 5, 5, 9]);
    expect(raidersLeft(startRaid(state, terrain, [], 1)!)).toBe(9);
  });

  it('lines a group up on different cells at the far end', () => {
    const { state, terrain } = field();
    const raid = startRaid(state, terrain, [], 1, band(5))!;
    const cells = raid.raiders.map((r) => indexOf(state, r.col, r.row));
    expect(new Set(cells).size).toBe(5);
    const farthest = Math.max(...raid.distance.filter((d) => d < Infinity));
    expect(raid.distance[cells[0]]).toBe(farthest);
  });
});

describe('outcomes', () => {
  it('is won when all raiders are down, with the reward for those standing', () => {
    const { state, terrain } = field();
    const heroes = [hero('a', 7, 10, 14), hero('b', 8, 10, 14), hero('c', 9, 10, 14)];
    const before = state.resources;
    const raid = startRaid(state, terrain, heroes, 5)!;
    raid.fighters[2].hp = 0; // one is already down
    run(raid, state, terrain, RAID_RULES.withdrawMs);
    expect(raid.outcome).toBe('won');
    expect(raidersLeft(raid)).toBe(0);
    expect(state.resources).toBe(before + 40);
    expect(heroes.map((h) => h.exp)).toEqual([10, 10, 0]);
  });

  it('is lost after raiders held the undefended stronghold for 30 s', () => {
    const { state, terrain } = field();
    const before = state.resources;
    const raid = startRaid(state, terrain, [], 1)!;
    while (occupationLeftMs(raid) === null) tickRaid(raid, state, terrain, TICK);
    expect(occupationLeftMs(raid)).toBe(30_000 - TICK);
    run(raid, state, terrain, 30_000 - 2 * TICK);
    expect(raid.outcome).toBeNull();
    tickRaid(raid, state, terrain, TICK);
    expect(raid.outcome).toBe('lost');
    expect(state.resources).toBe(before);
  });

  it('does not count as occupied while a hero stands', () => {
    const { state, terrain } = field();
    // Cut off by water: the hero can neither reach the raiders nor be reached.
    const islander = hero('a', 0, 0);
    terrain[indexOf(state, 1, 0)] = 'water';
    terrain[indexOf(state, 0, 1)] = 'water';
    const raid = startRaid(state, terrain, [islander], 1)!;
    run(raid, state, terrain, RAID_RULES.withdrawMs - TICK);
    expect(raid.outcome).toBeNull();
    expect(raid.occupiedMs).toBe(0);
    // ... and the raiders give up after three minutes, without a reward.
    const before = state.resources;
    tickRaid(raid, state, terrain, TICK);
    expect(raid.outcome).toBe('withdrawn');
    expect(state.resources).toBe(before);
    expect(islander.exp).toBe(0);
  });
});

describe('raiders', () => {
  it('break a wall in their way, and it stays broken', () => {
    const { state, terrain } = lane();
    const wall = indexOf(state, 0, 5);
    state.cells[wall] = { structureId: 'wall' };
    const raid = startRaid(state, terrain, [], 1, band(1))!;
    const events = run(raid, state, terrain, RAID_RULES.withdrawMs);
    const blows = events.filter((e) => e.type === 'structureHit');
    expect(blows).toHaveLength(10); // 60 hp at 6 per blow
    expect(events).toContainEqual({ type: 'structureBroken', cell: wall });
    expect(state.cells[wall]).toBeNull();
    expect(state.cells[indexOf(state, 0, 10)]).toEqual({ structureId: 'stronghold' });
    expect(raid.outcome).toBe('lost');
  });

  it('hit a hero beside them before the wall', () => {
    const { state, terrain } = lane();
    state.cells[indexOf(state, 0, 1)] = { structureId: 'wall' };
    const guard = hero('a', 0, 2, 4);
    const raid = startRaid(state, terrain, [guard], 1, band(1))!;
    raid.raiders[0].row = 0;
    raid.fighters[0].attack = 0;
    guard.task = { kind: 'guard', targetCol: 0, targetRow: 2 };
    // The wall keeps them two cells apart, so here the wall is hit...
    expect(run(raid, state, terrain, 1000).some((e) => e.type === 'structureHit')).toBe(true);
    // ...until the hero stands diagonally or directly beside the raider.
    guard.row = 1;
    const events = run(raid, state, terrain, 2000);
    expect(events.some((e) => e.type === 'heroHit')).toBe(true);
    expect(events.some((e) => e.type === 'structureHit')).toBe(false);
  });

  it('walk one cell per second', () => {
    const { state, terrain } = lane();
    const raid = startRaid(state, terrain, [], 1, band(1))!;
    run(raid, state, terrain, 5000);
    expect(raid.raiders[0].row + (raid.raiders[0].step?.frac ?? 0)).toBeCloseTo(5, 5);
  });
});

describe('heroes', () => {
  it('drop their work and go for the nearest raider', () => {
    const { state, terrain } = field();
    const worker = hero('a', 8, 8);
    worker.task = { kind: 'gather', targetCol: 8, targetRow: 7 };
    const raid = startRaid(state, terrain, [worker], 1)!;
    run(raid, state, terrain, 3000);
    expect(worker.task.kind).toBe('idle');
    expect([worker.col, worker.row]).not.toEqual([8, 8]);
  });

  it('on guard stay at the post until a raider is near', () => {
    const { state, terrain } = field();
    const guard = hero('a', HOLD.col, HOLD.row - 1);
    expect(commandGuard(state, terrain, guard, guard.col, guard.row)).toBe(true);
    const raid = startRaid(state, terrain, [guard], 1)!;
    run(raid, state, terrain, 5000);
    expect([guard.col, guard.row]).toEqual([HOLD.col, HOLD.row - 1]);
    const events = run(raid, state, terrain, 60_000);
    expect(events.some((e) => e.type === 'raiderHit')).toBe(true);
  });

  it('on guard go back to the post after the fight', () => {
    const { state, terrain } = field();
    const guard = hero('a', 8, 8, 16);
    commandGuard(state, terrain, guard, 8, 8);
    const raid = startRaid(state, terrain, [guard], 1, band(2))!;
    raid.raiders[1].col = 15;
    raid.raiders[1].row = 23;
    Object.assign(raid.raiders[0], { col: 8, row: 5 });
    run(raid, state, terrain, 8000);
    expect(raid.raiders[0].hp).toBeLessThanOrEqual(0);
    expect([guard.col, guard.row]).toEqual([8, 8]);
    expect(guard.task.kind).toBe('guard');
  });

  it('obey a move order before they fight', () => {
    const { state, terrain } = field();
    const runner = hero('a', 8, 8);
    const raid = startRaid(state, terrain, [runner], 1)!;
    run(raid, state, terrain, 500);
    expect(commandMove(state, terrain, runner, 2, 20)).toBe(true);
    let arrived = false;
    for (let t = 0; t < 15_000 && !arrived; t += TICK) {
      tickRaid(raid, state, terrain, TICK);
      arrived = runner.col === 2 && runner.row === 20;
    }
    expect(arrived).toBe(true);
  });
});

/** The starter team as the game places it: around a stronghold near the map center. */
function starterRaid(seed: number) {
  const state = createInitialFortress(seed);
  const terrain = generateTerrain(seed, state.cols, state.rows);
  const center = { col: state.cols / 2, row: state.rows / 2 };
  const near = state.cells
    .map((_, i) => ({ col: i % state.cols, row: Math.floor(i / state.cols) }))
    .filter(({ col, row }) => isWalkable(state, terrain, col, row))
    .sort(
      (a, b) =>
        Math.abs(a.col - center.col) +
        Math.abs(a.row - center.row) -
        (Math.abs(b.col - center.col) + Math.abs(b.row - center.row))
    );
  const heroes = createStarterRoster(seed);
  heroes.forEach((h, i) => Object.assign(h, near[i]));
  state.cells[indexOf(state, near[3].col, near[3].row)] = { structureId: 'stronghold' };
  const raid = startRaid(state, terrain, heroes, seed);
  const events = raid ? run(raid, state, terrain, 300_000) : [];
  return { raid, events, heroes };
}

describe('determinism and balance', () => {
  it('plays the same raid for the same seed', () => {
    const a = starterRaid(11);
    const b = starterRaid(11);
    expect(a.raid!.outcome).not.toBeNull();
    expect(a.events).toEqual(b.events);
    expect(a.raid!.clockMs).toBe(b.raid!.clockMs);
    expect(a.heroes).toEqual(b.heroes);
  });

  it('is a fair first fight: 20 starter teams lose at most one and do get hurt', () => {
    const raids = Array.from({ length: 20 }, (_, seed) => starterRaid(seed).raid!);
    const health = raids.map(
      (r) => r.fighters.reduce((n, f) => n + f.hp / f.maxHp, 0) / r.fighters.length
    );
    const average = health.reduce((n, h) => n + h, 0) / health.length;
    expect(raids.filter((r) => r.outcome !== 'won').length).toBeLessThanOrEqual(1);
    expect(average).toBeLessThanOrEqual(0.8);
    expect(average).toBeGreaterThan(0.2);
  });
});
