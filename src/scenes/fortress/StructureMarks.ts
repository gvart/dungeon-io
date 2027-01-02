import Phaser from 'phaser';
import { type FortressState, structureHealth } from '../../systems/grid';
import { isWalkable } from '../../systems/pathfind';
import { arrowRangeAt } from '../../systems/raid';
import type { TerrainType } from '../../systems/terrain';
import { HEX } from '../../ui/theme';
import { CELL, cellCenter } from './cells';

const BAR_WIDTH = 48;
const BAR_HEIGHT = 7;
/** How dark a structure gets just before it breaks. */
const MAX_SHADE = 0.55;
/** Cracks as lines through points, in shares of a cell from its center. */
const CRACKS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [
    [-0.1, -0.4],
    [0.05, -0.15],
    [-0.08, 0.05],
    [0.06, 0.3],
  ],
  [
    [0.4, -0.2],
    [0.18, -0.08],
    [0.05, -0.15],
  ],
  [
    [-0.42, 0.22],
    [-0.22, 0.1],
    [-0.08, 0.05],
  ],
];

/**
 * What is drawn over the structures: the damage of each one, and the posts beside
 * a tower while the player picks a place to guard. Redraws only on a change.
 */
export class StructureMarks {
  readonly root: Phaser.GameObjects.Graphics;
  private drawn = '';

  constructor(
    scene: Phaser.Scene,
    private readonly state: FortressState,
    private readonly terrain: readonly TerrainType[]
  ) {
    this.root = scene.add.graphics();
  }

  sync(showPosts: boolean): void {
    const damaged: number[] = [];
    const posts: number[] = [];
    this.state.cells.forEach((cell, i) => {
      if (cell?.damage) damaged.push(i);
      if (showPosts && this.isTowerPost(i)) posts.push(i);
    });
    const health = damaged.map((i) => structureHealth(this.state.cells[i]));
    const look = `${damaged}|${health.map((h) => h.toFixed(2))}|${posts}`;
    if (look === this.drawn) return;
    this.drawn = look;
    this.root.clear();
    damaged.forEach((i, n) => this.drawDamage(this.centerOf(i), health[n]));
    for (const i of posts) this.drawPost(this.centerOf(i));
  }

  private isTowerPost(cell: number): boolean {
    const col = cell % this.state.cols;
    const row = Math.floor(cell / this.state.cols);
    return arrowRangeAt(this.state, col, row) > 0 && isWalkable(this.state, this.terrain, col, row);
  }

  private centerOf(cell: number): { x: number; y: number } {
    return cellCenter(cell % this.state.cols, Math.floor(cell / this.state.cols));
  }

  private drawDamage({ x, y }: { x: number; y: number }, health: number): void {
    const g = this.root;
    g.fillStyle(HEX.bg, (1 - health) * MAX_SHADE);
    g.fillRect(x - CELL / 2 + 2, y - CELL / 2 + 2, CELL - 4, CELL - 4);
    g.lineStyle(3, HEX.bg, 0.9);
    const cracks = Math.ceil((1 - health) * CRACKS.length);
    for (const crack of CRACKS.slice(0, cracks)) {
      g.strokePoints(
        crack.map(([dx, dy]) => new Phaser.Math.Vector2(x + dx * CELL, y + dy * CELL))
      );
    }
    const left = x - BAR_WIDTH / 2;
    const top = y + CELL / 2 - BAR_HEIGHT - 4;
    g.fillStyle(HEX.bg, 0.85).fillRect(left - 2, top - 2, BAR_WIDTH + 4, BAR_HEIGHT + 4);
    g.fillStyle(HEX.gold, 1).fillRect(left, top, BAR_WIDTH * health, BAR_HEIGHT);
  }

  private drawPost({ x, y }: { x: number; y: number }): void {
    const size = CELL - 8;
    this.root.fillStyle(HEX.gold, 0.28).fillRoundedRect(x - size / 2, y - size / 2, size, size, 8);
    this.root.lineStyle(3, HEX.gold, 1);
    this.root.strokeRoundedRect(x - size / 2, y - size / 2, size, size, 8);
  }
}
