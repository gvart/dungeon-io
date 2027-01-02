/** Numbers for what lasts from run to run. Pure data; the rules are in `src/systems/meta.ts`. */

export type UpgradeId = 'hardy' | 'sharp';

export interface UpgradeDef {
  name: string;
  /** What it raises, in words for the player. */
  what: string;
}

export const UPGRADES: Record<UpgradeId, UpgradeDef> = {
  hardy: { name: 'Hardy', what: 'health' },
  sharp: { name: 'Sharp blades', what: 'attack' },
};

export const UPGRADE_IDS = Object.keys(UPGRADES) as UpgradeId[];

export const META = {
  /** Crowns for each wave beaten, paid when the run ends. */
  crownsPerWave: 1,
  maxRank: 5,
  /** What each rank adds, as a share of the finished stat. */
  perRank: 0.08,
  /** The next rank costs this many times its number. */
  priceStep: 3,
} as const;
