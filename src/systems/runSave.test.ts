import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RAID_RULES } from '../data/enemies';
import { WAVES } from '../data/waves';
import { advanceBuild, createInitialFortress, type FortressState, placeStructure } from './grid';
import { createStarterRoster, type Hero } from './hero';
import { deserializeHeroes, serializeHeroes } from './heroSave';
import { isStanding } from './morale';
import { NO_RANKS } from './meta';
import { isWalkable } from './pathfind';
import { castSkill } from './raid';
import { createRecruitState } from './recruit';
import { clearRun, loadRun, RUN_SAVE_KEY, type SavedRun, saveRun } from './runSave';
import { deserialize, serialize } from './save';
import { commandGuard, rehydratePath, tickWorld } from './task';
import { generateTerrain, type TerrainType } from './terrain';
import {
  callNextWave,
  chooseCard,
  earlyBonus,
  isBreak,
  resumeRun,
  runFelled,
  type RunState,
  startRun,
  tickRun,
} from './waves';

const TICK = 100;

interface Game {
  state: FortressState;
  terrain: TerrainType[];
  heroes: Hero[];
  run: RunState;
}

/** A starter team with a guard at his post, and a few walls that can break. */
function newGame(seed: number, ranks = NO_RANKS): Game {
  const state = createInitialFortress(seed);
  const terrain = generateTerrain(seed, state.cols, state.rows);
  const off = (c: number) =>
    Math.abs((c % state.cols) - state.cols / 2) +
    Math.abs(Math.floor(c / state.cols) - state.rows / 2);
  const near = state.cells
    .map((_, cell) => cell)
    .filter((c) => isWalkable(state, terrain, c % state.cols, Math.floor(c / state.cols)))
    .sort((a, b) => off(a) - off(b) || a - b);
  const at = (c: number) => ({ col: c % state.cols, row: Math.floor(c / state.cols) });
  const heroes = createStarterRoster(seed);
  heroes.forEach((h, i) => Object.assign(h, at(near[i])));
  state.cells[near[3]] = { structureId: 'stronghold' };
  for (const c of [near[12], near[15], near[18]]) state.cells[c] = { structureId: 'wall' };
  const post = at(near[6]);
  commandGuard(state, terrain, heroes[0], post.col, post.row);
  return { state, terrain, heroes, run: startRun(state, terrain, heroes, seed, ranks)! };
}

/** Take one of the cards, if there are any: another one in each wave. */
function choose({ state, run }: Game): void {
  if (run.cards) chooseCard(run, state, (run.seed + run.wave) % run.cards.length);
}

/** One step as the scene plays it: the run, and in a break the world as well. */
function step(game: Game): void {
  const { state, terrain, heroes, run } = game;
  choose(game);
  const inBreak = isBreak(run);
  tickRun(run, state, terrain, TICK);
  if (inBreak && isBreak(run)) {
    const standing = heroes.filter((_, i) => isStanding(run.raid.fighters[i]));
    tickWorld({ state, terrain, heroes: standing, nodes: [], dtMs: TICK });
  } else if (!inBreak && !run.over) {
    castSkill(run.raid, state, 'volley');
  }
}

function playTo(game: Game, done: (run: RunState) => boolean): void {
  for (let t = 0; t < 3_600_000 && !game.run.over && !done(game.run); t += TICK) step(game);
}

/** What a page load makes of the three saves. */
function reload({ state, heroes }: Game): Game {
  const back = <T>(data: T): unknown => JSON.parse(JSON.stringify(data));
  const fortress = deserialize(back(serialize(state)))!;
  const world = { heroes, recruit: createRecruitState(1), nodes: [] };
  const roster = deserializeHeroes(back(serializeHeroes(world)))!.heroes;
  const terrain = generateTerrain(fortress.seed, fortress.cols, fortress.rows);
  for (const hero of roster) rehydratePath(fortress, terrain, hero);
  const run = resumeRun(loadRun()!, fortress, terrain, roster)!;
  return { state: fortress, terrain, heroes: roster, run };
}

