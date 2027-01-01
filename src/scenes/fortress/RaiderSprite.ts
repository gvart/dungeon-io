import Phaser from 'phaser';
import type { Raider } from '../../systems/raid';
import { HEX, TEX } from '../../ui/theme';
import { HealthBar } from './HealthBar';

/** Layers from the character sheet (row * 54 + col): body, spiked tunic, axe. */
const BODY_FRAME = 1;
const TUNIC_FRAME = 500;
const AXE_FRAME = 101;
/** Red skin, so that raiders stand out from heroes and from the grass. */
const BODY_TINT = 0xe0604c;

/**
 * An enemy pawn on the map layer, put together from tiles of the character
 * sheet; a drawn disc when the art is absent.
 */
export class RaiderSprite extends Phaser.GameObjects.Container {
  private readonly health: HealthBar;

  constructor(scene: Phaser.Scene, raider: Raider, radius: number) {
    super(scene, 0, 0);
    if (scene.textures.exists(TEX.heroSheet)) {
      const scale = (radius * 2) / 16;
      const layer = (frame: number): Phaser.GameObjects.Sprite =>
        scene.add.sprite(0, 0, TEX.heroSheet, frame).setScale(scale);
      this.add([layer(BODY_FRAME).setTint(BODY_TINT), layer(TUNIC_FRAME), layer(AXE_FRAME)]);
    } else {
      const disc = scene.add.graphics();
      disc.fillStyle(raider.def.fillColor, 1);
      disc.lineStyle(3, HEX.bg, 1);
      disc.fillCircle(0, 0, radius);
      disc.strokeCircle(0, 0, radius);
      this.add(disc);
    }
    this.health = new HealthBar(scene, -radius - 14, HEX.raiderHealth);
    this.add(this.health);
    this.setDepth(15);
    scene.add.existing(this);
  }

  sync(x: number, y: number, raider: Raider): void {
    this.setPosition(x, y);
    this.health.setShare(raider.hp / raider.def.hp);
  }
}
