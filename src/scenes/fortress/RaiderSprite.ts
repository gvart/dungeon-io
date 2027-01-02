import Phaser from 'phaser';
import type { Raider } from '../../systems/raid';
import { HEX, TEX } from '../../ui/theme';
import { HealthBar } from './HealthBar';

/** Layers from the character sheet (row * 54 + col). */
const BODY_FRAME = 1;
const TUNIC_FRAME = 500;

interface Look {
  /** Skin color, to stand out from heroes, from the grass and from each other. */
  tint: number;
  /** Size, as a multiple of an ordinary pawn. */
  scale: number;
  /** What is worn and carried over the body, bottom layer first. */
  frames: readonly number[];
}

/** Each kind is told apart by size first, then by color and weapon. */
const LOOKS: Record<string, Look> = {
  raider: { tint: 0xe0604c, scale: 1, frames: [TUNIC_FRAME, 101] },
  // Small and bare, with a short sword.
  runner: { tint: 0xf2c14e, scale: 0.75, frames: [368] },
  // Huge, with a horned helmet and a double axe.
  brute: { tint: 0x9a6ad6, scale: 1.45, frames: [TUNIC_FRAME, 352, 51] },
};

/**
 * An enemy pawn on the map layer, put together from tiles of the character
 * sheet; a drawn disc when the art is absent.
 */
export class RaiderSprite extends Phaser.GameObjects.Container {
  private readonly health: HealthBar;

  constructor(scene: Phaser.Scene, raider: Raider, radius: number) {
    super(scene, 0, 0);
    const look = LOOKS[raider.def.id] ?? LOOKS.raider;
    const size = radius * look.scale;
    if (scene.textures.exists(TEX.heroSheet)) {
      const scale = (size * 2) / 16;
      const layer = (frame: number): Phaser.GameObjects.Sprite =>
        scene.add.sprite(0, 0, TEX.heroSheet, frame).setScale(scale);
      this.add([layer(BODY_FRAME).setTint(look.tint), ...look.frames.map(layer)]);
    } else {
      const disc = scene.add.graphics();
      disc.fillStyle(raider.def.fillColor, 1);
      disc.lineStyle(3, HEX.bg, 1);
      disc.fillCircle(0, 0, size);
      disc.strokeCircle(0, 0, size);
      this.add(disc);
    }
    this.health = new HealthBar(scene, -size - 14, HEX.raiderHealth);
    this.add(this.health);
    this.setDepth(15);
    scene.add.existing(this);
  }

  sync(x: number, y: number, raider: Raider): void {
    this.setPosition(x, y);
    // Only the hurt show a bar, so that a crowd does not hide the heroes' bars.
    this.health.setVisible(raider.hp < raider.def.hp);
    this.health.setShare(raider.hp / raider.def.hp);
  }
}
