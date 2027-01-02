/**
 * Raid combat simulation: a band of enemies against the garrison.
 *
 * Pure and framework-free (no Phaser). The scene drives `tickRaid` on the fixed
 * world timestep and renders the result; all randomness comes from the raid's
 * seed, so a raid replays identically.
 *
 * The raid plays on the live fortress and the live heroes: a broken structure is
 * removed from the grid and stays broken, a damaged one stays damaged, and heroes
 * really walk around. The hit points of heroes and raiders exist only here, so
 * nothing about a raid needs to be saved — dropping the `RaidState` ends the raid,
 * and fallen heroes are simply up again.
 *
 * - Raiders take the shortest way to the stronghold as if there were no
 *   structures, and break whatever structure stands in that way. A hero beside
 *   them is hit first.
 * - Whoever has reached the stronghold hunts from then on: on to the nearest hero
 *   still standing, in the same manner but never through the stronghold. With no
 *   hero in reach they go back and hold the stronghold.
 * - Heroes drop their work and gather at the stronghold. They go for the nearest
 *   raider who has come close to it, is breaking a structure, or is beside a friend
 *   not far from them. Guards only go for raiders near their post, until a raider
 *   is at the stronghold. A hero told to move walks there first, and waits there
 *   instead of at the stronghold.
 * - A guard whose post is beside a finished tower goes there and stays, and shoots
 *   the nearest raider in range.
 * - Heroes strike over a finished wall or gate at a raider on its other side, and
 *   go to such a place when it is nearer than the raider's side.
 * - A hero who has lost all morale (`morale.ts`) runs for the edge of the map and is
 *   out of the run there. Raiders leave them alone. With no way to the edge they
 *   fight on.
 * - The player's fortress skills (`castSkill`) and the skills of the heroes
 *   (`heroSkills.ts`) act between two ticks.
 */

import { ENEMIES, type EnemyDef, FIRST_RAID, RAID_RULES, type RaidGroup } from '../data/enemies';
import { FORTRESS_SKILLS, type FortressSkillDef } from '../data/fortressSkills';
import { HERO_SKILLS } from '../data/heroSkills';
import { MORALE } from '../data/morale';
import { getStructure, STRONGHOLD_ID } from '../data/structures';
import { damageStructure, type FortressState, getCell, inBounds, indexOf } from './grid';
import { grantExp, type Hero, heroStats, idleTask } from './hero';
import { addMorale, inFight, isStanding, type Morale, shakenByBlow, shakenByFall } from './morale';
import { NO_RANKS, type Ranks } from './meta';
import { findPath, isOpenGround, isWalkable } from './pathfind';
import { mulberry32 } from './rng';
import { rehydratePath, tickWorld } from './task';
import type { TerrainType } from './terrain';
import type { Worn } from './worn';

/** A step from the current cell to the next one. */
interface Step {
  /** Flat index of the cell being walked to. */
  to: number;
  /** Progress toward it, `[0, 1)`. */
  frac: number;
}

export interface Raider {
  id: string;
  def: EnemyDef;
  hp: number;
  /** Full health, which in a tough wave is more than that of the def. */
  maxHp: number;
  col: number;
  row: number;
  step: Step | null;
  cooldownMs: number;
  /** Whether a structure in the way is being broken. */
  breaking: boolean;
  /** Whether the stronghold has been reached, and heroes are the target now. */
  hunting: boolean;
}

/** What a raid tracks for a hero; position and orders stay on the hero itself. */
export interface Fighter extends Morale {
  hero: Hero;
  maxHp: number;
  attack: number;
  critPct: number;
  moveSpeed: number;
  /** The step under way while the hero closes in on a raider. */
  step: Step | null;
  cooldownMs: number;
  /** Whether the player sent the hero somewhere, which keeps them from gathering. */
  placed: boolean;
  /** Whether the skill of the hero was used in this wave. */
  skillUsed: boolean;
  /** Raid-clock time until which the hero shields everybody close by. */
  shieldUntilMs: number;
}

/** `withdrawn`: the raiders gave up; the fortress holds, but there is no reward. */
export type RaidOutcome = 'won' | 'lost' | 'withdrawn';

