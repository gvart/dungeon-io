// @vitest-environment jsdom
import './phaserHeadless';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';
import { BUILDABLE, STRUCTURES } from '../src/data/structures';
import { GAME_HEIGHT, GAME_WIDTH } from '../src/dimensions';
import { BuildPanel, type BuildSelection } from '../src/ui/BuildPanel';
import type { Chip } from '../src/ui/Chip';

/** The line in the build menu that says what a structure is for. */

/** Two lines of the panel hold about 78 letters of this wide font. */
const LONGEST = 78;

describe('what a building is for', () => {
  let game: Phaser.Game;
  let scene: Phaser.Scene;
  let panel: { chips: Map<string, Chip>; purpose: Phaser.GameObjects.Text } & BuildPanel;
  let chosen: BuildSelection[];
  const prices = new Map<string, number>();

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
  }, 20_000);
  afterAll(() => game.destroy(true));

  beforeEach(() => {
    chosen = [];
    prices.clear();
    panel = new BuildPanel(scene, {
      onChange: (s) => chosen.push(s),
      onLevelUp: () => undefined,
      priceOf: (id) => prices.get(id) ?? STRUCTURES[id].cost,
    }) as unknown as typeof panel;
    panel.open();
  });

  const tap = (id: string): void => {
    const chip = panel.chips.get(id)!;
    const { tx, ty } = chip.getWorldTransformMatrix();
    chip.emit('pointerdown');
    chip.emit('pointerup', { x: tx, y: ty });
  };

  it('stands in the menu for each one chosen, and goes with the choice', () => {
    panel.setLevel(3);
    for (const id of BUILDABLE) {
      tap(id);
      expect(panel.purpose.text).toBe(STRUCTURES[id].desc);
    }
    tap('__clear');
    expect(panel.purpose.text).toBe('');
    tap('wall');
    tap('wall');
    expect(panel.purpose.text).toBe('');
    tap('wall');
    panel.close();
    expect(panel.purpose.text).toBe('');
  });

  it('shows what each one costs now', () => {
    const shown = (id: string) =>
      (panel.chips.get(id) as unknown as { subText: { text: string } }).subText.text;
    expect(shown('stronghold')).toBe('50');
    for (const [price, text] of [
      [49, '49'],
      [0, 'free'],
    ] as const) {
      prices.set('stronghold', price);
      panel.setResources(price);
      expect(shown('stronghold')).toBe(text);
      expect(shown('wall')).toContain(`${STRUCTURES.wall.cost}`);
    }
  });

  it('says what a locked one needs, without choosing it', () => {
    tap('wall');
    tap('tower');
    expect(panel.purpose.text).toBe(`Needs level 2. ${STRUCTURES.tower.desc}`);
    expect(panel.getSelection()).toEqual({ mode: 'none' });
    expect(chosen.at(-1)).toEqual({ mode: 'none' });
    panel.setLevel(2);
    expect(panel.purpose.text).toBe(STRUCTURES.tower.desc);
  });

  it('is short enough for two lines, for every structure', () => {
    for (const id of BUILDABLE) {
      const { desc } = STRUCTURES[id];
      expect(desc.length).toBeGreaterThan(10);
      expect(`Needs level 3. ${desc}`.length).toBeLessThanOrEqual(LONGEST);
    }
  });
});
