// @vitest-environment jsdom
import './phaserHeadless';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../src/dimensions';
import { FortressScene } from '../src/scenes/Fortress';
import { createInitialFortress } from '../src/systems/grid';
import { createStarterRoster, type Hero } from '../src/systems/hero';
import { type HeroWorld, saveHeroes } from '../src/systems/heroSave';
import { createRecruitState } from '../src/systems/recruit';
import { saveFortress } from '../src/systems/save';
import type { Button } from '../src/ui/Button';
import type { Chip } from '../src/ui/Chip';

/** The limit on heroes, and sending them away, in the real scene. */

interface Internals {
  heroWorld: HeroWorld;
  simClock: number;
  hudText: Phaser.GameObjects.Text;
  arrivalPrompt: { acceptButton: Button; reasonText: Phaser.GameObjects.Text };
  heroPanel: { sendAwayChip: Chip; isOpen(): boolean };
  map: { heroSprites: Map<string, unknown> };
  time: Phaser.Time.Clock;
  selectHero(hero: Hero): void;
  update(t: number, dt: number): void;
}

let game: Phaser.Game;

/** jsdom has no localStorage under this Node version. */
function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const items = new Map<string, string>();
  return {
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => void items.set(k, v),
    removeItem: (k) => void items.delete(k),
  };
}

/** A page load: a new game on whatever is in storage. */
async function loadPage(): Promise<Internals> {
  await new Promise<void>((resolve) => {
    game = new Phaser.Game({
      type: Phaser.HEADLESS,
      width: GAME_WIDTH,
      height: GAME_HEIGHT,
      audio: { noAudio: true },
      banner: false,
      scene: [FortressScene],
      callbacks: { postBoot: () => resolve() },
    });
  });
  const scene = game.scene.getScene('Fortress') as unknown as Internals;
  for (let i = 0; i < 200 && !scene.heroWorld; i++) await new Promise((r) => setTimeout(r, 10));
  return scene;
}

function saveWorld(edit: (world: HeroWorld) => void): void {
  saveFortress(createInitialFortress(4));
  const world = { heroes: createStarterRoster(4), recruit: createRecruitState(4), nodes: [] };
  edit(world);
  saveHeroes(world);
}

function play(scene: Internals, ms: number): void {
  for (let t = 0; t < ms; t += 100) scene.update(t, 100);
}

/** Press and release a button or chip at its center. */
function tap(target: Button | Chip): void {
  const { tx, ty } = target.getWorldTransformMatrix();
  target.emit('pointerdown');
  target.emit('pointerup', { x: tx, y: ty });
}

/** A saved fortress with `n` heroes and a visitor after a second. */
function saveHouse(n: number): void {
  saveWorld((w) => {
    const [first] = w.heroes;
    w.heroes = Array.from({ length: n }, (_, i) => ({ ...first, id: `h${i}`, name: `H${i}` }));
    w.recruit.nextArrivalMs = 1000;
  });
}

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => {
  game.destroy(true);
  vi.unstubAllGlobals();
});

describe('places for heroes in the Fortress scene', () => {
  it('a page left open for ten minutes fills the places and no more', async () => {
    saveHouse(3);
    const scene = await loadPage();
    for (let s = 0; s < 600; s++) {
      play(scene, 1000);
      if (scene.heroWorld.recruit.pending) tap(scene.arrivalPrompt.acceptButton);
    }
    expect(scene.heroWorld.heroes).toHaveLength(4);
    expect(scene.hudText.text).toContain('Heroes 4/4');
  }, 20000);

  it('keeps everybody from an older save, and says why nobody else may stay', async () => {
    saveHouse(6);
    const scene = await loadPage();
    play(scene, 1500);
    expect(scene.heroWorld.recruit.pending).not.toBeNull();
    expect(scene.arrivalPrompt.reasonText.text).toContain('No room');
    tap(scene.arrivalPrompt.acceptButton);
    expect(scene.heroWorld.heroes).toHaveLength(6);
  }, 20000);

  it('sends a working hero away after asking twice, also after a reload', async () => {
    saveHouse(4);
    let scene = await loadPage();
    play(scene, 1500);
    const [hero] = scene.heroWorld.heroes;
    hero.task = { kind: 'gather', targetCol: 3, targetRow: 3, path: [20, 21, 22], stepFrac: 0.5 };
    scene.selectHero(hero);
    const { sendAwayChip } = scene.heroPanel;
    tap(sendAwayChip);
    tap(sendAwayChip); // a double tap does not count
    expect(scene.heroWorld.heroes).toHaveLength(4);
    scene.time.now += 1000;
    tap(sendAwayChip);
    expect(scene.heroWorld.heroes.map((h) => h.id)).toEqual(['h1', 'h2', 'h3']);
    expect(scene.map.heroSprites.size).toBe(3);
    expect(scene.heroPanel.isOpen()).toBe(false);
    expect(scene.arrivalPrompt.reasonText.text).toBe(''); // the visitor may stay now
    play(scene, 1000);

    game.destroy(true);
    scene = await loadPage();
    expect(scene.heroWorld.heroes.map((h) => h.id)).toEqual(['h1', 'h2', 'h3']);
  }, 20000);

  it('does not send the last hero away', async () => {
    saveHouse(1);
    const scene = await loadPage();
    scene.selectHero(scene.heroWorld.heroes[0]);
    tap(scene.heroPanel.sendAwayChip);
    scene.time.now += 1000;
    tap(scene.heroPanel.sendAwayChip);
    expect(scene.heroWorld.heroes).toHaveLength(1);
  }, 20000);
});
