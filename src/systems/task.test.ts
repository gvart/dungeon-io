import { describe, expect, it } from 'vitest';
import {
  createInitialFortress,
  type FortressState,
  indexOf,
  isUnderConstruction,
  placeStructure,
} from './grid';
import { baselineAttributes, type Hero, makePlayerHero } from './hero';
import {
  commandAssist,
  commandGather,
  commandGuard,
  commandMove,
  describeTask,
  type GatherNode,
  stepAside,
  tickWorld,
} from './task';
import { type TerrainType } from './terrain';

function grass(state: FortressState): TerrainType[] {
  return new Array<TerrainType>(state.cols * state.rows).fill('grass');
}

function hero(col: number, row: number): Hero {
  return makePlayerHero('h1', 'Worker', baselineAttributes(), col, row);
}

function run(
  state: FortressState,
  terrain: readonly TerrainType[],
  heroes: Hero[],
  nodes: GatherNode[],
  steps: number,
  dtMs = 100
): void {
  for (let i = 0; i < steps; i++) tickWorld({ state, terrain, heroes, nodes, dtMs });
}

describe('move task', () => {
  it('walks the hero to the goal and returns to idle', () => {
    const s = createInitialFortress(1);
    const t = grass(s);
    const h = hero(0, 0);
    expect(commandMove(s, t, h, 0, 4)).toBe(true);
    run(s, t, [h], [], 60);
    expect(h.col).toBe(0);
    expect(h.row).toBe(4);
    expect(h.task.kind).toBe('idle');
  });

  it('is deterministic across identical worlds', () => {
    const make = (): [FortressState, TerrainType[], Hero] => {
      const s = createInitialFortress(1);
      const t = grass(s);
      const h = hero(0, 0);
      commandMove(s, t, h, 5, 5);
      return [s, t, h];
    };
    const [s1, t1, h1] = make();
    const [s2, t2, h2] = make();
    run(s1, t1, [h1], [], 25);
    run(s2, t2, [h2], [], 25);
    expect(h1).toEqual(h2);
  });
});

describe('a building placed on a hero', () => {
  /** Two heroes at (5,5), on whom `defId` is placed; then two seconds pass. */
  function buildOn(defId: string, order?: (s: FortressState, t: TerrainType[], h: Hero) => void) {
    const s = createInitialFortress(1);
    const t = grass(s);
    const heroes = ['a', 'b'].map((id) => makePlayerHero(id, id, baselineAttributes(), 5, 5));
    order?.(s, t, heroes[0]);
    expect(placeStructure(s, t, 5, 5, defId)).toBe(true);
    stepAside(s, t, heroes, 5, 5);
    run(s, t, heroes, [], 20);
    return { s, t, heroes, cells: heroes.map((h) => [h.col, h.row]) };
  }

  it('makes those standing there step aside, each to a cell of their own', () => {
    const { s, t, heroes, cells } = buildOn('wall');
    expect(cells).toEqual([
      [5, 4],
      [6, 5],
    ]);
    expect(heroes.map((h) => h.task.kind)).toEqual(['idle', 'idle']);
    expect(commandMove(s, t, heroes[0], 0, 0)).toBe(true);
  });

  it('moves the post of a guard along', () => {
    const { heroes } = buildOn('wall', (s, t, h) => commandGuard(s, t, h, 5, 5));
    expect(heroes[0]).toMatchObject({ col: 5, row: 4 });
    expect(heroes[0].task).toMatchObject({ kind: 'guard', targetCol: 5, targetRow: 4 });
  });

  it('leaves them in a gate, and on their way', () => {
    expect(buildOn('gate').cells).toEqual([
      [5, 5],
      [5, 5],
    ]);
    const { heroes } = buildOn('wall', (s, t, h) => commandMove(s, t, h, 5, 9));
    expect(heroes[0].task).toMatchObject({ kind: 'move', targetCol: 5, targetRow: 9 });
  });

  it('leaves them where they are when all around is blocked', () => {
    const { heroes, cells } = buildOn('wall', (s, t) => {
      for (const i of [4, 6]) t[indexOf(s, i, 5)] = t[indexOf(s, 5, i)] = 'water';
    });
    expect(cells).toEqual([
      [5, 5],
      [5, 5],
    ]);
    expect(heroes.map((h) => h.task.kind)).toEqual(['idle', 'idle']);
  });
});

