import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../dimensions';
import { COLORS, FONT, FONT_FAMILY, HEX } from '../ui/theme';
import { makeButton, type Button } from '../ui/Button';
import { BuildPanel, type BuildSelection, PANEL_TOP } from '../ui/BuildPanel';
import { HeroPanel, HERO_PANEL_TOP, type HeroCommand } from '../ui/HeroPanel';
import { ArrivalPrompt, ARRIVAL_TOP, ARRIVAL_BOTTOM } from '../ui/ArrivalPrompt';
import { getStructure, STRONGHOLD_ID } from '../data/structures';
import {
  clearObstacle,
  type FortressState,
  getCell,
  inBounds,
  levelUp,
  placeStructure,
  removeStructure,
  structureBuildProgress,
} from '../systems/grid';
import { generateTerrain, isClearable, terrainAt, type TerrainType } from '../systems/terrain';
import { loadOrCreateFortress, saveFortress } from '../systems/save';
import { createStarterRoster, type Hero, promote } from '../systems/hero';
import {
  commandAssist,
  commandGather,
  commandGuard,
  commandMove,
  type GatherNode,
  rehydratePath,
  tickWorld,
} from '../systems/task';
import {
  acceptArrival,
  alignRecruitClock,
  createRecruitState,
  rejectArrival,
  tickRecruit,
} from '../systems/recruit';
import { type HeroWorld, loadHeroes, saveHeroes } from '../systems/heroSave';
import { isWalkable } from '../systems/pathfind';
import { randomSeed } from '../systems/rng';
import {
  canStartRaid,
  castSkill,
  occupationLeftMs,
  raidersLeft,
  type RaidEvent,
  type RaidState,
  settleHeroes,
  skillCooldownMs,
  startRaid,
  tickRaid,
} from '../systems/raid';
import { RAID_RULES } from '../data/enemies';
import { FORTRESS_SKILL_IDS, FORTRESS_SKILLS } from '../data/fortressSkills';
import { RaidResultPanel } from '../ui/RaidResultPanel';
import { SkillBar } from '../ui/SkillBar';
import { FightEffects } from './fortress/FightEffects';
import { RaiderSprite } from './fortress/RaiderSprite';
import { TerrainRenderer } from './fortress/TerrainRenderer';
import { MapCamera } from './fortress/MapCamera';
import { HeroSprite } from './fortress/HeroSprite';
import { HeroAppearances } from './fortress/heroAppearance';
import { BaseScene } from './BaseScene';

/** On-screen size of a map cell (matches the 64px source tiles, 1:1). */
const CELL = 64;
/** Movement past this (design px) turns a press into a pan, not a tap. */
const DRAG_THRESHOLD = 12;
/** A press longer than this isn't a tap. */
const TAP_MAX_MS = 350;
/** UI bands (design px): taps here are UI, never map taps. */
const HEADER_BOTTOM = 150;
/** Footer is pinned to the bottom of the device-aspect canvas. */
const FOOTER_TOP = GAME_HEIGHT - 200;
/** The health bar of a pawn in the top row reaches past the map edge: leave it room. */
const MAP_INSETS = { top: HEADER_BOTTOM + 24, bottom: GAME_HEIGHT - FOOTER_TOP };
/** Fixed simulation step (ms) — the deterministic world tick runs at 10 Hz. */
const STEP_MS = 100;
/** Max catch-up steps per frame; excess backlog is dropped (no spiral of death). */
const MAX_STEPS_PER_FRAME = 5;
/** Resources auto-saved at most this often (sim ms) while heroes work. */
const SAVE_INTERVAL_MS = 4000;
/** Pawn radius in pixels. */
const HERO_RADIUS = 22;
/** Tap-pick radius (world px) for selecting a pawn — forgiving for touch. */
const HERO_PICK_RADIUS = 36;

/** How long the camera shows the arriving raiders before it turns to the heroes. */
const RAID_INTRO_MS = 2000;
/** How long the reason for a refused skill is shown, in raid time. */
const REFUSAL_MS = 2000;

type Gesture = 'none' | 'pending' | 'pan' | 'pinch';

/**
 * Fortress build mode. A large, procedurally-generated terrain map the player
 * pans and zooms; they open the build panel, place a unique stronghold, clear
 * obstacles, and build level-gated defenses. The map renders on the main camera
 * (pannable/zoomable); a fixed UI camera keeps the HUD in place.
 */
export class FortressScene extends BaseScene {
  private state!: FortressState;
  private terrain!: TerrainType[];
  private selection: BuildSelection = { mode: 'none' };

  private mapLayer!: Phaser.GameObjects.Container;
  private uiLayer!: Phaser.GameObjects.Container;
  private uiCamera!: Phaser.Cameras.Scene2D.Camera;
  private terrainView!: TerrainRenderer;
  private mapCam!: MapCamera;

  private structGfx!: Phaser.GameObjects.Graphics;
  private gridGfx!: Phaser.GameObjects.Graphics;
  private sprites: Phaser.GameObjects.Image[] = [];
  private labels: Phaser.GameObjects.Text[] = [];

