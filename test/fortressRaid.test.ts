// @vitest-environment jsdom
import './phaserHeadless';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../src/dimensions';
import { FortressScene } from '../src/scenes/Fortress';
import { createInitialFortress, type FortressState, indexOf } from '../src/systems/grid';
import { type HeroWorld, loadOrCreateHeroWorld, saveHeroes } from '../src/systems/heroSave';
import { buyRank, loadMeta, payForRun } from '../src/systems/meta';
import { isWalkable } from '../src/systems/pathfind';
import type { RaidState } from '../src/systems/raid';
import { loadFortress, saveFortress } from '../src/systems/save';
import { generateTerrain } from '../src/systems/terrain';
import type { Button } from '../src/ui/Button';
import { ResultsScene } from '../src/scenes/Results';
import { loadBestRun } from '../src/systems/bestRun';
import { FIRST_LINES } from '../src/data/firstLines';
import { loadRun, RUN_SAVE_KEY } from '../src/systems/runSave';
import { isBreak, type RunState } from '../src/systems/waves';

/** Boots the real FortressScene and plays raids through its update loop. */

/** The three cards, and what they say. */
interface Loot {
  root: Phaser.GameObjects.Container;
  chips: Array<{
    titleText: { text: string };
    subText: { text: string };
    emit(event: string): void;
  }>;
}

type Container = Phaser.GameObjects.Container;

interface HeroButton {
  button: Button;
  name: Phaser.GameObjects.Text;
  reach: Phaser.GameObjects.Text;
}

interface Internals {
  state: FortressState;
  heroWorld: HeroWorld;
  simClock: number;
  raid: RaidState | null;
  run: RunState | null;
  nextWave: Button;
  giveUp: Button;
  takeLoot(index: number): void;
  loot: Loot;
  speed: Button;
  overUi(p: { x: number; y: number }): boolean;
  arrivalOpen(): boolean;
  tapCell(col: number, row: number): void;
  selection: { mode: string; defId?: string };
  raidHint: Phaser.GameObjects.Text;
  guide: Phaser.GameObjects.Text;
  hudText: Phaser.GameObjects.Text;
  raidAlert: Phaser.GameObjects.Text;
  followRaid: boolean;
  cameras: Phaser.Cameras.Scene2D.CameraManager;
  raiderSprites: Map<string, unknown>;
  heroSprites: Map<string, Phaser.GameObjects.Container>;
  /** Without art, as here, each structure is a box with a label. */
  structureLabels: Phaser.GameObjects.Text[];
  footer: Record<'back' | 'raid' | 'build', Button>;
  skillBar: { root: Phaser.GameObjects.Container; buttons: Map<string, Button> };
  gesture: string;
  input: Phaser.Input.InputPlugin;
  beginRaid(): void;
  update(t: number, dt: number): void;
}

/** Where the parts of the scene keep what the tests look at. */
interface Parts {
  raid: {
    run: RunState | null;
    nextWave: Button;
    giveUp: Button;
    takeLoot(index: number): void;
    loot: Loot;
    speed: { root: Button };
    hint: Phaser.GameObjects.Text;
    alert: Phaser.GameObjects.Text;
    following: boolean;
    raiderSprites: Map<string, unknown>;
    skillBar: Internals['skillBar'];
    stage: { footer: Internals['footer'] };
    begin(): void;
  };
  mapInput: { gesture: string; actions?: unknown };
  arrivalPrompt: { isOpen(): boolean };
  handleMapTap(p: { x: number; y: number }): void;
  isPointerOverUI(p: { x: number; y: number }): boolean;
  labels: Phaser.GameObjects.Text[];
}

