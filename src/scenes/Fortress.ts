import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../dimensions';
import { COLORS, FONT, FONT_FAMILY, HEX } from '../ui/theme';
import { makeButton } from '../ui/Button';
import { BuildPanel, type BuildSelection, PANEL_TOP } from '../ui/BuildPanel';
import { HeroPanel, HERO_PANEL_TOP, type HeroCommand } from '../ui/HeroPanel';
import { makeMuteButton } from '../ui/muteButton';
import { playSound } from '../ui/sounds';
import { ArrivalPrompt, ARRIVAL_TOP, ARRIVAL_BOTTOM } from '../ui/ArrivalPrompt';
import { getStructure } from '../data/structures';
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
import { createStarterRoster, type Hero, idleTask, promote } from '../systems/hero';
import {
  commandAssist,
  commandGather,
  commandGuard,
  commandMove,
  describeTask,
  type GatherNode,
  rehydratePath,
  stepAside,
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
import { hasHeroPlace, noPlaceReason, sendAway } from '../systems/housing';
import { isShutIn, startCell } from '../systems/startCell';
import { loadBestRun } from '../systems/bestRun';
import {
  dueLine,
  isKept,
  keepKnownLine,
  type KeptLine,
  loadKnownLines,
} from '../systems/firstLines';
import { FIRST_LINES } from '../data/firstLines';
import { TerrainRenderer } from './fortress/TerrainRenderer';
import { MapCamera } from './fortress/MapCamera';
import { HeroSprite } from './fortress/HeroSprite';
import { RaidersWay } from './fortress/RaidersWay';
import { StructureMarks } from './fortress/StructureMarks';
import { CELL, cellCenter, PAWN_RADIUS, stepPos } from './fortress/cells';
import { FortressRaid } from './fortress/FortressRaid';
import { MapInput } from './fortress/MapInput';
import { MAX_STEPS_PER_FRAME, STEP_MS } from './fortress/simStep';
import { HeroAppearances } from './fortress/heroAppearance';
import { BaseScene } from './BaseScene';

/** UI bands (design px): taps here are UI, never map taps. */
const HEADER_BOTTOM = 150;
/** Footer is pinned to the bottom of the device-aspect canvas. */
const FOOTER_TOP = GAME_HEIGHT - 200;
/** The health bar of a pawn in the top row reaches past the map edge: leave it room. */
const MAP_INSETS = { top: HEADER_BOTTOM + 24, bottom: GAME_HEIGHT - FOOTER_TOP };
/** Resources auto-saved at most this often (sim ms) while heroes work. */
const SAVE_INTERVAL_MS = 4000;
/** The middle of the strip between the panels and the footer buttons. */
const GUIDE_Y = GAME_HEIGHT - 179;
/** Tap-pick radius (world px) for selecting a pawn — forgiving for touch. */
const HERO_PICK_RADIUS = 36;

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
  /** Parts of the map layer, from below: structures, raiders, heroes. */
  private structLayer!: Phaser.GameObjects.Container;
  private raiderLayer!: Phaser.GameObjects.Container;
  private heroLayer!: Phaser.GameObjects.Container;
  private uiLayer!: Phaser.GameObjects.Container;
  private uiCamera!: Phaser.Cameras.Scene2D.Camera;
  private terrainView!: TerrainRenderer;
  private mapCam!: MapCamera;

  private structGfx!: Phaser.GameObjects.Graphics;
  private gridGfx!: Phaser.GameObjects.Graphics;
  private marks!: StructureMarks;
  private raidersWay!: RaidersWay;
  private sprites: Phaser.GameObjects.Image[] = [];
  private labels: Phaser.GameObjects.Text[] = [];

  private buildPanel!: BuildPanel;
  private hudText!: Phaser.GameObjects.Text;
  /** What to do next, for a new player or when no raid is possible. */
  private guide!: Phaser.GameObjects.Text;
  /** As of the beginning of this visit: a line seen now stays until it is done. */
  private knownLines = new Set<KeptLine>();
  private isVeteran = false;

  // Hero/garrison layer.
  private heroWorld!: HeroWorld;
  private heroSprites = new Map<string, HeroSprite>();
  /** Hands each hero a unique character tile from the spritesheet. */
  private readonly heroAppearance = new HeroAppearances();
  private heroPanel!: HeroPanel;
  private arrivalPrompt!: ArrivalPrompt;
  private raid!: FortressRaid;
  /** Works by itself once created; kept for the tests. */
  protected mapInput!: MapInput;
  private selectedHeroId: string | null = null;
  /** Runs on while the player is in the menu; only a page load starts it at 0. */
  private simClock = 0;
  private acc = 0;
  private lastSaveClock = 0;
  private completedCount = -1;

  constructor() {
    super('Fortress');
  }

  /** `startRun`: go straight into a raid, for "Play again". */
  create(data: { startRun?: boolean } = {}): void {
    this.state = loadOrCreateFortress();
    this.terrain = generateTerrain(this.state.seed, this.state.cols, this.state.rows);
    this.knownLines = loadKnownLines();
    this.isVeteran = loadBestRun() !== null;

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
    this.structLayer = this.add.container(0, 0, [this.structGfx]);
    this.marks = new StructureMarks(this, this.state, this.terrain);
    this.raidersWay = new RaidersWay(this, this.state, this.terrain);
    this.mapLayer.add([this.raidersWay.root, this.structLayer, this.marks.root]);
    this.gridGfx = this.add.graphics().setDepth(20).setVisible(false);
    this.mapLayer.add(this.gridGfx);
    this.drawGridLines(mapW, mapH);
    this.redrawStructures();

    this.initHeroWorld();
    this.createHeroSprites();

    // Persist any unsaved drift (passive movement / gather / build progress) when
    // leaving the scene — discrete actions save immediately, this catches the rest.
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.raid.abandon();
      this.saveAll();
    });

    this.mapCam = new MapCamera(this.cameras.main, mapW, mapH, MAP_INSETS);
    this.mapInput = new MapInput(this, this.mapCam, {
      isOverUi: (p) => this.isPointerOverUI(p),
      onMapMoved: () => this.raid.stopFollowing(),
      onTap: (p) => this.handleMapTap(p),
    });
    this.buildUi();
    this.updateHud();
    this.syncHeroes();
    this.raid.resume();
    if (data.startRun) this.raid.begin();
  }

  // --- Hero world ---------------------------------------------------------

  /** Load the saved roster or build a fresh one (starter roster + gather nodes). */
  private initHeroWorld(): void {
    const loaded = loadHeroes();
    if (loaded) {
      this.heroWorld = loaded;
      alignRecruitClock(loaded.recruit, this.simClock);
      // Older builds could start a hero in a pocket between water and trees.
      for (const hero of loaded.heroes) {
        if (!isShutIn(this.state, this.terrain, hero)) continue;
        const others = loaded.heroes.filter((h) => h !== hero);
        Object.assign(hero, startCell(this.state, this.terrain, others), { task: idleTask() });
      }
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

  /** Place starter heroes on cells of their own near the map center. */
  private placeStarterHeroes(heroes: Hero[]): void {
    heroes.forEach((hero, i) =>
      Object.assign(hero, startCell(this.state, this.terrain, heroes.slice(0, i)))
    );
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
    this.raiderLayer = this.add.container(0, 0);
    this.heroLayer = this.add.container(0, 0);
    this.mapLayer.add([this.raiderLayer, this.heroLayer]);
    for (const hero of this.heroWorld.heroes) {
      const sprite = new HeroSprite(this, hero, PAWN_RADIUS, this.heroAppearance.frameFor(hero.id));
      this.heroLayer.add(sprite);
      this.heroSprites.set(hero.id, sprite);
    }
  }

  // --- Rendering ----------------------------------------------------------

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
    this.raidersWay.markStale();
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
        const { x, y } = cellCenter(col, row);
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
          this.structLayer.add(sprite);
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
        this.structLayer.add(label);
        this.labels.push(label);
      }
    }
  }

  private flashInvalid(col: number, row: number): void {
    const { x, y } = cellCenter(col, row);
    const g = this.add.graphics().setDepth(30);
    this.mapLayer.add(g);
    g.fillStyle(HEX.invalid, 0.5);
    g.fillRoundedRect(x - CELL / 2 + 3, y - CELL / 2 + 3, CELL - 6, CELL - 6, 6);
    this.tweens.add({ targets: g, alpha: 0, duration: 280, onComplete: () => g.destroy() });
  }

  // --- Simulation tick ----------------------------------------------------

  update(_t: number, dt: number): void {
    if (!this.heroWorld) return;
    this.mapCam.update(dt, this.panelHeight());
    if (this.raid.isActive()) this.raid.update(dt);
    this.marks.sync(this.heroPanel.armedCommand() === 'guard');
    this.raidersWay.show(
      !this.raid.isFighting() && (this.raid.isActive() || this.buildPanel.isOpen())
    );
    if (this.raid.isFighting()) {
      this.acc = 0; // the world stands still meanwhile
      return;
    }
    if (this.raid.isChoosing()) return;
    // Between two waves the world goes on, but recruits wait for the end of the run.
    const inRun = this.raid.isActive();
    const { heroes } = this.heroWorld;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= STEP_MS && steps < MAX_STEPS_PER_FRAME) {
      this.acc -= STEP_MS;
      if (!inRun) this.simClock += STEP_MS;
      const result = tickWorld({
        state: this.state,
        terrain: this.terrain,
        heroes: inRun ? heroes.filter((h) => !this.raid.isOut(h)) : heroes,
        nodes: this.heroWorld.nodes,
        dtMs: STEP_MS,
      });
      for (const idx of result.depletedCells) {
        this.terrainView.eraseCell(idx % this.state.cols, Math.floor(idx / this.state.cols));
        this.raidersWay.markStale();
      }
      if (!inRun) tickRecruit(this.heroWorld.recruit, this.state, this.simClock);
      steps++;
    }
    // Drop any backlog beyond the cap (e.g. after the tab was backgrounded) so a
    // long frame can't queue a spiral of catch-up steps.
    if (this.acc >= STEP_MS) this.acc = 0;
    if (steps === 0) return;

    this.syncHeroes();
    if (!inRun) this.refreshArrival();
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
      this.saveAll();
    }
  }

  private saveAll(): void {
    saveHeroes(this.heroWorld);
    saveFortress(this.state);
  }

  // --- Heroes -------------------------------------------------------------

  /** Pixel center of a pawn, interpolated along its path for smooth walking. */
  private heroRenderPos(hero: Hero): { x: number; y: number } {
    const { path, stepFrac } = hero.task;
    const walking = path && path.length > 1 && stepFrac;
    const step = this.raid.chaseStep(hero) ?? (walking ? { to: path[1], frac: stepFrac } : null);
    const { x, y } = stepPos(this.state.cols, hero.col, hero.row, step);
    const aside = this.raid.offset(hero.id);
    return { x: x + aside.x, y: y + aside.y };
  }

  /** Position every pawn (interpolated along its path) and refresh selection. */
  private syncHeroes(): void {
    if (!this.raid.isFighting()) this.raid.spreadHeroes();
    for (const hero of this.heroWorld.heroes) {
      const sprite = this.heroSprites.get(hero.id);
      if (!sprite) continue;
      const { x, y } = this.heroRenderPos(hero);
      sprite.sync(x, y, hero, hero.id === this.selectedHeroId);
    }
    // Whoever stands lower is in front, so that nobody covers the health bar of another.
    this.heroLayer.sort('y');
  }

  /** Nearest pawn whose rendered position is within tap range of a world point. */
  private heroAtPoint(wx: number, wy: number): Hero | null {
    let best: Hero | null = null;
    let bestDist = HERO_PICK_RADIUS;
    for (const hero of this.heroWorld.heroes) {
      if (!this.heroSprites.get(hero.id)?.visible) continue; // fled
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
    const { heroes, recruit } = this.heroWorld;
    const { pending } = recruit;
    this.arrivalPrompt.setRefusal(
      hasHeroPlace(this.state, heroes) ? null : noPlaceReason(this.state)
    );
    if (pending && !this.arrivalPrompt.isOpen()) {
      this.arrivalPrompt.show(pending.hero, this.raid.ranks());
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
    this.syncDuty();
    this.syncHeroes();
  }

  /** Tell the hero panel what its hero can do at this moment of a run. */
  private syncDuty(): void {
    const hero = this.selectedHero();
    if (!hero) return;
    const last = this.heroWorld.heroes.length === 1 ? 'last hero' : null;
    this.heroPanel.setDuty({
      noOrders: this.raid.noOrdersReason(hero),
      worn: this.raid.wornBy(hero),
      ranks: this.raid.ranks(),
      canWork: !this.raid.isFighting(),
      staysBecause: this.raid.isActive() ? 'not in a run' : last,
    });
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
    if (
      this.raid.noOrdersReason(hero) !== null ||
      (this.raid.isFighting() && (cmd === 'assist' || cmd === 'gather'))
    ) {
      // Nobody works during a fight, and who has fallen or runs takes no orders.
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
    const mute = makeMuteButton(this, GAME_WIDTH - 62, 52);
    this.uiLayer.add([backing, this.heading('Fortress', 60), mute]);
    this.hudText = this.add
      .text(this.cx, 116, '', { fontFamily: FONT_FAMILY, fontSize: FONT.body, color: COLORS.text })
      .setOrigin(0.5);
    this.uiLayer.add(this.hudText);
    this.guide = this.add
      .text(this.cx, GUIDE_Y, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '22px',
        color: COLORS.text,
        stroke: COLORS.bg,
        strokeThickness: 6,
        align: 'center',
      })
      .setOrigin(0.5);
    this.uiLayer.add(this.guide);

    this.buildPanel = new BuildPanel(this, {
      onChange: (sel) => {
        this.selection = sel;
      },
      onLevelUp: () => this.handleLevelUp(),
    });
    this.uiLayer.add(this.buildPanel.root);

    this.heroPanel = new HeroPanel(this, {
      describe: (hero) => describeTask(this.state, hero, this.raid.isFighting()),
      onCommand: () => {
        // Arming a command closes the build panel so the next tap aims it.
        if (this.buildPanel.isOpen()) this.toggleBuild();
      },
      onPromote: () => this.handlePromote(),
      onSendAway: () => this.handleSendAway(),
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
    const raid = makeButton(this, {
      x: this.cx,
      y: footerY,
      label: 'Raid',
      icon: 'raid',
      variant: 'primary',
      width: 84,
      height: 84,
      onClick: () => this.raid.begin(),
    });
    const build = makeButton(this, {
      x: this.cx + 150,
      y: footerY,
      label: 'Build',
      icon: 'build',
      variant: 'primary',
      width: 84,
      height: 84,
      onClick: () => this.toggleBuild(),
    });
    this.uiLayer.add([back, raid, build]);
    this.raid = new FortressRaid(
      {
        scene: this,
        state: this.state,
        terrain: this.terrain,
        heroes: this.heroWorld.heroes,
        heroSprites: this.heroSprites,
        mapLayer: this.mapLayer,
        raiderLayer: this.raiderLayer,
        uiLayer: this.uiLayer,
        mapCam: this.mapCam,
        hudText: this.hudText,
        footer: { back, raid, build },
      },
      {
        onWave: () => {
          this.knownLines.add('raid');
          keepKnownLine('raid');
          if (this.buildPanel.isOpen()) this.toggleBuild();
          this.arrivalPrompt.hide();
          this.syncDuty();
          this.saveAll();
        },
        onTicked: () => {
          this.syncDuty();
        },
        onStructureBroken: () => this.structuresChanged(),
        onBreak: () => {
          if (this.raid.isChoosing()) this.deselectHero(); // the cards lie over the panel
          this.syncDuty();
          this.saveAll();
        },
        onLootTaken: () => {
          this.updateHud();
          this.saveAll();
        },
        onRunOver: (result) => {
          this.deselectHero();
          this.saveAll();
          this.goTo('Results', result);
        },
        syncHeroes: () => this.syncHeroes(),
        updateHud: () => this.updateHud(),
        heroPos: (hero) => this.heroRenderPos(hero),
        heroFrame: (hero) => this.heroAppearance.frameFor(hero.id),
        isPanelOpen: () => this.heroPanel.isOpen() || this.buildPanel.isOpen(),
      }
    );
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
    if (!hasHeroPlace(this.state, this.heroWorld.heroes)) return;
    const hero = acceptArrival(this.heroWorld.recruit);
    if (!hero) return;
    Object.assign(hero, startCell(this.state, this.terrain, this.heroWorld.heroes));
    this.heroWorld.heroes.push(hero);
    this.syncDuty();
    const sprite = new HeroSprite(this, hero, PAWN_RADIUS, this.heroAppearance.frameFor(hero.id));
    this.heroLayer.add(sprite);
    this.heroSprites.set(hero.id, sprite);
    this.arrivalPrompt.hide();
    this.syncHeroes();
    saveHeroes(this.heroWorld);
  }

  private handleSendAway(): void {
    const hero = this.selectedHero();
    if (!hero || this.raid.isActive() || !sendAway(this.heroWorld.heroes, hero.id)) return;
    this.heroSprites.get(hero.id)?.destroy();
    this.heroSprites.delete(hero.id);
    this.heroAppearance.release(hero.id);
    this.deselectHero();
    this.refreshArrival();
    this.updateHud();
    saveHeroes(this.heroWorld);
  }

  private handleRejectArrival(): void {
    rejectArrival(this.heroWorld.recruit);
    this.arrivalPrompt.hide();
    saveHeroes(this.heroWorld);
  }

  private updateHud(): void {
    this.raid.updateHud();
    this.updateGuide();
    this.buildPanel.setLevel(this.state.level);
    this.buildPanel.setResources(this.state.resources);
  }

  private updateGuide(): void {
    const { state } = this;
    const line = this.raid.isFighting()
      ? null
      : dueLine({
          state,
          heroes: this.heroWorld.heroes,
          canRaid: this.raid.canBegin(),
          breakAfterWave: this.raid.breakAfterWave(),
          aimsAssist: this.heroPanel.armedCommand() === 'assist',
          isVeteran: this.isVeteran,
          known: this.knownLines,
        });
    this.guide.setText(line ? FIRST_LINES[line] : '');
    if (line && line !== 'raid' && isKept(line)) keepKnownLine(line);
  }

  private handleLevelUp(): void {
    if (levelUp(this.state)) {
      saveFortress(this.state);
      this.updateHud();
    }
  }

  /**
   * Redraw now for instant feedback and resync the completion count so the sim
   * loop doesn't redraw again next tick.
   */
  private structuresChanged(): void {
    this.redrawStructures();
    this.completedCount = this.countCompleted();
    saveFortress(this.state);
  }

  /** Whoever stands where something was just built steps aside. */
  private makeRoom(col: number, row: number): void {
    const heroes = this.heroWorld.heroes.filter((h) => !this.raid.isOut(h));
    stepAside(this.state, this.terrain, heroes, col, row);
    saveHeroes(this.heroWorld);
  }

  // --- Taps on the map ----------------------------------------------------

  /** How much of the bottom of the screen an open panel covers. */
  private panelHeight(): number {
    if (this.buildPanel.isOpen()) return GAME_HEIGHT - PANEL_TOP;
    if (this.heroPanel.isOpen()) return GAME_HEIGHT - HERO_PANEL_TOP;
    return this.raid.barHeight();
  }

  private isPointerOverUI(p: Phaser.Input.Pointer): boolean {
    if (p.y < HEADER_BOTTOM || p.y > FOOTER_TOP) return true;
    if (this.raid.isOverButton(p)) return true;
    if (this.buildPanel.isOpen() && p.y >= PANEL_TOP) return true;
    if (this.heroPanel.isOpen() && p.y >= HERO_PANEL_TOP) return true;
    if (this.arrivalPrompt.isOpen() && p.y >= ARRIVAL_TOP && p.y <= ARRIVAL_BOTTOM) return true;
    return false;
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
        if (changed) {
          playSound(this, 'build');
          this.makeRoom(col, row);
        }
      } else if (this.selection.mode === 'clear') {
        changed = clearObstacle(this.state, this.terrain, col, row);
        if (changed) this.terrainView.eraseCell(col, row);
      } else if (this.selection.mode === 'remove') {
        changed = removeStructure(this.state, col, row);
      }
      if (changed) {
        this.structuresChanged();
        this.updateHud();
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