  private buildPanel!: BuildPanel;
  private hudText!: Phaser.GameObjects.Text;

  // Hero/garrison layer.
  private heroWorld!: HeroWorld;
  private heroSprites = new Map<string, HeroSprite>();
  /** Hands each hero a unique character tile from the spritesheet. */
  private readonly heroAppearance = new HeroAppearances();
  private heroPanel!: HeroPanel;
  private arrivalPrompt!: ArrivalPrompt;
  private footerButtons: Button[] = [];
  private raidButton!: Button;
  private buildButton!: Button;
  private raidHint!: Phaser.GameObjects.Text;
  private raidAlert!: Phaser.GameObjects.Text;

  // The raid under way, kept until its result panel is dismissed. Never saved.
  private raid: RaidState | null = null;
  private raiderSprites = new Map<string, RaiderSprite>();
  private raidResult!: RaidResultPanel;
  private skillBar!: SkillBar;
  private effects!: FightEffects;
  /** Why the last skill was refused, and the raid time until which to say so. */
  private refusal = { text: '', untilMs: 0 };
  /** The camera follows the fight until the player moves the map. */
  private followRaid = false;
  private selectedHeroId: string | null = null;
  /** Runs on while the player is in the menu; only a page load starts it at 0. */
  private simClock = 0;
  private acc = 0;
  private lastSaveClock = 0;
  private completedCount = -1;

  private gesture: Gesture = 'none';
  /** Pointers that were pressed on the UI: they never move or tap the map. */
  private uiPointers = new Set<number>();
  private downX = 0;
  private downY = 0;
  private downTime = 0;
  private pinchPrevDist = 0;

  constructor() {
    super('Fortress');
  }