export interface RaidState {
  /** Groups still to appear, soonest first. */
  groups: RaidGroup[];
  /** Cells where raiders appear, in the order they are filled. */
  starts: number[];
  /** Every raider that has appeared, the fallen included. */
  raiders: Raider[];
  fighters: Fighter[];
  clockMs: number;
  /** How long raiders have held the undefended stronghold. */
  occupiedMs: number;
  outcome: RaidOutcome | null;
  /** Cells to walk from each cell to the stronghold, structures ignored. */
  distance: number[];
  /** Raid-clock time at which a used fortress skill is ready again, by skill id. */
  skillReadyAtMs: Map<string, number>;
  rnd: () => number;
}

export type RaidEvent =
  | { type: 'heroHit'; heroId: string; damage: number }
  | { type: 'heroFell'; heroId: string }
  | { type: 'heroFleeing'; heroId: string }
  | { type: 'heroFled'; heroId: string }
  /** Took heart again from Rally. */
  | { type: 'heroCheered'; heroId: string }
  | { type: 'heroHealed'; heroId: string; amount: number }
  | { type: 'shieldRaised'; heroId: string }
  | { type: 'arrowShot'; heroId: string; raiderId: string }
  | { type: 'struckOver'; heroId: string; raiderId: string }
  | { type: 'raiderHit'; raiderId: string; damage: number; crit: boolean }
  | { type: 'raiderFell'; raiderId: string }
  | { type: 'structureHit'; cell: number; damage: number }
  | { type: 'structureBroken'; cell: number };

const NEIGHBORS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

/** Cells one step away, in bounds, in a fixed order. */
function neighborCells(state: FortressState, cell: number): number[] {
  const col = cell % state.cols;
  const row = Math.floor(cell / state.cols);
  const cells: number[] = [];
  for (const [dc, dr] of NEIGHBORS) {
    if (inBounds(state, col + dc, row + dr)) cells.push(indexOf(state, col + dc, row + dr));
  }
  return cells;
}

/** Asks of a cell whether raiders can walk there, whatever structure stands on it. */
function isGround(
  state: FortressState,
  terrain: readonly TerrainType[]
): (cell: number) => boolean {
  return (cell) => isOpenGround(state, terrain, cell % state.cols, Math.floor(cell / state.cols));
}

/** Flat index of the finished stronghold, or -1. */
function strongholdCell(state: FortressState): number {
  return state.cells.findIndex((c) => c?.structureId === STRONGHOLD_ID && c.build === undefined);
}

/**
 * Steps to the nearest cell of `from`, per cell, over cells that are `open`;
 * Infinity where there is no way.
 */
function distancesFrom(
  state: FortressState,
  from: readonly number[],
  open: (cell: number) => boolean
): number[] {
  const distance = new Array<number>(state.cells.length).fill(Infinity);
  for (const cell of from) distance[cell] = 0;
  const queue = [...new Set(from)];
  for (let i = 0; i < queue.length; i++) {
    for (const next of neighborCells(state, queue[i])) {
      if (distance[next] !== Infinity || !open(next)) continue;
      distance[next] = distance[queue[i]] + 1;
      queue.push(next);
    }
  }
  return distance;
}

/**
 * Cells where raiders appear, the first one first: the farthest reachable cell,
 * then the ones nearest to it. Empty if none is far enough from the stronghold.
 */
function startCells(
  state: FortressState,
  terrain: readonly TerrainType[],
  distance: readonly number[]
): number[] {
  const cells: number[] = [];
  distance.forEach((d, cell) => {
    const free = isWalkable(state, terrain, cell % state.cols, Math.floor(cell / state.cols));
    if (d > 0 && d < Infinity && free && !state.cells[cell]) cells.push(cell);
  });
  if (cells.length === 0) return [];
  const entry = cells.reduce((far, c) => (distance[c] > distance[far] ? c : far));
  if (distance[entry] < RAID_RULES.minApproach) return [];
  const fromEntry = distancesFrom(state, [entry], isGround(state, terrain));
  return cells.sort((a, b) => fromEntry[a] - fromEntry[b] || a - b);
}

/** Whether there is a finished stronghold, and a way for raiders to get to it. */
export function canStartRaid(state: FortressState, terrain: readonly TerrainType[]): boolean {
  const hold = strongholdCell(state);
  if (hold < 0) return false;
  const distance = distancesFrom(state, [hold], isGround(state, terrain));
  return startCells(state, terrain, distance).length > 0;
}

