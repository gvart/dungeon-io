/** On-screen size of a map cell (matches the 64px source tiles, 1:1). */
export const CELL = 64;

/** Pawn radius in pixels. */
export const PAWN_RADIUS = 22;

export interface Point {
  x: number;
  y: number;
}

/** Pixel center of a cell. */
export function cellCenter(col: number, row: number): Point {
  return { x: col * CELL + CELL / 2, y: row * CELL + CELL / 2 };
}

/** Pixel position of someone who is `step.frac` of the way to another cell. */
export function stepPos(
  cols: number,
  col: number,
  row: number,
  step: { to: number; frac: number } | null
): Point {
  const from = cellCenter(col, row);
  if (!step) return from;
  const to = cellCenter(step.to % cols, Math.floor(step.to / cols));
  return {
    x: from.x + (to.x - from.x) * step.frac,
    y: from.y + (to.y - from.y) * step.frac,
  };
}
