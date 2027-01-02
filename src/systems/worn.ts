/**
 * What the loot of a run gives a hero. Framework-free.
 *
 * It belongs to the run (`RunState.worn`) and never to the hero, so everybody has
 * their own gear back afterwards. Only ids and counts are kept, as they are saved.
 */

import type { DerivedStats } from '../data/attributes';
import { type GearSlot, getGear } from '../data/gear';
import { LOOT, type RarityId } from '../data/loot';

/** A piece of gear from a card. */
export interface Find {
  gearId: string;
  rarity: RarityId;
}

/** What one hero has from the cards of this run. */
export interface Worn {
  /** Finds in place of their own gear, by slot. */
  gear: Partial<Record<GearSlot, Find>>;
  /** Suppers eaten: each one raises full health. */
  suppers: number;
}

/** What each hero has from cards, by hero id. */
export type WornInRun = Map<string, Worn>;

/** What a find gives: bonuses grow with its rarity, drawbacks do not. */
export function findMods({ gearId, rarity }: Find): Partial<DerivedStats> {
  const { factor } = LOOT.rarities.find((r) => r.id === rarity)!;
  const mods: Partial<DerivedStats> = {};
  for (const [stat, value] of Object.entries(getGear(gearId)?.mods ?? {})) {
    mods[stat as keyof DerivedStats] = value > 0 ? value * factor : value;
  }
  return mods;
}

export function findName({ gearId, rarity }: Find): string {
  return `${getGear(gearId)!.name}, ${rarity}`;
}

/** A hero's loot with a find in the place of what it replaces. */
export function withFind(worn: Worn | undefined, find: Find): Worn {
  const { slot } = getGear(find.gearId)!;
  return { suppers: worn?.suppers ?? 0, gear: { ...worn?.gear, [slot]: find } };
}

/** A hero's loot after one more supper. */
export function withSupper(worn: Worn | undefined): Worn {
  return { gear: worn?.gear ?? {}, suppers: (worn?.suppers ?? 0) + 1 };
}

/** Full health as a multiple of the usual one. */
export function supperFactor(worn: Worn | undefined): number {
  return 1 + (worn?.suppers ?? 0) * LOOT.supperHealth;
}

/** Read one hero's loot from a save, or null if it is not sound. */
export function readWorn(data: unknown): Worn | null {
  if (typeof data !== 'object' || data === null) return null;
  const { gear, suppers } = data as Record<string, unknown>;
  if (!Number.isInteger(suppers) || (suppers as number) < 0) return null;
  if (typeof gear !== 'object' || gear === null) return null;
  for (const [slot, find] of Object.entries(gear)) {
    if (typeof find !== 'object' || find === null) return null;
    const { gearId, rarity } = find as Record<string, unknown>;
    if (typeof gearId !== 'string' || getGear(gearId)?.slot !== slot) return null;
    if (!LOOT.rarities.some((r) => r.id === rarity)) return null;
  }
  return data as Worn;
}