/** The cell a raider steps to next on the way `distance` leads, if there is any. */
function nextOnWay(
  state: FortressState,
  distance: readonly number[],
  cell: number
): number | undefined {
  return neighborCells(state, cell).find((c) => distance[c] === distance[cell] - 1);
}

/**
 * The cells raiders will walk, from where the first one enters to the last one
 * before the stronghold. Empty if {@link canStartRaid} is false.
 */
export function raidRoute(state: FortressState, terrain: readonly TerrainType[]): number[] {
  const hold = strongholdCell(state);
  if (hold < 0) return [];
  const distance = distancesFrom(state, [hold], isGround(state, terrain));
  const route: number[] = [];
  let cell: number | undefined = startCells(state, terrain, distance)[0];
  while (cell !== undefined && cell !== hold) {
    route.push(cell);
    cell = nextOnWay(state, distance, cell);
  }
  return route;
}

/** Start a raid, or return null if {@link canStartRaid} is false. */
export function startRaid(
  state: FortressState,
  terrain: readonly TerrainType[],
  heroes: readonly Hero[],
  seed: number,
  groups: readonly RaidGroup[] = FIRST_RAID,
  worn: ReadonlyMap<string, Worn> = new Map(),
  ranks: Ranks = NO_RANKS
): RaidState | null {
  const hold = strongholdCell(state);
  if (hold < 0) return null;
  const distance = distancesFrom(state, [hold], isGround(state, terrain));
  const starts = startCells(state, terrain, distance);
  if (starts.length === 0) return null;

  const fighters = heroes.map((hero): Fighter => {
    const { hp, attack, critPct, moveSpeed } = heroStats(hero, worn.get(hero.id), ranks);
    return {
      hero,
      hp,
      maxHp: hp,
      morale: MORALE.max,
      fleeing: false,
      fled: false,
      attack,
      critPct,
      moveSpeed,
      step: null,
      cooldownMs: 0,
      placed: false,
      skillUsed: false,
      shieldUntilMs: 0,
    };
  });
  const raid: RaidState = {
    groups: [...groups].sort((a, b) => a.atMs - b.atMs),
    starts,
    raiders: [],
    fighters,
    clockMs: 0,
    occupiedMs: 0,
    outcome: null,
    distance,
    skillReadyAtMs: new Map(),
    rnd: mulberry32(seed),
  };
  enterGroups(raid, state);
  return raid;
}

/** Bring every group that is due onto the map, each raider on a cell of its own. */
function enterGroups(raid: RaidState, state: FortressState): void {
  while (raid.groups.length > 0 && raid.groups[0].atMs <= raid.clockMs) {
    const { enemyId, count, toughness = 1 } = raid.groups.shift()!;
    const def = ENEMIES[enemyId];
    const maxHp = Math.round(def.hp * toughness);
    for (let i = 0; i < count; i++) {
      const cell = raid.starts[i % raid.starts.length];
      raid.raiders.push({
        id: `raider-${raid.raiders.length}`,
        def,
        hp: maxHp,
        maxHp,
        col: cell % state.cols,
        row: Math.floor(cell / state.cols),
        step: null,
        cooldownMs: 0,
        breaking: false,
        hunting: false,
      });
    }
  }
}

interface Cell {
  col: number;
  row: number;
}

/** Whether neither the columns nor the rows of two cells are more than `range` apart. */
export function isWithin(a: Cell, b: Cell, range: number): boolean {
  return Math.abs(a.col - b.col) <= range && Math.abs(a.row - b.row) <= range;
}

/** Whether two cells touch, diagonals included (or are the same). */
function isBeside(a: Cell, b: Cell): boolean {
  return isWithin(a, b, 1);
}

const SHIELD = HERO_SKILLS.vit.effect;

/** Whether a hero in the fight holds a shield over this one. Two do not add up. */
export function isShielded(raid: RaidState, { hero }: Fighter): boolean {
  return raid.fighters.some(
    (f) => inFight(f) && f.shieldUntilMs > raid.clockMs && isWithin(f.hero, hero, SHIELD.range)
  );
}

function cellsApart(a: { col: number; row: number }, b: { col: number; row: number }): number {
  return Math.abs(a.col - b.col) + Math.abs(a.row - b.row);
}

