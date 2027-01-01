// @vitest-environment jsdom
import './phaserHeadless';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../src/dimensions';
import { MapCamera } from '../src/scenes/fortress/MapCamera';

/** The real camera on a map of the fortress's size, with UI above and below. */

const MAP_W = 16 * 64;
const MAP_H = 24 * 64;
const INSETS = { top: 174, bottom: 200 };
const FAR = 100_000;

let game: Phaser.Game;
let scene: Phaser.Scene;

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
}, 15000);

afterAll(() => game.destroy(true));

function make(): { cam: Phaser.Cameras.Scene2D.Camera; map: MapCamera } {
  const cam = scene.cameras.add(0, 0, GAME_WIDTH, GAME_HEIGHT);
  return { cam, map: new MapCamera(cam, MAP_W, MAP_H, INSETS) };
}

/** The world point at a spot of the screen, as the next frame draws it. */
function worldAt(cam: Phaser.Cameras.Scene2D.Camera, x: number, y: number): Phaser.Math.Vector2 {
  cam.preRender();
  return cam.getWorldPoint(x, y);
}

describe('MapCamera', () => {
  it.each([
    ['smallest', 0.01],
    ['starting', 1],
    ['largest', 100],
  ])('stops with the map edges just clear of the UI at the %s zoom', (_name, factor) => {
    const { cam, map } = make();
    map.zoomBy(factor, GAME_WIDTH / 2, GAME_HEIGHT / 2);
    map.panBy(FAR, FAR);
    const topLeft = worldAt(cam, 0, INSETS.top);
    expect(topLeft.x).toBeCloseTo(0);
    expect(topLeft.y).toBeCloseTo(0);
    map.panBy(-FAR, -FAR);
    const bottomRight = worldAt(cam, GAME_WIDTH, GAME_HEIGHT - INSETS.bottom);
    expect(bottomRight.x).toBeCloseTo(MAP_W);
    expect(bottomRight.y).toBeCloseTo(MAP_H);
  });

  it('keeps the zoom limits: never wider than the map, never closer than 2', () => {
    const { cam, map } = make();
    map.zoomBy(0.01, 0, 0);
    expect(cam.zoom).toBe(Math.max(GAME_WIDTH / MAP_W, GAME_HEIGHT / MAP_H));
    map.zoomBy(100, 0, 0);
    expect(cam.zoom).toBe(2);
  });

  it('keeps the spot between the fingers in place while zooming', () => {
    const { cam, map } = make();
    const before = worldAt(cam, 200, 500);
    map.zoomBy(1.2, 200, 500);
    map.zoomBy(1.2, 200, 500); // two moves can come within one frame
    const after = worldAt(cam, 200, 500);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('glides to a target in the top row until that row is clear of the UI', () => {
    const { cam, map } = make();
    map.glideTo(MAP_W / 2, 32, FAR);
    expect(worldAt(cam, 0, INSETS.top).y).toBeCloseTo(0);
  });
});
