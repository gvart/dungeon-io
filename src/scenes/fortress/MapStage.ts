import type { FortressSkillEffect } from '../../data/fortressSkills';
import type Phaser from 'phaser';
import type { FortressState } from '../../systems/grid';
import type { Hero } from '../../systems/hero';
import type { RaidEvent, RaidState } from '../../systems/raid';
import type { TerrainType } from '../../systems/terrain';
import type { MapInsets } from './MapCamera';

/** A point on the canvas, in design pixels. */
export interface ScreenPoint {
  x: number;
  y: number;
}

/** Somebody on the map: a cell, and how far they are on the way to another one. */
export interface Spot {
  col: number;
  row: number;
  step: { to: number; frac: number } | null;
}

/** Who is on the map now. */
export interface MapFigures {
  heroes: readonly Hero[];
  selectedId: string | null;
  /** The raid of the run under way, also in the break after it. */
  raid: RaidState | null;
  isFighting: boolean;
}

/**
 * The map as the player sees it. The scene says what is there, in cells; the stage
 * decides how it looks and where on the screen it is. It reads the fortress it was
 * made with and keeps nothing that the rules need, so that one stage can take the
 * place of another at any moment.
 */
export interface MapStage {
  /** Trees or rocks were taken off a cell. */
  clearGround(col: number, row: number): void;
  /** A structure was placed, finished, removed or broken. */
  structuresChanged(): void;
  /** Lines between the cells, for building. */
  showGrid(on: boolean): void;
  /** The damage of structures and, if asked for, the posts at towers. Every frame. */
  syncMarks(showPosts: boolean): void;
  /** A cell on which the player cannot do what they tried. */
  refuse(col: number, row: number): void;

  /** Draw the heroes where they are now. */
  syncHeroes(figures: MapFigures): void;
  /** Draw everybody in a raid where they are now, and how they are doing. */
  syncRaid(figures: MapFigures & { raid: RaidState }): void;
  /** Forget the raiders of the last wave: the next one may use their names again. */
  clearRaiders(): void;
  /** Blows, shots and healing. Call it before the new places are drawn. */
  showEvents(raid: RaidState, events: readonly RaidEvent[]): void;
  /** A skill of the fortress and what it did. */
  showSkill(raid: RaidState, effect: FortressSkillEffect, events: readonly RaidEvent[]): void;

  /** Move the map with a finger. */
  pan(from: ScreenPoint, to: ScreenPoint): void;
  /** Zoom by a factor; what is at the point stays there. */
  zoomBy(factor: number, x: number, y: number): void;
  /**
   * Make room for an open panel that begins at this height, so that what it covers
   * can be brought out from under it; `null` for none. Every frame.
   */
  leaveRoom?(panelTop: number | null, dtMs: number): void;
  /** Glide to the middle of these, or to the stronghold if there are none. Every frame. */
  glideTo(spots: readonly Spot[], dtMs: number): void;

  /** The cell at a point of the screen, or null beyond the map. */
  cellAt(x: number, y: number): { col: number; row: number } | null;
  /** The hero a touch at this point means, or null. */
  heroAt(x: number, y: number): string | null;
}

/** What a stage is made of. */
export interface StageParts {
  scene: Phaser.Scene;
  state: FortressState;
  terrain: readonly TerrainType[];
  /** The camera of the HUD, which must not draw the map. */
  uiCamera: Phaser.Cameras.Scene2D.Camera;
  /** What the HUD always covers, in design pixels. */
  insets: MapInsets;
}

/** Where the registry of the game keeps another way to make a stage than the usual one. */
export const MAKE_STAGE = 'makeStage';
export type MakeStage = (parts: StageParts) => MapStage;
