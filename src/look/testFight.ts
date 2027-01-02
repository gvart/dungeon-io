/**
 * What the style test shows: a fortress, three heroes and nine raiders, driven by
 * the unchanged rules in `src/systems`. Pure: no engine.
 *
 * It **never writes to a save**. `loadFortress` and `loadHeroes` may migrate or
 * delete one while loading, so the saved text is only read here, and the fight
 * then runs on the objects made from that text.
 */
import type { RaidGroup } from '../data/enemies';
import type { FortressState } from '../systems/grid';
import { createStarterRoster, type Hero, idleTask } from '../systems/hero';
import { deserializeHeroes, HERO_SAVE_KEY } from '../systems/heroSave';
import { canStartRaid, type RaidState, startRaid } from '../systems/raid';
import { deserialize, SAVE_KEY, type SaveData } from '../systems/save';
import { generateTerrain, type TerrainType } from '../systems/terrain';

/** All nine raiders of the first raid at once, the heaviest moment of today's game. */
const NINE_AT_ONCE: readonly RaidGroup[] = [{ atMs: 0, enemyId: 'raider', count: 9 }];
const FIGHT_SEED = 7;
/** At this level the nine win against nobody at the buttons, and lose against both skills. */
const HERO_LEVEL = 6;

/** A walled yard with a gate on every side, two towers, a keep and the stronghold. */
export function demoSave(): SaveData {
  const special: Record<string, string> = {
    '5,8': 'tower',
    '11,8': 'tower',
    '9,8': 'gate',
    '5,12': 'gate',
    '11,12': 'gate',
    '9,14': 'gate',
  };
  const placed: SaveData['placed'] = [
    [8, 11, 'stronghold'],
    [6, 13, 'keep'],
  ];
  const cleared: number[] = [];
  for (let row = 7; row <= 15; row++) {
    for (let col = 4; col <= 12; col++) {
      cleared.push(row * 16 + col);
      const inYard = col > 5 && col < 11 && row > 8 && row < 14;
      const outside = col < 5 || col > 11 || row < 8 || row > 14;
      if (!inYard && !outside) placed.push([col, row, special[`${col},${row}`] ?? 'wall']);
    }
  }
  return { v: 2, cols: 16, rows: 24, resources: 340, level: 3, seed: 16, cleared, placed };
}

export interface TestFight {
  state: FortressState;
  terrain: TerrainType[];
  heroes: Hero[];
  raid: RaidState;
}

type ReadOnlyStorage = Pick<Storage, 'getItem'>;

function read(storage: ReadOnlyStorage, key: string): unknown {
  try {
    return JSON.parse(storage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function demoHeroes(seed: number): Hero[] {
  const posts = [
    [7, 10],
    [9, 10],
    [8, 12],
  ];
  return createStarterRoster(seed).map((hero, i) => ({
    ...hero,
    level: HERO_LEVEL,
    col: posts[i][0],
    row: posts[i][1],
  }));
}

function demoFight(): TestFight {
  const state = deserialize(demoSave())!;
  const terrain = generateTerrain(state.seed, state.cols, state.rows);
  const heroes = demoHeroes(state.seed);
  const raid = startRaid(state, terrain, heroes, FIGHT_SEED, NINE_AT_ONCE)!;
  return { state, terrain, heroes, raid };
}

/**
 * The fight to show: in the made-up fortress, or in a copy of the player's own
 * (`storage`) if there is one that can be raided.
 */
export function createTestFight(storage?: ReadOnlyStorage): TestFight {
  const state = storage ? deserialize(read(storage, SAVE_KEY)) : null;
  const heroes = storage ? deserializeHeroes(read(storage, HERO_SAVE_KEY))?.heroes : null;
  if (!state || !heroes?.length) return demoFight();
  const terrain = generateTerrain(state.seed, state.cols, state.rows);
  for (const hero of heroes) hero.task = idleTask();
  if (!canStartRaid(state, terrain)) return demoFight();
  return {
    state,
    terrain,
    heroes,
    raid: startRaid(state, terrain, heroes, FIGHT_SEED, NINE_AT_ONCE)!,
  };
}
