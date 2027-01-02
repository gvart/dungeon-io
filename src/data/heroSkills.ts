import type { AttributeKey } from './attributes';

/** What each hero can do once in every wave. Pure data; the rules are in `src/systems/heroSkills.ts`. */

export type HeroSkillEffect =
  /** Hits raiders within `range` cells, the healthiest first, for `times` the attack. */
  | { kind: 'strike'; range: number; times: number; most: number }
  /** Gives the friend worst off within `range` cells a share of full health, and morale. */
  | { kind: 'mend'; range: number; share: number; morale: number }
  /** Friends within `range` cells of the hero take only `damage` times each blow. */
  | { kind: 'shield'; range: number; ms: number; damage: number };

export interface HeroSkillDef {
  name: string;
  effect: HeroSkillEffect;
}

/** By the highest attribute of a hero; the first one counts when two are equal. */
export const HERO_SKILLS = {
  str: { name: 'Cleave', effect: { kind: 'strike', range: 1, times: 2, most: Infinity } },
  agi: { name: 'Flurry', effect: { kind: 'strike', range: 3, times: 2.5, most: 3 } },
  int: { name: 'Mend', effect: { kind: 'mend', range: 5, share: 0.4, morale: 20 } },
  vit: { name: 'Shield', effect: { kind: 'shield', range: 2, ms: 6000, damage: 0.5 } },
} satisfies Record<AttributeKey, HeroSkillDef>;

/** What each point of INT adds to a skill, as a share: damage, healing, or time. */
export const HERO_SKILL_PER_INT = 0.05;
