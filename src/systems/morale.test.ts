import { describe, expect, it } from 'vitest';
import type { RaidGroup } from '../data/enemies';
import { MORALE } from '../data/morale';
import { createInitialFortress, type FortressState, indexOf } from './grid';
import { type Hero, makePlayerHero } from './hero';
import { castSkill, type RaidEvent, type RaidState, startRaid, tickRaid } from './raid';
import { commandGuard } from './task';
import type { TerrainType } from './terrain';
import { callNextWave, type RunState, startRun, tickRun } from './waves';

const TICK = 100;
const HOLD = { col: 8, row: 12 };
const ONE: RaidGroup[] = [{ atMs: 0, enemyId: 'raider', count: 1 }];

function hero(id: string, col: number, row: number, int = 0): Hero {
  return makePlayerHero(id, id, { str: 8, agi: 8, int, vit: 8 }, col, row);
}

/** Flat grass, a stronghold in the middle, one raider that lasts, and these heroes. */
function fight(heroes: Hero[], groups = ONE) {
  const state = createInitialFortress(1);
  state.cells[indexOf(state, HOLD.col, HOLD.row)] = { structureId: 'stronghold' };
  const terrain = new Array<TerrainType>(state.cells.length).fill('grass');
  const raid = startRaid(state, terrain, heroes, 1, groups)!;
  raid.raiders[0].hp = 1e6;
  return { state, terrain, raid };
}

function run(
  { raid, state, terrain }: { raid: RaidState; state: FortressState; terrain: TerrainType[] },
  ms: number
): RaidEvent[] {
  const events: RaidEvent[] = [];
  for (let t = 0; t < ms && !raid.outcome; t += TICK) {
    events.push(...tickRaid(raid, state, terrain, TICK));
  }
  return events;
}

const types = (events: RaidEvent[]) => events.map((e) => e.type);

describe('morale', () => {
  it('falls with each blow by twice its share of health, less 5% for each INT', () => {
    for (const [int, kept] of [
      [0, 1],
      [6, 0.7],
      [40, 0.3], // never more than 70% less
    ]) {
      const own = hero('a', 2, 2, int);
      const game = fight([own]);
      Object.assign(game.raid.raiders[0], { col: 2, row: 3 });
      const [f] = game.raid.fighters;
      tickRaid(game.raid, game.state, game.terrain, TICK);
      const lost = ((2 * game.raid.raiders[0].def.attack * 100) / f.maxHp) * kept;
      expect(f.morale).toBeCloseTo(MORALE.max - lost, 5);
    }
  });

  it('falls when a friend falls within 5 cells', () => {
    const [near, far] = [hero('near', 2, 8), hero('far', 2, 9)];
    for (const h of [near, far]) h.task = { kind: 'guard', targetCol: h.col, targetRow: h.row };
    const game = fight([hero('a', 2, 3), near, far]);
    Object.assign(game.raid.raiders[0], { col: 2, row: 2 });
    game.raid.fighters[0].hp = 1;
    expect(types(tickRaid(game.raid, game.state, game.terrain, TICK))).toContain('heroFell');
    expect(game.raid.fighters[1].morale).toBe(MORALE.max - MORALE.friendFell);
    expect(game.raid.fighters[2].morale).toBe(MORALE.max);
  });

  it('rises when a raider falls, by a skill too, and near the stronghold', () => {
    const game = fight([hero('a', HOLD.col, HOLD.row - 1)]);
    const { raid, state, terrain } = game;
    const [f] = raid.fighters;
    f.morale = 50;
    Object.assign(raid.raiders[0], { col: HOLD.col - 4, row: HOLD.row, hp: 1 });
    raid.raiders.push({ ...raid.raiders[0], id: 'other', col: 0, row: 0, hp: 1e6 });
    castSkill(raid, state, 'volley');
    expect(f.morale).toBe(54);
    f.morale = 50;
    for (let t = 0; t < 1000; t += TICK) {
      Object.assign(raid.raiders[1], { col: 0, row: 0, step: null });
      tickRaid(raid, state, terrain, TICK);
    }
    expect(f.morale).toBeCloseTo(51, 5);
    f.morale = MORALE.max;
    tickRaid(raid, state, terrain, TICK);
    expect(f.morale).toBe(MORALE.max);
  });
});