/** The stronghold the raid is about: the one cell without any way to go. */
function strongholdAt(raid: RaidState, state: FortressState): { col: number; row: number } {
  const cell = raid.distance.indexOf(0);
  return { col: cell % state.cols, row: Math.floor(cell / state.cols) };
}

/** Whether a raider stands right at the stronghold. */
function strongholdReached(raid: RaidState, state: FortressState): boolean {
  return raid.raiders.some((r) => r.hp > 0 && raid.distance[indexOf(state, r.col, r.row)] === 1);
}

/**
 * Advance a step, landing on its cell when complete. Returns the progress left
 * over for the next step, so that walking speed does not depend on the tick.
 */
function walk(
  unit: { step: Step | null },
  at: { col: number; row: number },
  cols: number,
  cells: number
): number {
  if (!unit.step) return 0;
  unit.step.frac += cells;
  if (unit.step.frac < 1) return 0;
  const spare = unit.step.frac - 1;
  at.col = unit.step.to % cols;
  at.row = Math.floor(unit.step.to / cols);
  unit.step = null;
  return spare;
}

/** The columns (or rows) a line between two cells passes on its way. */
function between(a: number, b: number): number[] {
  if (a === b) return [a];
  const [low, high] = [Math.min(a, b), Math.max(a, b)];
  // One apart, as the knight moves in chess: the line between passes both.
  return high - low === 1 ? [low, high] : [low + 1];
}

/**
 * Whether a finished wall or gate stands between two cells exactly two apart, so
 * that a hero on one strikes over it at a raider on the other. A wall that merely
 * touches both, beside open ground between them, does not count.
 */
function canStrikeOver(
  state: FortressState,
  a: { col: number; row: number },
  b: { col: number; row: number }
): boolean {
  if (Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row)) !== 2) return false;
  for (const row of between(a.row, b.row)) {
    for (const col of between(a.col, b.col)) {
      const cell = getCell(state, col, row);
      if (cell && cell.build === undefined && getStructure(cell.structureId)?.strikeOver) {
        return true;
      }
    }
  }
  return false;
}

/**
 * The cell a hero reaches soonest from which to strike over a wall at a raider, or
 * null. `steps` are the steps the hero needs to each cell.
 */
function strikeOverCell(
  state: FortressState,
  steps: readonly number[],
  raider: Raider
): number | null {
  let best: number | null = null;
  for (let row = raider.row - 2; row <= raider.row + 2; row++) {
    for (let col = raider.col - 2; col <= raider.col + 2; col++) {
      if (!inBounds(state, col, row)) continue;
      const cell = indexOf(state, col, row);
      if (steps[cell] >= (best === null ? Infinity : steps[best])) continue;
      if (canStrikeOver(state, { col, row }, raider)) best = cell;
    }
  }
  return best;
}

/** Steps a hero needs to each cell; Infinity where there is no way. */
function stepsFrom(
  state: FortressState,
  terrain: readonly TerrainType[],
  hero: { col: number; row: number }
): number[] {
  return distancesFrom(state, [indexOf(state, hero.col, hero.row)], (cell) =>
    isWalkable(state, terrain, cell % state.cols, Math.floor(cell / state.cols))
  );
}

/** The next cell on a hero's way to a raider or back to the stronghold; null to stay put. */
function nextCell(
  raid: RaidState,
  state: FortressState,
  terrain: readonly TerrainType[],
  { hero, placed }: Fighter
): number | null {
  const hold = strongholdAt(raid, state);
  const { kind, targetCol, targetRow } = hero.task;
  let candidates = raid.raiders.filter((r) => r.hp > 0);
  if (kind === 'guard' && targetCol !== undefined && targetRow !== undefined) {
    const post = { col: targetCol, row: targetRow };
    if (!strongholdReached(raid, state)) {
      candidates = candidates.filter((r) => cellsApart(r, post) <= RAID_RULES.guardRange);
    }
  } else {
    const friends = raid.fighters.filter((f) => inFight(f) && f.hero !== hero);
    candidates = candidates.filter(
      (r) =>
        r.breaking ||
        cellsApart(r, hold) <= RAID_RULES.defendRange ||
        (cellsApart(r, hero) <= RAID_RULES.helpRange && friends.some((f) => isBeside(f.hero, r)))
    );
  }
  candidates.sort((a, b) => cellsApart(a, hero) - cellsApart(b, hero));
  const gathers = kind !== 'guard' && !placed && cellsApart(hero, hold) > RAID_RULES.gatherRange;
  if (candidates.length === 0 && !gathers) return null;

  // One search for the steps to every cell, as a search for each goal that turns
  // out to be walled off is slow.
  const steps = stepsFrom(state, terrain, hero);
  const toward = (cell: number): number | null => {
    const [col, row] = [cell % state.cols, Math.floor(cell / state.cols)];
    return findPath(state, terrain, hero.col, hero.row, col, row)?.[1] ?? null;
  };
  for (const r of candidates) {
    const at = indexOf(state, r.col, r.row);
    const over = strikeOverCell(state, steps, r);
    // Wherever the hero can strike sooner: one step before the raider, or over a wall.
    const goal = over !== null && steps[over] < steps[at] - 1 ? over : at;
    const next = steps[goal] < Infinity ? toward(goal) : null;
    if (next !== null) return next;
  }
  if (!gathers) return null;
  const beside = neighborCells(state, indexOf(state, hold.col, hold.row));
  const nearest = beside.reduce((best, cell) => (steps[cell] < steps[best] ? cell : best));
  return steps[nearest] < Infinity ? toward(nearest) : null;
}

