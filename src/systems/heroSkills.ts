/**
 * The skill each hero has, by the highest attribute, once per wave. Framework-free.
 *
 * The player uses them between two ticks, like the fortress skills. Whether one is
 * used up stands in the raid, which is a new one with each wave, so a run that comes
 * back after a reload has them all ready for the wave it starts again. "Within"
 * means the larger of columns and rows. Skills do not crit.
 */

import { ATTRIBUTE_ORDER } from '../data/attributes';
import { HERO_SKILL_PER_INT, HERO_SKILLS, type HeroSkillDef } from '../data/heroSkills';
import { MORALE } from '../data/morale';
import type { Hero } from './hero';
import { addMorale, isStanding } from './morale';
import {
  cheerForFallen,
  type Fighter,
  hurtRaider,
  isWithin,
  type RaidEvent,
  type Raider,
  type RaidState,
} from './raid';

export function heroSkill({ attributes }: Hero): HeroSkillDef {
  const best = ATTRIBUTE_ORDER.reduce((a, b) => (attributes[b] > attributes[a] ? b : a));
  return HERO_SKILLS[best];
}

/** Why a hero can use no skill any more, or not now; null if they can. */
export function skillLock(f: Fighter): 'Fallen' | 'Fled' | 'Fleeing' | 'Used' | null {
  if (f.hp <= 0) return 'Fallen';
  if (f.fled) return 'Fled';
  if (f.fleeing) return 'Fleeing';
  return f.skillUsed ? 'Used' : null;
}

/** The raiders a strike would hit now. */
function struck(raid: RaidState, by: Fighter, range: number, most: number): Raider[] {
  return raid.raiders
    .filter((r) => r.hp > 0 && isWithin(r, by.hero, range))
    .sort((a, b) => b.hp - a.hp)
    .slice(0, most);
}

/** The friend, or the hero, who needs mending most: by health, then by morale. */
function worstOff(raid: RaidState, by: Fighter, range: number): Fighter | null {
  const inNeed = raid.fighters.filter(
    (f) =>
      isStanding(f) && isWithin(f.hero, by.hero, range) && (f.hp < f.maxHp || f.morale < MORALE.max)
  );
  if (inNeed.length === 0) return null;
  const share = (f: Fighter) => f.hp / f.maxHp;
  return inNeed.reduce((a, b) => ((share(b) - share(a) || b.morale - a.morale) < 0 ? b : a));
}

/** How many raiders or heroes the skill of a hero would reach now. */
export function skillReach(raid: RaidState, by: Fighter): number {
  const { effect } = heroSkill(by.hero);
  switch (effect.kind) {
    case 'strike':
      return struck(raid, by, effect.range, effect.most).length;
    case 'mend':
      return worstOff(raid, by, effect.range) ? 1 : 0;
    case 'shield':
      return raid.fighters.filter((f) => isStanding(f) && isWithin(f.hero, by.hero, effect.range))
        .length;
  }
}

/**
 * Use the skill of a hero. Returns what it did, for the renderer, or null if it is
 * refused: see {@link skillLock}, or nobody in reach. A refused skill is not used up.
 */
export function useHeroSkill(raid: RaidState, heroId: string): RaidEvent[] | null {
  const by = raid.fighters.find((f) => f.hero.id === heroId);
  if (!by || raid.outcome || skillLock(by) || skillReach(raid, by) === 0) return null;
  const { effect } = heroSkill(by.hero);
  const power = 1 + HERO_SKILL_PER_INT * by.hero.attributes.int;
  const events: RaidEvent[] = [];
  if (effect.kind === 'strike') {
    for (const raider of struck(raid, by, effect.range, effect.most)) {
      hurtRaider(raider, by.attack * effect.times * power, false, events);
    }
    cheerForFallen(raid, events);
  } else if (effect.kind === 'mend') {
    mend(worstOff(raid, by, effect.range)!, effect.share * power, effect.morale, events);
  } else {
    by.shieldUntilMs = raid.clockMs + effect.ms * power;
    events.push({ type: 'shieldRaised', heroId });
  }
  by.skillUsed = true;
  return events;
}

/** As with Rally, a hero who was running away takes heart again. */
function mend(f: Fighter, share: number, morale: number, events: RaidEvent[]): void {
  if (f.morale < MORALE.max) {
    addMorale(f, morale);
    f.fleeing = false;
    events.push({ type: 'heroCheered', heroId: f.hero.id });
  }
  const amount = Math.min(f.maxHp * share, f.maxHp - f.hp);
  if (amount <= 0) return;
  f.hp += amount;
  events.push({ type: 'heroHealed', heroId: f.hero.id, amount });
}
