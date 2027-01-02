import type { Colour } from './palette';

/** Numbers that rise over a unit or a building when it is hit or healed. */

export const NUMBER_MS = 800;
/** Blows on one target within this time count into one number. */
const JOIN_MS = 450;
/** A number that grew stays at least this much longer, so that it can be read. */
const REST_MS = 600;
const RISE = 30;
const LINE = 18;
const NEAR = 26;

export interface NumberAt {
  /** What was hit and how: two with the same key may become one. */
  key: string;
  x: number;
  y: number;
  amount: number;
  /** Written before and after the amount, such as `+` or `!`. */
  before?: string;
  after?: string;
  colour: Colour;
}

export interface RisingNumber extends NumberAt {
  ageMs: number;
  /** Since its first blow; unlike `ageMs` it never goes back. */
  sinceMs: number;
}

/** Count a blow into the number over its target, or begin a new one. Returns the number. */
export function addNumber(list: RisingNumber[], next: NumberAt): RisingNumber {
  const open = list.find((n) => n.key === next.key && n.sinceMs < JOIN_MS);
  if (open) {
    open.amount += next.amount;
    open.ageMs = Math.min(open.ageMs, NUMBER_MS - REST_MS);
    // A critical hit keeps its mark when plain blows follow.
    if (next.after) [open.after, open.colour] = [next.after, next.colour];
    return open;
  }
  let { y } = next;
  // Over other targets close by: each next one starts higher.
  const near = list.filter((n) => Math.abs(n.x - next.x) < NEAR);
  while (near.some((n) => Math.abs(heightOf(n) - y) < LINE)) y -= LINE;
  const fresh = { ...next, y, ageMs: 0, sinceMs: 0 };
  list.push(fresh);
  return fresh;
}

/** Where a number is on the screen now, from above. */
export const heightOf = (n: RisingNumber): number => n.y - (n.ageMs / NUMBER_MS) * RISE;

export const textOf = (n: NumberAt): string =>
  `${n.before ?? ''}${Math.round(n.amount)}${n.after ?? ''}`;
