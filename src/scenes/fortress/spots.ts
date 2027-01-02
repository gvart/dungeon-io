import type { Hero } from '../../systems/hero';
import { isStanding } from '../../systems/morale';
import type { Fighter, RaidState } from '../../systems/raid';
import type { Spot } from './MapStage';

/** The part a hero plays in a raid, if any. */
export function fighterOf(raid: RaidState | null, hero: Hero): Fighter | undefined {
  return raid?.fighters.find((f) => f.hero === hero);
}

/** Whether a hero has fallen or fled in this run, and is out until its end. */
export function isOut(raid: RaidState | null, hero: Hero): boolean {
  const fighter = fighterOf(raid, hero);
  return !!fighter && !isStanding(fighter);
}

/** Where a hero is: on the way to a raider, along the path of an order, or in a cell. */
export function spotOf(raid: RaidState | null, hero: Hero): Spot {
  const { path, stepFrac } = hero.task;
  const walking = path && path.length > 1 && stepFrac;
  const step = fighterOf(raid, hero)?.step ?? (walking ? { to: path[1], frac: stepFrac } : null);
  return { col: hero.col, row: hero.row, step };
}
