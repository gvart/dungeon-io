import type Phaser from 'phaser';
import { GAME_WIDTH } from '../../dimensions';
import { type FightSpeed, loadFightSpeed, saveFightSpeed } from '../../systems/fightSpeed';
import { type Button, makeButton } from '../../ui/Button';
import type { Point } from './cells';

/** Across from "Give up", at the other edge of the screen. */
const PLACE = { x: GAME_WIDTH - 84, y: 290, width: 120, height: 92 };

/** The button that says how fast the fight is played, and changes it. */
export class SpeedButton {
  readonly root: Button;
  private chosen: FightSpeed = loadFightSpeed();

  constructor(private readonly scene: Phaser.Scene) {
    this.root = makeButton(scene, {
      ...PLACE,
      label: this.label(),
      variant: 'secondary',
      onClick: () => this.change(),
    }).setVisible(false);
  }

  /** The speed right now: as chosen in a fight, and normal outside of one. */
  get speed(): FightSpeed {
    return this.root.visible ? this.chosen : 1;
  }

  /** Show the button and play at the chosen speed, or hide it and play as always. */
  setFighting(fighting: boolean): void {
    this.root.setVisible(fighting);
    this.scene.tweens.timeScale = this.speed; // blows and numbers keep up with the fight
  }

  contains(p: Point): boolean {
    return (
      this.root.visible &&
      Math.abs(p.x - PLACE.x) <= PLACE.width / 2 &&
      Math.abs(p.y - PLACE.y) <= PLACE.height / 2
    );
  }

  private change(): void {
    this.chosen = this.chosen === 1 ? 2 : 1;
    saveFightSpeed(this.chosen);
    this.root.setLabel(this.label());
    this.scene.tweens.timeScale = this.speed;
  }

  private label(): string {
    return `${this.chosen}x`;
  }
}
