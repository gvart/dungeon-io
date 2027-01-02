/**
 * Data-driven fortress skills: what the player can trigger during a raid.
 *
 * Pure data — no engine/Phaser code. The raid simulation applies the effects and
 * runs the cooldowns; the scene builds one button per entry. A new skill with one
 * of the effects below needs nothing but an entry here.
 */

export type FortressSkillEffect =
  /** Hits every raider within `range` cells of the stronghold. */
  | { kind: 'strike'; range: number; damage: number }
  /** Gives every standing hero back a share of full health, and morale. */
  | { kind: 'heal'; share: number; morale: number };

export interface FortressSkillDef {
  /** Stable id, also the key in {@link FORTRESS_SKILLS}. */
  id: string;
  name: string;
  /** Shown when a tap is refused because the skill would do nothing. */
  refusal: string;
  /** Shown instead when no hero is left standing, if that is the reason. */
  refusalAllDown?: string;
  cooldownMs: number;
  effect: FortressSkillEffect;
}

export const FORTRESS_SKILLS: Record<string, FortressSkillDef> = {
  volley: {
    id: 'volley',
    name: 'Volley',
    refusal: 'No raider near the stronghold',
    cooldownMs: 20_000,
    effect: { kind: 'strike', range: 5, damage: 30 },
  },
  rally: {
    id: 'rally',
    name: 'Rally',
    refusal: 'Nobody is hurt or afraid',
    refusalAllDown: 'Nobody is standing',
    cooldownMs: 30_000,
    effect: { kind: 'heal', share: 0.3, morale: 25 },
  },
};

/** All fortress skill ids, in the order of their buttons. */
export const FORTRESS_SKILL_IDS: readonly string[] = Object.keys(FORTRESS_SKILLS);
