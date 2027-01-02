import type { Hero } from '../systems/hero';

/** Gear that can be seen on a hero, by the ids of `src/data/gear.ts`. Trinkets are too small. */
export const WEAPONS = ['iron-sword', 'war-axe'] as const;
export const ARMOURS = ['leather-armor', 'plate-armor'] as const;
export type Weapon = (typeof WEAPONS)[number];
export type Armour = (typeof ARMOURS)[number];

export interface SeenGear {
  weapon?: Weapon;
  armour?: Armour;
}

/** What is to be seen of a hero's gear; what has no model yet is left out. */
export function gearSeen({ weapon, armor }: Hero['equipment']): SeenGear {
  return {
    weapon: WEAPONS.find((id) => id === weapon),
    armour: ARMOURS.find((id) => id === armor),
  };
}
