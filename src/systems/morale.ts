/**
 * Morale: how long a hero dares to stay in a fight. Framework-free.
 *
 * It lives only as long as a run. Blows and falling friends take it, less so with
 * INT; falling raiders, the stronghold close by, a break and Rally give it back.
 * Without any left a hero runs for the edge of the map (`raid.ts`), takes no part
 * in the fight meanwhile, and is out of the run on getting there.
 */

import { MORALE } from '../data/morale';
import type { Hero } from './hero';

export interface Morale {
  hp: number;
  /** In `[0, MORALE.max]`. */
  morale: number;
  /** Running for the edge of the map. */
  fleeing: boolean;
  /** Gone over the edge, and out until the run is over. */
  fled: boolean;
}

/** Whether a hero is still in the run: neither fallen nor gone. */
export function isStanding(f: Morale): boolean {
  return f.hp > 0 && !f.fled;
}

/** Whether a hero takes part in the fight, and holds the stronghold. */
export function inFight(f: Morale): boolean {
  return isStanding(f) && !f.fleeing;
}

/** Whether a hero is about to lose heart, or has. */
export function isWavering(f: Morale): boolean {
  return isStanding(f) && f.morale < MORALE.warnBelow;
}

export function addMorale(f: Morale, amount: number): void {
  f.morale = Math.min(MORALE.max, Math.max(0, f.morale + amount));
}

function lose(f: Morale & { hero: Hero }, amount: number): void {
  const relief = Math.min(MORALE.reliefMax, f.hero.attributes.int * MORALE.reliefPerInt);
  addMorale(f, -amount * (1 - relief));
}

/** A blow that took `damage` of a hero's health. */
export function shakenByBlow(f: Morale & { hero: Hero; maxHp: number }, damage: number): void {
  lose(f, (MORALE.perBlowPercent * damage * 100) / f.maxHp);
}

/** A friend fell close by. */
export function shakenByFall(f: Morale & { hero: Hero }): void {
  lose(f, MORALE.friendFell);
}
