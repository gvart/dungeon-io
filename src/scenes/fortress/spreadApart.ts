import { CELL, type Point } from './cells';

/** Two units are drawn at least this far apart: a health bar is 48 px wide. */
const MIN_GAP = 46;
/** Nobody is drawn farther than this from the true place, and so stays in the cell. */
const MAX_SHIFT = CELL * 0.4;
const ROUNDS = 4;

/**
 * Move points that are too close to each other a little apart, for drawing only.
 * Works on all pairs at once, so the same points always give the same picture.
 */
export function spreadApart(points: readonly Point[]): Point[] {
  const shifted = points.map((p) => ({ ...p }));
  for (let round = 0; round < ROUNDS; round++) {
    const push = points.map(() => ({ x: 0, y: 0 }));
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        let dx = shifted[j].x - shifted[i].x;
        let dy = shifted[j].y - shifted[i].y;
        const gap = Math.hypot(dx, dy);
        if (gap >= MIN_GAP) continue;
        if (gap < 1) {
          // On one spot: fan out, each pair in a direction of its own.
          const angle = (i * 2 + j) * 2.4;
          dx = Math.cos(angle);
          dy = Math.sin(angle);
        } else {
          dx /= gap;
          dy /= gap;
        }
        const half = (MIN_GAP - gap) / 2;
        push[i].x -= dx * half;
        push[i].y -= dy * half;
        push[j].x += dx * half;
        push[j].y += dy * half;
      }
    }
    shifted.forEach((p, i) => {
      const x = p.x + push[i].x - points[i].x;
      const y = p.y + push[i].y - points[i].y;
      const far = Math.max(1, Math.hypot(x, y) / MAX_SHIFT);
      p.x = points[i].x + x / far;
      p.y = points[i].y + y / far;
    });
  }
  return shifted;
}
