/**
 * The game at `?look=map`: everything as ever, but the map of the fortress is drawn
 * by three.js under a see-through Phaser canvas. Saves are the real ones.
 */
import type Phaser from 'phaser';
import { MAKE_STAGE, type MakeStage } from '../scenes/fortress/MapStage';
import { hasWebGL2 } from './hasWebGL2';
import { LookStage } from './LookStage';
import { FONT } from './pixelText';

export async function startWithNewMap(
  boot: (config?: Phaser.Types.Core.GameConfig) => Phaser.Game
): Promise<void> {
  if (!hasWebGL2()) {
    boot();
    return;
  }
  const font = new FontFace(FONT, 'url(assets/fonts/FortgionPixel.ttf)');
  // Without the font the numbers are written in another one.
  await font.load().then(
    () => document.fonts.add(font),
    () => undefined
  );
  const make: MakeStage = (parts) => new LookStage(parts);
  boot({
    transparent: true,
    callbacks: { preBoot: (game) => game.registry.set(MAKE_STAGE, make) },
  });
}
