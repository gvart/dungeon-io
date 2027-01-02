import type Phaser from 'phaser';
import { PALETTE } from './palette';

/** The font of the new look; whoever uses it loads it first. */
export const FONT = 'Fortgion Pixel';

/** Sizes in steps of 10 CSS pixels: the font is drawn on a grid of ten dots. */
export function pixelText(
  scene: Phaser.Scene,
  text: string,
  size: number,
  colour: keyof typeof PALETTE
): Phaser.GameObjects.Text {
  return scene.add.text(0, 0, text, {
    fontFamily: `"${FONT}"`,
    fontSize: `${size}px`,
    color: PALETTE[colour],
  });
}
