import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_LINES } from '../data/firstLines';
import {
  dueLine,
  FIRST_LINES_KEY,
  keepKnownLine,
  type KeptLine,
  loadKnownLines,
  type Situation,
} from './firstLines';
import { createInitialFortress, indexOf } from './grid';
import { createStarterRoster } from './hero';

type Hold = 'none' | 'rising' | 'done';

function situation(hold: Hold, rest: Partial<Situation> = {}, level = 1): Situation {
  const state = createInitialFortress(1);
  state.level = level;
  if (hold !== 'none') {
    state.cells[indexOf(state, 5, 6)] = {
      structureId: 'stronghold',
      ...(hold === 'rising' && { build: 0.4 }),
    };
  }
  return {
    state,
    heroes: createStarterRoster(1),
    canRaid: hold === 'done',
    breakAfterWave: null,
    aimsAssist: false,
    isVeteran: false,
    known: new Set<KeptLine>(),
    ...rest,
  };
}

const known = (...lines: KeptLine[]) => ({ known: new Set(lines) });

describe('the line that is due', () => {
  it('leads from nothing to the first raid', () => {
    expect(dueLine(situation('none'))).toBe('place');
    expect(dueLine(situation('rising'))).toBe('rising');
    expect(dueLine(situation('rising', { aimsAssist: true }))).toBe('aim');
    expect(dueLine(situation('done'))).toBe('raid');
    expect(dueLine(situation('done', known('raid')))).toBeNull();
  });

  it('sees who helps with the stronghold, and not who works elsewhere', () => {
    const now = situation('rising');
    const [hero] = now.heroes;
    hero.task = { kind: 'assistBuild', targetCol: 5, targetRow: 7 };
    expect(dueLine(now)).toBe('rising');
    hero.task = { kind: 'assistBuild', targetCol: 5, targetRow: 6 };
    expect(dueLine(now)).toBe('helped');
  });

  it('speaks of mending in the first break only', () => {
    const inBreak = (wave: number, more = {}) =>
      dueLine(situation('done', { ...known('raid'), breakAfterWave: wave, ...more }));
    expect(inBreak(1)).toBe('mend');
    expect(inBreak(2)).toBeNull();
    expect(inBreak(1, known('raid', 'mend'))).toBeNull();
  });

  it('speaks of towers from level 2 on, while there is none', () => {
    const now = situation('done', known('raid'), 2);
    expect(dueLine(now)).toBe('tower');
    expect(dueLine({ ...now, breakAfterWave: 4 })).toBe('tower');
    expect(dueLine({ ...now, ...known('raid', 'tower') })).toBeNull();
    now.state.cells[0] = { structureId: 'tower', build: 0.1 };
    expect(dueLine(now)).toBeNull();
  });

  it('spares whoever has beaten a wave the basics', () => {
    const veteran = { isVeteran: true };
    expect(dueLine(situation('none', veteran))).toBe('noStronghold');
    expect(dueLine(situation('rising', veteran))).toBe('risingAgain');
    expect(dueLine(situation('done', veteran))).toBeNull();
    expect(dueLine(situation('done', { ...veteran, breakAfterWave: 1 }))).toBeNull();
  });

  it('says to anybody when raiders have no way in', () => {
    for (const isVeteran of [false, true]) {
      expect(dueLine(situation('done', { isVeteran, canRaid: false }))).toBe('noWayIn');
    }
  });
});

it('fits two lines above the footer', () => {
  for (const text of Object.values(FIRST_LINES)) {
    const lines = text.split('\n');
    expect(lines.length).toBeLessThanOrEqual(2);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(36);
  }
});

describe('what was done or seen', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is kept', () => {
    expect(loadKnownLines().size).toBe(0);
    keepKnownLine('raid');
    keepKnownLine('tower');
    keepKnownLine('raid');
    expect([...loadKnownLines()].sort()).toEqual(['raid', 'tower']);
  });

  it('is nothing when the save is broken, and unknown words are left out', () => {
    for (const bad of ['{', '7', 'null', '{"v":2,"known":["raid"]}', '{"v":1,"known":"raid"}']) {
      localStorage.setItem(FIRST_LINES_KEY, bad);
      expect(loadKnownLines().size).toBe(0);
    }
    localStorage.setItem(FIRST_LINES_KEY, '{"v":1,"known":["raid","dance"]}');
    expect([...loadKnownLines()]).toEqual(['raid']);
  });
});
