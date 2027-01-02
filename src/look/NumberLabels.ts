import type Phaser from 'phaser';
import {
  addNumber,
  heightOf,
  NUMBER_MS,
  type NumberAt,
  type RisingNumber,
  textOf,
} from './numbers';
import { PALETTE } from './palette';
import { pixelText } from './pixelText';

/** Writes the rising numbers of a fight into a Phaser scene. */
export class NumberLabels {
  private numbers: RisingNumber[] = [];
  private readonly labels = new Map<RisingNumber, Phaser.GameObjects.Text>();

  constructor(
    private readonly scene: Phaser.Scene,
    /** Units of the scene in one CSS pixel. */
    private readonly scale: () => number = () => 1,
    /** Where the labels go; without it they lie in the scene, under everything else. */
    private readonly layer?: Phaser.GameObjects.Container
  ) {}

  show(at: NumberAt): void {
    const n = addNumber(this.numbers, at);
    let label = this.labels.get(n);
    if (!label) {
      const scale = this.scale();
      label = pixelText(this.scene, '', Math.round(20 * scale), n.colour);
      label
        .setOrigin(0.5)
        .setDepth(-0.5)
        .setStroke(PALETTE.ink, 4 * scale);
      this.layer?.add(label);
      this.labels.set(n, label);
    }
    label.setText(textOf(n)).setColor(PALETTE[n.colour]);
    this.place(n, label);
  }

  age(dtMs: number): void {
    for (const [n, label] of this.labels) {
      n.ageMs += dtMs;
      n.sinceMs += dtMs;
      if (n.ageMs < NUMBER_MS) {
        this.place(n, label);
      } else {
        label.destroy();
        this.labels.delete(n);
      }
    }
    this.numbers = this.numbers.filter((n) => n.ageMs < NUMBER_MS);
  }

  /** Whole pixels only, so that the dots stay square. */
  private place(n: RisingNumber, label: Phaser.GameObjects.Text): void {
    const scale = this.scale();
    label.setPosition(Math.round(n.x * scale), Math.round(heightOf(n) * scale));
  }
}
