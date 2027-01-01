/** Small pure helpers that turn the state of the rules into places and directions. */
import type { Fighter } from '../systems/raid';

export interface Point {
  x: number;
  z: number;
}

export const isHeroUp = (f: Fighter): boolean => f.hp > 0;

/** A step of the raid (`to`, a flat cell) or of an order (`path`, flat cells). */
type Step = { to: number; frac: number } | { path?: number[]; stepFrac?: number } | null;

/** The middle of the unit in cells, part of the way into the next cell while it walks. */
export function placeOf(at: { col: number; row: number }, step: Step, cols: number): Point {
  let to: number | undefined;
  let frac = 0;
  if (step && 'to' in step) ({ to, frac } = step);
  else if (step && 'path' in step) [to, frac] = [step.path?.[1], step.stepFrac ?? 0];
  const x = at.col + 0.5;
  const z = at.row + 0.5;
  if (to === undefined) return { x, z };
  return {
    x: x + ((to % cols) + 0.5 - x) * frac,
    z: z + (Math.floor(to / cols) + 0.5 - z) * frac,
  };
}

/**
 * Where a unit looks next: along its way, or at the nearest foe within reach. It
 * turns a part of the way each frame, always around the shorter side.
 */
export function pawnTurn(
  turn: number,
  s: { from: Point; to: Point; walking: boolean },
  foes: readonly Point[]
): number {
  let dx = s.to.x - s.from.x;
  let dz = s.to.z - s.from.z;
  if (!s.walking) {
    const foe = foes
      .map((p) => ({ dx: p.x - s.to.x, dz: p.z - s.to.z }))
      .filter((d) => Math.hypot(d.dx, d.dz) < 1.6)
      .sort((a, b) => Math.hypot(a.dx, a.dz) - Math.hypot(b.dx, b.dz))[0];
    if (!foe) return turn;
    ({ dx, dz } = foe);
  }
  const goal = Math.atan2(dx, dz);
  const around = Math.atan2(Math.sin(goal - turn), Math.cos(goal - turn));
  return turn + around * 0.25;
}

/** Places for units that share a cell, the first one nearly in its middle. */
const SLOTS: readonly Point[] = [
  { x: 0.02, z: 0.08 },
  { x: -0.4, z: -0.02 },
  { x: 0.42, z: -0.06 },
  { x: -0.2, z: -0.36 },
  { x: 0.24, z: -0.4 },
  { x: -0.24, z: 0.42 },
  { x: 0.22, z: 0.44 },
  { x: 0.5, z: 0.36 },
  { x: -0.52, z: 0.36 },
];

/**
 * How far each unit stands off its place, so that a band on one cell looks like a
 * band. The rules let any number share a cell; this is only for the eye.
 */
export function spreadOut(places: readonly Point[]): Point[] {
  const taken = new Map<string, number>();
  return places.map(({ x, z }) => {
    const cell = `${Math.floor(x)},${Math.floor(z)}`;
    const nth = taken.get(cell) ?? 0;
    taken.set(cell, nth + 1);
    return SLOTS[nth % SLOTS.length];
  });
}
