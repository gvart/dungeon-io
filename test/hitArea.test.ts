// @vitest-environment jsdom
import './phaserHeadless';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Phaser from 'phaser';
import { Button } from '../src/ui/Button';
import { Chip } from '../src/ui/Chip';

/**
 * Sends points through Phaser's own hit test, which the tests that emit pointer
 * events directly never touch. Regression: only the upper left quarter of every
 * button and chip used to react.
 */

const X = 300;
const Y = 500;
const W = 200;
const H = 80;

let game: Phaser.Game;
let scene: Phaser.Scene;

beforeAll(async () => {
  scene = await new Promise<Phaser.Scene>((resolve) => {
    game = new Phaser.Game({
      type: Phaser.HEADLESS,
      width: 720,
      height: 1280,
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

function isHit(target: Phaser.GameObjects.GameObject, x: number, y: number): boolean {
  const pointer = { x, y } as Phaser.Input.Pointer;
  const hits = scene.input.manager.hitTest(pointer, [target], scene.cameras.main);
  return hits.includes(target);
}

const widgets: Array<[string, () => Phaser.GameObjects.Container]> = [
  [
    'Button',
    () => new Button(scene, { x: X, y: Y, width: W, height: H, label: 'x', onClick: () => {} }),
  ],
  ['Chip', () => new Chip(scene, { x: X, y: Y, w: W, h: H, title: 'x', sub: '', onTap: () => {} })],
];

describe.each(widgets)('%s hit area', (_name, make) => {
  const dx = W / 2 - 2;
  const dy = H / 2 - 2;

  it.each([
    ['center', 0, 0],
    ['top left', -dx, -dy],
    ['top right', dx, -dy],
    ['bottom left', -dx, dy],
    ['bottom right', dx, dy],
  ])('reacts at the %s', (_spot, ox, oy) => {
    expect(isHit(make(), X + ox, Y + oy)).toBe(true);
  });

  it.each([
    ['left', -W / 2 - 3, 0],
    ['right', W / 2 + 3, 0],
    ['above', 0, -H / 2 - 3],
    ['below', 0, H / 2 + 3],
  ])('ignores a point just %s', (_spot, ox, oy) => {
    expect(isHit(make(), X + ox, Y + oy)).toBe(false);
  });
});
