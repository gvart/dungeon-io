import Phaser from 'phaser';
import type { FortressState } from '../../systems/grid';
import { raidRoute } from '../../systems/raid';
import type { TerrainType } from '../../systems/terrain';
import { HEX } from '../../ui/theme';
import { CELL, cellCenter, type Point } from './cells';

/** How far an arrowhead reaches from the middle of its cell. */
const ARROW = 11;

/**
 * A faint trail of arrowheads from the place where raiders enter to the stronghold,
 * so that the player knows where walls and posts are worth their price.
 */
export class RaidersWay {
  readonly root: Phaser.GameObjects.Graphics;
  private isStale = true;

  constructor(
    scene: Phaser.Scene,
    private readonly state: FortressState,
    private readonly terrain: readonly TerrainType[]
  ) {
    this.root = scene.add.graphics().setVisible(false);
  }

  /** A building or obstacle came or went: find the way again when it is next shown. */
  markStale(): void {
    this.isStale = true;
  }

  show(visible: boolean): void {
    this.root.setVisible(visible);
    if (!visible || !this.isStale) return;
    this.isStale = false;
    this.root.clear();
    const points = raidRoute(this.state, this.terrain).map((cell) =>
      cellCenter(cell % this.state.cols, Math.floor(cell / this.state.cols))
    );
    if (points.length === 0) return;
    this.drawEntry(points[0]);
    for (let i = 1; i < points.length; i++) this.drawArrow(points[i - 1], points[i]);
  }

  /** An arrowhead in the cell `at`, pointing the way one came there. */
  private drawArrow(from: Point, at: Point): void {
    const [x, y] = [(at.x - from.x) / CELL, (at.y - from.y) / CELL];
    const head = [
      new Phaser.Math.Vector2(at.x - ARROW * (x + y), at.y - ARROW * (y + x)),
      new Phaser.Math.Vector2(at.x + ARROW * x * 0.6, at.y + ARROW * y * 0.6),
      new Phaser.Math.Vector2(at.x - ARROW * (x - y), at.y - ARROW * (y - x)),
    ];
    this.root.lineStyle(10, HEX.bg, 0.3).strokePoints(head);
    this.root.lineStyle(5, HEX.raiderHealth, 0.8).strokePoints(head);
  }

  private drawEntry({ x, y }: Point): void {
    const radius = CELL * 0.36;
    this.root.fillStyle(HEX.raiderHealth, 0.35).fillCircle(x, y, radius);
    this.root.lineStyle(9, HEX.bg, 0.3).strokeCircle(x, y, radius);
    this.root.lineStyle(5, HEX.raiderHealth, 0.95).strokeCircle(x, y, radius);
    this.root.fillStyle(HEX.raiderHealth, 0.95).fillCircle(x, y, radius * 0.35);
  }
}
