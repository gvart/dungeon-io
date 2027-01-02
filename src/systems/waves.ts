/**
 * A run: wave after wave of raiders until the fortress falls. Framework-free.
 *
 * Each wave is a raid of its own (`raid.ts`), put together here from the run's
 * seed. What lasts from wave to wave is the health of the heroes: the standing
 * get some of it back, and whoever has fallen or fled stays out until it is over.
 * Each break is saved (`runSave.ts`), so that a run can go on after a reload.
 */

import type { RaidGroup } from '../data/enemies';
import { STRONGHOLD_ID } from '../data/structures';
import { WAVES } from '../data/waves';
import { MORALE } from '../data/morale';
import type { FortressState } from './grid';
import type { Hero } from './hero';
import { addMorale, isStanding } from './morale';
import { type RaidEvent, type RaidState, settleHeroes, startRaid, tickRaid } from './raid';
import { mulberry32 } from './rng';
import type { SavedRun } from './runSave';
import { startCell } from './startCell';
import type { TerrainType } from './terrain';

export interface RunState {
  seed: number;
  /** Number of the wave under way, or of the last one during a break. */
  wave: number;
  /** The fight of that wave; kept through the break, for who is still standing. */
  raid: RaidState;
  /** Time until the next wave comes; 0 while fighting. */
  breakLeftMs: number;
  /** Waves beaten. One that withdrew does not count. */
  beaten: number;
  /** Raiders felled in the waves before this one. */
  felledBefore: number;
  /** Time played, breaks included. */
  clockMs: number;
  /** In a break that came back after a reload, which earns no early bonus. */
  resumed: boolean;
  over: boolean;
}

/** A seed for one wave that differs from the run's other waves. */
function waveSeed(seed: number, wave: number): number {
  return (seed ^ Math.imul(wave, 0x9e3779b1)) >>> 0;
}

/** How strong a wave is, in the costs of `WAVES.cost`. */
export function waveStrength(wave: number): number {
  return WAVES.baseStrength * WAVES.growth ** (wave - 1);
}

/** How many of each kind come in a wave. */
export function waveCounts(seed: number, wave: number): Record<string, number> {
  const rnd = mulberry32(waveSeed(seed, wave));
  let left = waveStrength(wave);
  const take = (rule: typeof WAVES.brutes | typeof WAVES.runners, cost: number): number => {
    if (wave < rule.from) return 0;
    const share = rule.share.min + rnd() * (rule.share.max - rule.share.min);
    const least = wave === rule.from ? rule.least : 0;
    const count = Math.max(least, Math.round((left * share) / cost));
    left -= count * cost;
    return count;
  };
  const brute = take(WAVES.brutes, WAVES.cost.brute);
  const runner = take(WAVES.runners, WAVES.cost.runner);
  return { raider: Math.max(1, Math.round(left / WAVES.cost.raider)), runner, brute };
}

/** The groups a wave enters in, soonest first. Same seed, same wave. */
export function waveGroups(seed: number, wave: number): RaidGroup[] {
  const groups: RaidGroup[] = [];
  const ninths = WAVES.groupNinths;
  for (const [enemyId, count] of Object.entries(waveCounts(seed, wave))) {
    let sum = 0;
    let entered = 0;
    ninths.forEach((n, i) => {
      sum += n;
      const until = Math.round((count * sum) / 9);
      if (until > entered) {
        groups.push({ atMs: i * WAVES.groupGapMs, enemyId, count: until - entered });
      }
      entered = until;
    });
  }
  return groups.sort((a, b) => a.atMs - b.atMs);
}

/** Start a run with its first wave, or return null if no raid is possible. */
export function startRun(
  state: FortressState,
  terrain: readonly TerrainType[],
  heroes: readonly Hero[],
  seed: number
): RunState | null {
  const raid = startRaid(state, terrain, heroes, waveSeed(seed, 1), waveGroups(seed, 1));
  return (
    raid && {
      seed,
      wave: 1,
      raid,
      breakLeftMs: 0,
      beaten: 0,
      felledBefore: 0,
      clockMs: 0,
      resumed: false,
      over: false,
    }
  );
}

/**
 * Take up a saved run again, at the beginning of its break, or return null if it
 * does not fit the fortress and the heroes any more.
 */
export function resumeRun(
  saved: SavedRun,
  state: FortressState,
  terrain: readonly TerrainType[],
  heroes: readonly Hero[]
): RunState | null {
  const fighters = new Map(saved.fighters.map((f) => [f.id, f]));
  if (fighters.size !== heroes.length || !heroes.every((h) => fighters.has(h.id))) return null;
  const raid = startRaid(state, terrain, heroes, waveSeed(saved.seed, saved.wave), []);
  if (!raid) return null;
  raid.outcome = 'withdrawn'; // a wave without raiders, and over
  for (const f of raid.fighters) {
    const { hp, morale, fled } = fighters.get(f.hero.id)!;
    f.hp = Math.min(hp, f.maxHp);
    f.morale = Math.min(morale, MORALE.max);
    f.fled = fled;
  }
  return {
    seed: saved.seed,
    wave: saved.wave,
    raid,
    breakLeftMs: WAVES.breakMs,
    beaten: saved.beaten,
    felledBefore: saved.felled,
    clockMs: saved.clockMs,
    resumed: true,
    over: false,
  };
}

