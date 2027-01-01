import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BEST_RUN_KEY, loadBestRun, recordRun } from './bestRun';

const run = (waves: number, timeMs = 60_000, felled = 5) => ({ waves, timeMs, felled });

describe('the best run', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('starts empty, and is replaced only by a better one', () => {
    expect(loadBestRun()).toBeNull();
    expect(recordRun(run(3))).toBe(true);
    expect(recordRun(run(2, 900_000, 99))).toBe(false);
    expect(recordRun(run(3))).toBe(false);
    expect(loadBestRun()).toEqual(run(3));
    expect(recordRun(run(3, 61_000))).toBe(true);
    expect(recordRun(run(4, 1000, 1))).toBe(true);
    expect(loadBestRun()).toEqual(run(4, 1000, 1));
  });

  it('counts as none when the save is broken or of another version', () => {
    for (const bad of [
      '{',
      '7',
      '{"v":2,"waves":3,"timeMs":1,"felled":1}',
      '{"v":1,"waves":"3"}',
    ]) {
      localStorage.setItem(BEST_RUN_KEY, bad);
      expect(loadBestRun()).toBeNull();
    }
    expect(recordRun(run(1))).toBe(true);
  });
});
