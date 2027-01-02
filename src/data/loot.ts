/** Numbers for the cards after a beaten wave. Pure data; the rules are in `src/systems/loot.ts`. */

export type RarityId = 'common' | 'rare' | 'epic';

export const LOOT = {
  /** How many cards there are to choose from. */
  cards: 3,
  /** How often each kind is drawn; the rest is gear. */
  supperShare: 0.2,
  secondWindShare: 0.2,
  gearIds: ['iron-sword', 'war-axe', 'leather-armor', 'plate-armor'],
  /** A roll in `[0, 1)` plus this much per wave is compared with `above`. */
  luckPerWave: 0.03,
  /** Best first. `factor` multiplies what the gear gives, not what it costs. */
  rarities: [
    { id: 'epic', above: 1.05, factor: 2.4 },
    { id: 'rare', above: 0.75, factor: 1.6 },
    { id: 'common', above: -1, factor: 1 },
  ] as ReadonlyArray<{ id: RarityId; above: number; factor: number }>,
  /** Share of full health a supper gives to everybody standing. */
  supperHeal: 0.4,
  /** What each supper adds to full health for the rest of the run, as a share. */
  supperHealth: 0.1,
  /** Share of full health, and morale, of a hero who comes back. */
  secondWind: { health: 0.5, morale: 60 },
  /** Resources on a card that fills a gap. */
  resources: 30,
} as const;
