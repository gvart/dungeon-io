import Phaser from 'phaser';
import type { FortressSkillEffect } from '../data/fortressSkills';
import type {
  MapFigures,
  MapStage,
  ScreenPoint,
  Spot,
  StageParts,
} from '../scenes/fortress/MapStage';
import type { RaidEvent, RaidState } from '../systems/raid';

/** How long the map may be gone before the spare one takes over. */
export const PATIENCE_MS = 3000;
/** The first frame after a pause is long: it must not use up the patience at once. */
const LONGEST_FRAME_MS = 100;

/** A stage that draws on a canvas of its own, and can lose what it draws with. */
export interface FragileStage extends MapStage {
  readonly canvas: HTMLCanvasElement;
  destroy(): void;
}

/**
 * Shows the new map, and the old one in its place when the browser takes the graphics
 * of the new one away and does not give them back. Time counts only while frames are
 * drawn: a phone may take them from a page in the background and return them later.
 */
export class SpareStage implements MapStage {
  private stage: MapStage;
  private fragile: FragileStage | null;
  private goneMs: number | null = null;
  private grid = false;
  private figures: MapFigures | null = null;

  constructor(
    private readonly parts: StageParts,
    fragile: FragileStage,
    private readonly makeSpare: (parts: StageParts) => MapStage
  ) {
    this.stage = this.fragile = fragile;
    fragile.canvas.addEventListener('webglcontextlost', this.onLost);
    fragile.canvas.addEventListener('webglcontextrestored', this.onRestored);
    const { events } = parts.scene;
    events.on(Phaser.Scenes.Events.POST_UPDATE, this.age, this);
    events.once(Phaser.Scenes.Events.SHUTDOWN, this.letGo, this);
  }

  private readonly onLost = (): void => {
    this.goneMs = 0;
  };

  private readonly onRestored = (): void => {
    this.goneMs = null;
  };

  private age(_time: number, dtMs: number): void {
    if (this.goneMs === null) return;
    this.goneMs += Math.min(dtMs, LONGEST_FRAME_MS);
    if (this.goneMs >= PATIENCE_MS) this.change();
  }

  private change(): void {
    this.letGo();
    this.stage = this.makeSpare(this.parts);
    this.stage.showGrid(this.grid);
    if (!this.figures) return;
    const { raid } = this.figures;
    if (raid && this.figures.isFighting) this.stage.syncRaid({ ...this.figures, raid });
    else this.stage.syncHeroes(this.figures);
  }

  private letGo(): void {
    const { fragile } = this;
    if (!fragile) return;
    this.fragile = null;
    this.goneMs = null;
    const { events } = this.parts.scene;
    events.off(Phaser.Scenes.Events.POST_UPDATE, this.age, this);
    events.off(Phaser.Scenes.Events.SHUTDOWN, this.letGo, this);
    // First: to destroy it takes its graphics away as well.
    fragile.canvas.removeEventListener('webglcontextlost', this.onLost);
    fragile.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    fragile.destroy();
  }

  // --- All the rest is for the stage of the moment --------------------------

  clearGround(col: number, row: number): void {
    this.stage.clearGround(col, row);
  }

  structuresChanged(): void {
    this.stage.structuresChanged();
  }

  showGrid(on: boolean): void {
    this.grid = on;
    this.stage.showGrid(on);
  }

  showWay(on: boolean): void {
    this.stage.showWay(on);
  }

  syncMarks(showPosts: boolean): void {
    this.stage.syncMarks(showPosts);
  }

  refuse(col: number, row: number): void {
    this.stage.refuse(col, row);
  }

  syncHeroes(figures: MapFigures): void {
    this.figures = figures;
    this.stage.syncHeroes(figures);
  }

  syncRaid(figures: MapFigures & { raid: RaidState }): void {
    this.figures = figures;
    this.stage.syncRaid(figures);
  }

  clearRaiders(): void {
    this.stage.clearRaiders();
  }

  showEvents(raid: RaidState, events: readonly RaidEvent[]): void {
    this.stage.showEvents(raid, events);
  }

  showSkill(raid: RaidState, effect: FortressSkillEffect, events: readonly RaidEvent[]): void {
    this.stage.showSkill(raid, effect, events);
  }

  pan(from: ScreenPoint, to: ScreenPoint): void {
    this.stage.pan(from, to);
  }

  zoomBy(factor: number, x: number, y: number): void {
    this.stage.zoomBy(factor, x, y);
  }

  leaveRoom(panelTop: number | null, dtMs: number): void {
    this.stage.leaveRoom?.(panelTop, dtMs);
  }

  glideTo(spots: readonly Spot[], dtMs: number): void {
    this.stage.glideTo(spots, dtMs);
  }

  cellAt(x: number, y: number): { col: number; row: number } | null {
    return this.stage.cellAt(x, y);
  }

  heroAt(x: number, y: number): string | null {
    return this.stage.heroAt(x, y);
  }
}
