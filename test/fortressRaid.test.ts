// @vitest-environment jsdom
import './phaserHeadless';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../src/dimensions';
import { FortressScene } from '../src/scenes/Fortress';
import { createInitialFortress, type FortressState, indexOf } from '../src/systems/grid';
import type { HeroWorld } from '../src/systems/heroSave';
import { isWalkable } from '../src/systems/pathfind';
import type { RaidState } from '../src/systems/raid';
import { loadFortress, saveFortress } from '../src/systems/save';
import { generateTerrain } from '../src/systems/terrain';
import type { Button } from '../src/ui/Button';
import type { RaidResultPanel } from '../src/ui/RaidResultPanel';

/** Boots the real FortressScene and plays raids through its update loop. */

interface Internals {
  state: FortressState;
  heroWorld: HeroWorld;
  simClock: number;
  raid: RaidState | null;
  raidResult: RaidResultPanel;
  raidHint: Phaser.GameObjects.Text;
  hudText: Phaser.GameObjects.Text;
  raidAlert: Phaser.GameObjects.Text;
  followRaid: boolean;
  cameras: Phaser.Cameras.Scene2D.CameraManager;
  raiderSprites: Map<string, unknown>;
  footerButtons: Button[];
  skillBar: { root: Phaser.GameObjects.Container; buttons: Map<string, Button> };
  gesture: string;
  input: Phaser.Input.InputPlugin;
  beginRaid(): void;
  endRaid(): void;
  update(t: number, dt: number): void;
}

/** Where the parts of the scene keep what the tests look at. */
interface Parts {
  raid: {
    raid: RaidState | null;
    result: RaidResultPanel;
    hint: Phaser.GameObjects.Text;
    alert: Phaser.GameObjects.Text;
    following: boolean;
    raiderSprites: Map<string, unknown>;
    skillBar: Internals['skillBar'];
    stage: { footer: Record<string, Button> };
    begin(): void;
    end(): void;
  };
  mapInput: { gesture: string };
}

/** The scene with its raid and input parts laid out flat, as {@link Internals}. */
function flatten(scene: Omit<Internals, 'raid'> & Parts): Internals {
  const { raid: part, mapInput } = scene;
  return {
    state: scene.state,
    heroWorld: scene.heroWorld,
    hudText: scene.hudText,
    cameras: scene.cameras,
    input: scene.input,
    update: (t, dt) => scene.update(t, dt),
    get simClock() {
      return scene.simClock;
    },
    get raid() {
      return part.raid;
    },
    raidResult: part.result,
    raidHint: part.hint,
    raidAlert: part.alert,
    get followRaid() {
      return part.following;
    },
    set followRaid(on) {
      part.following = on;
    },
    raiderSprites: part.raiderSprites,
    footerButtons: Object.values(part.stage.footer),
    skillBar: part.skillBar,
    get gesture() {
      return mapInput.gesture;
    },
    beginRaid: () => part.begin(),
    endRaid: () => part.end(),
  };
}

/** jsdom has no localStorage under this Node version. */
function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (k) => items.get(k) ?? null,
    key: (i) => [...items.keys()][i] ?? null,
    removeItem: (k) => void items.delete(k),
    setItem: (k, v) => void items.set(k, String(v)),
  };
}

const SEED = 4;
let game: Phaser.Game;

async function boot(withStronghold: boolean): Promise<Internals> {
  const state = createInitialFortress(SEED);
  if (withStronghold) {
    const terrain = generateTerrain(SEED, state.cols, state.rows);
    for (let col = 5; col < state.cols; col++) {
      if (!isWalkable(state, terrain, col, 15)) continue;
      state.cells[indexOf(state, col, 15)] = { structureId: 'stronghold' };
      break;
    }
  }
  saveFortress(state);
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
  const scene = game.scene.getScene('Fortress') as unknown as Internals & Parts;
  for (let i = 0; i < 200 && !scene.heroWorld; i++) await new Promise((r) => setTimeout(r, 10));
  scene.update(0, 100);
  return flatten(scene);
}

/** Press and release a button at its center. */
function tap(button: Button): void {
  button.emit('pointerdown');
  button.emit('pointerup', { x: button.x, y: button.y });
}

/** Run the scene's own update until `done` or the time is up. */
function play(scene: Internals, ms: number, done: () => boolean = () => false): void {
  for (let t = 0; t < ms && !done(); t += 100) scene.update(t, 100);
}

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => {
  game.destroy(true);
  vi.unstubAllGlobals();
});

