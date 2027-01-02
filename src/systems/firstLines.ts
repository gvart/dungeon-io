/**
 * Which line helps the player on right now, in the first minutes of the game and
 * whenever no raid is possible. Framework-free.
 *
 * What was done or seen has a small save of its own, so that it is not said again.
 */

import type { FirstLine } from '../data/firstLines';
import { getStructure, STRONGHOLD_ID } from '../data/structures';
import type { FortressState } from './grid';
import type { Hero } from './hero';

export const FIRST_LINES_KEY = 'fortgion.lines.v1';
const FIRST_LINES_VERSION = 1;

/** The lines that go for good: `raid` once a raid began, the others once seen. */
const KEPT = ['raid', 'mend', 'tower'] as const;
export type KeptLine = (typeof KEPT)[number];

export interface Situation {
  state: FortressState;
  heroes: readonly Hero[];
  /** Whether a raid could begin. */
  canRaid: boolean;
  /** The wave before the break that is under way, or null outside of a run. */
  breakAfterWave: number | null;
  /** Whether the next tap on the map tells a hero what to assist with. */
  aimsAssist: boolean;
  /** Whether a wave was beaten before this visit, so that the basics are known. */
  isVeteran: boolean;
  /** What was done or seen before this visit, and the raid begun in it. */
  known: ReadonlySet<KeptLine>;
}

/** The one line that is due outside of a fight, or null. */
export function dueLine(now: Situation): FirstLine | null {
  const { state, isVeteran, known } = now;
  const at = state.cells.findIndex((c) => c?.structureId === STRONGHOLD_ID);
  if (at < 0) return isVeteran ? 'noStronghold' : 'place';
  if (state.cells[at]!.build !== undefined) {
    if (isVeteran) return 'risingAgain';
    if (now.aimsAssist) return 'aim';
    return isHelped(now, at) ? 'helped' : 'rising';
  }
  if (now.breakAfterWave !== null) {
    if (now.breakAfterWave === 1 && !isVeteran && !known.has('mend')) return 'mend';
  } else if (!now.canRaid) {
    return 'noWayIn';
  } else if (!isVeteran && !known.has('raid')) {
    return 'raid';
  }
  const wantsTower =
    state.level >= getStructure('tower')!.requiredLevel &&
    !state.cells.some((c) => c?.structureId === 'tower');
  return wantsTower && !known.has('tower') ? 'tower' : null;
}

/** Whether a hero is at work on the structure in a cell, or on the way there. */
function isHelped({ state, heroes }: Situation, cell: number): boolean {
  return heroes.some(
    ({ task }) =>
      task.kind === 'assistBuild' &&
      task.targetCol === cell % state.cols &&
      task.targetRow === Math.floor(cell / state.cols)
  );
}

export function isKept(line: FirstLine): line is KeptLine {
  return (KEPT as readonly FirstLine[]).includes(line);
}

/** What was done or seen so far; nothing if the save is missing or broken. */
export function loadKnownLines(): Set<KeptLine> {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(FIRST_LINES_KEY) ?? 'null');
    const { v, known } = (data ?? {}) as Record<string, unknown>;
    if (v !== FIRST_LINES_VERSION || !Array.isArray(known)) return new Set();
    return new Set(KEPT.filter((line) => known.includes(line)));
  } catch {
    return new Set();
  }
}

export function keepKnownLine(line: KeptLine): void {
  const known = loadKnownLines();
  if (known.has(line)) return;
  try {
    localStorage.setItem(
      FIRST_LINES_KEY,
      JSON.stringify({ v: FIRST_LINES_VERSION, known: [...known, line] })
    );
  } catch {
    // Storage full or blocked: the line comes again next time.
  }
}
