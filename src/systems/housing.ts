/**
 * Places for heroes in the fortress. Framework-free.
 *
 * The limit only counts when a visitor wants to stay: whoever lives here already
 * stays, also when a keep is lost or an older save has more heroes than places.
 */

import { HERO_PLACES } from '../data/heroPlaces';
import { getStructure, MAX_LEVEL } from '../data/structures';
import type { FortressState } from './grid';
import type { Hero } from './hero';

/** How many heroes the fortress has places for. Building sites don't count yet. */
export function heroPlaces(state: FortressState): number {
  const { base, perLevel, max } = HERO_PLACES;
  let places = base + perLevel * state.level;
  for (const cell of state.cells) {
    if (cell && cell.build === undefined) {
      places += getStructure(cell.structureId)?.heroPlaces ?? 0;
    }
  }
  return Math.min(places, max);
}

/** Whether one more hero can move in. */
export function hasHeroPlace(state: FortressState, heroes: readonly Hero[]): boolean {
  return heroes.length < heroPlaces(state);
}

/** Why nobody can move in, and what helps; only when {@link hasHeroPlace} is false. */
export function noPlaceReason(state: FortressState): string {
  if (heroPlaces(state) >= HERO_PLACES.max) return 'No room: send a hero away';
  return state.level >= MAX_LEVEL
    ? 'No room: send a hero away or build a Keep'
    : 'No room: send a hero away, raise the level or build a Keep';
}

/**
 * Send a hero away for good. Changes the roster in place. Refused for the last
 * hero, as nobody could defend the fortress then.
 */
export function sendAway(heroes: Hero[], heroId: string): boolean {
  const at = heroes.findIndex((h) => h.id === heroId);
  if (at < 0 || heroes.length <= 1) return false;
  heroes.splice(at, 1);
  return true;
}
