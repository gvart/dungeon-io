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

/** Longer than any rank stands behind, at one cell in ten ticks. */
const TRAIL_TICKS = 30;

/** The way of a unit between the last two ticks of the rules, and lately. */
export interface Walk {
  from: Point;
  to: Point;
  walking: boolean;
  /** In cells, since it was first seen: it moves the legs. */
  walked: number;
  /** The places it has come along lately, the newest last. */
  trail: Point[];
}

/** The unit stays where it is, until it is seen walking again. */
export function rest(w: Walk): void {
  w.from = w.to;
  w.walking = false;
}

/** The unit is at `at` after a tick. */
export function walkTo(w: Walk, at: Point): void {
  const went = Math.hypot(at.x - w.to.x, at.z - w.to.z);
  w.from = w.to;
  w.to = at;
  w.walking = went > 0.001;
  w.walked += went;
  if (w.walking) w.trail = [...w.trail.slice(-TRAIL_TICKS), at];
}

const ABREAST = 3;
const SIDE_STEP = 0.56;
const RANK_STEP = 0.62;

/** The place `distance` cells back along a trail (newest place last), and the way on from there. */
function backAlong(trail: readonly Point[], distance: number): { at: Point; way: Point } {
  let way = { x: 0, z: 1 };
  for (let i = trail.length - 1; i > 0; i--) {
    const [a, b] = [trail[i - 1], trail[i]];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length === 0) continue;
    way = { x: (b.x - a.x) / length, z: (b.z - a.z) / length };
    if (distance <= length) {
      return { at: { x: b.x - way.x * distance, z: b.z - way.z * distance }, way };
    }
    distance -= length;
  }
  return { at: trail[0], way };
}

/**
 * How far each unit stands off its place, so that a band on one cell looks like a
 * band: three abreast, the next rank behind them on the way they came. The rules
 * let any number share a cell; this is only for the eye.
 */
export function inRanks(trails: readonly (readonly Point[])[]): Point[] {
  const taken = new Map<string, number>();
  return trails.map((trail) => {
    const here = trail[trail.length - 1];
    const cell = `${Math.floor(here.x)},${Math.floor(here.z)}`;
    const nth = taken.get(cell) ?? 0;
    taken.set(cell, nth + 1);
    const { at, way } = backAlong(trail, Math.floor(nth / ABREAST) * RANK_STEP);
    const side = [0, -1, 1][nth % ABREAST] * SIDE_STEP;
    return { x: at.x - way.z * side - here.x, z: at.z + way.x * side - here.z };
  });
}
