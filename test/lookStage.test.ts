// @vitest-environment jsdom
import './phaserHeadless';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Arrow, Hurt, Mark, Pawn } from '../src/look/MapView';
import { LookStage } from '../src/look/LookStage';
import type { MapFigures, StageParts } from '../src/scenes/fortress/MapStage';
import { createInitialFortress, type FortressState, structureHealth } from '../src/systems/grid';
import { createStarterRoster, type Hero } from '../src/systems/hero';
import type { Raider, RaidState } from '../src/systems/raid';
import type { TerrainType } from '../src/systems/terrain';

/** Without WebGL: only what the stage asks the view to draw. */
const drawn = vi.hoisted(() => ({
  heroes: [] as Pawn[],
  raiders: [] as Pawn[],
  marks: [] as Mark[],
  hurt: [] as Hurt[],
  structures: 0,
}));
vi.mock('../src/look/MapView', () => ({
  MapView: class {
    canvas = document.createElement('canvas');
    resize(): void {}
    leaveRoom(): void {}
    lookAt(): void {}
    syncStructures(): void {
      drawn.structures++;
    }
    setMarks(marks: Mark[]): void {
      drawn.marks = marks;
    }
    setHurt(hurt: Hurt[]): void {
      drawn.hurt = hurt;
    }
    render(heroes: Pawn[], raiders: Pawn[], _: Arrow[]): void {
      Object.assign(drawn, { heroes, raiders });
    }
    screenAt(x: number, _y: number, z: number): { x: number; y: number } {
      return { x: x * 40, y: z * 40 };
    }
    groundAt(x: number, y: number): { x: number; z: number } {
      return { x: x / 40, z: y / 40 };
    }
  },
}));

const raider = (id: string, hp: number, col: number): Raider =>
  ({ id, hp, col, row: 2, step: null, cooldownMs: 0, def: { id: 'runner', hp: 10 } }) as Raider;
const raidOf = (raiders: Raider[]): RaidState =>
  ({ raiders, fighters: [] }) as unknown as RaidState;

describe('the real fortress in the new look', () => {
  let stage: LookStage;
  let state: FortressState;
  let heroes: Hero[];
  let tweens: { timeScale: number };
  let frame: (time: number, dtMs: number) => void;

  const figures = (more: Partial<MapFigures> = {}): MapFigures => ({
    heroes,
    selectedId: null,
    raid: null,
    isFighting: false,
    ...more,
  });
  const play = (ms: number): void => {
    for (let t = 0; t < ms; t += 20) frame(0, 20);
  };

  beforeEach(() => {
    state = createInitialFortress(1);
    const terrain = new Array<TerrainType>(state.cols * state.rows).fill('grass');
    heroes = createStarterRoster(1);
    heroes.forEach((h, i) => Object.assign(h, { col: 2 + i * 2, row: 4 }));
    const canvas = document.createElement('canvas');
    Object.defineProperty(canvas, 'clientWidth', { value: 720 });
    document.body.replaceChildren(canvas);
    tweens = { timeScale: 1 };
    const scene = {
      tweens,
      game: { canvas },
      cameras: { main: { setBackgroundColor: vi.fn() } },
      add: { container: () => ({ cameraFilter: 0, add: vi.fn() }) },
      scale: { on: vi.fn(), off: vi.fn() },
      events: {
        on: (_: string, f: typeof frame, self: unknown) => (frame = f.bind(self)),
        once: vi.fn(),
        off: vi.fn(),
      },
    };
    const parts = { scene, state, terrain, uiCamera: { id: 2 }, insets: { top: 0, bottom: 0 } };
    stage = new LookStage(parts as unknown as StageParts);
  });

  it('lies under the canvas of the menus', () => {
    expect(document.body.children).toHaveLength(2);
    expect((document.body.firstChild as HTMLElement).style.pointerEvents).toBe('none');
  });

  it('draws unhurt heroes without a bar, and finds them by a tap', () => {
    stage.syncHeroes(figures());
    play(40);
    expect(drawn.heroes).toHaveLength(heroes.length);
    expect(drawn.heroes[0].health).toBeNull();
    expect(stage.heroAt(2.5 * 40, 4.5 * 40)).toBe(heroes[0].id);
    expect(stage.heroAt(9 * 40, 9 * 40)).toBeNull();
    expect(stage.cellAt(3.2 * 40, 5.9 * 40)).toEqual({ col: 3, row: 5 });
    expect(stage.cellAt(-5, 20)).toBeNull();
  });

  it('lets a walking hero walk on when a tap syncs between two steps', () => {
    const walk = (stepFrac: number): void => {
      const to = 4 * state.cols + 3;
      heroes[0].task = { kind: 'move', path: [4 * state.cols + 2, to], stepFrac } as Hero['task'];
      stage.syncHeroes(figures());
    };
    walk(0.1);
    play(100);
    walk(0.3);
    play(40);
    stage.syncHeroes(figures({ selectedId: heroes[0].id }));
    play(20);
    expect(drawn.heroes[0].walked).not.toBeNull();
    expect(drawn.heroes[0].selected).toBe(true);
  });

  it('does not take the raiders of a new wave for those of the last one', () => {
    const first = raidOf([raider('r1', 0, 3)]);
    stage.syncRaid({ ...figures({ isFighting: true }), raid: first });
    play(1200);
    expect(drawn.raiders).toHaveLength(0);
    stage.clearRaiders();
    stage.syncRaid({ ...figures(), raid: first });
    play(100);
    expect(drawn.raiders).toHaveLength(0);
    stage.syncRaid({ ...figures({ isFighting: true }), raid: raidOf([raider('r1', 10, 3)]) });
    play(40);
    expect(drawn.raiders).toMatchObject([{ kind: 'runner', fallen: 0 }]);
  });

  it('draws the structures anew only when one of them looks different', () => {
    state.cells[20] = { structureId: 'wall' };
    stage.structuresChanged();
    const before = drawn.structures;
    stage.syncMarks(false);
    expect(drawn.structures).toBe(before);
    state.cells[20].damage = 1e6;
    stage.syncMarks(false);
    stage.syncMarks(false);
    expect(drawn.structures).toBe(before + 1);
  });

  it('shows the first scratch of a wall, and no bar on a whole one', () => {
    state.cells[20] = { structureId: 'wall', damage: 1 };
    state.cells[21] = { structureId: 'wall' };
    stage.syncMarks(false);
    const [col, row] = [20 % state.cols, Math.floor(20 / state.cols)];
    expect(drawn.hurt).toEqual([{ col, row, health: structureHealth(state.cells[20]) }]);
    expect(drawn.hurt[0].health).toBeLessThan(1);
  });

  it('marks a refused cell for a moment', () => {
    stage.refuse(4, 5);
    play(40);
    expect(drawn.marks).toMatchObject([{ name: 'blocked', col: 4, row: 5 }]);
    play(300);
    expect(drawn.marks).toHaveLength(0);
  });

  it('keeps up with a fight at double speed', () => {
    const walked = (speed: number): number => {
      tweens.timeScale = speed;
      const to = 4 * state.cols + 3;
      const walk = (stepFrac: number): void => {
        heroes[0].task = { kind: 'move', path: [to - 1, to], stepFrac } as Hero['task'];
        stage.syncHeroes(figures());
      };
      walk(0);
      play(100);
      walk(0.4);
      play(20);
      return drawn.heroes[0].x;
    };
    expect(walked(2)).toBeGreaterThan(walked(1));
  });
});
