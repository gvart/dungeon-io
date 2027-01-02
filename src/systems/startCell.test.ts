import { describe, expect, it } from 'vitest';
import { canPlace, createInitialFortress, type FortressState, indexOf } from './grid';
import { findPath, isOpenGround, isWalkable } from './pathfind';
import { canStartRaid } from './raid';
import { commandGuard, stepAside } from './task';
import { type Hero, makePlayerHero } from './hero';
import { bringOut, isShutIn, startCell } from './startCell';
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

describe('who the stronghold cuts off', () => {
  const heroAt = (col: number, row: number, id = `${col},${row}`): Hero =>
    makePlayerHero(id, id, { str: 4, agi: 4, int: 4, vit: 4 }, col, row);
  const cellOf = ({ col, row }: Cell): Cell => ({ col, row });
  const put = ({ state }: ReturnType<typeof map>, col: number, row: number): void => {
    state.cells[indexOf(state, col, row)] = { structureId: 'stronghold', build: 0 };
  };
  /** Grass, but water where `open` says no. */
  const shaped = (open: (col: number, row: number) => boolean) => {
    const state = createInitialFortress(1);
    const terrain = state.cells.map(
      (_, i): TerrainType => (open(i % state.cols, Math.floor(i / state.cols)) ? 'grass' : 'water')
    );
    return { state, terrain };
  };

  it('stands beside it on the open side, on map 191', () => {
    const m = map(191);
    const hero = heroAt(8, 11);
    expect(isShutIn(m.state, m.terrain, hero)).toBe(false);
    commandGuard(m.state, m.terrain, hero, 8, 11);
    put(m, 8, 10);
    expect(isShutIn(m.state, m.terrain, hero)).toBe(true);
    expect(bringOut(m.state, m.terrain, [hero])).toBe(true);
    expect(Math.abs(hero.col - 8) + Math.abs(hero.row - 10)).toBe(1);
    expect(hero.row).not.toBe(11);
    expect(hero.task.kind).toBe('idle');
    expect(isShutIn(m.state, m.terrain, hero)).toBe(false);
    expect(canStartRaid(m.state, m.terrain)).toBe(false); // not finished yet
    delete m.state.cells[indexOf(m.state, 8, 10)]!.build;
    expect(canStartRaid(m.state, m.terrain)).toBe(true);
    expect(bringOut(m.state, m.terrain, [hero])).toBe(false);
  });

  it('is nobody who stands on it and steps off to the open side', () => {
    // A dead end of three cells above the stronghold, and open ground below it.
    const m = shaped((col, row) => row >= 4 || (col === 5 && row >= 1));
    const inside = heroAt(5, 3);
    const outside = heroAt(9, 9);
    put(m, 5, 4);
    // Left to themselves they step to the first free side, which is the dead end.
    stepAside(m.state, m.terrain, [inside, outside], 5, 4);
    const onIt = heroAt(5, 4);
    stepAside(m.state, m.terrain, [onIt, inside, outside], 5, 4);
    bringOut(m.state, m.terrain, [onIt, inside, outside]);
    for (const h of [onIt, inside]) {
      const end = h.task.path?.at(-1) ?? indexOf(m.state, h.col, h.row);
      expect(Math.floor(end / m.state.cols)).toBeGreaterThanOrEqual(4);
    }
    expect(cellOf(outside)).toEqual({ col: 9, row: 9 });
  });

  it('stays as they are, with their order, while no raid can come', () => {
    // The stronghold in a pocket, and a hero on the large stretch beyond the water.
    const m = shaped((col, row) => row >= 6 || (row <= 1 && col <= 2));
    const heroes = [heroAt(9, 9), heroAt(8, 9)];
    for (const h of heroes) commandGuard(m.state, m.terrain, h, 9, 10);
    put(m, 1, 0);
    const before = structuredClone(heroes);
    for (let visit = 0; visit < 2; visit++) bringOut(m.state, m.terrain, heroes);
    expect(heroes).toEqual(before);
    expect(heroes.every((h) => isShutIn(m.state, m.terrain, h))).toBe(true);
  });

  it('stays as they are, with their order, where there is no room outside', () => {
    // A dead end to the left; on the right a lane that is full of heroes.
    const m = shaped((col, row) => row === 5 && col >= 4);
    const heroes = Array.from({ length: 11 }, (_, i) => heroAt(i === 0 ? 4 : i + 5, 5));
    commandGuard(m.state, m.terrain, heroes[0], 4, 5);
    put(m, 5, 5);
    for (let col = 6; col < 16; col++) expect(heroes.some((h) => h.col === col)).toBe(true);
    const before = structuredClone(heroes);
    for (let visit = 0; visit < 2; visit++) bringOut(m.state, m.terrain, heroes);
    expect(heroes).toEqual(before);
  });

  it('is nobody behind a closed ring of walls', () => {
    const m = shaped(() => true);
    put(m, 8, 12);
    m.state.cells.forEach((cell, i) => {
      const away = Math.max(Math.abs((i % 16) - 8), Math.abs(Math.floor(i / 16) - 12));
      if (!cell && away === 2) m.state.cells[i] = { structureId: 'wall' };
    });
    const heroes = [heroAt(7, 12), heroAt(2, 2)];
    expect(bringOut(m.state, m.terrain, heroes)).toBe(false);
    expect(heroes.map(cellOf)).toEqual([
      { col: 7, row: 12 },
      { col: 2, row: 2 },
    ]);
  });

  it('is no starter hero, on 200 maps and every spot near them where raids can come', () => {
    let cutOff = 0;
    for (let seed = 0; seed < 200; seed++) {
      const m = map(seed);
      const { state, terrain } = m;
      const cells = starters(m);
      state.cells.forEach((_, i) => {
        const [col, row] = [i % state.cols, Math.floor(i / state.cols)];
        const far = Math.min(...cells.map((c) => Math.abs(c.col - col) + Math.abs(c.row - row)));
        if (far > 4 || !canPlace(state, terrain, col, row, 'stronghold')) return;
        put(m, col, row);
        const heroes = cells.map((c) => heroAt(c.col, c.row));
        if (bringOut(state, terrain, heroes)) {
          cutOff++;
          expect(heroes.every((h) => !isShutIn(state, terrain, h))).toBe(true);
          expect(heroes.every((h) => isOpenGround(state, terrain, h.col, h.row))).toBe(true);
          expect(new Set(heroes.map((h) => indexOf(state, h.col, h.row))).size).toBe(3);
        }
        state.cells[i] = null;
      });
    }
    expect(cutOff).toBeGreaterThan(3); // so that the test does test something
  }, 60_000);
});
