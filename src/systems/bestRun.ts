/**
 * The best run so far, in a save of its own: small, versioned, and apart from the
 * fortress and the heroes, so that a broken one costs nothing but the record.
 */

export const BEST_RUN_KEY = 'fortgion.best.v1';
const BEST_RUN_VERSION = 1;

export interface RunScore {
  /** Waves beaten. */
  waves: number;
  timeMs: number;
  felled: number;
}

/** More waves win; then the longer stand, then more raiders felled. */
export function isBetterRun(a: RunScore, b: RunScore): boolean {
  return (a.waves - b.waves || a.timeMs - b.timeMs || a.felled - b.felled) > 0;
}

export function loadBestRun(): RunScore | null {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(BEST_RUN_KEY) ?? 'null');
    if (typeof data !== 'object' || data === null) return null;
    const { v, waves, timeMs, felled } = data as Record<string, unknown>;
    const numbers = [waves, timeMs, felled];
    if (v !== BEST_RUN_VERSION) return null;
    if (!numbers.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)) return null;
    return { waves, timeMs, felled } as RunScore;
  } catch {
    return null;
  }
}

/** Keep a run if it is the best so far; returns whether it is. */
export function recordRun(run: RunScore): boolean {
  const best = loadBestRun();
  if (best && !isBetterRun(run, best)) return false;
  const { waves, timeMs, felled } = run;
  try {
    localStorage.setItem(
      BEST_RUN_KEY,
      JSON.stringify({ v: BEST_RUN_VERSION, waves, timeMs, felled })
    );
  } catch {
    // Storage full or blocked: the run still counts on this screen.
  }
  return true;
}
