import Phaser from 'phaser';
import { HEX } from '../../ui/theme';

const WIDTH = 44;

/** A small bar above a pawn, for health or morale. Redraws only when the value changes. */
export class HealthBar extends Phaser.GameObjects.Graphics {
  private shown = -1;

  constructor(
    scene: Phaser.Scene,
    y: number,
    private readonly color: number,
    private readonly thick = 7
  ) {
    super(scene, { x: -WIDTH / 2, y });
  }

  /** Show `share` of full health, in `[0, 1]`. */
  setShare(share: number): void {
    if (share === this.shown) return;
    this.shown = share;
    this.clear();
    this.fillStyle(HEX.bg, 0.85);
    this.fillRect(-2, -2, WIDTH + 4, this.thick + 4);
    this.fillStyle(this.color, 1);
    this.fillRect(0, 0, WIDTH * Phaser.Math.Clamp(share, 0, 1), this.thick);
  }
}
