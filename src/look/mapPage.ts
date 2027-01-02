/**
 * The game at `?look=map`: everything as ever, but the map of the fortress is drawn
 * by three.js under a see-through Phaser canvas. Saves are the real ones.
 */
import type Phaser from 'phaser';
import { MAKE_STAGE, type MakeStage } from '../scenes/fortress/MapStage';
import { PhaserStage } from '../scenes/fortress/PhaserStage';
import { hasWebGL2 } from './hasWebGL2';
import { LookStage } from './LookStage';
import { FONT } from './pixelText';
import { type FragileStage, SpareStage } from './SpareStage';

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
  // Graphics that were lost for good once are not asked for again before a reload.
  let isLost = false;
  const makeSpare: MakeStage = (parts) => {
    isLost = true;
    return new PhaserStage(parts);
  };
  const make: MakeStage = (parts) => {
    if (isLost) return new PhaserStage(parts);
    let look: FragileStage;
    try {
      look = new LookStage(parts);
    } catch (error) {
      console.warn('The new map cannot be drawn:', error);
      return makeSpare(parts);
    }
    return new SpareStage(parts, look, makeSpare);
  };
  boot({
    transparent: true,
    callbacks: { preBoot: (game) => game.registry.set(MAKE_STAGE, make) },
  });
}
