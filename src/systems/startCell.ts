/**
 * Where a hero appears on the map. Framework-free.
 *
 * Water, trees and rocks can shut in a cell or two. A hero who starts there can go
 * nowhere, and raiders cannot get there, so that a run would never end. Heroes
 * therefore appear on the ground around the stronghold, or on the largest stretch
 * of ground while there is none. Structures do not divide ground, as raiders break
 * them; but inside a closed wall a recruit joins those who are already inside.
 */

import { STRONGHOLD_ID } from '../data/structures';
import { type FortressState, inBounds, indexOf } from './grid';
import { isOpenGround, isWalkable } from './pathfind';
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

/** For each cell, whether raiders and heroes can get to it from the main ground. */
function mainGround(state: FortressState, terrain: readonly TerrainType[]): boolean[] {
  const ground = connectedAreas(state, (c, r) => isOpenGround(state, terrain, c, r));
  const hold = state.cells.findIndex((c) => c?.structureId === STRONGHOLD_ID);
  const main = hold >= 0 && ground[hold] !== -1 ? ground[hold] : mostFrequent(ground);
  return ground.map((g) => g !== -1 && g === main);
}

/** The free cell nearest to the middle of the map that `fits`, or null. */
function nearestToMiddle(state: FortressState, fits: (cell: number) => boolean): Cell | null {
  const cx = Math.floor(state.cols / 2);
  const cy = Math.floor(state.rows / 2);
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

/** Where a new hero appears, next to those who are there already. */
export function startCell(
  state: FortressState,
  terrain: readonly TerrainType[],
  heroes: readonly Cell[]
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
      : nearestToMiddle(state, (cell) => free(cell) && within[cell] === company && main[cell])) ??
    nearestToMiddle(state, (cell) => free(cell) && main[cell]) ??
    nearestToMiddle(state, free) ?? {
      col: Math.floor(state.cols / 2),
      row: Math.floor(state.rows / 2),
    }
  );
}

/** Whether a hero stands where neither raiders nor friends can get to. */
export function isShutIn(
  state: FortressState,
  terrain: readonly TerrainType[],
  hero: Cell
): boolean {
  return !mainGround(state, terrain)[indexOf(state, hero.col, hero.row)];
}
