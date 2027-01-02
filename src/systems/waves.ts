/**
 * A run: wave after wave of raiders until the fortress falls. Framework-free.
 *
 * Each wave is a raid of its own (`raid.ts`), put together here from the run's
 * seed. What lasts from wave to wave is the health of the heroes: the standing
 * get some of it back, and whoever has fallen or fled stays out until it is over.
 * Nothing about a run is saved except the best one (`bestRun.ts`).
 */

import type { RaidGroup } from '../data/enemies';
import { WAVES } from '../data/waves';
import { MORALE } from '../data/morale';
import type { FortressState } from './grid';
import type { Hero } from './hero';
import { drawCards, type LootCard, takeCard, type WornInRun } from './loot';
import { addMorale, isStanding } from './morale';
import { type RaidEvent, type RaidState, settleHeroes, startRaid, tickRaid } from './raid';
import { mulberry32 } from './rng';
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
  /** Cards to choose from after a beaten wave; the break waits for it. */
  cards: LootCard[] | null;
  /** What heroes wear from cards, for this run only. */
  worn: WornInRun;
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
      cards: null,
      worn: new Map(),
      over: false,
    }
  );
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

/** Take one of the cards, which starts the clock of the break. */
export function chooseCard(run: RunState, state: FortressState, index: number): boolean {
  const card = run.cards?.[index];
  if (!card || run.over) return false;
  takeCard(card, run.raid.fighters, run.worn, state);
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
  enterNextWave(run, state, terrain);
  if (run.over) return false;
  state.resources += WAVES.earlyBonus;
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
    run.worn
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
  run.raid = raid;
}