describe('a hero without morale', () => {
  const broken = (col = 5, row = 6) => {
    const own = hero('a', col, row);
    const game = fight([own]);
    Object.assign(game.raid.raiders[0], { col: col + 1, row });
    game.raid.fighters[0].morale = 0;
    return { ...game, own, fighter: game.raid.fighters[0] };
  };

  it('runs for the edge unhurt, does not fight, and is out there', () => {
    const game = broken();
    game.raid.fighters[0].cooldownMs = 1e6;
    game.raid.raiders[0].cooldownMs = 2 * TICK; // would hit as soon as they run
    const events = run(game, 12_000);
    expect(types(events).filter((t) => t !== 'structureHit')).toEqual(['heroFleeing', 'heroFled']);
    expect(game.own.col).toBe(0);
    expect(game.fighter).toMatchObject({ fled: true, hp: game.fighter.maxHp });
  });

  it('turns around when Rally comes before the edge, and a guard goes back to the post', () => {
    const game = broken();
    commandGuard(game.state, game.terrain, game.own, 5, 6);
    game.raid.raiders[0].cooldownMs = 1e6;
    game.fighter.cooldownMs = 1e6;
    run(game, 1500);
    expect(game.fighter.fleeing).toBe(true);
    expect([game.own.col, game.own.row]).not.toEqual([5, 6]);
    Object.assign(game.raid.raiders[0], { col: 15, row: 23, step: null });
    expect(types(castSkill(game.raid, game.state, 'rally')!)).toEqual(['heroCheered']);
    expect(game.fighter).toMatchObject({ fleeing: false, morale: 25 });
    run(game, 4000);
    expect([game.own.col, game.own.row]).toEqual([5, 6]);
  });

  it('fights on when there is no way out', () => {
    const game = broken(HOLD.col - 1, HOLD.row);
    for (let r = -2; r <= 2; r++) {
      for (let c = -2; c <= 2; c++) {
        if (Math.max(Math.abs(c), Math.abs(r)) < 2) continue;
        const cell = indexOf(game.state, HOLD.col + c, HOLD.row + r);
        game.state.cells[cell] = { structureId: 'wall' };
      }
    }
    Object.assign(game.raid.raiders[0], { col: HOLD.col, row: HOLD.row + 1 });
    const events = types(run(game, 500));
    expect(events).toContain('raiderHit');
    expect(events).not.toContain('heroFleeing');
  });

  it('does not hold the stronghold, neither running nor gone', () => {
    const game = broken(HOLD.col - 1, HOLD.row);
    Object.assign(game.raid.raiders[0], { col: HOLD.col + 1, row: HOLD.row });
    run(game, 300);
    expect(game.fighter).toMatchObject({ fleeing: true, fled: false });
    expect(game.raid.occupiedMs).toBeGreaterThan(0);
    run(game, 60_000);
    expect(game.fighter.fled).toBe(true);
    expect(game.raid.outcome).toBe('lost');
  });
});

describe('morale from wave to wave', () => {
  it('gives 40 back to who is there, stops who runs, and keeps who fled out', () => {
    const heroes = [hero('a', 7, 12), hero('b', 9, 12), hero('c', 8, 11)];
    const { state, terrain } = fight(heroes);
    const game: RunState = startRun(state, terrain, heroes, 1)!;
    const [a, b, c] = game.raid.fighters;
    Object.assign(a, { morale: 20, fleeing: true });
    b.morale = 80;
    c.fled = true;
    game.raid.groups = [];
    for (const r of game.raid.raiders) r.hp = 0;
    tickRun(game, state, terrain, TICK);
    expect(a).toMatchObject({ morale: 60, fleeing: false });
    expect(b.morale).toBe(MORALE.max);
    game.cards = null; // no card taken
    callNextWave(game, state, terrain);
    expect(game.raid.fighters.map((f) => [f.morale, f.fled])).toEqual([
      [60, false],
      [100, false],
      [c.morale, true],
    ]);
  });
});
