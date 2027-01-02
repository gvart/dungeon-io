// @vitest-environment jsdom
import './phaserHeadless';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type FragileStage, PATIENCE_MS, SpareStage } from '../src/look/SpareStage';
import type { MapFigures, MapStage, StageParts } from '../src/scenes/fortress/MapStage';
import type { RaidState } from '../src/systems/raid';

type Handler = (...args: number[]) => void;

function fakeStage(): MapStage {
  const names = [
    ...['clearGround', 'structuresChanged', 'showGrid', 'showWay', 'syncMarks', 'refuse'],
    ...['syncHeroes', 'syncRaid', 'clearRaiders', 'showEvents', 'showSkill'],
    ...['pan', 'zoomBy', 'glideTo', 'cellAt', 'heroAt'],
  ];
  return Object.fromEntries(names.map((n) => [n, vi.fn()])) as unknown as MapStage;
}

describe('a spare map for lost graphics', () => {
  const handlers = new Map<string, { f: Handler; self: unknown }>();
  let canvas: HTMLCanvasElement;
  let fragile: FragileStage;
  let old: MapStage;
  let makeOld: ReturnType<typeof vi.fn<(parts: StageParts) => MapStage>>;
  let stage: SpareStage;

  const emit = (event: string, ...args: number[]): void => {
    const h = handlers.get(event);
    h?.f.apply(h.self, args);
  };
  const play = (ms: number): void => {
    for (let t = 0; t < ms; t += 50) emit('postupdate', 0, 50);
  };
  const happens = (type: string): boolean => canvas.dispatchEvent(new Event(type));

  beforeEach(() => {
    handlers.clear();
    const listen = (event: string, f: Handler, self: unknown): unknown =>
      handlers.set(event, { f, self });
    const off = (event: string): boolean => handlers.delete(event);
    canvas = document.createElement('canvas');
    // As the real one does: to destroy it takes the graphics away.
    const destroy = vi.fn(() => void happens('webglcontextlost'));
    fragile = Object.assign(fakeStage(), { canvas, destroy });
    old = fakeStage();
    makeOld = vi.fn(() => old);
    const parts = { scene: { events: { on: listen, once: listen, off } } };
    stage = new SpareStage(parts as unknown as StageParts, fragile, makeOld);
  });

  it('waits for graphics that come back', () => {
    happens('webglcontextlost');
    play(PATIENCE_MS - 100);
    happens('webglcontextrestored');
    play(PATIENCE_MS * 2);
    expect(makeOld).not.toHaveBeenCalled();
    stage.pan({ x: 0, y: 0 }, { x: 1, y: 1 });
    expect(fragile.pan).toHaveBeenCalledOnce();
  });

  it('does not count the time a page was in the background', () => {
    happens('webglcontextlost');
    emit('postupdate', 0, 60_000);
    expect(makeOld).not.toHaveBeenCalled();
  });

  it('goes on with the old map where the new one stopped', () => {
    const raid = {} as RaidState;
    const figures: MapFigures = { heroes: [], selectedId: 'h1', raid, isFighting: true };
    stage.showGrid(true);
    stage.syncRaid({ ...figures, raid });
    happens('webglcontextlost');
    play(PATIENCE_MS);
    expect(fragile.destroy).toHaveBeenCalledOnce();
    expect(makeOld).toHaveBeenCalledOnce();
    expect(old.showGrid).toHaveBeenCalledWith(true);
    expect(old.syncRaid).toHaveBeenCalledWith({ ...figures, raid });
    play(PATIENCE_MS * 2);
    stage.refuse(1, 2);
    expect(makeOld).toHaveBeenCalledOnce();
    expect(old.refuse).toHaveBeenCalledWith(1, 2);
    expect(fragile.refuse).not.toHaveBeenCalled();
  });

  it('ends with the scene', () => {
    emit('shutdown');
    expect(fragile.destroy).toHaveBeenCalledOnce();
    expect(handlers.size).toBe(0);
    play(PATIENCE_MS * 2);
    expect(makeOld).not.toHaveBeenCalled();
  });
});