/**
 * How far (cells) a guard at (col,row) shoots from a tower beside the post; 0
 * without a finished one.
 */
export function arrowRangeAt(state: FortressState, col: number, row: number): number {
  let range = 0;
  for (let r = row - 1; r <= row + 1; r++) {
    for (let c = col - 1; c <= col + 1; c++) {
      const cell = getCell(state, c, r);
      if (!cell || cell.build !== undefined) continue;
      range = Math.max(range, getStructure(cell.structureId)?.arrowRange ?? 0);
    }
  }
  return range;
}

/** How far a hero shoots from the post they guard; 0 for everybody else. */
function postRange(state: FortressState, { task }: Hero): number {
  if (task.kind !== 'guard' || task.targetCol === undefined || task.targetRow === undefined) {
    return 0;
  }
  return arrowRangeAt(state, task.targetCol, task.targetRow);
}

/** The nearest standing raider within `range` cells of a hero. */
function nearestInRange(raid: RaidState, hero: Hero, range: number): Raider | null {
  let best: Raider | null = null;
  for (const r of raid.raiders) {
    if (r.hp <= 0 || cellsApart(r, hero) > range) continue;
    if (!best || cellsApart(r, hero) < cellsApart(best, hero)) best = r;
  }
  return best;
}

function tickFighter(
  raid: RaidState,
  state: FortressState,
  terrain: readonly TerrainType[],
  fighter: Fighter,
  dtMs: number,
  events: RaidEvent[]
): void {
  const { hero } = fighter;
  const stride = (fighter.moveSpeed * dtMs) / 1000;
  fighter.cooldownMs = Math.max(0, fighter.cooldownMs - dtMs);
  if (hero.task.kind === 'assistBuild' || hero.task.kind === 'gather') {
    const { path, stepFrac } = hero.task;
    if (path && path.length > 1 && stepFrac) fighter.step = { to: path[1], frac: stepFrac };
    hero.task = idleTask();
  }

  if (hero.task.kind === 'move') fighter.placed = true;

  // Always finish a step first, so that nobody jumps back when orders change.
  let spare = 0;
  if (fighter.step) {
    spare = walk(fighter, hero, state.cols, stride);
    if (fighter.step) return;
    rehydratePath(state, terrain, hero);
  }

  if (hero.task.kind !== 'move') {
    const range = postRange(state, hero);
    const beside = raid.raiders.find((r) => r.hp > 0 && isBeside(r, hero));
    // A guard at a tower shoots instead.
    const across = (r: Raider) => r.hp > 0 && range === 0 && canStrikeOver(state, r, hero);
    const foe = beside ?? raid.raiders.find(across);
    const midStep = !!hero.task.stepFrac;
    if (foe && !midStep) {
      if (!beside && fighter.cooldownMs === 0) {
        events.push({ type: 'struckOver', heroId: hero.id, raiderId: foe.id });
      }
      strikeRaider(raid, fighter, foe, events);
      return;
    }
    // Whoever can strike a raider does; the others look for one.
    const away = hero.col !== hero.task.targetCol || hero.row !== hero.task.targetRow;
    if (range > 0 && !away) {
      const target = nearestInRange(raid, hero, range);
      if (target && fighter.cooldownMs === 0) {
        events.push({ type: 'arrowShot', heroId: hero.id, raiderId: target.id });
        strikeRaider(raid, fighter, target, events);
      }
      return;
    }
    const next = foe || range > 0 ? null : nextCell(raid, state, terrain, fighter);
    if (midStep && hero.task.path && (foe || next !== null)) {
      // A guard on the way to the post turns to fight at the next cell.
      fighter.step = { to: hero.task.path[1], frac: hero.task.stepFrac ?? 0 };
      hero.task.path = undefined;
      hero.task.stepFrac = 0;
      walk(fighter, hero, state.cols, stride);
      return;
    }
    if (next !== null) {
      fighter.step = { to: next, frac: spare };
      hero.task.path = undefined;
      if (spare === 0) walk(fighter, hero, state.cols, stride);
      return;
    }
    // Nobody left to fight here: a guard goes back to the post.
    if (hero.task.kind === 'guard' && away && !hero.task.path) rehydratePath(state, terrain, hero);
  }
  // Orders (move, walk to the post) are carried out by the ordinary world tick.
  tickWorld({ state, terrain, heroes: [hero], nodes: [], dtMs, construction: false });
}