describe('assistBuild task', () => {
  it('completes a construction site faster than passive trickle alone', () => {
    const s = createInitialFortress(1);
    const t = grass(s);
    placeStructure(s, t, 2, 0, 'wall'); // build site
    expect(isUnderConstruction(s, 2, 0)).toBe(true);
    const h = hero(0, 0);
    expect(commandAssist(s, t, h, 2, 0)).toBe(true);
    run(s, t, [h], [], 120); // 12s
    expect(isUnderConstruction(s, 2, 0)).toBe(false);
    expect(h.task.kind).toBe('idle');
  });
});

describe('repairing', () => {
  it('makes a damaged structure whole, and then the hero is free again', () => {
    const s = createInitialFortress(1);
    const t = grass(s);
    s.cells[indexOf(s, 2, 0)] = { structureId: 'wall', damage: 30 };
    const h = hero(0, 0);
    const { exp } = h;
    expect(commandAssist(s, t, h, 2, 0)).toBe(true);
    run(s, t, [h], [], 20);
    expect(s.cells[indexOf(s, 2, 0)]!.damage).toBeLessThan(30);
    run(s, t, [h], [], 100);
    expect(s.cells[indexOf(s, 2, 0)]).toEqual({ structureId: 'wall' });
    expect(h.task.kind).toBe('idle');
    expect(h.exp).toBe(exp);
  });

  it('follows on building, when the site was hit', () => {
    const s = createInitialFortress(1);
    const t = grass(s);
    s.cells[indexOf(s, 2, 0)] = { structureId: 'wall', build: 0.9, damage: 30 };
    const h = hero(0, 0);
    commandAssist(s, t, h, 2, 0);
    run(s, t, [h], [], 150);
    expect(s.cells[indexOf(s, 2, 0)]).toEqual({ structureId: 'wall' });
  });

  it('is refused where nothing is damaged, and never happens by itself', () => {
    const s = createInitialFortress(1);
    const t = grass(s);
    s.cells[indexOf(s, 2, 0)] = { structureId: 'wall' };
    expect(commandAssist(s, t, hero(0, 0), 2, 0)).toBe(false);
    s.cells[indexOf(s, 2, 0)] = { structureId: 'wall', damage: 30 };
    run(s, t, [], [], 100);
    expect(s.cells[indexOf(s, 2, 0)]!.damage).toBe(30);
  });
});

describe('gather task', () => {
  it('accrues resources, depletes the node, and clears the cell', () => {
    const s = createInitialFortress(1);
    const t = grass(s);
    const node: GatherNode = { col: 3, row: 3, remaining: 3 };
    const startResources = s.resources;
    const h = hero(0, 0);
    expect(commandGather(s, t, h, node)).toBe(true);
    run(s, t, [h], [node], 200); // plenty of time
    expect(s.resources).toBe(startResources + 3);
    expect(h.task.kind).toBe('idle');
    expect(s.cleared).toContain(indexOf(s, 3, 3));
  });

  it('reports the depleted cell once so the renderer can erase it', () => {
    const s = createInitialFortress(1);
    const t = grass(s);
    const node: GatherNode = { col: 3, row: 3, remaining: 2 };
    const h = hero(0, 0);
    commandGather(s, t, h, node);
    const reported: number[] = [];
    for (let i = 0; i < 200; i++) {
      const { depletedCells } = tickWorld({
        state: s,
        terrain: t,
        heroes: [h],
        nodes: [node],
        dtMs: 100,
      });
      reported.push(...depletedCells);
    }
    expect(reported).toEqual([indexOf(s, 3, 3)]);
  });
});

describe('describeTask', () => {
  it('tells building from repairing', () => {
    const s = createInitialFortress(1);
    const t = grass(s);
    const h = hero(0, 0);
    s.cells[indexOf(s, 3, 3)] = { structureId: 'wall', build: 0 };
    expect(commandAssist(s, t, h, 3, 3)).toBe(true);
    expect(describeTask(s, h, false)).toBe('Building');
    s.cells[indexOf(s, 3, 3)] = { structureId: 'wall', damage: 20 };
    expect(describeTask(s, h, false)).toBe('Repairing');
  });

  it('tells the way to a post from standing there', () => {
    const s = createInitialFortress(1);
    const t = grass(s);
    const h = hero(0, 0);
    expect(commandGuard(s, t, h, 0, 3)).toBe(true);
    expect(describeTask(s, h, false)).toBe('Walking to the post');
    run(s, t, [h], [], 60);
    expect(describeTask(s, h, true)).toBe('On guard');
  });

  it('says that a hero without orders defends in a fight', () => {
    const s = createInitialFortress(1);
    expect(describeTask(s, hero(0, 0), true)).toBe('Defending');
    expect(describeTask(s, hero(0, 0), false)).toBe('Waiting for orders');
  });
});