  create(): void {
    // The scene object outlives a visit: drop what belonged to the last one.
    this.raid = null;
    this.raiderSprites.clear();
    this.uiPointers.clear();
    this.gesture = 'none';
    this.state = loadOrCreateFortress();
    this.terrain = generateTerrain(this.state.seed, this.state.cols, this.state.rows);

    // Layers: map (pannable) and UI (fixed). Gate each by camera so neither
    // double-renders. Setting cameraFilter on the root containers gates the
    // whole subtree, including children added later (sprites, flashes, panel).
    this.mapLayer = this.add.container(0, 0);
    this.uiLayer = this.add.container(0, 0);
    this.uiCamera = this.cameras.add(0, 0, this.scale.width, this.scale.height);
    this.mapLayer.cameraFilter |= this.uiCamera.id;
    this.uiLayer.cameraFilter |= this.cameras.main.id;

    this.extraCameras.push(this.uiCamera);
    this.enter();
    this.cameras.main.setBackgroundColor(HEX.outland);

    const mapW = this.state.cols * CELL;
    const mapH = this.state.rows * CELL;

    this.terrainView = new TerrainRenderer(
      this,
      this.mapLayer,
      this.terrain,
      this.state.cols,
      this.state.rows,
      CELL,
      this.state.cleared
    );

    this.structGfx = this.add.graphics().setDepth(10);
    this.mapLayer.add(this.structGfx);
    this.gridGfx = this.add.graphics().setDepth(20).setVisible(false);
    this.mapLayer.add(this.gridGfx);
    this.drawGridLines(mapW, mapH);
    this.redrawStructures();

    this.initHeroWorld();
    this.createHeroSprites();
    this.effects = new FightEffects(this, this.mapLayer);

    // Persist any unsaved drift (passive movement / gather / build progress) when
    // leaving the scene — discrete actions save immediately, this catches the rest.
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      // Leaving ends a raid without reward; heroes pick their orders up again.
      if (this.raid && !this.raid.outcome) settleHeroes(this.raid, this.state, this.terrain);
      saveHeroes(this.heroWorld);
      saveFortress(this.state);
    });

    this.mapCam = new MapCamera(this.cameras.main, mapW, mapH, MAP_INSETS);
    this.wireInput();
    this.buildUi();
    this.updateHud();
    this.syncHeroes();
  }

  // --- Hero world ---------------------------------------------------------

  /** Load the saved roster or build a fresh one (starter roster + gather nodes). */
  private initHeroWorld(): void {
    const loaded = loadHeroes();
    if (loaded) {
      this.heroWorld = loaded;
      alignRecruitClock(loaded.recruit, this.simClock);
      // Paths aren't persisted — recompute them for any in-progress task.
      for (const hero of this.heroWorld.heroes) {
        rehydratePath(this.state, this.terrain, hero);
      }
      return;
    }
    const heroes = createStarterRoster(this.state.seed);
    this.placeStarterHeroes(heroes);
    this.heroWorld = {
      heroes,
      recruit: createRecruitState(this.state.seed),
      nodes: this.seedGatherNodes(),
    };
    saveHeroes(this.heroWorld);
  }

  /** Nearest walkable, unoccupied cell to the map center (spiral outward). */
  private spiralFreeCell(isOccupied: (col: number, row: number) => boolean): {
    col: number;
    row: number;
  } {
    const cx = Math.floor(this.state.cols / 2);
    const cy = Math.floor(this.state.rows / 2);
    const max = this.state.cols + this.state.rows;
    for (let radius = 0; radius <= max; radius++) {
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (Math.abs(dx) + Math.abs(dy) !== radius) continue;
          const col = cx + dx;
          const row = cy + dy;
          if (!isWalkable(this.state, this.terrain, col, row)) continue;
          if (isOccupied(col, row)) continue;
          return { col, row };
        }
      }
    }
    return { col: cx, row: cy };
  }

  /** Place starter heroes on distinct walkable cells near the map center. */
  private placeStarterHeroes(heroes: Hero[]): void {
    const taken = new Set<string>();
    for (const hero of heroes) {
      const { col, row } = this.spiralFreeCell((c, r) => taken.has(`${c},${r}`));
      hero.col = col;
      hero.row = row;
      taken.add(`${col},${row}`);
    }
  }

  /** Seed a handful of gather nodes from the terrain's trees and rocks. */
  private seedGatherNodes(): GatherNode[] {
    const nodes: GatherNode[] = [];
    for (let row = 0; row < this.state.rows && nodes.length < 12; row++) {
      for (let col = 0; col < this.state.cols && nodes.length < 12; col++) {
        const type = terrainAt(this.terrain, this.state.cols, col, row);
        if (isClearable(type)) nodes.push({ col, row, remaining: 4 });
      }
    }
    return nodes;
  }

  private createHeroSprites(): void {
    for (const hero of this.heroWorld.heroes) {
      const sprite = new HeroSprite(this, hero, HERO_RADIUS, this.heroAppearance.frameFor(hero.id));
      this.mapLayer.add(sprite);
      this.heroSprites.set(hero.id, sprite);
    }
  }

  // --- Rendering ----------------------------------------------------------

  private cellCenter(col: number, row: number): { x: number; y: number } {
    return { x: col * CELL + CELL / 2, y: row * CELL + CELL / 2 };
  }

  private drawGridLines(mapW: number, mapH: number): void {
    this.gridGfx.clear();
    this.gridGfx.lineStyle(1, HEX.gridLine, 0.5);
    for (let c = 0; c <= this.state.cols; c++) {
      this.gridGfx.lineBetween(c * CELL, 0, c * CELL, mapH);
    }
    for (let r = 0; r <= this.state.rows; r++) {
      this.gridGfx.lineBetween(0, r * CELL, mapW, r * CELL);
    }
  }

  /** Number of fully-built structures (a build site completing changes this). */
  private countCompleted(): number {
    return this.state.cells.reduce((n, c) => (c && c.build === undefined ? n + 1 : n), 0);
  }

  private redrawStructures(): void {
    this.structGfx.clear();
    this.labels.forEach((t) => t.destroy());
    this.labels = [];
    this.sprites.forEach((s) => s.destroy());
    this.sprites = [];

    const pad = 5;
    const size = CELL - pad * 2;
    for (let row = 0; row < this.state.rows; row++) {
      for (let col = 0; col < this.state.cols; col++) {
        const cell = getCell(this.state, col, row);
        if (!cell) continue;
        const def = getStructure(cell.structureId);
        if (!def) continue;
        const { x, y } = this.cellCenter(col, row);
        const isHold = def.category === 'stronghold';
        // Construction sites render dimmed until complete.
        const building = structureBuildProgress(cell) < 1;
        const alpha = building ? 0.5 : 1;

        if (def.texKey && this.textures.exists(def.texKey)) {
          const sprite = this.add
            .image(x, y, def.texKey)
            .setOrigin(0.5)
            .setDepth(10)
            .setAlpha(alpha);
          if (def.category === 'wall') {
            sprite.setDisplaySize(CELL, CELL);
          } else {
            sprite.setScale(Math.min(size / sprite.width, size / sprite.height));
          }
          this.mapLayer.add(sprite);
          this.sprites.push(sprite);
          continue;
        }

        this.structGfx.fillStyle(def.fillColor, (isHold ? 1 : 0.92) * alpha);
        this.structGfx.lineStyle(isHold ? 3 : 2, isHold ? HEX.gold : HEX.panelBorder, 1);
        this.structGfx.fillRoundedRect(x - size / 2, y - size / 2, size, size, 8);
        this.structGfx.strokeRoundedRect(x - size / 2, y - size / 2, size, size, 8);

        const label = this.add
          .text(x, y, isHold ? 'HOLD' : def.name, {
            fontFamily: FONT_FAMILY,
            fontSize: '13px',
            color: isHold ? COLORS.bg : COLORS.text,
            fontStyle: isHold ? 'bold' : 'normal',
          })
          .setOrigin(0.5)
          .setDepth(10);
        this.mapLayer.add(label);
        this.labels.push(label);
      }
    }
  }

  private flashInvalid(col: number, row: number): void {
    const { x, y } = this.cellCenter(col, row);
    const g = this.add.graphics().setDepth(30);
    this.mapLayer.add(g);
    g.fillStyle(HEX.invalid, 0.5);
    g.fillRoundedRect(x - CELL / 2 + 3, y - CELL / 2 + 3, CELL - 6, CELL - 6, 6);
    this.tweens.add({ targets: g, alpha: 0, duration: 280, onComplete: () => g.destroy() });
  }

  // --- Simulation tick ----------------------------------------------------

  update(_t: number, dt: number): void {
    if (!this.heroWorld) return;
    if (this.raid) {
      this.updateRaid(this.raid, dt);
      return;
    }
    this.acc += dt;
    let steps = 0;
    while (this.acc >= STEP_MS && steps < MAX_STEPS_PER_FRAME) {
      this.acc -= STEP_MS;
      this.simClock += STEP_MS;
      const result = tickWorld({
        state: this.state,
        terrain: this.terrain,
        heroes: this.heroWorld.heroes,
        nodes: this.heroWorld.nodes,
        dtMs: STEP_MS,
      });
      for (const idx of result.depletedCells) {
        this.terrainView.eraseCell(idx % this.state.cols, Math.floor(idx / this.state.cols));
      }
      tickRecruit(this.heroWorld.recruit, this.state, this.simClock);
      steps++;
    }
    // Drop any backlog beyond the cap (e.g. after the tab was backgrounded) so a
    // long frame can't queue a spiral of catch-up steps.
    if (this.acc >= STEP_MS) this.acc = 0;
    if (steps === 0) return;

    this.syncHeroes();
    this.refreshArrival();
    this.updateHud();
    if (this.heroPanel.isOpen()) this.heroPanel.refresh();

    // Redraw structures only when a build site completes (avoid per-step churn).
    const completed = this.countCompleted();
    if (completed !== this.completedCount) {
      this.completedCount = completed;
      this.redrawStructures();
    }

    if (this.simClock - this.lastSaveClock >= SAVE_INTERVAL_MS) {
      this.lastSaveClock = this.simClock;
      saveHeroes(this.heroWorld);
      saveFortress(this.state);
    }
  }

  // --- Raid ---------------------------------------------------------------

  private beginRaid(): void {
    if (this.raid) return;
    const raid = startRaid(this.state, this.terrain, this.heroWorld.heroes, randomSeed());
    if (!raid) return;
    this.raid = raid;
    this.followRaid = true;
    this.refusal = { text: '', untilMs: 0 };
    this.acc = 0;
    if (this.buildPanel.isOpen()) this.toggleBuild();
    this.arrivalPrompt.hide();
    this.heroPanel.setWorkEnabled(false);
    this.syncRaid(raid);
    this.updateHud();
  }

  /** The raid replaces the ordinary world tick: no building, no recruits. */
  private updateRaid(raid: RaidState, dt: number): void {
    if (raid.outcome) return; // the result panel is open
    if (this.followRaid) this.followFight(raid, dt);
    this.acc = Math.min(this.acc + dt, STEP_MS * MAX_STEPS_PER_FRAME);
    if (this.acc < STEP_MS) return;
    while (this.acc >= STEP_MS) {
      this.acc -= STEP_MS;
      this.showRaidEvents(raid, tickRaid(raid, this.state, this.terrain, STEP_MS));
    }
    this.syncRaid(raid);
    this.updateHud();
    if (this.heroPanel.isOpen()) this.heroPanel.refresh();

    if (raid.outcome) {
      this.deselectHero();
      this.raidResult.show(raid.outcome, raid.fighters.filter((f) => f.hp > 0).length);
      saveHeroes(this.heroWorld);
      saveFortress(this.state);
    }
  }

  /** Show what happened in the fight; `big` numbers are for skills. */
  private showRaidEvents(raid: RaidState, events: readonly RaidEvent[], big = false): void {
    for (const event of events) {
      if (event.type === 'structureBroken') {
        this.redrawStructures();
        this.completedCount = this.countCompleted();
        saveFortress(this.state);
      } else if (event.type === 'structureHit') {
        const { cols } = this.state;
        const at = this.cellCenter(event.cell % cols, Math.floor(event.cell / cols));
        this.effects.number(at, `${Math.round(event.damage)}`, COLORS.muted);
      } else if (event.type === 'heroHit' || event.type === 'heroHealed') {
        const sprite = this.heroSprites.get(event.heroId);
        if (!sprite) continue;
        if (event.type === 'heroHit') {
          this.flashPawn(sprite);
          this.effects.number(sprite, `${Math.round(event.damage)}`, COLORS.danger, big);
        } else {
          this.effects.number(sprite, `+${Math.round(event.amount)}`, COLORS.heal, big);
        }
      } else if (event.type === 'raiderHit') {
        this.flashPawn(this.raiderSprites.get(event.raiderId));
        const at = this.raiderPos(raid, event.raiderId);
        const label = `${Math.round(event.damage)}${event.crit ? '!' : ''}`;
        if (at) this.effects.number(at, label, event.crit || big ? COLORS.gold : COLORS.text, big);
      }
    }
  }

  private raiderPos(raid: RaidState, raiderId: string): { x: number; y: number } | null {
    const raider = raid.raiders.find((r) => r.id === raiderId);
    return raider ? this.stepPos(raider.col, raider.row, raider.step) : null;
  }

  /** A tap on a skill button. */
  private useSkill(skillId: string): void {
    const { raid } = this;
    if (!raid || raid.outcome) return;
    const events = castSkill(raid, this.state, skillId);
    const { effect, refusal, refusalAllDown } = FORTRESS_SKILLS[skillId];
    if (!events) {
      this.skillBar.refuse(skillId);
      const standing = raid.fighters.some((f) => f.hp > 0);
      const text = standing ? refusal : (refusalAllDown ?? refusal);
      this.refusal = { text, untilMs: raid.clockMs + REFUSAL_MS };
      this.updateRaidHud();
      return;
    }
    this.refusal = { text: '', untilMs: 0 };
    if (effect.kind === 'strike') {
      const targets = events.flatMap((e) =>
        e.type === 'raiderHit' ? (this.raiderPos(raid, e.raiderId) ?? []) : []
      );
      this.effects.volley(this.strongholdPos(), (effect.range + 0.5) * CELL, targets);
    } else {
      this.effects.rally(
        events.flatMap((e) =>
          e.type === 'heroHealed' ? (this.heroSprites.get(e.heroId) ?? []) : []
        )
      );
    }
    this.showRaidEvents(raid, events, true);
    this.syncRaid(raid);
    this.updateHud();
  }

  private strongholdPos(): { x: number; y: number } {
    const hold = this.state.cells.findIndex((c) => c?.structureId === STRONGHOLD_ID);
    return this.cellCenter(hold % this.state.cols, Math.floor(hold / this.state.cols));
  }

  /**
   * Keep the fight in view, as it often happens beyond the edge of the screen:
   * first the raiders who arrive, then the heroes, then the stronghold.
   */
  private followFight(raid: RaidState, dt: number): void {
    let points: { x: number; y: number }[];
    if (raid.clockMs < RAID_INTRO_MS) {
      points = raid.raiders.map((r) => this.stepPos(r.col, r.row, r.step));
    } else {
      points = raid.fighters.filter((f) => f.hp > 0).map((f) => this.heroRenderPos(f.hero));
    }
    if (points.length === 0) {
      points = [this.strongholdPos()];
    }
    const mean = (pick: (p: { x: number; y: number }) => number): number =>
      points.reduce((sum, p) => sum + pick(p), 0) / points.length;
    this.mapCam.glideTo(
      mean((p) => p.x),
      mean((p) => p.y),
      dt
    );
  }

  /** Dismiss the result: the map goes back to normal and the fallen stand up. */
  private endRaid(): void {
    this.raid = null;
    this.acc = 0;
    this.raidResult.hide();
    this.raiderSprites.forEach((s) => s.destroy());
    this.raiderSprites.clear();
    this.heroSprites.forEach((s) => s.setHealth(null));
    this.heroPanel.setWorkEnabled(true);
    this.syncHeroes();
    this.updateHud();
  }

  private syncRaid(raid: RaidState): void {
    this.syncHeroes();
    for (const f of raid.fighters) this.heroSprites.get(f.hero.id)?.setHealth(f.hp / f.maxHp);
    for (const raider of raid.raiders) {
      let sprite = this.raiderSprites.get(raider.id);
      if (raider.hp <= 0) {
        sprite?.destroy();
        this.raiderSprites.delete(raider.id);
        continue;
      }
      if (!sprite) {
        sprite = new RaiderSprite(this, raider, HERO_RADIUS);
        this.mapLayer.add(sprite);
        this.raiderSprites.set(raider.id, sprite);
      }
      const { x, y } = this.stepPos(raider.col, raider.row, raider.step);
      sprite.sync(x, y, raider);
    }
  }

  /** A short jolt on whoever takes a blow. */
  private flashPawn(sprite: Phaser.GameObjects.Container | undefined): void {
    if (!sprite) return;
    this.tweens.add({ targets: sprite, scale: { from: 1.25, to: 1 }, duration: 160 });
  }

  /** Whether a hero lies on the ground in the current raid. */
  private hasFallen(hero: Hero): boolean {
    return !!this.raid?.fighters.some((f) => f.hero === hero && f.hp <= 0);
  }

  // --- Heroes -------------------------------------------------------------

  /** Pixel position of someone who is `step.frac` of the way to another cell. */
  private stepPos(
    col: number,
    row: number,
    step: { to: number; frac: number } | null
  ): { x: number; y: number } {
    const from = this.cellCenter(col, row);
    if (!step) return from;
    const to = this.cellCenter(step.to % this.state.cols, Math.floor(step.to / this.state.cols));
    return {
      x: from.x + (to.x - from.x) * step.frac,
      y: from.y + (to.y - from.y) * step.frac,
    };
  }

  /** Pixel center of a pawn, interpolated along its path for smooth walking. */
  private heroRenderPos(hero: Hero): { x: number; y: number } {
    const chase = this.raid?.fighters.find((f) => f.hero === hero)?.step;
    if (chase) return this.stepPos(hero.col, hero.row, chase);
    const { path, stepFrac } = hero.task;
    const walking = path && path.length > 1 && stepFrac;
    return this.stepPos(hero.col, hero.row, walking ? { to: path[1], frac: stepFrac } : null);
  }

  /** Position every pawn (interpolated along its path) and refresh selection. */
  private syncHeroes(): void {
    for (const hero of this.heroWorld.heroes) {
      const sprite = this.heroSprites.get(hero.id);
      if (!sprite) continue;
      const { x, y } = this.heroRenderPos(hero);
      sprite.sync(x, y, hero, hero.id === this.selectedHeroId);
    }
  }

  /** Nearest pawn whose rendered position is within tap range of a world point. */
  private heroAtPoint(wx: number, wy: number): Hero | null {
    let best: Hero | null = null;
    let bestDist = HERO_PICK_RADIUS;
    for (const hero of this.heroWorld.heroes) {
      const { x, y } = this.heroRenderPos(hero);
      const d = Phaser.Math.Distance.Between(wx, wy, x, y);
      if (d <= bestDist) {
        bestDist = d;
        best = hero;
      }
    }
    return best;
  }

  private refreshArrival(): void {
    const pending = this.heroWorld.recruit.pending;
    if (pending && !this.arrivalPrompt.isOpen()) {
      this.arrivalPrompt.show(pending.hero);
    } else if (!pending && this.arrivalPrompt.isOpen()) {
      this.arrivalPrompt.hide();
    }
  }

  private selectedHero(): Hero | null {
    return this.heroWorld.heroes.find((h) => h.id === this.selectedHeroId) ?? null;
  }

  private selectHero(hero: Hero): void {
    this.selectedHeroId = hero.id;
    this.heroPanel.open(hero);
    this.syncHeroes();
  }

  private deselectHero(): void {
    this.selectedHeroId = null;
    this.heroPanel.close();
    this.syncHeroes();
  }

  private issueCommand(cmd: HeroCommand, col: number, row: number): void {
    const hero = this.selectedHero();
    if (!hero) return;
    let ok = false;
    if (this.hasFallen(hero) || (this.raid && (cmd === 'assist' || cmd === 'gather'))) {
      // Nobody works during a raid, and the fallen take no orders.
    } else if (cmd === 'move') {
      ok = commandMove(this.state, this.terrain, hero, col, row);
    } else if (cmd === 'guard') {
      ok = commandGuard(this.state, this.terrain, hero, col, row);
    } else if (cmd === 'assist') {
      ok = commandAssist(this.state, this.terrain, hero, col, row);
    } else if (cmd === 'gather') {
      const node = this.heroWorld.nodes.find((n) => n.col === col && n.row === row);
      if (node) ok = commandGather(this.state, this.terrain, hero, node);
    }
    if (ok) {
      this.heroPanel.clearArmed();
      this.heroPanel.refresh();
      this.syncHeroes();
      saveHeroes(this.heroWorld);
    } else {
      this.flashInvalid(col, row);
    }
  }

  // --- UI -----------------------------------------------------------------

  private buildUi(): void {
    const backing = this.add.graphics();
    backing.fillStyle(HEX.bg, 0.65);
    backing.fillRect(0, 0, GAME_WIDTH, HEADER_BOTTOM);
    this.uiLayer.add([backing, this.heading('Fortress', 60)]);
    this.hudText = this.add
      .text(this.cx, 116, '', { fontFamily: FONT_FAMILY, fontSize: FONT.body, color: COLORS.text })
      .setOrigin(0.5);
    this.uiLayer.add(this.hudText);

    this.buildPanel = new BuildPanel(this, {
      onChange: (sel) => {
        this.selection = sel;
      },
      onLevelUp: () => this.handleLevelUp(),
    });
    this.uiLayer.add(this.buildPanel.root);

    this.heroPanel = new HeroPanel(this, {
      onCommand: () => {
        // Arming a command closes the build panel so the next tap aims it.
        if (this.buildPanel.isOpen()) this.toggleBuild();
      },
      onPromote: () => this.handlePromote(),
      onClose: () => this.deselectHero(),
    });
    this.uiLayer.add(this.heroPanel.root);

    this.arrivalPrompt = new ArrivalPrompt(this, {
      onAccept: () => this.handleAcceptArrival(),
      onReject: () => this.handleRejectArrival(),
    });
    this.uiLayer.add(this.arrivalPrompt.root);

    const footerY = GAME_HEIGHT - 100;
    const back = makeButton(this, {
      x: this.cx - 150,
      y: footerY,
      label: 'Back',
      icon: 'back',
      variant: 'secondary',
      width: 84,
      height: 84,
      onClick: () => this.goTo('MainMenu'),
    });
    this.raidButton = makeButton(this, {
      x: this.cx,
      y: footerY,
      label: 'Raid',
      icon: 'raid',
      variant: 'primary',
      width: 84,
      height: 84,
      onClick: () => this.beginRaid(),
    });
    this.buildButton = makeButton(this, {
      x: this.cx + 150,
      y: footerY,
      label: 'Build',
      icon: 'build',
      variant: 'primary',
      width: 84,
      height: 84,
      onClick: () => this.toggleBuild(),
    });
    this.footerButtons = [back, this.raidButton, this.buildButton];
    this.uiLayer.add(this.footerButtons);
    this.skillBar = new SkillBar(this, (id) => this.useSkill(id));
    this.uiLayer.add(this.skillBar.root);

    const overMap = { stroke: COLORS.bg, strokeThickness: 6, align: 'center' };
    this.raidHint = this.add
      .text(this.cx, GAME_HEIGHT - 32, '', {
        fontFamily: FONT_FAMILY,
        fontSize: FONT.small,
        color: COLORS.text,
        ...overMap,
      })
      .setOrigin(0.5);
    this.raidAlert = this.add
      .text(this.cx, 190, '', {
        fontFamily: FONT_FAMILY,
        fontSize: FONT.button,
        color: COLORS.danger,
        ...overMap,
      })
      .setOrigin(0.5);
    this.raidResult = new RaidResultPanel(this, () => this.endRaid());
    this.uiLayer.add([this.raidHint, this.raidAlert, this.raidResult.root]);
  }

  private toggleBuild(): void {
    this.deselectHero();
    this.buildPanel.toggle();
    if (!this.buildPanel.isOpen()) this.selection = { mode: 'none' };
    this.gridGfx.setVisible(this.buildPanel.isOpen());
  }

  private handlePromote(): void {
    const hero = this.selectedHero();
    if (hero && promote(hero)) {
      this.heroPanel.refresh();
      this.syncHeroes();
      saveHeroes(this.heroWorld);
    }
  }

  private handleAcceptArrival(): void {
    const hero = acceptArrival(this.heroWorld.recruit);
    if (!hero) return;
    const { col, row } = this.spiralFreeCell((c, r) =>
      this.heroWorld.heroes.some((h) => h.col === c && h.row === r)
    );
    hero.col = col;
    hero.row = row;
    this.heroWorld.heroes.push(hero);
    const sprite = new HeroSprite(this, hero, HERO_RADIUS, this.heroAppearance.frameFor(hero.id));
    this.mapLayer.add(sprite);
    this.heroSprites.set(hero.id, sprite);
    this.arrivalPrompt.hide();
    this.syncHeroes();
    saveHeroes(this.heroWorld);
  }

  private handleRejectArrival(): void {
    rejectArrival(this.heroWorld.recruit);
    this.arrivalPrompt.hide();
    saveHeroes(this.heroWorld);
  }

  private updateHud(): void {
    this.updateRaidHud();
    this.buildPanel.setLevel(this.state.level);
    this.buildPanel.setResources(this.state.resources);
  }

  /** The top line, the occupation alert, and what the footer allows right now. */
  private updateRaidHud(): void {
    const { raid, state } = this;
    if (raid) {
      const secondsLeft = Math.ceil((RAID_RULES.withdrawMs - raid.clockMs) / 1000);
      const clock = Math.max(0, secondsLeft);
      const time = `${Math.floor(clock / 60)}:${String(clock % 60).padStart(2, '0')}`;
      this.hudText.setText(`Raiders left: ${raidersLeft(raid)}    Time: ${time}`);
    } else {
      this.hudText.setText(`Resources: ${state.resources}    Level: ${state.level}`);
    }
    const occupation = raid && !raid.outcome ? occupationLeftMs(raid) : null;
    this.raidAlert.setText(
      occupation === null ? '' : `The fortress falls in ${Math.ceil(occupation / 1000)}`
    );

    const fighting = !!raid && !raid.outcome;
    this.footerButtons.forEach((b) => b.setVisible(!fighting));
    this.skillBar.setVisible(fighting);
    if (fighting) {
      for (const id of FORTRESS_SKILL_IDS) this.skillBar.setCooldown(id, skillCooldownMs(raid, id));
      this.raidHint.setText(raid.clockMs < this.refusal.untilMs ? this.refusal.text : '');
      return;
    }

    const ready = canStartRaid(state, this.terrain);
    const finished = state.cells.some(
      (c) => c?.structureId === STRONGHOLD_ID && c.build === undefined
    );
    this.raidButton.setEnabled(!raid && ready);
    this.buildButton.setEnabled(!raid);
    this.raidHint.setText(
      raid || ready
        ? ''
        : finished
          ? 'No way in for raiders: clear some trees'
          : 'Build a stronghold first'
    );
  }

  private handleLevelUp(): void {
    if (levelUp(this.state)) {
      saveFortress(this.state);
      this.updateHud();
    }
  }

  // --- Input / gestures ---------------------------------------------------

  private wireInput(): void {
    this.input.addPointer(2);
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => this.onPointerDown(p));
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => this.onPointerMove(p));
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => this.onPointerUp(p));
    this.input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      this.followRaid = false;
      this.mapCam.zoomBy(dy > 0 ? 0.9 : 1.1, p.x, p.y);
    });
  }

  private isPointerOverUI(p: Phaser.Input.Pointer): boolean {
    if (this.raidResult.isOpen()) return true;
    if (p.y < HEADER_BOTTOM || p.y > FOOTER_TOP) return true;
    if (this.buildPanel.isOpen() && p.y >= PANEL_TOP) return true;
    if (this.heroPanel.isOpen() && p.y >= HERO_PANEL_TOP) return true;
    if (this.arrivalPrompt.isOpen() && p.y >= ARRIVAL_TOP && p.y <= ARRIVAL_BOTTOM) return true;
    return false;
  }

  /** Whether a finger is down that was not pressed on the UI. */
  private isOnMap(p: Phaser.Input.Pointer): boolean {
    return p.isDown && !this.uiPointers.has(p.id);
  }

  private twoDown(): boolean {
    return this.isOnMap(this.input.pointer1) && this.isOnMap(this.input.pointer2);
  }

  private onPointerDown(p: Phaser.Input.Pointer): void {
    // A thumb on a button must not turn into half of a pinch.
    this.uiPointers.delete(p.id);
    if (this.isPointerOverUI(p)) {
      this.uiPointers.add(p.id);
      return;
    }
    if (this.twoDown()) {
      this.gesture = 'pinch';
      this.pinchPrevDist = this.pointerDistance();
      return;
    }
    this.gesture = 'pending';
    this.downX = p.x;
    this.downY = p.y;
    this.downTime = this.time.now;
  }

  private onPointerMove(p: Phaser.Input.Pointer): void {
    if (this.uiPointers.has(p.id)) return;
    if (this.twoDown()) {
      this.gesture = 'pinch';
      this.followRaid = false;
      const d = this.pointerDistance();
      if (this.pinchPrevDist > 0) {
        const midX = (this.input.pointer1.x + this.input.pointer2.x) / 2;
        const midY = (this.input.pointer1.y + this.input.pointer2.y) / 2;
        this.mapCam.zoomBy(d / this.pinchPrevDist, midX, midY);
      }
      this.pinchPrevDist = d;
      return;
    }
    if (this.gesture === 'pinch') return;
    if (this.gesture === 'pending') {
      if (Phaser.Math.Distance.Between(p.x, p.y, this.downX, this.downY) > DRAG_THRESHOLD) {
        this.gesture = 'pan';
        this.followRaid = false;
      }
    }
    if (this.gesture === 'pan') {
      this.mapCam.panBy(p.x - p.prevPosition.x, p.y - p.prevPosition.y);
    }
  }

  private onPointerUp(p: Phaser.Input.Pointer): void {
    if (this.uiPointers.delete(p.id)) return;
    const stillDown = this.isOnMap(this.input.pointer1) || this.isOnMap(this.input.pointer2);
    if (this.gesture === 'pinch') {
      this.pinchPrevDist = 0;
      if (!stillDown) this.gesture = 'none';
      return;
    }
    if (this.gesture === 'pan') {
      if (!stillDown) this.gesture = 'none';
      return;
    }
    if (this.gesture === 'pending') {
      const moved = Phaser.Math.Distance.Between(p.x, p.y, this.downX, this.downY);
      if (this.time.now - this.downTime < TAP_MAX_MS && moved < DRAG_THRESHOLD) {
        this.handleMapTap(p);
      }
      this.gesture = 'none';
    }
  }

  private pointerDistance(): number {
    return Phaser.Math.Distance.Between(
      this.input.pointer1.x,
      this.input.pointer1.y,
      this.input.pointer2.x,
      this.input.pointer2.y
    );
  }

  private handleMapTap(p: Phaser.Input.Pointer): void {
    const wp = this.cameras.main.getWorldPoint(p.x, p.y);
    const col = Math.floor(wp.x / CELL);
    const row = Math.floor(wp.y / CELL);
    if (!inBounds(this.state, col, row)) return;

    // Build mode: a tool is armed in the build panel.
    if (this.selection.mode !== 'none') {
      let changed = false;
      if (this.selection.mode === 'build') {
        changed = placeStructure(this.state, this.terrain, col, row, this.selection.defId);
      } else if (this.selection.mode === 'clear') {
        changed = clearObstacle(this.state, this.terrain, col, row);
        if (changed) this.terrainView.eraseCell(col, row);
      } else if (this.selection.mode === 'remove') {
        changed = removeStructure(this.state, col, row);
      }
      if (changed) {
        // Redraw now for instant feedback and resync the completion count so the
        // sim loop doesn't redraw again next tick.
        this.redrawStructures();
        this.completedCount = this.countCompleted();
        this.updateHud();
        saveFortress(this.state);
      } else {
        this.flashInvalid(col, row);
      }
      return;
    }

    // While the build panel is open (no tool armed), leave the map alone.
    if (this.buildPanel.isOpen()) return;

    // Hero mode: aim an armed command, else select/deselect a pawn. Selection
    // hit-tests the pawn's rendered (interpolated) position, not just its cell,
    // so a walking pawn is still tappable.
    const armed = this.heroPanel.armedCommand();
    if (armed && this.selectedHero()) {
      this.issueCommand(armed, col, row);
      return;
    }
    const hero = this.heroAtPoint(wp.x, wp.y);
    if (hero) this.selectHero(hero);
    else this.deselectHero();
  }
}
