/**
 * Where a hero appears on the map. Framework-free.
 *
 * Water, trees and rocks can shut in a cell or two. A hero who starts there can go
 * nowhere, and raiders cannot get there, so that a run would never end. Heroes
 * therefore appear on the ground around the stronghold, or on the largest stretch
 * of ground while there is none. Structures do not divide ground, as raiders break
 * them; but inside a closed wall a recruit joins those who are already inside. The
 * stronghold is the one structure that stays, so it can cut a dead end off, and
 * whoever stands there is brought out.
 */

import { STRONGHOLD_ID } from '../data/structures';
import { type FortressState, inBounds, indexOf } from './grid';
import { type Hero, idleTask } from './hero';
import { hasWayIn } from './raid';
import { isOpenGround, isWalkable, NEIGHBORS } from './pathfind';
import type { TerrainType } from './terrain';

interface Cell {
  col: number;
  row: number;
}

/** A number for each cell, the same for all that are connected; -1 where it is not `open`. */
function connectedAreas(
  state: FortressState,
  open: (col: number, row: number) => boolean
): number[] {
  const area = new Array<number>(state.cells.length).fill(-1);
  const at = (cell: number): Cell => ({
    col: cell % state.cols,
    row: Math.floor(cell / state.cols),
  });
  area.forEach((_, start) => {
    if (area[start] !== -1 || !open(at(start).col, at(start).row)) return;
    area[start] = start;
    const queue = [start];
    for (let cell = queue.pop(); cell !== undefined; cell = queue.pop()) {
      const { col, row } = at(cell);
      for (const [c, r] of [
        [col, row - 1],
        [col + 1, row],
        [col, row + 1],
        [col - 1, row],
      ]) {
        if (!inBounds(state, c, r) || !open(c, r)) continue;
        const next = indexOf(state, c, r);
        if (area[next] !== -1) continue;
        area[next] = start;
        queue.push(next);
      }
    }
  });
  return area;
}

/** The value that occurs most often, -1 left out; null if there is none. */
function mostFrequent(values: readonly number[]): number | null {
  const counts = new Map<number, number>();
  for (const v of values) if (v !== -1) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: number | null = null;
  for (const [v, n] of counts) if (best === null || n > counts.get(best)!) best = v;
  return best;
}

/** Flat index of the stronghold, finished or not; -1 without one. */
function strongholdIndex(state: FortressState): number {
  return state.cells.findIndex((c) => c?.structureId === STRONGHOLD_ID);
}

/**
 * For each cell, whether it is main ground: the largest stretch beside the
 * stronghold, whose own cell is no way through, or else of the whole map.
 */
function mainGround(state: FortressState, terrain: readonly TerrainType[]): boolean[] {
  const hold = strongholdIndex(state);
  const ground = connectedAreas(
    state,
    (c, r) => indexOf(state, c, r) !== hold && isOpenGround(state, terrain, c, r)
  );
  const [col, row] = [hold % state.cols, Math.floor(hold / state.cols)];
  const beside = new Set(
    hold < 0
      ? []
      : NEIGHBORS.filter(([dc, dr]) => inBounds(state, col + dc, row + dr)).map(
          ([dc, dr]) => ground[indexOf(state, col + dc, row + dr)]
        )
  );
  const main = mostFrequent(ground.filter((g) => beside.has(g))) ?? mostFrequent(ground);
  return ground.map((g) => g !== -1 && g === main);
}

/** The cell nearest to (cx,cy) that `fits`, or null. */
function nearestTo(
  state: FortressState,
  { col: cx, row: cy }: Cell,
  fits: (cell: number) => boolean
): Cell | null {
  for (let radius = 0; radius <= state.cols + state.rows; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.abs(dx) + Math.abs(dy) !== radius) continue;
        const [col, row] = [cx + dx, cy + dy];
        if (inBounds(state, col, row) && fits(indexOf(state, col, row))) return { col, row };
      }
    }
  }
  return null;
}

/**
 * Where a new hero appears: beside those who are there already, and as near as can
 * be to `near`, which is the middle of the map if not given.
 */
export function startCell(
  state: FortressState,
  terrain: readonly TerrainType[],
  heroes: readonly Cell[],
  near: Cell = { col: Math.floor(state.cols / 2), row: Math.floor(state.rows / 2) }
): Cell {
  const main = mainGround(state, terrain);
  const taken = new Set(heroes.map((h) => indexOf(state, h.col, h.row)));
  const walkable = (col: number, row: number) => isWalkable(state, terrain, col, row);
  const free = (cell: number) =>
    !taken.has(cell) && walkable(cell % state.cols, Math.floor(cell / state.cols));

  const within = connectedAreas(state, walkable);
  const company = mostFrequent([...taken].filter((cell) => main[cell]).map((cell) => within[cell]));
  return (
    (company === null
      ? null
      : nearestTo(state, near, (cell) => free(cell) && within[cell] === company && main[cell])) ??
    nearestTo(state, near, (cell) => free(cell) && main[cell]) ??
    nearestTo(state, near, free) ??
    near
  );
}

/**
 * Whether a cell is where neither raiders nor friends can get to. Who stands where
 * the stronghold is being built is not shut in, as they can step off any side.
 */
export function isShutIn(
  state: FortressState,
  terrain: readonly TerrainType[],
  { col, row }: Cell
): boolean {
  const cell = indexOf(state, col, row);
  return cell !== strongholdIndex(state) && !mainGround(state, terrain)[cell];
}

/**
 * Bring every hero who is shut in, or about to step off the stronghold into a dead
 * end, to the nearest free cell outside, without orders. Nobody is moved, and no
 * order lost, where there is no such cell, or while no raid could come anyway: a
 * stronghold in a tiny pocket must not draw everybody into it. Returns whether
 * anybody was moved.
 */
export function bringOut(
  state: FortressState,
  terrain: readonly TerrainType[],
  heroes: readonly Hero[]
): boolean {
  const hold = strongholdIndex(state);
  if (hold >= 0 && !hasWayIn(state, terrain, hold)) return false;
  const main = mainGround(state, terrain);
  let moved = false;
  for (const hero of heroes) {
    const at = indexOf(state, hero.col, hero.row);
    const goesTo = at === hold ? (hero.task.path?.at(-1) ?? at) : at;
    if (goesTo === hold || main[goesTo]) continue;
    const others = heroes.filter((h) => h !== hero);
    const to = startCell(state, terrain, others, hero);
    if (!main[indexOf(state, to.col, to.row)]) continue;
    Object.assign(hero, to, { task: idleTask() });
    moved = true;
  }
  return moved;
}
