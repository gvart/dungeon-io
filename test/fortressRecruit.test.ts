// @vitest-environment jsdom
import './phaserHeadless';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../src/dimensions';
import { FortressScene } from '../src/scenes/Fortress';
import { createInitialFortress } from '../src/systems/grid';
import { createStarterRoster } from '../src/systems/hero';
import { HERO_SAVE_KEY, type HeroWorld, saveHeroes } from '../src/systems/heroSave';
import { createRecruitState, tickRecruit } from '../src/systems/recruit';
import { saveFortress } from '../src/systems/save';

/** Recruits must keep arriving in the real scene after a reload or a menu visit. */

interface Internals {
  heroWorld: HeroWorld;
  simClock: number;
  scene: Phaser.Scenes.ScenePlugin;
  update(t: number, dt: number): void;
}

const HOUR_MS = 3_600_000;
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

function step(): void {
  try {
    game.step(performance.now(), 0);
  } catch {
    // HEADLESS has no renderer; the render step throws after the scene update.
  }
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

/** Sim time until `done`, driving the scene's own update. */
function timeUntil(scene: Internals, done: () => boolean): number {
  let ms = 0;
  while (!done() && ms < 2 * 60_000) {
    scene.update(0, 100);
    ms += 100;
  }
  return ms;
}

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => {
  game.destroy(true);
  vi.unstubAllGlobals();
});

describe('recruits after coming back', () => {
  it('a save from an hour of play brings a recruit within 60 s', async () => {
    saveWorld((w) => (w.recruit.nextArrivalMs = HOUR_MS));
    const scene = await loadPage();
    expect(timeUntil(scene, () => !!scene.heroWorld.recruit.pending)).toBeLessThanOrEqual(60_000);
  }, 20000);

  it('a visitor who was waiting leaves within 30 s', async () => {
    saveWorld((w) => tickRecruit(w.recruit, createInitialFortress(4), HOUR_MS));
    const scene = await loadPage();
    expect(scene.heroWorld.recruit.pending).not.toBeNull();
    expect(timeUntil(scene, () => !scene.heroWorld.recruit.pending)).toBeLessThanOrEqual(30_000);
  }, 20000);

  it('a visit to the menu neither shortens nor lengthens the wait', async () => {
    saveWorld(() => {});
    const scene = await loadPage();
    timeUntil(scene, () => scene.heroWorld.recruit.counter === 1);
    timeUntil(scene, () => !scene.heroWorld.recruit.pending);
    const before = scene.heroWorld;
    const wait = before.recruit.nextArrivalMs - scene.simClock;
    expect(wait).toBeGreaterThan(0);

    scene.scene.restart(); // leaves (and saves), then opens the same scene again
    for (let i = 0; i < 50 && scene.heroWorld === before; i++) step();
    expect(scene.heroWorld).not.toBe(before);
    expect(localStorage.getItem(HERO_SAVE_KEY)).not.toBeNull();
    expect(scene.heroWorld.recruit.nextArrivalMs - scene.simClock).toBe(wait);
  }, 20000);
});