/** The scene with its raid and input parts laid out flat, as {@link Internals}. */
function flatten(scene: Omit<Internals, 'raid' | 'run'> & Parts): Internals {
  const { raid: part, mapInput } = scene;
  return {
    state: scene.state,
    heroWorld: scene.heroWorld,
    hudText: scene.hudText,
    heroSprites: scene.heroSprites,
    get structureLabels() {
      return scene.labels;
    },
    cameras: scene.cameras,
    input: scene.input,
    update: (t, dt) => scene.update(t, dt),
    get simClock() {
      return scene.simClock;
    },
    get raid() {
      return part.run?.raid ?? null;
    },
    get run() {
      return part.run;
    },
    nextWave: part.nextWave,
    giveUp: part.giveUp,
    speed: part.speed.root,
    overUi: (p) => scene.isPointerOverUI(p),
    arrivalOpen: () => scene.arrivalPrompt.isOpen(),
    tapCell: (col, row) => {
      const camera = scene.cameras.main;
      camera.centerOn(col * 64 + 32, row * 64 + 32);
      camera.preRender();
      const { scrollX, scrollY, zoom, width, height } = camera;
      const x = (col * 64 + 32 - scrollX - width / 2) * zoom + width / 2;
      const y = (row * 64 + 32 - scrollY - height / 2) * zoom + height / 2;
      scene.handleMapTap({ x, y });
    },
    set selection(value) {
      scene.selection = value;
    },
    get selection() {
      return scene.selection;
    },
    raidHint: part.hint,
    guide: scene.guide,
    raidAlert: part.alert,
    get followRaid() {
      return part.following;
    },
    set followRaid(on) {
      part.following = on;
    },
    raiderSprites: part.raiderSprites,
    footer: part.stage.footer,
    skillBar: part.skillBar,
    get gesture() {
      return mapInput.gesture;
    },
    beginRaid: () => part.begin(),
    takeLoot: (index) => part.takeLoot(index),
    loot: part.loot,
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
  saveFortress(newFortress(withStronghold));
  return bootPage();
}

function newFortress(withStronghold: boolean): FortressState {
  const state = createInitialFortress(SEED);
  if (withStronghold) {
    const terrain = generateTerrain(SEED, state.cols, state.rows);
    for (let col = 5; col < state.cols; col++) {
      if (!isWalkable(state, terrain, col, 15)) continue;
      state.cells[indexOf(state, col, 15)] = { structureId: 'stronghold' };
      break;
    }
  }
  return state;
}

/** Load the page with what is in the storage. */
async function bootPage(): Promise<Internals> {
  await new Promise<void>((resolve) => {
    game = new Phaser.Game({
      type: Phaser.HEADLESS,
      width: GAME_WIDTH,
      height: GAME_HEIGHT,
      audio: { noAudio: true },
      banner: false,
      scene: [FortressScene, ResultsScene],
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

/** What a button says. */
function labelOf(button: Button): string {
  return (button as unknown as { label: { text: string } }).label.text;
}

/** Beat the wave under way at once, and take the first card. */
function winWave(scene: Internals): void {
  scene.raid!.groups = [];
  for (const raider of scene.raid!.raiders) raider.hp = 0;
  play(scene, 100);
  // Not "Second wind": it would put a hero back on their feet whom a test wants fallen.
  const { cards } = scene.run!;
  if (cards) scene.takeLoot(cards.findIndex((card) => card.kind !== 'secondWind'));
}

/** Let real time pass until the Results scene shows; returns its texts. */
async function results(): Promise<string[]> {
  for (let i = 0; i < 400 && !game.scene.isActive('Results'); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return game.scene
    .getScene('Results')
    .children.list.flatMap((o) => (o instanceof Phaser.GameObjects.Text ? [o.text] : []));
}

/** Run the scene's own update until `done` or the time is up. */
function play(scene: Internals, ms: number, done: () => boolean = () => false): void {
  for (let t = 0; t < ms && !done(); t += 100) scene.update(t, 100);
}

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => {
  game.destroy(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('raid in the Fortress scene', () => {
  it('asks for a stronghold first', async () => {
    const scene = await boot(false);
    expect(scene.guide.text).toBe(FIRST_LINES.place);
    scene.beginRaid();
    expect(scene.raid).toBeNull();
  }, 20000);

  it('goes from a beaten wave through a break into the next one', async () => {
    const scene = await boot(true);
    const clock = scene.simClock;
    const resources = scene.state.resources;
    scene.beginRaid();
    expect(scene.hudText.text).toContain('Wave 1   Raiders 5');
    expect(scene.raiderSprites.size).toBe(1);
    play(scene, 300_000, () => scene.raid!.outcome !== null);
    expect(scene.raid!.outcome).toBe('won');
    expect(scene.raiderSprites.size).toBe(0);
    expect(scene.hudText.text).toContain(`Resources ${resources + 40}`);
    expect(scene.raidAlert.text).toBe('Wave 1 beaten: +40 resources\nWave 2 waits');
    scene.takeLoot(0);
    play(scene, 100);
    expect(scene.raidAlert.text).toBe('Wave 1 beaten: +40 resources\nWave 2 in 20');
    expect(loadBestRun()).toMatchObject({ waves: 1, felled: 5 }); // kept even if the page closes now
    play(scene, 19_000);
    expect(scene.raidAlert.text).toContain('Wave 2 in 1');
    play(scene, 1000);
    expect(scene.hudText.text).toContain('Wave 2');
    expect(scene.raiderSprites.size).toBeGreaterThan(0);
    expect(scene.simClock).toBe(clock); // no recruits during a run
    expect(scene.arrivalOpen()).toBe(false);
  }, 20000);

  it('builds on in a break, but keeps the stronghold and the fallen as they are', async () => {
    const scene = await boot(true);
    scene.beginRaid();
    const [fallen] = scene.raid!.fighters;
    fallen.hp = 0;
    winWave(scene);
    const { state } = scene;
    const hold = state.cells.findIndex((c) => c?.structureId === 'stronghold');
    const site = indexOf(state, fallen.hero.col, fallen.hero.row);
    state.cells[site] = { structureId: 'wall', build: 0 };
    const at = [fallen.hero.col, fallen.hero.row];
    fallen.hero.task = { kind: 'guard', targetCol: 0, targetRow: 0 };
    play(scene, 5000);
    expect(state.cells[site]!.build).not.toBe(0);
    expect([fallen.hero.col, fallen.hero.row]).toEqual(at);
    scene.selection = { mode: 'remove' };
    scene.tapCell(hold % state.cols, Math.floor(hold / state.cols));
    expect(state.cells[hold]).not.toBeNull();
    scene.tapCell(site % state.cols, Math.floor(site / state.cols));
    expect(state.cells[site]).toBeNull();
  }, 20000);

  it('lets a hero step aside for a building, but not one who has fallen', async () => {
    const scene = await boot(true);
    scene.beginRaid();
    const [fallen, idle] = scene.raid!.fighters;
    fallen.hp = 0;
    winWave(scene);
    const { state } = scene;
    state.resources = 1000;
    scene.selection = { mode: 'build', defId: 'wall' };
    const before = [fallen, idle].map(({ hero }) => [hero.col, hero.row]);
    for (const [col, row] of before) {
      scene.tapCell(col, row);
      expect(state.cells[indexOf(state, col, row)]?.structureId).toBe('wall');
    }
    play(scene, 2000);
    expect([fallen.hero.col, fallen.hero.row]).toEqual(before[0]);
    const [dc, dr] = [idle.hero.col - before[1][0], idle.hero.row - before[1][1]];
    expect(Math.abs(dc) + Math.abs(dr)).toBe(1);
  }, 20000);

  it('marks the posts at a tower, and repairs in a break what a fight has damaged', async () => {
    const scene = await boot(true);
    const { marks, heroPanel, selectHero } = game.scene.getScene('Fortress') as unknown as {
      marks: { root: Phaser.GameObjects.Graphics };
      heroPanel: { armed: string | null };
      selectHero(hero: unknown): void;
    };
    const drawn = (): number => marks.root.commandBuffer.length;
    const { state, heroWorld } = scene;
    const hero = heroWorld.heroes[0];
    const site = state.cells.findIndex((c, i) => {
      const [col, row] = [i % state.cols, Math.floor(i / state.cols)];
      const taken = heroWorld.heroes.some((h) => h.col === col && h.row === row);
      const terrain = generateTerrain(SEED, state.cols, state.rows);
      const apart = Math.abs(col - hero.col) + Math.abs(row - hero.row);
      return !c && !taken && apart === 2 && isWalkable(state, terrain, col, row);
    });
    state.cells[site] = { structureId: 'tower' };
    scene.beginRaid();
    winWave(scene);
    expect(drawn()).toBe(0);

    selectHero.call(game.scene.getScene('Fortress'), hero);
    heroPanel.armed = 'guard';
    scene.update(0, 100);
    expect(drawn()).toBeGreaterThan(0);
    heroPanel.armed = null;
    scene.update(0, 100);
    expect(drawn()).toBe(0);

    state.cells[site]!.damage = 60;
    scene.update(0, 100);
    expect(drawn()).toBeGreaterThan(0);
    heroPanel.armed = 'assist';
    scene.tapCell(site % state.cols, Math.floor(site / state.cols));
    expect(hero.task.kind).toBe('assistBuild');
    play(scene, 15_000, () => hero.task.kind === 'idle');
    expect(state.cells[site]).toEqual({ structureId: 'tower' });
    scene.update(0, 100);
    expect(drawn()).toBe(0);
  }, 20000);

  it('shows in the hero panel what the hero can really be told during a run', async () => {
    interface Shown {
      enabled: boolean;
      subText: { text: string };
    }
    const scene = await boot(true);
    const { heroPanel, selectHero } = game.scene.getScene('Fortress') as unknown as {
      heroPanel: {
        armed: string | null;
        taskText: { text: string };
        sendAwayChip: Shown;
        commandChips: Map<string, Shown>;
      };
      selectHero(hero: unknown): void;
    };
    const select = (hero: unknown) => selectHero.call(game.scene.getScene('Fortress'), hero);
    const usable = () => [...heroPanel.commandChips].filter(([, c]) => c.enabled).map(([id]) => id);
    const sendAway = () => [heroPanel.sendAwayChip.enabled, heroPanel.sendAwayChip.subText.text];
    const all = ['move', 'guard', 'assist', 'gather'];
    const [hero, friend] = scene.heroWorld.heroes;

    select(hero);
    expect([usable(), sendAway()]).toEqual([all, [true, '']]);
    scene.beginRaid();
    expect([usable(), sendAway()]).toEqual([
      ['move', 'guard'],
      [false, 'not in a run'],
    ]);

    // The hero falls with the panel open and an order armed.
    heroPanel.armed = 'guard';
    scene.raid!.fighters.find((f) => f.hero === hero)!.hp = 0;
    play(scene, 200);
    expect([usable(), heroPanel.armed]).toEqual([[], null]);
    expect(heroPanel.taskText.text).toContain('Fallen');

    // Another loses heart: no orders, but Rally may still bring them back.
    const runner = scene.raid!.fighters.find((f) => f.hero === friend)!;
    select(friend);
    runner.fleeing = true;
    play(scene, 200);
    expect([usable(), heroPanel.taskText.text]).toEqual([[], expect.stringContaining('Rally')]);
    runner.fleeing = false;
    select(hero);

    winWave(scene);
    expect([usable(), sendAway()]).toEqual([[], [false, 'not in a run']]);
    select(friend);
    expect([usable(), sendAway()]).toEqual([all, [false, 'not in a run']]);
    expect(heroPanel.taskText.text).toBe('Waiting for orders');
  }, 20000);

  it('pays for calling the next wave early', async () => {
    const scene = await boot(true);
    scene.beginRaid();
    winWave(scene);
    const { resources } = scene.state;
    tap(scene.nextWave); // meant for the skill that was here a moment ago
    expect(scene.run!.wave).toBe(1);
    play(scene, 1000);
    tap(scene.nextWave);
    expect(scene.run!.wave).toBe(2);
    expect(scene.state.resources).toBe(resources + 10);
    expect(scene.skillBar.root.visible).toBe(true);
  }, 20000);

  it('ends the run when the next wave is called but has nowhere to enter', async () => {
    const scene = await boot(true);
    scene.beginRaid();
    winWave(scene);
    play(scene, 1000);
    const { cells } = scene.state;
    cells.forEach((cell, i) => (cells[i] = cell ?? { structureId: 'wall' }));
    tap(scene.nextWave);
    expect(scene.run!.over).toBe(true);
    expect(await results()).toContain('Waves beaten');
  }, 20000);

  it('draws heroes on one cell apart, before a run and in a break, the lower in front', async () => {
    const scene = await boot(true);
    const [a, b] = scene.heroWorld.heroes;
    const sprites = [a, b].map((h) => scene.heroSprites.get(h.id)!);
    const gap = (): number => Math.hypot(sprites[0].x - sprites[1].x, sprites[0].y - sprites[1].y);
    const meet = (): void => {
      for (const h of [a, b]) {
        [h.col, h.row] = [a.col, a.row];
        h.task = { kind: 'guard', targetCol: a.col, targetRow: a.row };
      }
      play(scene, 200);
    };
    meet();
    expect(gap()).toBeGreaterThan(40);
    scene.beginRaid();
    winWave(scene);
    meet();
    expect([a.col, a.row]).toEqual([b.col, b.row]);
    expect(gap()).toBeGreaterThan(40);

    const layer = sprites[0].parentContainer;
    const order = (layer.list as Phaser.GameObjects.Container[]).map((s) => s.y);
    expect(order).toEqual([...order].sort((y1, y2) => y1 - y2));
  }, 20000);

  it('keeps heroes and raiders in front of a structure finished in a break', async () => {
    const scene = await boot(true);
    scene.beginRaid();
    winWave(scene);
    const { state } = scene;
    const site = state.cells.findIndex((c) => c === null);
    state.cells[site] = { structureId: 'wall', build: 0.99 };
    play(scene, 300_000, () => scene.raid!.clockMs > 0 && scene.run!.wave === 2);
    expect(state.cells[site]!.build).toBeUndefined();

    const hero = [...scene.heroSprites.values()][0];
    const raider = [...scene.raiderSprites.values()][0] as Phaser.GameObjects.Container;
    const map = hero.parentContainer.parentContainer;
    const [structures, raiders, heroes] = [
      scene.structureLabels[0].parentContainer,
      raider.parentContainer,
      hero.parentContainer,
    ].map((layer) => map.getIndex(layer));
    expect(structures).toBeGreaterThanOrEqual(0);
    expect(raiders).toBeGreaterThan(structures);
    expect(heroes).toBeGreaterThan(raiders);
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
    play(scene, 31_000, () => scene.run!.over);
    expect(scene.raid!.outcome).toBe('lost');
    expect(scene.raidAlert.text).toBe('');
    expect(scene.state.resources).toBe(resources);
    expect(loadFortress()).not.toBeNull();
    expect(loadBestRun()).toBeNull(); // no wave beaten
  }, 20000);

  it('shows the results of a fallen run and its record, and plays again', async () => {
    const scene = await boot(true);
    scene.beginRaid();
    winWave(scene);
    winWave(scene); // does nothing in a break
    tap(scene.nextWave);
    for (const f of scene.raid!.fighters) f.hp = 0;
    play(scene, 200_000, () => scene.run!.over);
    const texts = await results();
    expect(texts).toContain('The fortress has fallen');
    expect(texts).toContain('A new best run!');
    expect(texts.some((t) => /^1 wave, \d+:\d\d$/.test(t))).toBe(true);
    expect(loadBestRun()!.waves).toBe(1);

    game.scene.getScene('Results').scene.start('Fortress', { startRun: true });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const again = flatten(game.scene.getScene('Fortress') as unknown as Internals & Parts);
    expect(again.run).toMatchObject({ wave: 1, beaten: 0, over: false });
    expect(again.raid!.fighters.every((f) => f.hp === f.maxHp)).toBe(true);
  }, 20000);

  it('goes on with the run after a reload in the middle of a wave', async () => {
    const scene = await boot(true);
    scene.beginRaid();
    expect(loadRun()).toBeNull(); // wave 1 has no break before it
    winWave(scene);
    scene.raid!.fighters[0].hp = 7;
    scene.raid!.fighters[1].hp = 0;
    play(scene, 1000);
    tap(scene.nextWave);
    play(scene, 3000);
    const { resources } = scene.state;
    const saved = loadRun()!;
    expect(saved).toMatchObject({ wave: 1, beaten: 1 });
    game.destroy(true);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const again = await bootPage();
    expect(again.run).toMatchObject({ wave: 1, beaten: 1, resumed: true, over: false });
    expect(again.raidAlert.text).toBe('Your run goes on\nWave 2 in 20');
    expect(again.raidHint.text).toBe('');
    expect(again.nextWave.visible).toBe(true);
    expect(again.footer.back.visible).toBe(false);
    expect(again.raid!.fighters.map((f) => f.hp)).toEqual(saved.fighters.map((f) => f.hp));
    play(again, 1000);
    tap(again.nextWave);
    expect(again.run).toMatchObject({ wave: 2, beaten: 1, resumed: false });
    expect(again.state.resources).toBe(resources); // the bonus was paid before

    for (const f of again.raid!.fighters) f.hp = 0;
    play(again, 200_000, () => again.run!.over);
    expect(loadRun()).toBeNull();
    expect(await results()).toContain('A new best run!');
  }, 20000);

  it('offers three cards after a wave, and the same ones after a reload', async () => {
    const said = ({ loot }: Internals): string[] =>
      loot.chips.map((c) => `${c.titleText.text}: ${c.subText.text}`);
    const scene = await boot(true);
    scene.beginRaid();
    expect(scene.loot.root.visible).toBe(false);
    scene.raid!.groups = [];
    for (const raider of scene.raid!.raiders) raider.hp = 0;
    play(scene, 100);
    expect(scene.loot.root.visible).toBe(true);
    expect(scene.nextWave.visible).toBe(false);
    expect(scene.footer.build.visible).toBe(false);
    play(scene, 30_000);
    expect(scene.run).toMatchObject({ wave: 1, breakLeftMs: 20_000 }); // it waits
    const offered = said(scene);
    expect(offered).toHaveLength(3);
    game.destroy(true);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const again = await bootPage();
    expect(again.loot.root.visible).toBe(true);
    expect(said(again)).toEqual(offered);
    again.takeLoot(1);
    expect(again.loot.root.visible).toBe(false);
    play(again, 1000);
    expect(again.nextWave.visible).toBe(true);
    const full = again.raid!.fighters.map((f) => f.maxHp);
    const worn = [...again.run!.worn];
    game.destroy(true);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const third = await bootPage();
    expect(third.loot.root.visible).toBe(false);
    expect([...third.run!.worn]).toEqual(worn);
    expect(third.raid!.fighters.map((f) => f.maxHp)).toEqual(full);
    tap(third.giveUp);
    play(third, 1000);
    tap(third.giveUp);
    expect(loadRun()).toBeNull();
  }, 20000);

  it('starts as always when the saved run does not fit, and keeps the other saves', async () => {
    localStorage.setItem(
      RUN_SAVE_KEY,
      JSON.stringify({ v: 1, seed: 1, wave: 3, beaten: 3, felled: 9, clockMs: 5, fighters: [] })
    );
    const scene = await boot(true);
    expect(scene.run).toBeNull();
    expect(scene.footer.raid.visible).toBe(true);
    expect(localStorage.getItem(RUN_SAVE_KEY)).toBeNull();
    expect(scene.heroWorld.heroes).toHaveLength(3);
    expect(loadFortress()).not.toBeNull();
  }, 20000);

  it('leads a new player with one line at a time, and only once', async () => {
    const scene = await boot(true);
    expect(scene.guide.text).toBe(FIRST_LINES.raid);
    const hold = scene.state.cells.find((c) => c)!;
    hold.build = 0.5;
    play(scene, 100);
    expect(scene.guide.text).toBe(FIRST_LINES.rising);
    play(scene, 60_000, () => hold.build === undefined);
    play(scene, 100);
    expect(scene.guide.text).toBe(FIRST_LINES.raid);
    scene.beginRaid();
    expect(scene.guide.text).toBe('');
    winWave(scene);
    play(scene, 100);
    expect(scene.guide.text).toBe(FIRST_LINES.mend);
    play(scene, 1000);
    tap(scene.nextWave);
    winWave(scene);
    play(scene, 100);
    expect(scene.guide.text).toBe('');
    scene.state.level = 2;
    play(scene, 200);
    expect(scene.guide.text).toBe(FIRST_LINES.tower); // stays for this visit
    game.destroy(true);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const again = await bootPage();
    again.state.level = 2;
    play(again, 200);
    expect(again.guide.text).toBe('');
  }, 20000);

  it('plays the same fight in half the time at double speed, and breaks as always', async () => {
    const fight = async (fast: boolean) => {
      const scene = await boot(true);
      expect(scene.speed.visible).toBe(false);
      // Only now, as Phaser names the texture of each text by chance.
      const random = vi.spyOn(Math, 'random').mockReturnValue(0.37); // the seed of the run
      scene.beginRaid();
      random.mockRestore();
      expect(scene.speed.visible).toBe(true);
      if (fast) tap(scene.speed);
      expect(labelOf(scene.speed)).toBe(fast ? '2x' : '1x');
      let frames = 0;
      // 20 pictures a second, the least a phone should show
      for (; !isBreak(scene.run!) && !scene.run!.over && frames < 10_000; frames++)
        scene.update(0, 50);
      const { run, raid, state, heroWorld } = scene;
      const end = {
        seed: run!.seed,
        clockMs: run!.clockMs,
        outcome: raid!.outcome,
        fighters: raid!.fighters.map(({ hp, morale, fled }) => ({ hp, morale, fled })),
        raiders: raid!.raiders.map(({ id, hp, col, row }) => ({ id, hp, col, row })),
        heroes: heroWorld.heroes.map(({ col, row, exp }) => ({ col, row, exp })),
        cells: [...state.cells],
      };
      expect(scene.speed.visible).toBe(false);
      scene.takeLoot(0); // the break waits for it
      const left = run!.breakLeftMs;
      play(scene, 2000);
      expect(run!.breakLeftMs).toBe(left - 2000);
      game.destroy(true);
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { frames, end };
    };
    const slow = await fight(false);
    localStorage.clear();
    const fast = await fight(true);
    expect(fast.end).toEqual(slow.end);
    expect(slow.end.outcome).not.toBeNull();
    expect(Math.abs(fast.frames - slow.frames / 2)).toBeLessThanOrEqual(1);
    await boot(true); // for the clean-up
  }, 20000);

  it('keeps double speed for the next wave and the next visit', async () => {
    const scene = await boot(true);
    scene.beginRaid();
    tap(scene.speed);
    const { x, y } = scene.speed;
    expect(scene.overUi({ x, y })).toBe(true);
    winWave(scene);
    expect(scene.overUi({ x, y })).toBe(false);
    play(scene, 20_000);
    const { raid } = scene;
    scene.update(0, 100);
    expect(raid!.clockMs).toBe(200);
    game.destroy(true);
    await new Promise((resolve) => setTimeout(resolve, 50));

    localStorage.removeItem(RUN_SAVE_KEY);
    const again = await bootPage();
    again.beginRaid();
    expect(labelOf(again.speed)).toBe('2x');
    tap(again.speed);
    expect(labelOf(again.speed)).toBe('1x');
    again.update(0, 100);
    expect(again.raid!.clockMs).toBe(100);
  }, 20000);

  it('gives up in a fight only on a second, later tap', async () => {
    const scene = await boot(true);
    expect(scene.giveUp.visible).toBe(false);
    scene.beginRaid();
    winWave(scene);
    play(scene, 1000);
    tap(scene.nextWave);
    const { resources } = scene.state;
    const [walker] = scene.raid!.fighters;
    walker.step = { to: 0, frac: 0.5 } as typeof walker.step;
    tap(scene.giveUp);
    expect(labelOf(scene.giveUp)).toBe('Really?');
    tap(scene.giveUp); // a double tap
    play(scene, 500);
    tap(scene.giveUp);
    expect(scene.run!.over).toBe(false);
    expect(scene.raid!.clockMs).toBe(500); // the fight goes on
    play(scene, 100);
    tap(scene.giveUp);
    expect(scene.run).toMatchObject({ over: true, wave: 2, beaten: 1 });
    expect(walker.step).toBeNull();
    const texts = await results();
    expect(texts).toContain('You gave up the run');
    expect(texts).toContain('A new best run!');
    expect(loadBestRun()!.waves).toBe(1);
    expect(loadFortress()!.resources).toBe(resources);
    expect(loadRun()).toBeNull();
  }, 20000);

  it('stops asking by itself after 3 s', async () => {
    const scene = await boot(true);
    scene.beginRaid();
    tap(scene.giveUp);
    play(scene, 2900);
    expect(labelOf(scene.giveUp)).toBe('Really?');
    play(scene, 100);
    expect(labelOf(scene.giveUp)).toBe('Give up');
    tap(scene.giveUp);
    expect(labelOf(scene.giveUp)).toBe('Really?');
    expect(scene.run!.over).toBe(false);
  }, 20000);

  it('gives up in a break, which keeps the wave just beaten', async () => {
    const scene = await boot(true);
    scene.beginRaid();
    winWave(scene);
    expect(scene.giveUp.visible).toBe(true);
    tap(scene.giveUp);
    play(scene, 600);
    tap(scene.giveUp);
    expect(scene.run).toMatchObject({ over: true, wave: 1, beaten: 1 });
    expect(await results()).toContain('You gave up the run');
    expect(loadBestRun()!.waves).toBe(1);
  }, 20000);

  it('pays crowns once as a run ends, and nothing for a reload', async () => {
    payForRun(3);
    buyRank('hardy');
    payForRun(5);
    let scene = await boot(true);
    scene.beginRaid();
    expect(scene.run!.ranks).toEqual({ hardy: 1, sharp: 0 });
    winWave(scene);
    expect(loadMeta().crowns).toBe(5);

    game.destroy(true);
    scene = await bootPage();
    expect(scene.run).toMatchObject({ beaten: 1, ranks: { hardy: 1, sharp: 0 } });
    expect(loadMeta().crowns).toBe(5);
    tap(scene.giveUp);
    play(scene, 600);
    tap(scene.giveUp);
    expect(await results()).toContain('+1, now 6');

    game.destroy(true); // a reload on the screen with the results
    scene = await bootPage();
    expect(scene.run).toBeNull();
    expect(loadMeta().crowns).toBe(6);
  }, 20000);

  it('shows the fall, once, when the answer to "Really?" comes just too late', async () => {
    const scene = await boot(true);
    scene.beginRaid();
    for (const f of scene.raid!.fighters) f.hp = 0;
    play(scene, 200_000, () => scene.raid!.occupiedMs > 29_000);
    tap(scene.giveUp);
    play(scene, 2000, () => scene.run!.over);
    expect(scene.raid!.outcome).toBe('lost');
    const shown = vi.spyOn(ResultsScene.prototype, 'create');
    tap(scene.giveUp);
    const texts = await results();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(shown).toHaveBeenCalledTimes(1);
    shown.mockRestore();
    expect(texts).toContain('The fortress has fallen');
    expect(texts).not.toContain('You gave up the run');
  }, 20000);

  it('makes no best run of giving up in the first wave', async () => {
    const scene = await boot(true);
    scene.beginRaid();
    tap(scene.giveUp);
    play(scene, 600);
    tap(scene.giveUp);
    const texts = await results();
    expect(texts).toContain('You gave up the run');
    expect(texts).toContain('none yet');
    expect(loadBestRun()).toBeNull();
  }, 20000);

  it('keeps a touch on "Give up" from the map, and leaves the map beside it free', async () => {
    const scene = await boot(true);
    const { x, y } = scene.giveUp;
    expect(scene.overUi({ x, y })).toBe(false); // not there outside a run
    scene.beginRaid();
    expect(scene.overUi({ x: x + 99, y: y - 41 })).toBe(true);
    expect(scene.overUi({ x: x + 110, y })).toBe(false);
    expect(scene.overUi({ x, y: y + 50 })).toBe(false);
    // Clear of the two lines that a break shows above it.
    winWave(scene);
    const text = scene.raidAlert.getBounds();
    expect(text.bottom).toBeLessThan(y - 42);
  }, 20000);

  it('swaps the footer for the skills in a fight, and for the next wave in a break', async () => {
    const scene = await boot(true);
    const { back, raid, build } = scene.footer;
    const shown = (): boolean[] =>
      [back, raid, build, scene.nextWave, scene.skillBar.root].map((b) => b.visible);
    expect(shown()).toEqual([true, true, true, false, false]);
    scene.beginRaid();
    expect(shown()).toEqual([false, false, false, false, true]);
    winWave(scene);
    expect(shown()).toEqual([false, false, true, true, false]);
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

  it.each([
    [3, 1],
    [6, 1],
    [8, 2],
  ])(
    'gives each of %i heroes a button, in %i rows, clear of the rest',
    async (count, rows) => {
      const world = loadOrCreateHeroWorld(SEED);
      const [first] = world.heroes;
      const ids = Array.from({ length: count }, (_, i) => `h${i}`);
      world.heroes = ids.map((id) => ({
        ...first,
        id,
        attributes: { str: 9, agi: 1, int: 1, vit: 9 },
        task: { kind: 'idle' },
      }));
      saveHeroes(world);
      const scene = await boot(true);
      const raw = game.scene.getScene('Fortress') as unknown as {
        raid: { heroBar: { root: Container; top: number; buttons: Map<string, HeroButton> } };
        selectHero(hero: unknown): void;
        deselectHero(): void;
      };
      const { heroBar } = raw.raid;
      expect(heroBar.root.visible).toBe(false);
      scene.beginRaid();
      expect(heroBar.root.visible).toBe(true);
      const buttons = ids.map((id) => heroBar.buttons.get(id)!);
      expect(new Set(buttons.map(({ button }) => button.y)).size).toBe(rows);

      const boxes = buttons.map(({ button: { x, y, width, height } }) => {
        expect(Math.min(width, height)).toBeGreaterThanOrEqual(88); // 44 px on a phone 360 wide
        return { left: x - width / 2, right: x + width / 2, top: y - height / 2, y, height };
      });
      const lowest = scene.skillBar.buttons.get('volley')!;
      boxes.forEach((box, i) => {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(GAME_WIDTH);
        expect(box.top).toBeGreaterThan(GAME_HEIGHT / 2 + 64); // the middle of the map stays free
        expect(box.top + box.height).toBeLessThan(lowest.y - lowest.height / 2);
        for (const other of boxes.slice(i + 1)) {
          if (other.y === box.y) expect(other.left).toBeGreaterThan(box.right);
          else expect(other.top).toBeGreaterThan(box.top + box.height);
        }
        expect(scene.overUi({ x: box.left + 2, y: box.top + 2 })).toBe(true);
      });
      expect(scene.overUi({ x: GAME_WIDTH / 2, y: heroBar.top - 10 })).toBe(false);

      // Nobody in reach yet: dim, and a tap does nothing.
      expect(buttons.map(({ name, reach }) => [name.text, reach.text])).toEqual(
        ids.map(() => ['Cleave', '0'])
      );
      tap(buttons[0].button);
      expect(scene.raid!.fighters[0].skillUsed).toBe(false);
      // Each button is for its own hero.
      for (const [i, { button, name, reach }] of buttons.entries()) {
        const { hero } = scene.raid!.fighters[i];
        const [raider] = scene.raid!.raiders;
        Object.assign(raider, { hp: 1e6, maxHp: 1e6, col: hero.col, row: hero.row });
        (raw.raid as unknown as { updateHud(): void }).updateHud();
        expect(Number(reach.text)).toBeGreaterThan(0);
        tap(button);
        expect(scene.raid!.fighters.map((f) => f.skillUsed)).toEqual(ids.map((_, j) => j <= i));
        expect([name.text, reach.text]).toEqual(['Used', '']);
        expect(raider.hp).toBeLessThan(1e6);
      }

      // The hero panel takes their place while it is open.
      raw.selectHero(scene.heroWorld.heroes[0]);
      play(scene, 100);
      expect(heroBar.root.visible).toBe(false);
      raw.deselectHero();
      play(scene, 100);
      expect(heroBar.root.visible).toBe(true);
      winWave(scene);
      expect(heroBar.root.visible).toBe(false);
    },
    20000
  );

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
