// @vitest-environment jsdom
import './phaserHeadless';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../src/dimensions';
import type { MapCamera } from '../src/scenes/fortress/MapCamera';
import { MapInput } from '../src/scenes/fortress/MapInput';

/** Presses on the map, with Phaser's real pointer and its touch times. */

let game: Phaser.Game;
let scene: Phaser.Scene;
const onTap = vi.fn();

beforeAll(async () => {
  scene = await new Promise<Phaser.Scene>((resolve) => {
    game = new Phaser.Game({
      type: Phaser.HEADLESS,
      width: GAME_WIDTH,
      height: GAME_HEIGHT,
      audio: { noAudio: true },
      banner: false,
      scene: {
        create(this: Phaser.Scene) {
          resolve(this);
        },
      },
    });
  });
  const camera = { zoomBy: vi.fn(), panBy: vi.fn() } as unknown as MapCamera;
  new MapInput(scene, camera, { isOverUi: () => false, onMapMoved: vi.fn(), onTap });
}, 15000);

afterAll(() => game.destroy(true));

beforeEach(() => onTap.mockClear());

/** A still press of `heldMs`, while the scene's clock moves on by `clockMs`. */
function press(heldMs: number, clockMs: number): void {
  const p = scene.input.pointer1;
  p.x = 300;
  p.y = 400;
  p.isDown = true;
  p.downTime = 1000;
  scene.input.emit('pointerdown', p);
  scene.time.now += clockMs;
  p.isDown = false;
  p.upTime = 1000 + heldMs;
  scene.input.emit('pointerup', p);
}

describe('a press on the map', () => {
  it('is a tap when it is short', () => {
    press(80, 80);
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it('is still a tap when a 500 ms frame falls into it', () => {
    press(80, 500);
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it('is no tap when it is held, even if the clock has not moved yet', () => {
    press(600, 0);
    expect(onTap).not.toHaveBeenCalled();
  });
});
