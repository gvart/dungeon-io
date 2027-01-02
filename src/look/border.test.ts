import { describe, expect, it } from 'vitest';
import type { TerrainType } from '../systems/terrain';
import { borderCells } from './border';

const COLS = 8;
const ROWS = 10;
const terrain: TerrainType[] = Array.from({ length: COLS * ROWS }, (_, i) =>
  i % COLS === 3 ? 'road' : 'grass'
);
const border = borderCells(terrain, COLS, ROWS);

describe('the land beyond the map', () => {
  it('never covers a cell of the map', () => {
    const inside = border.filter((c) => c.col >= 0 && c.col < COLS && c.row >= 0 && c.row < ROWS);
    expect(inside).toEqual([]);
  });

  it('lets a road run on', () => {
    const on = border.filter((c) => c.col === 3);
    expect(on.length).toBeGreaterThan(0);
    expect(on.every((c) => c.type === 'road')).toBe(true);
  });

  it('goes on far below the map, for tall screens', () => {
    expect(border.some((c) => c.row >= ROWS + 8 && c.type === 'tree')).toBe(true);
  });

  it('keeps trees from standing right in front of the last row', () => {
    expect(border.filter((c) => c.row === ROWS && c.type === 'tree')).toEqual([]);
    expect(border.some((c) => c.type === 'tree')).toBe(true);
  });
});
