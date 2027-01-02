import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../dimensions';
import { COLORS, FONT, FONT_FAMILY, HEX } from '../ui/theme';
import { makeButton } from '../ui/Button';
import { BuildPanel, type BuildSelection, PANEL_TOP } from '../ui/BuildPanel';
import { HeroPanel, HERO_PANEL_TOP, type HeroCommand } from '../ui/HeroPanel';
import { ArrivalPrompt, ARRIVAL_TOP, ARRIVAL_BOTTOM } from '../ui/ArrivalPrompt';
import {
  clearObstacle,
  type FortressState,
  levelUp,
  placeStructure,
  removeStructure,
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
import { FortressRaid } from './fortress/FortressRaid';
import { MAKE_STAGE, type MakeStage, type MapFigures, type MapStage } from './fortress/MapStage';
import { PhaserStage } from './fortress/PhaserStage';
import { MapInput } from './fortress/MapInput';
import { MAX_STEPS_PER_FRAME, STEP_MS } from './fortress/simStep';
import { BaseScene } from './BaseScene';

/** UI bands (design px): taps here are UI, never map taps. */
const HEADER_BOTTOM = 150;
/** Footer is pinned to the bottom of the device-aspect canvas. */
const FOOTER_TOP = GAME_HEIGHT - 200;
/** The health bar of a pawn in the top row reaches past the map edge: leave it room. */
const MAP_INSETS = { top: HEADER_BOTTOM + 24, bottom: GAME_HEIGHT - FOOTER_TOP };
/** Resources auto-saved at most this often (sim ms) while heroes work. */
const SAVE_INTERVAL_MS = 4000;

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

  /** Everything on the map is drawn here, and nowhere else. */
  private map!: MapStage;
  private uiLayer!: Phaser.GameObjects.Container;
  private uiCamera!: Phaser.Cameras.Scene2D.Camera;
  private buildPanel!: BuildPanel;
  private hudText!: Phaser.GameObjects.Text;

  // Hero/garrison layer.
  private heroWorld!: HeroWorld;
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

    // Map (pannable) and UI (fixed) each have a camera of their own, and a filter on
    // the root container keeps either from drawing the other.
    this.uiCamera = this.cameras.add(0, 0, this.scale.width, this.scale.height);
    this.extraCameras.push(this.uiCamera);
    this.enter();
    const makeStage = this.registry.get(MAKE_STAGE) as MakeStage | undefined;
    const parts = {
      scene: this,
      state: this.state,
      terrain: this.terrain,
      uiCamera: this.uiCamera,
      insets: MAP_INSETS,
    };
    this.map = makeStage?.(parts) ?? new PhaserStage(parts);
    this.uiLayer = this.add.container(0, 0);
    this.uiLayer.cameraFilter |= this.cameras.main.id;

    this.initHeroWorld();

    // Persist any unsaved drift (passive movement / gather / build progress) when
    // leaving the scene — discrete actions save immediately, this catches the rest.
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.raid.abandon();
      this.saveAll();
    });

    this.mapInput = new MapInput(this, this.map, {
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

  /** Number of fully-built structures (a build site completing changes this). */
  private countCompleted(): number {
    return this.state.cells.reduce((n, c) => (c && c.build === undefined ? n + 1 : n), 0);
  }

  // --- Simulation tick ----------------------------------------------------

  update(_t: number, dt: number): void {
    if (!this.heroWorld) return;
    if (this.raid.isActive()) this.raid.update(dt);
    this.map.leaveRoom?.(this.panelTop(), dt);
    this.map.syncMarks(this.heroPanel.armedCommand() === 'guard');
    if (this.raid.isFighting()) {
      this.acc = 0; // the world stands still meanwhile
      return;
    }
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
        this.map.clearGround(idx % this.state.cols, Math.floor(idx / this.state.cols));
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
      this.map.structuresChanged();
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

  private figures(): MapFigures {
    return {
      heroes: this.heroWorld.heroes,
      selectedId: this.selectedHeroId,
      raid: this.raid.current(),
      isFighting: this.raid.isFighting(),
    };
  }

  /** Show every hero where they are now, and which one is selected. */
  private syncHeroes(): void {
    this.map.syncHeroes(this.figures());
  }

  private refreshArrival(): void {
    const { heroes, recruit } = this.heroWorld;
    const { pending } = recruit;
    this.arrivalPrompt.setRefusal(
      hasHeroPlace(this.state, heroes) ? null : noPlaceReason(this.state)
    );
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
      this.map.refuse(col, row);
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
        map: this.map,
        uiLayer: this.uiLayer,
        hudText: this.hudText,
        footer: { back, raid, build },
      },
      {
        onWave: () => {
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
          this.syncDuty();
          this.saveAll();
        },
        onRunOver: (result) => {
          this.deselectHero();
          this.saveAll();
          this.goTo('Results', result);
        },
        syncRaid: (raid) => this.map.syncRaid({ ...this.figures(), raid }),
        updateHud: () => this.updateHud(),
      }
    );
  }

  private toggleBuild(): void {
    this.deselectHero();
    this.buildPanel.toggle();
    if (!this.buildPanel.isOpen()) this.selection = { mode: 'none' };
    this.map.showGrid(this.buildPanel.isOpen());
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
    this.arrivalPrompt.hide();
    this.syncHeroes();
    saveHeroes(this.heroWorld);
  }

  private handleSendAway(): void {
    const hero = this.selectedHero();
    if (!hero || this.raid.isActive() || !sendAway(this.heroWorld.heroes, hero.id)) return;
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
    this.buildPanel.setLevel(this.state.level);
    this.buildPanel.setResources(this.state.resources);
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
    this.map.structuresChanged();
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

  private panelTop(): number | null {
    if (this.buildPanel.isOpen()) return PANEL_TOP;
    return this.heroPanel.isOpen() ? HERO_PANEL_TOP : null;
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
    const cell = this.map.cellAt(p.x, p.y);
    if (!cell) return;
    const { col, row } = cell;

    // Build mode: a tool is armed in the build panel.
    if (this.selection.mode !== 'none') {
      let changed = false;
      if (this.selection.mode === 'build') {
        changed = placeStructure(this.state, this.terrain, col, row, this.selection.defId);
        if (changed) this.makeRoom(col, row);
      } else if (this.selection.mode === 'clear') {
        changed = clearObstacle(this.state, this.terrain, col, row);
        if (changed) this.map.clearGround(col, row);
      } else if (this.selection.mode === 'remove') {
        changed = removeStructure(this.state, col, row);
      }
      if (changed) {
        this.structuresChanged();
        this.updateHud();
      } else {
        this.map.refuse(col, row);
      }
      return;
    }

    // While the build panel is open (no tool armed), leave the map alone.
    if (this.buildPanel.isOpen()) return;

    // Hero mode: aim an armed command, else select/deselect a pawn.
    const armed = this.heroPanel.armedCommand();
    if (armed && this.selectedHero()) {
      this.issueCommand(armed, col, row);
      return;
    }
    const heroId = this.map.heroAt(p.x, p.y);
    const hero = this.heroWorld.heroes.find((h) => h.id === heroId);
    if (hero) this.selectHero(hero);
    else this.deselectHero();
  }
}
