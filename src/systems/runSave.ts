/**
 * The run under way, in a save of its own: small, versioned, and apart from the
 * fortress and the heroes, so that a broken one costs nothing but the run.
 *
 * It is written as a break begins and again when a card is taken, before the clock
 * of the break runs, and holds what the next wave starts from. Nothing in it
 * changes until the next break, so a page reloaded in the middle of a
 * wave goes back to the break before it, and no time or reward counts twice.
 */

import { type Ranks, readRanks } from './meta';
import { isBreak, runFelled, type RunState } from './waves';
import { readWorn, type Worn } from './worn';

export const RUN_SAVE_KEY = 'fortgion.run.v1';
const RUN_SAVE_VERSION = 1;

/** How a hero came out of the last wave. */
export interface SavedFighter {
  id: string;
  hp: number;
  morale: number;
  fled: boolean;
  /** What the hero has from cards; absent for who has nothing. */
  worn?: Worn;
}

export interface SavedRun {
  seed: number;
  /** The wave before the break. */
  wave: number;
  beaten: number;
  felled: number;
  clockMs: number;
  /** Whether a card was still to be taken. */
  choosing?: boolean;
  /** The upgrades the run began with; absent for none. */
  ranks?: Ranks;
  fighters: SavedFighter[];
}

function isCount(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

function isSavedFighter(v: unknown): v is SavedFighter {
  if (typeof v !== 'object' || v === null) return false;
  const { id, hp, morale, fled, worn } = v as Record<string, unknown>;
  if (worn !== undefined && !readWorn(worn)) return false;
  return typeof id === 'string' && isCount(hp) && isCount(morale) && typeof fled === 'boolean';
}

/** Keep a run that has just come to a break. */
export function saveRun(run: RunState): void {
  if (!isBreak(run)) return;
  const saved: SavedRun = {
    seed: run.seed,
    wave: run.wave,
    beaten: run.beaten,
    felled: runFelled(run),
    clockMs: run.clockMs,
    choosing: run.cards !== null,
    ranks: run.ranks,
    fighters: run.raid.fighters.map(({ hero, hp, morale, fled }) => ({
      id: hero.id,
      hp: Math.max(0, hp),
      morale,
      fled,
      worn: run.worn.get(hero.id),
    })),
  };
  try {
    localStorage.setItem(RUN_SAVE_KEY, JSON.stringify({ v: RUN_SAVE_VERSION, ...saved }));
  } catch {
    // Storage full or blocked: an older break must not come back in place of this one.
    clearRun();
  }
}

/** The run that was under way, or null if there is none that can be read. */
export function loadRun(): SavedRun | null {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(RUN_SAVE_KEY) ?? 'null');
    if (typeof data !== 'object' || data === null) return null;
    const { v, seed, wave, beaten, felled, clockMs, choosing, ranks, fighters } = data as Record<
      string,
      unknown
    >;
    if (v !== RUN_SAVE_VERSION) return null;
    if (![seed, wave, beaten, felled, clockMs].every(isCount)) return null;
    if (!Number.isInteger(wave) || (wave as number) < 1) return null;
    if (ranks !== undefined && !readRanks(ranks)) return null;
    if (!Array.isArray(fighters) || !fighters.every(isSavedFighter)) return null;
    return {
      seed,
      wave,
      beaten,
      felled,
      clockMs,
      choosing: choosing === true,
      ranks,
      fighters,
    } as SavedRun;
  } catch {
    return null;
  }
}

export function clearRun(): void {
  try {
    localStorage.removeItem(RUN_SAVE_KEY);
  } catch {
    // Storage blocked: then nothing was kept either.
  }
}
