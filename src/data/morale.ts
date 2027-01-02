/** Numbers for the morale of heroes in a run. Pure data; the rules are in `src/systems/morale.ts`. */
export const MORALE = {
  /** Where every run starts, and never above. */
  max: 100,
  /** Below this a hero is seen to waver. */
  warnBelow: 30,
  /** Loss per percent of full health a blow takes. */
  perBlowPercent: 2,
  /** Loss when a friend falls at most this many cells away. */
  friendFell: 25,
  friendRange: 5,
  /** Share of each loss that a point of INT takes off, and the most it can be. */
  reliefPerInt: 0.05,
  reliefMax: 0.7,
  /** Gain when a raider falls. */
  raiderFell: 4,
  /** Gain per second within this many cells of the stronghold. */
  atStronghold: { range: 3, perSecond: 1 },
  /** Gain between two waves. */
  betweenWaves: 40,
} as const;
