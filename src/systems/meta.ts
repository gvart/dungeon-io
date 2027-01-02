/**
 * What lasts from run to run: crowns, and the ranks bought with them. Framework-free.
 *
 * In a save of its own: small, versioned, and apart from the fortress and the
 * heroes, so that a broken one costs nothing else.
 */

import { META, UPGRADE_IDS, type UpgradeId } from '../data/meta';

export const META_KEY = 'fortgion.meta.v1';
const META_VERSION = 1;

export type Ranks = Readonly<Record<UpgradeId, number>>;

export interface Meta {
  crowns: number;
  ranks: Ranks;
}

export const NO_RANKS: Ranks = { hardy: 0, sharp: 0 };

/** A finished stat as a multiple of the one without this upgrade. */
export function rankFactor(rank: number): number {
  return 1 + META.perRank * rank;
}

/** Crowns for the rank after this one, or null at the top. */
export function nextPrice(rank: number): number | null {
  return rank < META.maxRank ? META.priceStep * (rank + 1) : null;
}

/** Read ranks from a save, or null if they are not sound. */
export function readRanks(data: unknown): Ranks | null {
  if (typeof data !== 'object' || data === null) return null;
  const ranks = data as Record<string, unknown>;
  const sound = UPGRADE_IDS.every((id) => {
    const rank = ranks[id];
    return Number.isInteger(rank) && (rank as number) >= 0 && (rank as number) <= META.maxRank;
  });
  return sound ? (ranks as Ranks) : null;
}

/** Crowns and ranks as they were kept; none if there is no save that can be read. */
export function loadMeta(): Meta {
  const none: Meta = { crowns: 0, ranks: NO_RANKS };
  try {
    const data: unknown = JSON.parse(localStorage.getItem(META_KEY) ?? 'null');
    if (typeof data !== 'object' || data === null) return none;
    const { v, crowns, ranks: saved } = data as Record<string, unknown>;
    const ranks = readRanks(saved);
    if (v !== META_VERSION || !ranks) return none;
    if (!Number.isSafeInteger(crowns) || (crowns as number) < 0) return none;
    return { crowns: crowns as number, ranks };
  } catch {
    return none;
  }
}

function saveMeta({ crowns, ranks }: Meta): boolean {
  try {
    localStorage.setItem(META_KEY, JSON.stringify({ v: META_VERSION, crowns, ranks }));
    return true;
  } catch {
    return false; // storage full or blocked
  }
}

/** Pay for a run that has just ended; returns the crowns earned. */
export function payForRun(wavesBeaten: number): number {
  const earned = META.crownsPerWave * wavesBeaten;
  const meta = loadMeta();
  if (earned > 0) saveMeta({ ...meta, crowns: meta.crowns + earned });
  return earned;
}

/** Buy the next rank; returns whether it was paid for and kept. */
export function buyRank(id: UpgradeId): boolean {
  const { crowns, ranks } = loadMeta();
  const price = nextPrice(ranks[id]);
  if (price === null || price > crowns) return false;
  return saveMeta({ crowns: crowns - price, ranks: { ...ranks, [id]: ranks[id] + 1 } });
}
