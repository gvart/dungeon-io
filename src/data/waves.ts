/**
 * Numbers for the waves of a run. Pure data; the rules are in
 * `src/systems/waves.ts`, the enemies themselves in `src/data/enemies.ts`.
 */

/** A range a seeded roll picks from. */
export interface Share {
  min: number;
  max: number;
}

export const WAVES = {
  /** Strength of wave 1, and the factor from each wave to the next. */
  baseStrength: 5,
  growth: 1.2,
  /** What one enemy takes from a wave's strength. */
  cost: { raider: 1, runner: 0.6, brute: 2.5 },
  /** From `from` on, brutes get this share of the strength, at least `least` in that first wave. */
  brutes: { from: 5, share: { min: 0.2, max: 0.4 } as Share, least: 1 },
  /** Runners get this share of what the brutes leave; raiders get the rest. */
  runners: { from: 3, share: { min: 0.2, max: 0.5 } as Share, least: 2 },
  /**
   * No more than `max` enemies come in a wave, rounding aside. What a larger wave
   * would have had beyond that goes into their health: (total / max) ^ `exponent`.
   */
  crowd: { max: 30, exponent: 1.25 },
  /** Each kind enters in groups of these sizes (ninths), this long after one another. */
  groupNinths: [2, 3, 4],
  groupGapMs: 10_000,
  /** Time between two waves. */
  breakMs: 20_000,
  /** Resources for starting the next wave before the break is over. */
  earlyBonus: 10,
  /** Share of full health the standing get back between two waves. */
  breakHeal: 0.4,
} as const;
