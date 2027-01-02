// @vitest-environment jsdom
import './phaserHeadless';
import Phaser from 'phaser';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UpgradesScene } from '../src/scenes/Upgrades';
import { loadMeta, payForRun } from '../src/systems/meta';
import type { Button } from '../src/ui/Button';

/** Boots the real Upgrades scene and buys by tapping its buttons. */

let game: Phaser.Game;
beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
});
afterEach(() => {
  game.destroy(true);
  vi.unstubAllGlobals();
});

it('sells ranks for crowns, and says what each gives and costs', async () => {
  payForRun(8);
  await new Promise<void>((resolve) => {
    game = new Phaser.Game({
      type: Phaser.HEADLESS,
      audio: { noAudio: true },
      banner: false,
      scene: [UpgradesScene],
      callbacks: { postBoot: () => resolve() },
    });
  });
  const scene = game.scene.getScene('Upgrades') as unknown as {
    children: Phaser.GameObjects.DisplayList;
    crowns?: Phaser.GameObjects.Text;
    rows: Map<string, { rank: { text: string }; effect: { text: string }; buy: Button }>;
  };
  for (let i = 0; i < 200 && !scene.crowns?.text; i++) await new Promise((r) => setTimeout(r, 10));

  const { rank, effect, buy } = scene.rows.get('hardy')!;
  const says = () => [
    scene.crowns!.text,
    rank.text,
    effect.text,
    (buy as unknown as { label: { text: string } }).label.text,
  ];
  const tap = () => {
    buy.emit('pointerdown');
    buy.emit('pointerup', { x: buy.x, y: buy.y });
  };
  expect(says()).toEqual([
    '8 Crowns',
    'Rank 0 of 5',
    'All heroes +0% health, next +8%',
    'Buy for 3 Crowns',
  ]);
  tap();
  const after = ['5 Crowns', 'Rank 1 of 5', 'All heroes +8% health, next +16%', 'Buy for 6 Crowns'];
  expect(says()).toEqual(after);
  tap(); // 5 are not enough
  expect(says()).toEqual(after);
  expect(loadMeta()).toEqual({ crowns: 5, ranks: { hardy: 1, sharp: 0 } });
}, 20000);