/** Whether the run is between two waves. */
export function isBreak(run: RunState): boolean {
  return !run.over && run.raid.outcome !== null;
}

/** Raiders felled in the whole run. */
export function runFelled(run: RunState): number {
  return run.felledBefore + felledIn(run.raid);
}

function felledIn(raid: RaidState): number {
  return raid.raiders.filter((r) => r.hp <= 0).length;
}

/**
 * Advance a run by a fixed `dtMs`: the fight, or the break after it. The world
 * itself (building, walking) is the caller's to tick during a break.
 */
export function tickRun(
  run: RunState,
  state: FortressState,
  terrain: readonly TerrainType[],
  dtMs: number
): RaidEvent[] {
  if (run.over) return [];
  run.clockMs += dtMs;
  if (isBreak(run)) {
    run.breakLeftMs = Math.max(0, run.breakLeftMs - dtMs);
    if (run.breakLeftMs === 0) enterNextWave(run, state, terrain);
    return [];
  }
  const events = tickRaid(run.raid, state, terrain, dtMs);
  const { outcome, fighters } = run.raid;
  if (outcome === 'lost') {
    endRun(run, state, terrain);
  } else if (outcome) {
    if (outcome === 'won') run.beaten++;
    run.breakLeftMs = WAVES.breakMs;
    for (const f of fighters) {
      if (!isStanding(f)) continue;
      f.fleeing = false;
      addMorale(f, MORALE.betweenWaves);
      const amount = Math.min(f.maxHp * WAVES.breakHeal, f.maxHp - f.hp);
      if (amount <= 0) continue;
      f.hp += amount;
      events.push({ type: 'heroHealed', heroId: f.hero.id, amount });
    }
  }
  return events;
}

/** What calling the next wave early earns in this break. */
export function earlyBonus(run: RunState): number {
  return run.resumed ? 0 : WAVES.earlyBonus;
}

/** Call the next wave before the break is over, for a small bonus. */
export function callNextWave(
  run: RunState,
  state: FortressState,
  terrain: readonly TerrainType[]
): boolean {
  if (!isBreak(run)) return false;
  const bonus = earlyBonus(run);
  enterNextWave(run, state, terrain);
  if (run.over) return false;
  state.resources += bonus;
  return true;
}

/** End a run by choice. What was earned stays; the wave under way does not count. */
export function giveUpRun(
  run: RunState,
  state: FortressState,
  terrain: readonly TerrainType[]
): void {
  if (run.over) return;
  if (!run.raid.outcome) settleHeroes(run.raid, state, terrain);
  endRun(run, state, terrain);
}

/**
 * The run is over, and whoever fled is back: on the way to their orders from the
 * edge of the map, or beside the stronghold if they have none.
 */
function endRun(run: RunState, state: FortressState, terrain: readonly TerrainType[]): void {
  run.over = true;
  const { fighters } = run.raid;
  const fled = fighters.filter((f) => f.fled).map((f) => f.hero);
  bringHome(
    state,
    terrain,
    fled,
    fighters.map((f) => f.hero)
  );
}

/**
 * Bring home whoever still stands where they fled to, while no run is under way: a
 * save of an older build, or a page reloaded in the first wave, has nobody to do it.
 * They are known by standing at the edge of the map without orders.
 */
export function bringStragglersHome(
  state: FortressState,
  terrain: readonly TerrainType[],
  heroes: readonly Hero[]
): void {
  const atEdge = heroes.filter(
    ({ col, row }) => col === 0 || row === 0 || col === state.cols - 1 || row === state.rows - 1
  );
  bringHome(state, terrain, atEdge, heroes);
}

/** Put those of `who` without orders on free cells beside the stronghold. */
function bringHome(
  state: FortressState,
  terrain: readonly TerrainType[],
  who: readonly Hero[],
  heroes: readonly Hero[]
): void {
  const hold = state.cells.findIndex((c) => c?.structureId === STRONGHOLD_ID);
  const home =
    hold < 0 ? undefined : { col: hold % state.cols, row: Math.floor(hold / state.cols) };
  for (const hero of who) {
    if (hero.task.kind !== 'idle') continue;
    const others = heroes.filter((h) => h !== hero);
    Object.assign(hero, startCell(state, terrain, others, home));
  }
}

function enterNextWave(run: RunState, state: FortressState, terrain: readonly TerrainType[]): void {
  const last = run.raid;
  const wave = run.wave + 1;
  const heroes = last.fighters.map((f) => f.hero);
  const raid = startRaid(
    state,
    terrain,
    heroes,
    waveSeed(run.seed, wave),
    waveGroups(run.seed, wave)
  );
  run.breakLeftMs = 0;
  if (!raid) {
    endRun(run, state, terrain); // no stronghold left to defend
    return;
  }
  // Same order as before, as both come from the same list of heroes.
  raid.fighters.forEach((f, i) => {
    const { hp, morale, fled } = last.fighters[i];
    f.hp = Math.min(hp, f.maxHp);
    Object.assign(f, { morale, fled });
  });
  run.felledBefore += felledIn(last);
  run.wave = wave;
  run.resumed = false;
  run.raid = raid;
}
