/**
 * Data-driven raid numbers: the enemy catalog and the rules of a raid.
 *
 * Pure data — no engine/Phaser code. The simulation in `src/systems/raid.ts`
 * reads everything it needs from here. What a structure withstands is the `hp`
 * of its def in `src/data/structures.ts`.
 */

export interface EnemyDef {
  /** Stable id, also the key in {@link ENEMIES}. */
  id: string;
  name: string;
  hp: number;
  /** Damage per blow. */
  attack: number;
  /** How many times the damage a blow does to a structure; 1 if not given. */
  structureFactor?: number;
  /** Time between blows, in ms. */
  attackIntervalMs: number;
  /** Movement speed in grid cells per second. */
  moveSpeed: number;
  /** Fill color for the drawn fallback. */
  fillColor: number;
}

export const ENEMIES: Record<string, EnemyDef> = {
  raider: {
    id: 'raider',
    name: 'Raider',
    hp: 60,
    attack: 6,
    attackIntervalMs: 1000,
    moveSpeed: 1,
    fillColor: 0xc0563f,
  },
  runner: {
    id: 'runner',
    name: 'Runner',
    hp: 25,
    attack: 4,
    attackIntervalMs: 1000,
    moveSpeed: 1.8,
    fillColor: 0xd9a13b,
  },
  brute: {
    id: 'brute',
    name: 'Brute',
    hp: 140,
    attack: 14,
    structureFactor: 2,
    attackIntervalMs: 1000,
    moveSpeed: 0.6,
    fillColor: 0x7d4bb0,
  },
};

/** Enemies that enter the map together. */
export interface RaidGroup {
  /** Raid-clock time at which they appear. */
  atMs: number;
  enemyId: string;
  count: number;
  /** How many times their usual health they have; 1 if not given. */
  toughness?: number;
}

export const FIRST_RAID: readonly RaidGroup[] = [
  { atMs: 0, enemyId: 'raider', count: 2 },
  { atMs: 10_000, enemyId: 'raider', count: 3 },
  { atMs: 20_000, enemyId: 'raider', count: 4 },
];

export const RAID_RULES = {
  /** Time between two blows of a hero, in ms. */
  heroAttackIntervalMs: 1000,
  /** Damage multiplier of a critical hit. */
  critMultiplier: 2,
  /** How far from the post (cells) a guard goes to fight. */
  guardRange: 4,
  /** Heroes without a post go for raiders this close (cells) to the stronghold... */
  defendRange: 5,
  /** ...or this close to them, when it is at the side of another hero... */
  helpRange: 6,
  /** ...and wait for them no farther from it than this. */
  gatherRange: 2,
  /** Raiders need a start at least this many steps from the stronghold. */
  minApproach: 8,
  /** How long raiders must hold the undefended stronghold to take it. */
  occupationMs: 30_000,
  /** After this long the remaining raiders give up. */
  withdrawMs: 180_000,
  /** Reward for a beaten raid. */
  rewardResources: 40,
  /** Experience for each hero still standing when a raid is beaten. */
  rewardExp: 10,
} as const;
