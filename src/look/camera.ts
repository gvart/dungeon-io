/**
 * How far the camera may look over the map. Pure: no engine. The camera looks down
 * onto its target at a fixed tilt, so what lies under a line of the screen depends
 * only on how wide the view is and how tall the screen.
 */

/** How steeply the camera looks down, in radians. */
export const TILT = (47 * Math.PI) / 180;
/** Its opening from top to bottom, in degrees. */
export const LENS = 28;
/** How far the view may look past the upper end of the map, in cells. */
const PAST_TOP = 4;
/** Ground left free between the last row and what covers the screen below it. */
const PAST_BOTTOM = 0.3;

const HALF_LENS = (LENS * Math.PI) / 360;

export interface View {
  /** Cells across the middle of the screen. */
  wide: number;
  /** Width of the screen divided by its height. */
  aspect: number;
  /** Shares of the screen's height that bars and panels cover. */
  top: number;
  bottom: number;
}

/** From the camera to its target, in cells. */
export const reachOf = (view: Pick<View, 'wide' | 'aspect'>): number =>
  view.wide / 2 / (Math.tan(HALF_LENS) * view.aspect);

/**
 * How many cells below the target the ground lies that is seen on a line of the
 * screen: 0 is its upper edge, 1 its lower one. Negative above the middle.
 */
export function groundBelow(view: Pick<View, 'wide' | 'aspect'>, line: number): number {
  const down = TILT + Math.atan((2 * line - 1) * Math.tan(HALF_LENS));
  return reachOf(view) * (Math.cos(TILT) - Math.sin(TILT) / Math.tan(down));
}

const clamp = (v: number, lo: number, hi: number): number =>
  lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v));

/**
 * The nearest allowed target. The last row can always be pulled up until it is clear
 * of what covers the lower part of the screen, at every zoom, and not much farther.
 */
export function keepInside(
  target: { x: number; z: number },
  view: View,
  cols: number,
  rows: number
): { x: number; z: number } {
  const halfWide = Math.min(view.wide, cols) / 2;
  const highest = -groundBelow(view, view.top) - PAST_TOP;
  const lowest = rows + PAST_BOTTOM - groundBelow(view, 1 - view.bottom);
  return {
    x: clamp(target.x, halfWide - 0.5, cols - halfWide + 0.5),
    // Where the whole map fits, the last row decides: a panel may cover the forest above.
    z: clamp(target.z, Math.min(highest, lowest), lowest),
  };
}
