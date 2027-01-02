/**
 * A run: wave after wave of raiders until the fortress falls. Framework-free.
 *
 * Each wave is a raid of its own (`raid.ts`), put together here from the run's
 * seed. What lasts from wave to wave is the health of the heroes: the standing
 * get some of it back, and whoever has fallen or fled stays out until it is over.
 * Each break is saved (`runSave.ts`), so that a run can go on after a reload.
 */

import type { RaidGroup } from '../data/enemies';
import { WAVES } from '../data/waves';
import { MORALE } from '../data/morale';
import type { FortressState } from './grid';
import type { Hero } from './hero';
import { drawCards, type LootCard, takeCard } from './loot';
import { NO_RANKS, type Ranks } from './meta';
import { addMorale, isStanding } from './morale';
import { type RaidEvent, type RaidState, settleHeroes, startRaid, tickRaid } from './raid';
import { mulberry32 } from './rng';
import type { SavedRun } from './runSave';
import type { TerrainType } from './terrain';
import type { WornInRun } from './worn';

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
  /** Cards to choose from after a beaten wave; the break waits for it. */
  cards: LootCard[] | null;
  /** What the heroes have from cards, for this run only. */
  worn: WornInRun;
  /** The upgrades it began with; those bought later count from the next run on. */
  ranks: Ranks;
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

/** How many of each kind the strength of a wave buys, before the limit on a crowd. */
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

/** What a wave has beyond the largest crowd, as a factor; 1 if it stays within it. */
function crowding(counts: Record<string, number>): number {
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  return Math.max(1, total / WAVES.crowd.max);
}

/** How many times their usual health the raiders of a wave have. */
export function waveToughness(seed: number, wave: number): number {
  return crowding(waveCounts(seed, wave)) ** WAVES.crowd.exponent;
}

/** The groups a wave enters in, soonest first. Same seed, same wave. */
export function waveGroups(seed: number, wave: number): RaidGroup[] {
  const groups: RaidGroup[] = [];
  const counts = waveCounts(seed, wave);
  const excess = crowding(counts);
  const tough = excess > 1 ? { toughness: waveToughness(seed, wave) } : {};
  const ninths = WAVES.groupNinths;
  for (const [enemyId, wanted] of Object.entries(counts)) {
    const count = wanted && Math.max(1, Math.round(wanted / excess));
    let sum = 0;
    let entered = 0;
    ninths.forEach((n, i) => {
      sum += n;
      const until = Math.round((count * sum) / 9);
      if (until > entered) {
        groups.push({ atMs: i * WAVES.groupGapMs, enemyId, count: until - entered, ...tough });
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
  seed: number,
  ranks: Ranks = NO_RANKS
): RunState | null {
  const worn: WornInRun = new Map();
  const groups = waveGroups(seed, 1);
  const raid = startRaid(state, terrain, heroes, waveSeed(seed, 1), groups, worn, ranks);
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
      cards: null,
      worn,
      ranks,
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
  const worn: WornInRun = new Map(
    saved.fighters.flatMap(({ id, worn: own }) => (own ? [[id, own] as const] : []))
  );
  const ranks = saved.ranks ?? NO_RANKS;
  const seed = waveSeed(saved.seed, saved.wave);
  const raid = startRaid(state, terrain, heroes, seed, [], worn, ranks);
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
    // Drawn again from the same seed and team, they are the same cards.
    cards: saved.choosing ? drawCards(saved.seed, saved.wave, raid.fighters, worn) : null,
    worn,
    ranks,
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
  if (run.over || run.cards) return [];
  run.clockMs += dtMs;
  if (isBreak(run)) {
    run.breakLeftMs = Math.max(0, run.breakLeftMs - dtMs);
    if (run.breakLeftMs === 0) enterNextWave(run, state, terrain);
    return [];
  }
  const events = tickRaid(run.raid, state, terrain, dtMs);
  const { outcome, fighters } = run.raid;
  if (outcome === 'lost') {
    run.over = true;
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
    if (outcome === 'won') run.cards = drawCards(run.seed, run.wave, fighters, run.worn);
  }
  return events;
}

/** What calling the next wave early earns in this break. */
export function earlyBonus(run: RunState): number {
  return run.resumed ? 0 : WAVES.earlyBonus;
}

/** Take one of the cards, which starts the clock of the break. */
export function chooseCard(run: RunState, state: FortressState, index: number): boolean {
  const card = run.cards?.[index];
  if (!card || run.over) return false;
  takeCard(card, run.raid.fighters, run.worn, state, run.ranks);
  run.cards = null;
  return true;
}

/** Call the next wave before the break is over, for a small bonus. */
export function callNextWave(
  run: RunState,
  state: FortressState,
  terrain: readonly TerrainType[]
): boolean {
  if (!isBreak(run) || run.cards) return false;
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
  run.over = true;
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
    waveGroups(run.seed, wave),
    run.worn,
    run.ranks
  );
  run.breakLeftMs = 0;
  if (!raid) {
    run.over = true; // no stronghold left to defend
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
