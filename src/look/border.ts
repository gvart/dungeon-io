import { type TerrainType, terrainAt } from '../systems/terrain';
import { noise } from './pixelArt';

/**
 * The land beyond the map, for the eye only: a forest in the haze, so that the map
 * does not end in nothing. Roads and water run on into it. Nobody can go there.
 */

const TOP = 4;
const SIDE = 2;
/** More than above: a tall screen, zoomed out, looks far past the lower end. */
const BOTTOM = 9;
const WOODED = 0.7;

export interface BorderCell {
  col: number;
  row: number;
  type: 'grass' | 'road' | 'water' | 'tree';
}

export function borderCells(
  terrain: readonly TerrainType[],
  cols: number,
  rows: number
): BorderCell[] {
  const cells: BorderCell[] = [];
  for (let row = -TOP; row < rows + BOTTOM; row++) {
    for (let col = -SIDE; col < cols + SIDE; col++) {
      const inCol = Math.min(cols - 1, Math.max(0, col));
      const inRow = Math.min(rows - 1, Math.max(0, row));
      if (inCol === col && inRow === row) continue;
      const edge = terrainAt(terrain, cols, inCol, inRow);
      let type: BorderCell['type'] = 'grass';
      if (edge === 'road' || edge === 'water') type = edge;
      // Below the map a tree would stand in front of the last row: leave one free.
      else if (row !== rows && noise(col, row, 31) < WOODED) type = 'tree';
      cells.push({ col, row, type });
    }
  }
  return cells;
}
