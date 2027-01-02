/**
 * Loot: after each beaten wave the player takes one of three cards. Framework-free.
 *
 * Cards are drawn from the seed of the run, and only cards that would do something
 * are offered. What they give belongs to the run, as `worn.ts` tells.
 */

import type { DerivedStats } from '../data/attributes';
import { RAID_RULES } from '../data/enemies';
import { getGear } from '../data/gear';
import { LOOT, type RarityId } from '../data/loot';
import type { FortressState } from './grid';
import { type Hero, heroStats } from './hero';
import { isStanding } from './morale';
import type { Ranks } from './meta';
import type { Fighter } from './raid';
import { mulberry32 } from './rng';
import { withFind, withSupper, type Worn, type WornInRun } from './worn';

export type LootCard =
  | { kind: 'gear'; gearId: string; rarity: RarityId; heroId: string }
  | { kind: 'supper' }
  | { kind: 'secondWind'; heroId: string }
  | { kind: 'resources'; amount: number };

/**
 * How much a hero is worth in a fight: blows dealt times blows taken. The ranks
 * bought with crowns are left out, as they raise everybody alike.
 */
function power(hero: Hero, worn?: Worn): number {
  const { hp, attack, critPct } = heroStats(hero, worn);
  return hp * attack * (1 + (Math.min(critPct, 100) / 100) * (RAID_RULES.critMultiplier - 1));
}

/** The standing hero who gains most from a find, or null if it is no better for anyone. */
function bestWearer(
  fighters: readonly Fighter[],
  worn: WornInRun,
  gearId: string,
  rarity: RarityId
): string | null {
  const gear = getGear(gearId)!;
  let best: { id: string; gain: number } | null = null;
  for (const f of fighters) {
    if (!isStanding(f) || f.hero.level < (gear.requiredLevel ?? 1)) continue;
    const own = worn.get(f.hero.id);
    const gain = power(f.hero, withFind(own, { gearId, rarity })) - power(f.hero, own);
    if (gain > 0 && (!best || gain > best.gain)) best = { id: f.hero.id, gain };
  }
  return best?.id ?? null;
}

/** The strongest hero who has fallen or fled, or null. */
function strongestOut(fighters: readonly Fighter[], worn: WornInRun): string | null {
  const out = fighters.filter((f) => !isStanding(f));
  if (out.length === 0) return null;
  const worth = (f: Fighter) => power(f.hero, worn.get(f.hero.id));
  return out.reduce((a, b) => (worth(b) > worth(a) ? b : a)).hero.id;
}

/** The cards after a wave. Same seed, wave and team: same cards. */
export function drawCards(
  seed: number,
  wave: number,
  fighters: readonly Fighter[],
  worn: WornInRun
): LootCard[] {
  const rnd = mulberry32((seed ^ Math.imul(wave, 0x85ebca6b)) >>> 0);
  const cards: LootCard[] = [];
  const have = (kind: LootCard['kind']) => cards.some((c) => c.kind === kind);
  // Many draws come to nothing, so there are more of them than places.
  for (let i = 0; i < 40 && cards.length < LOOT.cards; i++) {
    const [kind, which, luck] = [rnd(), rnd(), rnd()];
    if (kind < LOOT.supperShare) {
      if (!have('supper')) cards.push({ kind: 'supper' });
    } else if (kind < LOOT.supperShare + LOOT.secondWindShare) {
      const heroId = strongestOut(fighters, worn);
      if (heroId && !have('secondWind')) cards.push({ kind: 'secondWind', heroId });
    } else {
      const gearId = LOOT.gearIds[Math.floor(which * LOOT.gearIds.length)];
      const roll = luck + LOOT.luckPerWave * wave;
      const rarity = LOOT.rarities.find((r) => roll > r.above)!.id;
      const heroId = bestWearer(fighters, worn, gearId, rarity);
      if (!heroId || cards.some((c) => c.kind === 'gear' && c.gearId === gearId)) continue;
      cards.push({ kind: 'gear', gearId, rarity, heroId });
    }
  }
  while (cards.length < LOOT.cards) cards.push({ kind: 'resources', amount: LOOT.resources });
  return cards;
}

/** How a find would change a hero's stats, compared with what they wear now. */
export function findChange(
  hero: Hero,
  worn: Worn | undefined,
  gearId: string,
  rarity: RarityId,
  ranks?: Ranks
): DerivedStats {
  const was = heroStats(hero, worn, ranks);
  const change = heroStats(hero, withFind(worn, { gearId, rarity }), ranks);
  for (const stat of Object.keys(change) as Array<keyof DerivedStats>) change[stat] -= was[stat];
  return change;
}

/** Do what a card says. Changes the fighters, what is worn, or the resources. */
export function takeCard(
  card: LootCard,
  fighters: readonly Fighter[],
  worn: WornInRun,
  state: FortressState,
  ranks?: Ranks
): void {
  if (card.kind === 'resources') {
    state.resources += card.amount;
  } else if (card.kind === 'supper') {
    for (const f of fighters) {
      if (!isStanding(f)) continue;
      const fed = withSupper(worn.get(f.hero.id));
      worn.set(f.hero.id, fed);
      f.maxHp = heroStats(f.hero, fed, ranks).hp;
      f.hp = Math.min(f.maxHp, f.hp + f.maxHp * LOOT.supperHeal);
    }
  } else {
    const f = fighters.find((x) => x.hero.id === card.heroId)!;
    if (card.kind === 'secondWind') {
      Object.assign(f, { fled: false, fleeing: false, morale: LOOT.secondWind.morale });
      f.hp = f.maxHp * LOOT.secondWind.health;
      return;
    }
    const old = worn.get(f.hero.id);
    // Not `f.maxHp`: that is still the one from before a level won with this wave.
    const was = heroStats(f.hero, old, ranks).hp;
    const now = withFind(old, { gearId: card.gearId, rarity: card.rarity });
    worn.set(f.hero.id, now);
    const { hp, attack, critPct, moveSpeed } = heroStats(f.hero, now, ranks);
    // New armor helps at once, instead of showing a hero as hurt.
    f.hp = Math.min(hp, f.hp + Math.max(0, hp - was));
    Object.assign(f, { maxHp: hp, attack, critPct, moveSpeed });
  }
}
