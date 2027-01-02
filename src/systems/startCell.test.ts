import { describe, expect, it } from 'vitest';
import { createInitialFortress, type FortressState, indexOf } from './grid';
import { findPath, isWalkable } from './pathfind';
import { canStartRaid } from './raid';
import { isShutIn, startCell } from './startCell';
import { generateTerrain, type TerrainType } from './terrain';

interface Cell {
  col: number;
  row: number;
}

function map(seed: number): { state: FortressState; terrain: TerrainType[] } {
  const state = createInitialFortress(seed);
  return { state, terrain: generateTerrain(seed, state.cols, state.rows) };
}

/** The three starter heroes, as a new game places them. */
function starters({ state, terrain }: ReturnType<typeof map>): Cell[] {
  const cells: Cell[] = [];
  for (let i = 0; i < 3; i++) cells.push(startCell(state, terrain, cells));
  return cells;
}

/** The nearest free walkable cells to the middle, as older builds took them. */
function nearest({ state, terrain }: ReturnType<typeof map>): Cell[] {
  const [cx, cy] = [Math.floor(state.cols / 2), Math.floor(state.rows / 2)];
  return state.cells
    .map((_, i) => ({ col: i % state.cols, row: Math.floor(i / state.cols) }))
    .filter(({ col, row }) => isWalkable(state, terrain, col, row))
    .map((c) => ({ ...c, far: Math.abs(c.col - cx) + Math.abs(c.row - cy) }))
    .sort((a, b) => a.far - b.far || a.row - b.row || a.col - b.col)
    .slice(0, 3)
    .map(({ col, row }) => ({ col, row }));
}

/** How many cells can be walked to from a cell, itself included, counted up to `enough`. */
function room({ state, terrain }: ReturnType<typeof map>, from: Cell, enough: number): number {
  const seen = new Set([indexOf(state, from.col, from.row)]);
  for (const cell of seen) {
    const [col, row] = [cell % state.cols, Math.floor(cell / state.cols)];
    for (const [c, r] of [
      [col - 1, row],
      [col + 1, row],
      [col, row - 1],
      [col, row + 1],
    ]) {
      if (isWalkable(state, terrain, c, r)) seen.add(indexOf(state, c, r));
    }
    if (seen.size >= enough) break;
  }
  return seen.size;
}

describe('where starter heroes appear', () => {
  it('is never a pocket, on 2,000 maps, and elsewhere the same cells as ever', () => {
    let pockets = 0;
    for (let seed = 0; seed < 2000; seed++) {
      const m = map(seed);
      const cells = starters(m);
      const old = nearest(m);
      expect(cells.every((c) => room(m, c, 30) >= 30)).toBe(true);
      if (old.some((c) => room(m, c, 30) < 30)) pockets++;
      else expect(cells).toEqual(old);
    }
    expect(pockets).toBeGreaterThan(5); // so that the test does test something
  }, 60_000);

  it.each([261, 544, 1409])('lets raiders get to everybody on map %i', (seed) => {
    const m = map(seed);
    const { state, terrain } = m;
    expect(nearest(m).some((c) => isShutIn(state, terrain, c))).toBe(true);
    const cells = starters(m);
    const hold = startCell(state, terrain, cells);
    state.cells[indexOf(state, hold.col, hold.row)] = { structureId: 'stronghold' };
    expect(canStartRaid(state, terrain)).toBe(true);
    for (const c of cells) {
      expect(isShutIn(state, terrain, c)).toBe(false);
      const [a] = cells;
      expect(findPath(state, terrain, a.col, a.row, c.col, c.row)).not.toBeNull();
    }
  });
});

describe('where a recruit appears', () => {
  const HOLD = { col: 8, row: 12 };
  /** Grass with a stronghold, and walls around it at `distance`. */
  function ring(distance: number) {
    const state = createInitialFortress(1);
    const terrain = new Array<TerrainType>(state.cells.length).fill('grass');
    state.cells[indexOf(state, HOLD.col, HOLD.row)] = { structureId: 'stronghold' };
    state.cells.forEach((_, i) => {
      if (away({ col: i % state.cols, row: Math.floor(i / state.cols) }) === distance) {
        state.cells[i] = { structureId: 'wall' };
      }
    });
    return { state, terrain };
  }
  const away = (c: Cell) => Math.max(Math.abs(c.col - HOLD.col), Math.abs(c.row - HOLD.row));

  it('is inside a closed ring when the others are, and outside when they are not', () => {
    const { state, terrain } = ring(2);
    const inside = [
      { col: 7, row: 12 },
      { col: 9, row: 12 },
    ];
    expect(away(startCell(state, terrain, inside))).toBe(1);
    const outside = [inside[0], { col: 2, row: 2 }, { col: 3, row: 2 }];
    expect(away(startCell(state, terrain, outside))).toBeGreaterThan(2);
  });

  it('is outside when there is no room left inside', () => {
    const { state, terrain } = ring(2);
    const inside = state.cells
      .map((_, i) => ({ col: i % state.cols, row: Math.floor(i / state.cols) }))
      .filter((c) => away(c) === 1);
    expect(away(startCell(state, terrain, inside))).toBe(3);
  });

  it('is beside the stronghold and not with heroes who are shut in by water', () => {
    const { state, terrain } = ring(99);
    for (const [col, row] of [
      [1, 0],
      [1, 1],
      [0, 2],
      [1, 2],
    ]) {
      terrain[indexOf(state, col, row)] = 'water';
    }
    const shut = [
      { col: 0, row: 0 },
      { col: 0, row: 1 },
    ];
    expect(shut.map((c) => isShutIn(state, terrain, c))).toEqual([true, true]);
    expect(away(startCell(state, terrain, shut))).toBe(1);
  });
});