const ending = ({ run, state, heroes }: Game) => ({
  score: [run.beaten, run.clockMs, runFelled(run)],
  fortress: serialize(state),
  heroes: heroes.map(({ id, col, row, exp, level }) => ({ id, col, row, exp, level })),
});

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('a run taken up again after a reload', () => {
  it('ends exactly like one never interrupted, reloaded in every break', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const ranks = { hardy: seed % 4, sharp: seed % 3 };
      const whole = newGame(seed, ranks);
      playTo(whole, () => false);

      let game = newGame(seed, ranks);
      let reloads = 0;
      while (!game.run.over) {
        playTo(game, isBreak);
        if (game.run.over) break;
        saveRun(game.run);
        const { cards } = game.run;
        game = reload(game);
        expect(game.run.cards).toEqual(cards); // the same three again
        choose(game);
        saveRun(game.run);
        game = reload(game);
        expect(game.run.cards).toBeNull();
        reloads++;
        const { wave } = game.run;
        playTo(game, (run) => run.wave > wave);
      }
      expect(reloads).toBeGreaterThan(0);
      expect(ending(game)).toEqual(ending(whole));
    }
  }, 60_000);

  it('keeps the upgrades it began with, and has none if its save tells of none', () => {
    const game = newGame(1, { hardy: 2, sharp: 1 });
    playTo(game, isBreak);
    saveRun(game.run);
    expect(reload(game).run.ranks).toEqual({ hardy: 2, sharp: 1 });

    const saved = JSON.parse(localStorage.getItem(RUN_SAVE_KEY)!);
    const keep = (data: object) => localStorage.setItem(RUN_SAVE_KEY, JSON.stringify(data));
    keep({ ...saved, ranks: undefined });
    expect(reload(game).run.ranks).toEqual(NO_RANKS);
    keep({ ...saved, ranks: { hardy: 99, sharp: 0 } });
    expect(loadRun()).toBeNull();
  });

  it('starts the next wave from what was built and ordered late in the break', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const game = newGame(seed);
      playTo(game, isBreak);
      if (game.run.over) continue;
      choose(game);
      saveRun(game.run); // once, as the clock of the break begins
      const { state, terrain, heroes, run } = game;
      playTo(game, () => run.breakLeftMs <= 12_000);

      const free = state.cells
        .map((_, cell) => ({ col: cell % state.cols, row: Math.floor(cell / state.cols) }))
        .filter(({ col, row }) => heroes.every((h) => h.col !== col || h.row !== row));
      const site = free.find(({ col, row }) => placeStructure(state, terrain, col, row, 'wall'))!;
      advanceBuild(state, site.col, site.row, 1);
      const walker = heroes.find((_, i) => isStanding(run.raid.fighters[i]))!;
      const from = { col: walker.col, row: walker.row };
      const goal = free.find(
        ({ col, row }) =>
          Math.abs(col - from.col) + Math.abs(row - from.row) === 2 &&
          commandGuard(state, terrain, walker, col, row)
      )!;
      playTo(game, () => walker.col === goal.col && walker.row === goal.row);
      expect(isBreak(run)).toBe(true);
      expect(walker).toMatchObject(goal);

      const again = reload(game);
      for (const g of [game, again]) {
        const paid = earlyBonus(g.run);
        expect(callNextWave(g.run, g.state, g.terrain)).toBe(true);
        g.state.resources -= paid;
        playTo(g, isBreak);
      }
      const end = ({ run, ...rest }: Game) => ({
        ...ending({ run, ...rest }),
        score: [run.wave, run.beaten, runFelled(run)],
        fighters: run.raid.fighters.map(({ hp, morale, fled }) => ({ hp, morale, fled })),
      });
      expect(end(again)).toEqual(end(game));
    }
  }, 60_000);

  it('goes back from the middle of a wave to the break before it, and gains nothing', () => {
    const game = newGame(1);
    playTo(game, isBreak);
    choose(game);
    const [hurt] = game.run.raid.fighters;
    hurt.hp = hurt.maxHp * 0.5;
    hurt.morale = 60;
    saveRun(game.run);
    const { beaten, clockMs } = game.run;
    const felled = runFelled(game.run);
    const { resources } = game.state;
    playTo(game, (run) => run.wave === 2);
    for (let i = 0; i < 50; i++) step(game);
    expect(isBreak(game.run)).toBe(false);

    const again = reload(game);
    expect(isBreak(again.run)).toBe(true);
    expect(again.run).toMatchObject({ wave: 1, beaten, clockMs, breakLeftMs: WAVES.breakMs });
    expect(runFelled(again.run)).toBe(felled);
    expect(again.run.raid.fighters[0]).toMatchObject({ hp: hurt.maxHp * 0.5, morale: 60 });
    expect(again.state.resources).toBe(resources);

    // The same wave comes, and is paid once.
    const groups = game.run.raid.raiders.length + game.run.raid.groups.length;
    playTo(again, (run) => run.wave === 2);
    for (let i = 0; i < 50; i++) step(again);
    expect(again.run.raid.raiders.length + again.run.raid.groups.length).toBe(groups);
    playTo(again, isBreak);
    if (again.run.beaten > beaten) {
      expect(again.state.resources).toBe(resources + RAID_RULES.rewardResources);
    }
  });

  it('brings a large wave back just as tough', () => {
    const game = newGame(1);
    playTo(game, isBreak);
    choose(game);
    game.run.wave = 14;
    saveRun(game.run);
    const again = reload(game);
    for (const g of [game, again]) expect(callNextWave(g.run, g.state, g.terrain)).toBe(true);
    const wave = ({ run: { raid } }: Game) => ({
      groups: raid.groups,
      raiders: raid.raiders.map(({ id, def, hp, maxHp }) => ({ id, kind: def.id, hp, maxHp })),
    });
    expect(again.run.wave).toBe(15);
    expect(wave(again)).toEqual(wave(game));
    expect(again.run.raid.raiders[0].maxHp).toBeGreaterThan(again.run.raid.raiders[0].def.hp);
  });

  it('pays no early bonus in the break that came back, but in the next one again', () => {
    const game = newGame(1);
    playTo(game, isBreak);
    saveRun(game.run);
    const again = reload(game);
    const { state, terrain, run } = again;
    choose(again);
    const before = state.resources;
    expect(callNextWave(run, state, terrain)).toBe(true);
    expect(state.resources).toBe(before);
    playTo(again, isBreak);
    choose(again);
    const then = state.resources;
    expect(callNextWave(run, state, terrain)).toBe(true);
    expect(state.resources).toBe(then + WAVES.earlyBonus);
  });

  it('leaves out who has fallen or fled, and fills nobody up', () => {
    const game = newGame(1);
    playTo(game, isBreak);
    const [a, b, c] = game.run.raid.fighters;
    a.hp = 0;
    Object.assign(b, { fled: true, morale: 0 });
    c.hp = 9999;
    saveRun(game.run);
    const again = reload(game).run.raid.fighters;
    expect(again.map(isStanding)).toEqual([false, false, true]);
    expect(again[2].hp).toBe(again[2].maxHp);
  });
});