describe('raid in the Fortress scene', () => {
  it('asks for a stronghold first', async () => {
    const scene = await boot(false);
    expect(scene.raidHint.text).toBe('Build a stronghold first');
    scene.beginRaid();
    expect(scene.raid).toBeNull();
  }, 20000);

  it('plays a raid to its end panel and goes back to normal', async () => {
    const scene = await boot(true);
    expect(scene.raidHint.text).toBe('');
    const clock = scene.simClock;
    scene.beginRaid();
    expect(scene.hudText.text).toContain('Raiders left: 9');
    expect(scene.raiderSprites.size).toBe(2);
    play(scene, 300_000, () => scene.raidResult.isOpen());
    expect(scene.raidResult.isOpen()).toBe(true);
    expect(scene.simClock).toBe(clock); // no recruits meanwhile
    scene.endRaid();
    expect(scene.raid).toBeNull();
    expect(scene.raiderSprites.size).toBe(0);
    expect(scene.hudText.text).toContain('Resources');
    play(scene, 500);
    expect(scene.simClock).toBe(clock + 500);
  }, 20000);

  it('keeps the heroes in view until the player moves the map', async () => {
    const scene = await boot(true);
    const camera = scene.cameras.main;
    const inView = (): boolean =>
      scene
        .raid!.fighters.filter((f) => f.hp > 0)
        .some(({ hero }) => {
          camera.preRender();
          return camera.worldView.contains(hero.col * 64 + 32, hero.row * 64 + 32);
        });
    scene.beginRaid();
    play(scene, 9000);
    expect(inView()).toBe(true);

    scene.followRaid = false; // what a pan or a pinch does
    const { scrollX, scrollY } = camera;
    play(scene, 3000);
    expect([camera.scrollX, camera.scrollY]).toEqual([scrollX, scrollY]);
  }, 20000);

  it('shows the countdown and the loss when nobody is left', async () => {
    const scene = await boot(true);
    const resources = scene.state.resources;
    scene.beginRaid();
    for (const f of scene.raid!.fighters) f.hp = 0;
    play(scene, 200_000, () => scene.raid!.occupiedMs > 0);
    expect(scene.raidAlert.text).toBe('The fortress falls in 30');
    tap(scene.skillBar.buttons.get('rally')!);
    expect(scene.raidHint.text).toBe('Nobody is standing');
    play(scene, 31_000, () => scene.raidResult.isOpen());
    expect(scene.raid!.outcome).toBe('lost');
    expect(scene.raidAlert.text).toBe('');
    expect(scene.state.resources).toBe(resources);
    expect(loadFortress()).not.toBeNull();
  }, 20000);

  it('swaps the footer for the skills during the fight only', async () => {
    const scene = await boot(true);
    const shown = () => [scene.footerButtons.every((b) => b.visible), scene.skillBar.root.visible];
    expect(shown()).toEqual([true, false]);
    for (const win of [true, false]) {
      scene.beginRaid();
      expect(shown()).toEqual([false, true]);
      if (!win) for (const f of scene.raid!.fighters) f.hp = 0;
      play(scene, 300_000, () => scene.raidResult.isOpen());
      expect(scene.raid!.outcome).toBe(win ? 'won' : 'lost');
      scene.endRaid();
      expect(shown()).toEqual([true, false]);
    }
  }, 20000);

  it('casts from the buttons, refuses a useless volley and counts down', async () => {
    const scene = await boot(true);
    scene.beginRaid();
    const volley = scene.skillBar.buttons.get('volley')!;
    const label = (): string => (volley as unknown as { label: { text: string } }).label.text;
    tap(volley);
    expect(scene.raidHint.text).toBe('No raider near the stronghold');
    expect(label()).toBe('Volley'); // no cooldown
    play(scene, 2100);
    expect(scene.raidHint.text).toBe('');

    const near = (): boolean => {
      tap(volley);
      return label() !== 'Volley';
    };
    play(scene, 60_000, near);
    expect(label()).toBe('Volley 20');
    play(scene, 1000);
    expect(label()).toBe('Volley 19');
  }, 20000);

  it('does not take a thumb on a button for half of a pinch', async () => {
    const scene = await boot(true);
    scene.beginRaid();
    const { input } = scene;
    const press = (p: Phaser.Input.Pointer, x: number, y: number): void => {
      Object.assign(p, { isDown: true, x, y });
      input.emit('pointerdown', p);
    };
    press(input.pointer1, 200, GAME_HEIGHT - 100);
    press(input.pointer2, 300, 400);
    expect(scene.gesture).toBe('pending'); // the other finger is free for the map
    input.pointer2.x = 340;
    input.emit('pointermove', input.pointer2);
    expect(scene.gesture).toBe('pan');
    input.pointer1.isDown = false;
    input.emit('pointerup', input.pointer1);
    expect(scene.gesture).toBe('pan');
  }, 20000);
});
