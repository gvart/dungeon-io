import { describe, expect, it } from 'vitest';
import { RAID_RULES, type RaidGroup } from '../data/enemies';
import { FORTRESS_SKILLS } from '../data/fortressSkills';
import { createInitialFortress, type FortressState, indexOf } from './grid';
import { createStarterRoster, type Hero, makePlayerHero } from './hero';
import {
  canStartRaid,
  castSkill,
  occupationLeftMs,
  type RaidEvent,
  type RaidState,
  raidersLeft,
  raidRoute,
  skillCooldownMs,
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

describe('the way raiders will come', () => {
  /** The cells the first raider stands on, until it is at the stronghold. */
  function walked(state: FortressState, terrain: TerrainType[]): number[] {
    const raid = startRaid(state, terrain, [hero('far', 0, 0)], 1, band(1))!;
    const [raider] = raid.raiders;
    raid.fighters[0].hp = 0; // nobody to fight or to hunt
    const cells = [indexOf(state, raider.col, raider.row)];
    for (let t = 0; t < 300_000 && raid.distance[cells.at(-1)!] > 1; t += TICK) {
      tickRaid(raid, state, terrain, TICK);
      const cell = indexOf(state, raider.col, raider.row);
      if (cell !== cells.at(-1)) cells.push(cell);
    }
    return cells;
  }

  it('is exactly what the first raider walks, through walls as well', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const state = createInitialFortress(seed);
      const terrain = generateTerrain(seed, state.cols, state.rows);
      const hold = state.cells.findIndex(
        (_, i) => i > 180 && isWalkable(state, terrain, i % state.cols, Math.floor(i / state.cols))
      );
      state.cells[hold] = { structureId: 'stronghold' };
      const open = raidRoute(state, terrain);
      if (open.length === 0) continue;
      state.cells[open[Math.floor(open.length / 2)]] = { structureId: 'wall' };
      const route = raidRoute(state, terrain);
      expect(route).toEqual(open);
      expect(route.length).toBeGreaterThanOrEqual(RAID_RULES.minApproach);
      expect(walked(state, terrain)).toEqual(route);
    }
    expect.hasAssertions();
  });

  it('is unknown where no raid can come', () => {
    const { state, terrain } = field();
    expect(raidRoute(state, terrain).length).toBeGreaterThan(0);
    state.cells[indexOf(state, HOLD.col, HOLD.row)] = { structureId: 'stronghold', build: 0.5 };
    expect(raidRoute(state, terrain)).toEqual([]);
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

describe('raiders who have reached the stronghold', () => {
  /** A hero in a far corner who never comes back by himself, and one raider at the stronghold. */
  function cornered() {
    const { state, terrain } = field();
    const target = hero('a', 15, 23);
    const raid = startRaid(state, terrain, [target], 1, band(1))!;
    raid.fighters[0].attack = 0;
    raid.fighters[0].moveSpeed = 0;
    const raider = Object.assign(raid.raiders[0], { col: HOLD.col, row: HOLD.row - 1 });
    return { state, terrain, raid, raider, target };
  }

  it('go after a hero who stands far away, around the stronghold', () => {
    const { state, terrain, raid, raider } = cornered();
    const hold = indexOf(state, HOLD.col, HOLD.row);
    let met = false;
    for (let t = 0; t < 40_000 && !met; t += TICK) {
      met = tickRaid(raid, state, terrain, TICK).some((e) => e.type === 'heroHit');
      expect(indexOf(state, raider.col, raider.row)).not.toBe(hold);
    }
    expect(met).toBe(true);
    expect(state.cells[hold]).toEqual({ structureId: 'stronghold' });
  });

  it('come back and hold the stronghold once every hero is down', () => {
    const { state, terrain, raid, raider } = cornered();
    raid.fighters[0].hp = 1;
    run(raid, state, terrain, RAID_RULES.withdrawMs);
    expect(raid.fighters[0].hp).toBe(0);
    expect(raid.distance[indexOf(state, raider.col, raider.row)]).toBe(1);
    expect(raid.outcome).toBe('lost');
  });

  it('break a wall between them and the hero', () => {
    const { state, terrain, raid } = cornered();
    // Closes the corner off: every way to (15, 23) leads over one of these.
    const ring = [...state.cells.keys()].filter(
      (c) => 15 - (c % state.cols) + (23 - Math.floor(c / state.cols)) === 4
    );
    for (const c of ring) state.cells[c] = { structureId: 'wall' };
    const events = run(raid, state, terrain, 60_000);
    expect(events.filter((e) => e.type === 'structureBroken')).toHaveLength(1);
    expect(events.some((e) => e.type === 'heroHit')).toBe(true);
  });

  it('stay there when no hero can be reached, and withdraw in the end', () => {
    const { state, terrain, raid, raider } = cornered();
    terrain[indexOf(state, 14, 23)] = 'water';
    terrain[indexOf(state, 15, 22)] = 'water';
    run(raid, state, terrain, RAID_RULES.withdrawMs);
    expect([raider.col, raider.row]).toEqual([HOLD.col, HOLD.row - 1]);
    expect(raid.outcome).toBe('withdrawn');
  });
});

describe('heroes', () => {
  it('drop their work and gather at the stronghold', () => {
    const { state, terrain } = field();
    const worker = hero('a', 1, 20);
    worker.task = { kind: 'gather', targetCol: 8, targetRow: 7 };
    const raid = startRaid(state, terrain, [worker], 1)!;
    run(raid, state, terrain, 10_000);
    expect(worker.task.kind).toBe('idle');
    const away = Math.abs(worker.col - HOLD.col) + Math.abs(worker.row - HOLD.row);
    expect(away).toBe(RAID_RULES.gatherRange);
  });

  it('wait for raiders to come close, then go for them', () => {
    const { state, terrain } = field();
    const fighter = hero('a', HOLD.col, HOLD.row - 1);
    const raid = startRaid(state, terrain, [fighter], 1, band(1))!;
    const at = (away: number) => Object.assign(raid.raiders[0], { col: 8 - away, row: 12 });
    for (let i = 0; i < 10; i++) {
      at(RAID_RULES.defendRange + 1);
      tickRaid(raid, state, terrain, TICK);
    }
    expect(raid.fighters[0].step).toBeNull();
    at(RAID_RULES.defendRange);
    tickRaid(raid, state, terrain, TICK);
    expect(raid.fighters[0].step).not.toBeNull();
  });

  it('go out to a raider who is breaking a structure', () => {
    const { state, terrain } = field();
    const fighter = hero('a', HOLD.col, HOLD.row - 1);
    const raid = startRaid(state, terrain, [fighter], 1, band(1))!;
    // A closed ring, with gates only heroes can pass.
    for (const c of state.cells.keys()) {
      if (raid.distance[c] === 8) state.cells[c] = { structureId: c % 2 ? 'keep' : 'gate' };
    }
    let met = false;
    for (let t = 0; t < 30_000 && !met; t += TICK) {
      tickRaid(raid, state, terrain, TICK);
      met = raid.distance[indexOf(state, fighter.col, fighter.row)] >= 7;
    }
    expect(raid.raiders[0].breaking).toBe(true);
    expect(met).toBe(true);
  });

  it('go to help a friend under attack within 6 cells, unless they are on guard', () => {
    /** Whether a hero at the stronghold sets out for a raider beside a friend. */
    const comes = (apart: number, { guards = false, friendFell = false } = {}): boolean => {
      const { state, terrain } = field();
      const own = hero('own', HOLD.col, HOLD.row - 1);
      const at = { col: own.col, row: own.row - apart };
      const friend = hero('friend', at.col, at.row - 1);
      commandGuard(state, terrain, friend, friend.col, friend.row);
      if (guards) commandGuard(state, terrain, own, own.col, own.row);
      const raid = startRaid(state, terrain, [own, friend], 1, band(1))!;
      if (friendFell) raid.fighters[1].hp = 0;
      Object.assign(raid.raiders[0], at);
      tickRaid(raid, state, terrain, TICK);
      return raid.fighters[0].step !== null;
    };
    expect(comes(RAID_RULES.helpRange)).toBe(true);
    expect(comes(RAID_RULES.helpRange + 1)).toBe(false);
    expect(comes(RAID_RULES.helpRange, { guards: true })).toBe(false);
    expect(comes(RAID_RULES.helpRange, { friendFell: true })).toBe(false);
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
    // ... and wait there, not at the stronghold.
    run(raid, state, terrain, 3000);
    expect([runner.col, runner.row]).toEqual([2, 20]);
  });
});

describe('fortress skills', () => {
  const { volley, rally } = FORTRESS_SKILLS;

  /** A raid with raiders placed by their distance (cells) left of the stronghold. */
  function raidAt(...away: number[]) {
    const { state, terrain } = field();
    const raid = startRaid(
      state,
      terrain,
      [hero('a', 0, 0), hero('b', 1, 0)],
      1,
      band(away.length)
    );
    away.forEach((d, i) => Object.assign(raid!.raiders[i], { col: HOLD.col - d, row: HOLD.row }));
    return { state, terrain, raid: raid! };
  }

  it('volley hits every raider within 5 cells for 30, and nobody else', () => {
    const { raid, state } = raidAt(1, 5, 6);
    const full = raid.raiders[0].def.hp;
    const events = castSkill(raid, state, 'volley')!;
    expect(raid.raiders.map((r) => full - r.hp)).toEqual([30, 30, 0]);
    expect(events.map((e) => e.type)).toEqual(['raiderHit', 'raiderHit']);
  });

  it('volley fells a weak raider, and can win the raid', () => {
    const { raid, state, terrain } = raidAt(3);
    raid.raiders[0].hp = 30;
    expect(castSkill(raid, state, 'volley')).toContainEqual({
      type: 'raiderFell',
      raiderId: raid.raiders[0].id,
    });
    tickRaid(raid, state, terrain, TICK);
    expect(raid.outcome).toBe('won');
    expect(castSkill(raid, state, 'rally')).toBeNull();
  });

  it('volley is refused without a raider in range, and stays ready', () => {
    const { raid, state } = raidAt(6);
    expect(castSkill(raid, state, 'volley')).toBeNull();
    expect(skillCooldownMs(raid, 'volley')).toBe(0);
    raid.raiders[0].col++;
    expect(castSkill(raid, state, 'volley')).not.toBeNull();
  });

  it('rally gives the standing 30% back, never above full health', () => {
    const { raid, state } = raidAt(6);
    const [a, b] = raid.fighters;
    expect(castSkill(raid, state, 'rally')).toBeNull(); // nobody is hurt
    expect(skillCooldownMs(raid, 'rally')).toBe(0);
    a.hp = a.maxHp * 0.5;
    b.hp = b.maxHp - 1;
    castSkill(raid, state, 'rally');
    expect(a.hp).toBeCloseTo(a.maxHp * 0.8, 5);
    expect(b.hp).toBe(b.maxHp);
  });

  it('rally does not raise the fallen', () => {
    const { raid, state } = raidAt(6);
    raid.fighters[0].hp = 0;
    raid.fighters[1].hp = 1;
    castSkill(raid, state, 'rally');
    expect(raid.fighters[0].hp).toBe(0);
  });

  it('are ready again after their own cooldown', () => {
    const { raid, state, terrain } = raidAt(3);
    raid.raiders[0].hp = 1e6;
    raid.fighters[0].hp = 1;
    castSkill(raid, state, 'volley');
    castSkill(raid, state, 'rally');
    expect(skillCooldownMs(raid, 'volley')).toBe(volley.cooldownMs);
    run(raid, state, terrain, volley.cooldownMs - TICK);
    expect(castSkill(raid, state, 'volley')).toBeNull();
    tickRaid(raid, state, terrain, TICK);
    expect(skillCooldownMs(raid, 'volley')).toBe(0);
    expect(skillCooldownMs(raid, 'rally')).toBe(rally.cooldownMs - volley.cooldownMs);
  });
});

/** The starter team as the game places it: around a stronghold near the map center. */
function starterRaid(seed: number, withSkills = false) {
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
  const events: RaidEvent[] = [];
  for (let t = 0; raid && !raid.outcome && t < 300_000; t += TICK) {
    events.push(...tickRaid(raid, state, terrain, TICK));
    if (!withSkills) continue;
    // A player of ordinary skill: taps Volley at once, Rally when someone is half down.
    castSkill(raid, state, 'volley');
    if (raid.fighters.some((f) => f.hp > 0 && f.hp < f.maxHp / 2)) castSkill(raid, state, 'rally');
  }
  return { raid, events, heroes };
}

/** Average share of full health over the team, the fallen included. */
function healthLeft(raid: RaidState): number {
  return raid.fighters.reduce((n, f) => n + f.hp / f.maxHp, 0) / raid.fighters.length;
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

  // Nine raiders at once; the first wave of a run has five (see `waves.test.ts`).
  it('is a hard but fair fight: 20 starter teams lose at most three and do get hurt', () => {
    const raids = Array.from({ length: 20 }, (_, seed) => starterRaid(seed).raid!);
    const average = raids.reduce((n, r) => n + healthLeft(r), 0) / raids.length;
    expect(raids.filter((r) => r.outcome !== 'won').length).toBeLessThanOrEqual(3);
    expect(average).toBeLessThanOrEqual(0.8);
    expect(average).toBeGreaterThan(0.2);
  });

  it('leaves more health in every one of 20 raids when the skills are used', () => {
    for (let seed = 0; seed < 20; seed++) {
      const without = starterRaid(seed).raid!;
      const withSkills = starterRaid(seed, true).raid!;
      expect(withSkills.outcome).toBe('won');
      expect(healthLeft(withSkills)).toBeGreaterThan(healthLeft(without));
    }
  });
});

describe('a guard beside a tower', () => {
  const POST = { col: HOLD.col - 1, row: HOLD.row - 1 };
  /** A tower next to the stronghold, one raider, and a guard on the post between. */
  function towerField(tower: { build?: number } = {}) {
    const { state, terrain } = field();
    state.cells[indexOf(state, HOLD.col, HOLD.row - 1)] = { structureId: 'tower', ...tower };
    const guard = hero('a', POST.col, POST.row);
    commandGuard(state, terrain, guard, POST.col, POST.row);
    const raid = startRaid(state, terrain, [guard], 1, band(1))!;
    const [raider] = raid.raiders;
    raider.hp = 1e6;
    return { state, terrain, guard, raid, raider };
  }

  it('shoots a raider 5 cells away, but not 6', () => {
    for (const [apart, shots] of [
      [5, 1],
      [6, 0],
    ]) {
      const { state, terrain, raid, raider } = towerField();
      Object.assign(raider, { col: POST.col, row: POST.row - apart });
      const events = tickRaid(raid, state, terrain, TICK);
      expect(events.filter((e) => e.type === 'arrowShot')).toHaveLength(shots);
      expect(events.filter((e) => e.type === 'raiderHit')).toHaveLength(shots);
    }
  });

  it('does the full attack, and stays at the post', () => {
    const { state, terrain, guard, raid, raider } = towerField();
    raid.fighters[0].critPct = 0;
    Object.assign(raider, { col: POST.col, row: POST.row - 4 });
    const hit = tickRaid(raid, state, terrain, TICK).find((e) => e.type === 'raiderHit');
    expect(hit).toMatchObject({ damage: raid.fighters[0].attack });
    run(raid, state, terrain, 1500);
    expect([guard.col, guard.row]).toEqual([POST.col, POST.row]);
  });

  it('shoots the nearest', () => {
    const { state, terrain, raid, raider } = towerField();
    const near = { ...raider, id: 'near', col: POST.col, row: POST.row - 3 };
    raid.raiders.push(near);
    Object.assign(raider, { col: POST.col, row: POST.row - 5 });
    const shot = tickRaid(raid, state, terrain, TICK).find((e) => e.type === 'arrowShot');
    expect(shot).toMatchObject({ raiderId: 'near' });
  });

  it('does not shoot from a tower still being built', () => {
    const { state, terrain, raid, raider } = towerField({ build: 0.5 });
    Object.assign(raider, { col: POST.col, row: POST.row - 4 });
    expect(tickRaid(raid, state, terrain, TICK)).toEqual([]);
  });

  it('walks to a post beside a tower before shooting from it', () => {
    const { state, terrain, guard, raid, raider } = towerField();
    Object.assign(guard, { col: POST.col - 3, row: POST.row });
    guard.task = { kind: 'guard', targetCol: POST.col, targetRow: POST.row };
    Object.assign(raider, { col: POST.col, row: POST.row - 8 });
    const events = run(raid, state, terrain, 6000);
    expect([guard.col, guard.row]).toEqual([POST.col, POST.row]);
    expect(events.some((e) => e.type === 'arrowShot')).toBe(true);
  });
});

it('leaves the damage of a raid on the structure', () => {
  const { state, terrain } = lane();
  const wall = indexOf(state, 0, 5);
  state.cells[wall] = { structureId: 'wall' };
  const raid = startRaid(state, terrain, [], 1, band(1))!;
  for (let t = 0; t < 60_000 && !state.cells[wall]?.damage; t += TICK) {
    tickRaid(raid, state, terrain, TICK);
  }
  expect(state.cells[wall]).toEqual({ structureId: 'wall', damage: 6 });
});

describe('striking over a wall', () => {
  const AT = { col: HOLD.col - 1, row: HOLD.row };
  /** A hero beside the stronghold, one raider, and structures around them. */
  function wallField(raiderAt: { col: number; row: number }, walls: readonly object[] = []) {
    const { state, terrain } = field();
    for (const { col, row, ...cell } of walls as { col: number; row: number }[]) {
      state.cells[indexOf(state, col, row)] = { structureId: 'wall', ...cell };
    }
    const own = hero('a', AT.col, AT.row);
    const raid = startRaid(state, terrain, [own], 1, band(1))!;
    const [raider] = raid.raiders;
    Object.assign(raider, raiderAt, { hp: 1e6 });
    return { state, terrain, own, raid, raider };
  }
  const struck = (events: RaidEvent[]) => events.filter((e) => e.type === 'struckOver').length;

  it.each([
    ['straight', { col: AT.col, row: AT.row - 2 }, { col: AT.col, row: AT.row - 1 }],
    ['diagonal', { col: AT.col - 2, row: AT.row - 2 }, { col: AT.col - 1, row: AT.row - 1 }],
    ['sideways', { col: AT.col - 1, row: AT.row - 2 }, { col: AT.col, row: AT.row - 1 }],
  ])('hits a raider two cells away with the full attack: %s', (_, raiderAt, wall) => {
    for (const structureId of ['wall', 'gate']) {
      const { state, terrain, raid } = wallField(raiderAt, [{ ...wall, structureId }]);
      raid.fighters[0].critPct = 0;
      const events = tickRaid(raid, state, terrain, TICK);
      expect(struck(events)).toBe(1);
      const hit = events.find((e) => e.type === 'raiderHit');
      expect(hit).toMatchObject({ damage: raid.fighters[0].attack });
      expect(events.some((e) => e.type === 'heroHit')).toBe(false);
    }
  });

  it('needs a finished wall between the two, and no more than two cells', () => {
    const two = { col: AT.col, row: AT.row - 2 };
    const wall = { col: AT.col, row: AT.row - 1 };
    for (const [raiderAt, walls] of [
      [two, []],
      [two, [{ ...wall, build: 0.5 }]],
      [two, [{ ...wall, structureId: 'keep' }]],
      [two, [{ col: AT.col, row: AT.row + 1 }]],
      // Beside the open cell between them: the two stand on the same side.
      [two, [{ col: AT.col - 1, row: AT.row - 1 }]],
      [two, [{ col: AT.col + 1, row: AT.row - 1 }]],
      [{ col: AT.col - 2, row: AT.row }, [{ col: AT.col - 1, row: AT.row - 1 }]],
      [{ col: AT.col - 2, row: AT.row }, [{ col: AT.col - 1, row: AT.row + 1 }]],
      [{ col: AT.col - 2, row: AT.row - 2 }, [{ col: AT.col, row: AT.row - 1 }]],
      [{ col: AT.col, row: AT.row - 3 }, [wall]],
    ] as const) {
      const { state, terrain, raid } = wallField(raiderAt, walls);
      expect(struck(tickRaid(raid, state, terrain, TICK))).toBe(0);
    }
  });

  it('hits a raider beside the hero first', () => {
    const wall = { col: AT.col, row: AT.row - 1 };
    const { state, terrain, raid, raider } = wallField({ col: AT.col, row: AT.row - 2 }, [wall]);
    raid.raiders.push({ ...raider, id: 'near', col: AT.col - 1, row: AT.row });
    const events = tickRaid(raid, state, terrain, TICK);
    expect(struck(events)).toBe(0);
    expect(events.find((e) => e.type === 'raiderHit')).toMatchObject({ raiderId: 'near' });
  });

  it('is left to the arrows by a guard at a tower', () => {
    const wall = { col: AT.col, row: AT.row - 1 };
    const tower = { col: AT.col, row: AT.row + 1, structureId: 'tower' };
    const at = { col: AT.col, row: AT.row - 2 };
    const { state, terrain, own, raid } = wallField(at, [wall, tower]);
    commandGuard(state, terrain, own, AT.col, AT.row);
    const events = tickRaid(raid, state, terrain, TICK);
    expect(struck(events)).toBe(0);
    expect(events.filter((e) => e.type === 'arrowShot')).toHaveLength(1);
  });

  it('is chosen over a long way around an open wall', () => {
    const wall = [3, 4, 5, 6, 7, 8, 9, 10, 11].map((col) => ({ col, row: AT.row - 2 }));
    const { state, terrain, own, raid } = wallField({ col: AT.col, row: AT.row - 3 }, wall);
    const events = run(raid, state, terrain, 3000);
    expect(struck(events)).toBeGreaterThan(0);
    expect([own.col, own.row]).toEqual([AT.col, AT.row - 1]);
    expect(raid.fighters[0].hp).toBe(raid.fighters[0].maxHp);
  });

  it('brings heroes in a closed ring to the wall the raider is at, unhurt', () => {
    const ring = [-2, -1, 0, 1, 2]
      .flatMap((dr) => [-2, -1, 0, 1, 2].map((dc) => ({ dc, dr })))
      .filter(({ dc, dr }) => Math.max(Math.abs(dc), Math.abs(dr)) === 2)
      .map(({ dc, dr }) => ({ col: HOLD.col + dc, row: HOLD.row + dr }));
    // The hero waits on one side of the stronghold, the raider comes to the other.
    const { state, terrain, own, raid, raider } = wallField(
      { col: HOLD.col + 3, row: HOLD.row },
      ring
    );
    const events = run(raid, state, terrain, 5000);
    expect(struck(events)).toBeGreaterThan(1);
    expect(raid.fighters[0].hp).toBe(raid.fighters[0].maxHp);
    expect(Math.abs(own.col - raider.col)).toBe(2);
    expect(own.task.kind).toBe('idle');
  });
});

it('saves a hero sent into a group late in a fight, whose friends stand just out of range', () => {
  // Played by hand once: map 73546312, where up to 170 of 200 such fights were lost.
  const lost = Array.from({ length: 60 }, (_, seed) => {
    const state = createInitialFortress(73546312);
    const terrain = generateTerrain(state.seed, state.cols, state.rows);
    state.cells[indexOf(state, 8, 12)] = { structureId: 'stronghold' };
    const heroes = [
      makePlayerHero('a', 'a', { str: 8, agi: 6, int: 7, vit: 8 }, 8, 13),
      makePlayerHero('b', 'b', { str: 6, agi: 7, int: 7, vit: 9 }, 8, 11),
      makePlayerHero('c', 'c', { str: 5, agi: 6, int: 9, vit: 7 }, 7, 12),
    ];
    heroes[0].level = 2;
    const raid = startRaid(state, terrain, heroes, seed)!;
    while (!raid.outcome) {
      tickRaid(raid, state, terrain, TICK);
      if (raid.clockMs === 14_000) castSkill(raid, state, 'volley');
      if (raid.clockMs === 25_000) castSkill(raid, state, 'rally');
      if (raid.clockMs === 20_000) commandGuard(state, terrain, heroes[2], 6, 6);
    }
    return raid.outcome !== 'won';
  }).filter(Boolean).length;
  expect(lost).toBeLessThan(6);
}, 60_000);
