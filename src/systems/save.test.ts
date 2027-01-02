import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STARTING_RESOURCES, STRONGHOLD_ID } from '../data/structures';
import { advanceBuild, createInitialFortress, getCell, placeStructure } from './grid';
import { type TerrainType } from './terrain';
import {
  clearSave,
  deserialize,
  loadFortress,
  loadOrCreateFortress,
  SAVE_KEY,
  saveFortress,
  serialize,
} from './save';

const V2_KEY = 'fortgion.save.v2';
const V1_KEY = 'fortgion.save.v1';

/** Minimal in-memory localStorage stub for the node test environment. */
class LocalStorageStub {
  private store = new Map<string, string>();
  getItem(k: string): string | null {
    return this.store.has(k) ? this.store.get(k)! : null;
  }
  setItem(k: string, v: string): void {
    this.store.set(k, v);
  }
  removeItem(k: string): void {
    this.store.delete(k);
  }
  clear(): void {
    this.store.clear();
  }
}

function grassTerrain(cols: number, rows: number): TerrainType[] {
  return new Array<TerrainType>(cols * rows).fill('grass');
}

beforeEach(() => {
  (globalThis as unknown as { localStorage: LocalStorageStub }).localStorage =
    new LocalStorageStub();
});

afterEach(() => {
  clearSave();
});

describe('serialize / deserialize', () => {
  it('round-trips placed structures (incl. stronghold), seed, level, cleared', () => {
    const s = createInitialFortress(99);
    const t = grassTerrain(s.cols, s.rows);
    placeStructure(s, t, 2, 2, STRONGHOLD_ID);
    placeStructure(s, t, 0, 0, 'wall');
    s.level = 2;
    s.cleared.push(5);
    const back = deserialize(serialize(s));
    expect(back).not.toBeNull();
    expect(back!.resources).toBe(s.resources);
    expect(back!.seed).toBe(99);
    expect(back!.level).toBe(2);
    expect(back!.cleared).toEqual([5]);
    // Freshly placed structures are build sites (build: 0) and round-trip as such.
    expect(getCell(back!, 2, 2)).toEqual({ structureId: STRONGHOLD_ID, build: 0 });
    expect(getCell(back!, 0, 0)).toEqual({ structureId: 'wall', build: 0 });
  });

  it('round-trips in-progress and completed construction', () => {
    const s = createInitialFortress(1);
    const t = grassTerrain(s.cols, s.rows);
    placeStructure(s, t, 1, 1, 'wall'); // build: 0
    advanceBuild(s, 1, 1, 0.5); // build: 0.5
    placeStructure(s, t, 3, 3, 'wall');
    advanceBuild(s, 3, 3, 1); // complete -> plain {structureId}
    const back = deserialize(serialize(s))!;
    expect(getCell(back, 1, 1)).toEqual({ structureId: 'wall', build: 0.5 });
    expect(getCell(back, 3, 3)).toEqual({ structureId: 'wall' });
  });

  it('loads legacy length-3 placed tuples as completed structures', () => {
    const back = deserialize({
      v: 2,
      cols: 16,
      rows: 24,
      resources: 100,
      level: 1,
      seed: 1,
      cleared: [],
      placed: [[0, 0, 'wall']],
    })!;
    expect(back).not.toBeNull();
    expect(getCell(back, 0, 0)).toEqual({ structureId: 'wall' });
  });

  it('round-trips damage, on finished structures and on building sites', () => {
    const s = createInitialFortress(1);
    s.cells[3] = { structureId: 'wall', damage: 12.5 };
    s.cells[4] = { structureId: 'gate', build: 0.5, damage: 10 };
    const back = deserialize(JSON.parse(JSON.stringify(serialize(s))))!;
    expect(back.cells).toEqual(s.cells);
  });

  it('rejects wrong-version or malformed data', () => {
    expect(deserialize(null)).toBeNull();
    expect(deserialize({ v: 1, cols: 7, rows: 9, resources: 0, placed: [] })).toBeNull();
    expect(deserialize({ v: 2, cols: 16 })).toBeNull();
  });
});