function strikeRaider(raid: RaidState, by: Fighter, foe: Raider, events: RaidEvent[]): void {
  if (by.cooldownMs > 0) return;
  by.cooldownMs = RAID_RULES.heroAttackIntervalMs;
  const crit = raid.rnd() * 100 < by.critPct;
  hurtRaider(foe, by.attack * (crit ? RAID_RULES.critMultiplier : 1), crit, events);
}

export function hurtRaider(foe: Raider, damage: number, crit: boolean, events: RaidEvent[]): void {
  foe.hp -= damage;
  events.push({ type: 'raiderHit', raiderId: foe.id, damage, crit });
  if (foe.hp <= 0) events.push({ type: 'raiderFell', raiderId: foe.id });
}

/** The raiders felled in `events` give everybody in the fight new heart. */
export function cheerForFallen(raid: RaidState, events: readonly RaidEvent[]): void {
  const felled = events.filter((e) => e.type === 'raiderFell').length;
  if (felled === 0) return;
  for (const f of raid.fighters) if (inFight(f)) addMorale(f, felled * MORALE.raiderFell);
}

/** What the tick did to everybody's morale, and who has none left and runs. */
function tickMorale(
  raid: RaidState,
  state: FortressState,
  terrain: readonly TerrainType[],
  dtMs: number,
  events: RaidEvent[]
): void {
  cheerForFallen(raid, events);
  const hold = strongholdAt(raid, state);
  const { range, perSecond } = MORALE.atStronghold;
  for (const f of raid.fighters) {
    if (!inFight(f)) continue;
    if (f.morale <= 0 && wayOut(state, terrain, f.hero) !== null) {
      startFleeing(f);
      events.push({ type: 'heroFleeing', heroId: f.hero.id });
    } else if (cellsApart(f.hero, hold) <= range) {
      addMorale(f, (perSecond * dtMs) / 1000);
    }
  }
}

/** Leave the fight. A post is kept for a hero who takes heart again; a walk is not. */
function startFleeing(fighter: Fighter): void {
  const { hero } = fighter;
  const { path, stepFrac } = hero.task;
  fighter.fleeing = true;
  if (!fighter.step && path && path.length > 1 && stepFrac) {
    fighter.step = { to: path[1], frac: stepFrac };
  }
  if (hero.task.kind !== 'guard') hero.task = idleTask();
  hero.task.path = undefined;
  hero.task.stepFrac = 0;
}

/** The next cell on the shortest way to the edge of the map, the own one at the edge, or null. */
function wayOut(state: FortressState, terrain: readonly TerrainType[], hero: Hero): number | null {
  const at = indexOf(state, hero.col, hero.row);
  const steps = stepsFrom(state, terrain, hero);
  let best: number | null = null;
  steps.forEach((n, cell) => {
    const [col, row] = [cell % state.cols, Math.floor(cell / state.cols)];
    const edge = col === 0 || row === 0 || col === state.cols - 1 || row === state.rows - 1;
    if (edge && n < (best === null ? Infinity : steps[best])) best = cell;
  });
  if (best === null || best === at) return best;
  const [col, row] = [best % state.cols, Math.floor(best / state.cols)];
  return findPath(state, terrain, hero.col, hero.row, col, row)?.[1] ?? null;
}

