/**
 * Loot: after each beaten wave the player takes one of three cards. Framework-free.
 *
 * Cards are drawn from the seed of the run, and only cards that would do something
 * are offered. What they give belongs to the run (`RunState.worn`) and never to the
 * hero, so nothing of it is saved and everybody has their own gear back afterwards.
 */

import type { DerivedStats } from '../data/attributes';
import { RAID_RULES } from '../data/enemies';
import { getGear } from '../data/gear';
import { LOOT, type RarityId } from '../data/loot';
import type { FortressState } from './grid';
import { type Hero, heroStats, type Worn } from './hero';
import { isStanding } from './morale';
import type { Fighter } from './raid';
import { mulberry32 } from './rng';

export type LootCard =
  | { kind: 'gear'; gearId: string; rarity: RarityId; heroId: string }
  | { kind: 'supper' }
  | { kind: 'secondWind'; heroId: string }
  | { kind: 'resources'; amount: number };

/** What each hero wears in this run instead of their own gear, by hero id. */
export type WornInRun = Map<string, Worn>;

/** What a find gives: bonuses grow with its rarity, drawbacks do not. */
export function lootMods(gearId: string, rarity: RarityId): Partial<DerivedStats> {
  const factor = LOOT.rarities.find((r) => r.id === rarity)!.factor;
  const mods: Partial<DerivedStats> = {};
  for (const [stat, value] of Object.entries(getGear(gearId)?.mods ?? {})) {
    mods[stat as keyof DerivedStats] = value > 0 ? value * factor : value;
  }
  return mods;
}

/** How much a hero is worth in a fight: blows dealt times blows taken. */
function power(hero: Hero, worn?: Worn): number {
  const { hp, attack, critPct } = heroStats(hero, worn);
  return hp * attack * (1 + (Math.min(critPct, 100) / 100) * (RAID_RULES.critMultiplier - 1));
}

/** A hero's gear with a find in the place of what it replaces. */
function withFind(worn: Worn | undefined, gearId: string, rarity: RarityId): Worn {
  const { name, slot } = getGear(gearId)!;
  return { ...worn, [slot]: { name: `${name}, ${rarity}`, mods: lootMods(gearId, rarity) } };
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
    const gain = power(f.hero, withFind(own, gearId, rarity)) - power(f.hero, own);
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
      const hungry = fighters.some((f) => isStanding(f) && f.hp < f.maxHp);
      if (hungry && !have('supper')) cards.push({ kind: 'supper' });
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
  rarity: RarityId
): DerivedStats {
  const was = heroStats(hero, worn);
  const change = heroStats(hero, withFind(worn, gearId, rarity));
  for (const stat of Object.keys(change) as Array<keyof DerivedStats>) change[stat] -= was[stat];
  return change;
}

/** Do what a card says. Changes the fighters, what is worn, or the resources. */
export function takeCard(
  card: LootCard,
  fighters: readonly Fighter[],
  worn: WornInRun,
  state: FortressState
): void {
  if (card.kind === 'resources') {
    state.resources += card.amount;
  } else if (card.kind === 'supper') {
    for (const f of fighters) {
      if (isStanding(f)) f.hp = Math.min(f.maxHp, f.hp + f.maxHp * LOOT.supperHeal);
    }
  } else {
    const f = fighters.find((x) => x.hero.id === card.heroId)!;
    if (card.kind === 'secondWind') {
      Object.assign(f, { fled: false, fleeing: false, morale: LOOT.secondWind.morale });
      f.hp = f.maxHp * LOOT.secondWind.health;
      return;
    }
    const now = withFind(worn.get(f.hero.id), card.gearId, card.rarity);
    worn.set(f.hero.id, now);
    const { hp, attack, critPct, moveSpeed } = heroStats(f.hero, now);
    // New armor helps at once, instead of showing a hero as hurt.
    f.hp = Math.min(hp, f.hp + Math.max(0, hp - f.maxHp));
    Object.assign(f, { maxHp: hp, attack, critPct, moveSpeed });
  }
}