describe('a run save that does not fit', () => {
  const saved = (): SavedRun => {
    const game = newGame(1);
    playTo(game, isBreak);
    saveRun(game.run);
    return loadRun()!;
  };

  it('is none when it is missing, broken or of another version', () => {
    expect(loadRun()).toBeNull();
    const good = { v: 1, ...saved() };
    expect(loadRun()).not.toBeNull();
    const bad = [
      '{',
      '7',
      'null',
      JSON.stringify({ ...good, v: 2 }),
      ...[
        { gear: {}, suppers: -1 },
        { gear: null, suppers: 0 },
        { gear: { weapon: { gearId: 'no-such', rarity: 'rare' } }, suppers: 0 },
        { gear: { armor: { gearId: 'war-axe', rarity: 'rare' } }, suppers: 0 },
        { gear: { weapon: { gearId: 'war-axe', rarity: 'best' } }, suppers: 0 },
      ].map((worn) =>
        JSON.stringify({ ...good, fighters: good.fighters.map((f) => ({ ...f, worn })) })
      ),
      JSON.stringify({ ...good, wave: 0 }),
      JSON.stringify({ ...good, wave: 1.5 }),
      JSON.stringify({ ...good, clockMs: null }),
      JSON.stringify({ ...good, fighters: {} }),
      JSON.stringify({ ...good, fighters: [{ ...good.fighters[0], hp: '9' }] }),
      JSON.stringify({ ...good, fighters: [null] }),
    ];
    for (const text of bad) {
      localStorage.setItem(RUN_SAVE_KEY, text);
      expect(loadRun(), text).toBeNull();
    }
  });

  it('is none when heroes are missing or new, or the stronghold is gone', () => {
    const run = saved();
    const { state, terrain, heroes } = newGame(1);
    expect(resumeRun(run, state, terrain, heroes)).not.toBeNull();
    expect(resumeRun(run, state, terrain, heroes.slice(1))).toBeNull();
    const stranger = { ...heroes[0], id: 'stranger' };
    expect(resumeRun(run, state, terrain, [stranger, ...heroes.slice(1)])).toBeNull();
    expect(resumeRun(run, state, terrain, [...heroes, stranger])).toBeNull();
    state.cells[state.cells.findIndex((c) => c?.structureId === 'stronghold')] = null;
    expect(resumeRun(run, state, terrain, heroes)).toBeNull();
  });

  it('is written only in a break, and can be cleared', () => {
    const game = newGame(1);
    saveRun(game.run);
    expect(loadRun()).toBeNull();
    saved();
    clearRun();
    expect(loadRun()).toBeNull();
  });
});