function tickFleeing(
  state: FortressState,
  terrain: readonly TerrainType[],
  fighter: Fighter,
  dtMs: number,
  events: RaidEvent[]
): void {
  const { hero } = fighter;
  const stride = (fighter.moveSpeed * dtMs) / 1000;
  const spare = walk(fighter, hero, state.cols, stride);
  if (fighter.step) return;
  const next = wayOut(state, terrain, hero);
  if (next === null) {
    fighter.fleeing = false; // shut in by now
  } else if (next === indexOf(state, hero.col, hero.row)) {
    fighter.fled = true;
    events.push({ type: 'heroFled', heroId: hero.id });
  } else {
    fighter.step = { to: next, frac: spare };
    if (spare === 0) walk(fighter, hero, state.cols, stride);
  }
}

/** Steps from each cell to the nearest hero in the fight, over open ground around the stronghold. */
function distancesToHeroes(
  raid: RaidState,
  state: FortressState,
  terrain: readonly TerrainType[]
): number[] {
  const standing = raid.fighters.filter(inFight);
  const cells = standing.map(({ hero }) => indexOf(state, hero.col, hero.row));
  const hold = raid.distance.indexOf(0);
  const ground = isGround(state, terrain);
  return distancesFrom(state, cells, (c) => c !== hold && ground(c));
}

function tickRaider(
  raid: RaidState,
  state: FortressState,
  raider: Raider,
  toHeroes: () => readonly number[],
  dtMs: number,
  events: RaidEvent[]
): void {
  const { def } = raider;
  const stride = (def.moveSpeed * dtMs) / 1000;
  raider.cooldownMs = Math.max(0, raider.cooldownMs - dtMs);
  const spare = walk(raider, raider, state.cols, stride);
  if (raider.step) return;

  const foe = raid.fighters.find((f) => inFight(f) && isBeside(f.hero, raider));
  if (foe) {
    if (raider.cooldownMs > 0) return;
    raider.cooldownMs = def.attackIntervalMs;
    // Half a blow also shakes half as much.
    const damage = def.attack * (isShielded(raid, foe) ? SHIELD.damage : 1);
    foe.hp = Math.max(0, foe.hp - damage);
    events.push({ type: 'heroHit', heroId: foe.hero.id, damage });
    shakenByBlow(foe, damage);
    if (foe.hp <= 0) {
      foe.step = null;
      events.push({ type: 'heroFell', heroId: foe.hero.id });
      for (const f of raid.fighters) {
        if (inFight(f) && cellsApart(f.hero, foe.hero) <= MORALE.friendRange) shakenByFall(f);
      }
    }
    return;
  }

  const at = indexOf(state, raider.col, raider.row);
  if (raid.distance[at] <= 1) raider.hunting = true;
  const hunt = raider.hunting && toHeroes()[at] < Infinity;
  if (!hunt && raid.distance[at] <= 1) {
    raider.breaking = false;
    return; // at the stronghold, and no hero in reach: hold it
  }
  const distance = hunt ? toHeroes() : raid.distance;
  const next = nextOnWay(state, distance, at);
  if (next === undefined) return;
  if (state.cells[next]) {
    if (raider.cooldownMs > 0) return;
    raider.breaking = true;
    raider.cooldownMs = def.attackIntervalMs;
    const damage = def.attack * (def.structureFactor ?? 1);
    events.push({ type: 'structureHit', cell: next, damage });
    if (damageStructure(state, next, damage)) events.push({ type: 'structureBroken', cell: next });
    return;
  }
  raider.breaking = false;
  raider.step = { to: next, frac: spare };
  if (spare === 0) walk(raider, raider, state.cols, stride);
}

/** Raiders still to beat, those who have not appeared yet included. */
export function raidersLeft(raid: RaidState): number {
  const coming = raid.groups.reduce((n, g) => n + g.count, 0);
  return coming + raid.raiders.filter((r) => r.hp > 0).length;
}

/** Time until the stronghold falls, or null while it is not being occupied. */
export function occupationLeftMs(raid: RaidState): number | null {
  return raid.occupiedMs > 0 ? Math.max(0, RAID_RULES.occupationMs - raid.occupiedMs) : null;
}

