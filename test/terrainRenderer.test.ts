// @vitest-environment jsdom
import './phaserHeadless';
import { describe, expect, it } from 'vitest';
import Phaser from 'phaser';
import { TerrainRenderer } from '../src/scenes/fortress/TerrainRenderer';
import type { TerrainType } from '../src/systems/terrain';

/** A phone can take the WebGL context away: the ground texture is then empty. */

const CELL = 64;
const MAP: TerrainType[] = ['grass', 'tree', 'rock', 'water', 'road', 'tree'];
const COLS = 3;

/** Stands in for the ground texture and remembers what is stamped on each cell. */
class FakeTexture extends Phaser.Events.EventEmitter {
  readonly cells = new Map<string, string[]>();
  setOrigin = (): this => this;
  setDepth = (): this => this;
  draw(key: string, x: number, y: number): void {
    const at = `${x / CELL},${y / CELL}`;
    this.cells.set(at, [...(this.cells.get(at) ?? []), key]);
  }
}

function make(cleared: number[]) {
  const renderer = new Phaser.Events.EventEmitter();
  const rt = new FakeTexture();
  const scene = {
    game: { renderer },
    add: { renderTexture: () => rt },
    textures: { exists: () => true },
  } as unknown as Phaser.Scene;
  const parent = { add: () => {} } as unknown as Phaser.GameObjects.Container;
  const view = new TerrainRenderer(scene, parent, MAP, COLS, 2, CELL, cleared);
  const loseAndRestore = () => {
    rt.cells.clear();
    renderer.emit(Phaser.Renderer.Events.RESTORE_WEBGL);
  };
  return { rt, view, loseAndRestore };
}

describe('the ground after a lost graphics context', () => {
  it('is stamped again just as it was, every time', () => {
    const { rt, loseAndRestore } = make([2]);
    const before = new Map(rt.cells);
    expect(before.size).toBe(MAP.length);
    loseAndRestore();
    expect(rt.cells).toEqual(before);
    loseAndRestore();
    expect(rt.cells).toEqual(before);
  });

  it('does not bring back a tree cleared since loading', () => {
    const { rt, view, loseAndRestore } = make([]);
    const grass = rt.cells.get('0,0');
    expect(rt.cells.get('1,0')).not.toEqual(grass);
    view.eraseCell(1, 0);
    loseAndRestore();
    expect(rt.cells.get('1,0')).toEqual(grass);
    expect(rt.cells.get('2,1')).not.toEqual(grass);
  });

  it('is left alone once the texture is destroyed', () => {
    const { rt, loseAndRestore } = make([]);
    rt.emit(Phaser.GameObjects.Events.DESTROY);
    loseAndRestore();
    expect(rt.cells.size).toBe(0);
  });
});