describe('saveFortress / loadFortress', () => {
  it('persists and restores via localStorage', () => {
    const s = createInitialFortress(7);
    const t = grassTerrain(s.cols, s.rows);
    placeStructure(s, t, 2, 1, 'wall');
    saveFortress(s);
    const loaded = loadFortress();
    expect(loaded).not.toBeNull();
    expect(getCell(loaded!, 2, 1)).toEqual({ structureId: 'wall', build: 0 });
    expect(loaded!.seed).toBe(7);
  });

  it('returns null when nothing is saved', () => {
    expect(loadFortress()).toBeNull();
  });

  it('clears and returns null on corrupt JSON', () => {
    localStorage.setItem(SAVE_KEY, '{ not json');
    expect(loadFortress()).toBeNull();
    expect(localStorage.getItem(SAVE_KEY)).toBeNull();
  });

  /** As version 2 wrote it: a finished stronghold, a wall, a tower half built. */
  const V2_SAVE =
    '{"v":2,"cols":16,"rows":24,"resources":85,"level":2,"seed":4242,"cleared":[17,33],' +
    '"placed":[[8,11,"stronghold"],[7,10,"wall"],[9,10,"tower",0.5]]}';

  it('migrates a v2 save whole, with nothing damaged', () => {
    localStorage.setItem(V2_KEY, V2_SAVE);
    const loaded = loadFortress()!;
    expect(loaded).toMatchObject({ resources: 85, level: 2, seed: 4242, cleared: [17, 33] });
    expect(getCell(loaded, 8, 11)).toEqual({ structureId: 'stronghold' });
    expect(getCell(loaded, 7, 10)).toEqual({ structureId: 'wall' });
    expect(getCell(loaded, 9, 10)).toEqual({ structureId: 'tower', build: 0.5 });
    loaded.resources = 86;
    saveFortress(loaded);
    expect(loadFortress()).toEqual(loaded); // now from the new save
    expect(localStorage.getItem(V2_KEY)).toBe(V2_SAVE);
  });

  it('goes back to the v2 save when the new one cannot be read, but not to a broken one', () => {
    localStorage.setItem(V2_KEY, V2_SAVE);
    localStorage.setItem(SAVE_KEY, '{ not json');
    expect(loadFortress()).toMatchObject({ resources: 85, seed: 4242 });
    localStorage.setItem(V2_KEY, '{ not json');
    localStorage.setItem(SAVE_KEY, '{ not json');
    expect(loadFortress()).toBeNull();
    expect(localStorage.getItem(V2_KEY)).toBeNull();
  });

  it('keeps the v2 save while the new one cannot be written', () => {
    localStorage.setItem(V2_KEY, V2_SAVE);
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(loadFortress()!.seed).toBe(4242);
    expect(localStorage.getItem(V2_KEY)).toBe(V2_SAVE);
  });

  it('migrates a legacy v1 save: keeps resources, starts fresh', () => {
    localStorage.setItem(
      V1_KEY,
      JSON.stringify({ v: 1, cols: 7, rows: 9, resources: 73, placed: [[0, 0, 'wall']] })
    );
    const loaded = loadFortress();
    expect(loaded).not.toBeNull();
    expect(loaded!.resources).toBe(73);
    expect(loaded!.cols).toBe(createInitialFortress().cols);
    expect(loaded!.cells.filter((c) => c !== null)).toHaveLength(0);
    // v1 key is consumed and a new save written.
    expect(localStorage.getItem(V1_KEY)).toBeNull();
    expect(localStorage.getItem(SAVE_KEY)).not.toBeNull();
  });

  it('loadOrCreateFortress falls back to a fresh fortress', () => {
    const s = loadOrCreateFortress();
    expect(s.resources).toBe(STARTING_RESOURCES);
    expect(s.cells.filter((c) => c !== null)).toHaveLength(0);
  });
});