/** Time until a fortress skill can be used again; 0 when it is ready. */
export function skillCooldownMs(raid: RaidState, skillId: string): number {
  return Math.max(0, (raid.skillReadyAtMs.get(skillId) ?? 0) - raid.clockMs);
}

/**
 * Use a fortress skill. Returns what it did, for the renderer, or null if it is
 * refused: still cooling down, or nobody there it would do anything for. A
 * refused skill stays ready.
 */
export function castSkill(
  raid: RaidState,
  state: FortressState,
  skillId: string
): RaidEvent[] | null {
  const skill = FORTRESS_SKILLS[skillId];
  if (!skill || raid.outcome || skillCooldownMs(raid, skillId) > 0) return null;
  const events = applySkill(raid, state, skill);
  if (events.length === 0) return null;
  cheerForFallen(raid, events);
  raid.skillReadyAtMs.set(skillId, raid.clockMs + skill.cooldownMs);
  return events;
}

function applySkill(
  raid: RaidState,
  state: FortressState,
  { effect }: FortressSkillDef
): RaidEvent[] {
  const events: RaidEvent[] = [];
  if (effect.kind === 'strike') {
    const hold = strongholdAt(raid, state);
    for (const raider of raid.raiders) {
      if (raider.hp <= 0 || cellsApart(raider, hold) > effect.range) continue;
      hurtRaider(raider, effect.damage, false, events);
    }
  } else {
    for (const f of raid.fighters) {
      if (!isStanding(f)) continue;
      if (f.morale < MORALE.max) {
        addMorale(f, effect.morale);
        f.fleeing = false;
        events.push({ type: 'heroCheered', heroId: f.hero.id });
      }
      if (f.hp >= f.maxHp) continue;
      const amount = Math.min(f.maxHp * effect.share, f.maxHp - f.hp);
      f.hp += amount;
      events.push({ type: 'heroHealed', heroId: f.hero.id, amount });
    }
  }
  return events;
}

/**
 * Advance the raid by a fixed `dtMs`. Mutates the raid, the fortress (broken
 * structures, the reward) and the heroes (position, experience); returns what
 * happened, for the renderer. Does nothing once the raid has an outcome.
 */
export function tickRaid(
  raid: RaidState,
  state: FortressState,
  terrain: readonly TerrainType[],
  dtMs: number
): RaidEvent[] {
  const events: RaidEvent[] = [];
  if (raid.outcome) return events;
  raid.clockMs += dtMs;
  enterGroups(raid, state);

  for (const fighter of raid.fighters) {
    if (fighter.fleeing && !fighter.fled) {
      tickFleeing(state, terrain, fighter, dtMs, events);
    } else if (isStanding(fighter)) {
      tickFighter(raid, state, terrain, fighter, dtMs, events);
    }
  }
  // Worked out at most once a tick, and only when somebody hunts.
  let heroField: number[] | undefined;
  const toHeroes = () => (heroField ??= distancesToHeroes(raid, state, terrain));
  for (const raider of raid.raiders) {
    if (raider.hp > 0) tickRaider(raid, state, raider, toHeroes, dtMs, events);
  }

  tickMorale(raid, state, terrain, dtMs, events);

  if (raidersLeft(raid) === 0) {
    raid.outcome = 'won';
    state.resources += RAID_RULES.rewardResources;
    for (const f of raid.fighters) if (inFight(f)) grantExp(f.hero, RAID_RULES.rewardExp);
  } else {
    const defended = raid.fighters.some(inFight);
    raid.occupiedMs = !defended && strongholdReached(raid, state) ? raid.occupiedMs + dtMs : 0;
    if (raid.occupiedMs >= RAID_RULES.occupationMs) raid.outcome = 'lost';
    // With nobody left to drive them off, they stay until the fortress is theirs.
    else if (defended && raid.clockMs >= RAID_RULES.withdrawMs) raid.outcome = 'withdrawn';
  }
  if (raid.outcome) settleHeroes(raid, state, terrain);
  return events;
}

/** After the raid: end half-finished steps and send the guards back to their posts. */
export function settleHeroes(
  raid: RaidState,
  state: FortressState,
  terrain: readonly TerrainType[]
): void {
  for (const f of raid.fighters) {
    f.step = null;
    if (!f.hero.task.path) rehydratePath(state, terrain, f.hero);
  }
}
