import Phaser from 'phaser';
import { FORTRESS_SKILL_IDS, FORTRESS_SKILLS } from '../data/fortressSkills';
import { GAME_HEIGHT, GAME_WIDTH } from '../dimensions';
import { type Button, makeButton } from './Button';

const BUTTON_H = 104;
const GAP = 24;
const MARGIN = 36;

/** The fortress skill buttons, which take the place of the footer during a raid. */
export class SkillBar {
  readonly root: Phaser.GameObjects.Container;
  private readonly buttons = new Map<string, Button>();
  private readonly homeX = new Map<string, number>();

  constructor(
    private readonly scene: Phaser.Scene,
    onCast: (skillId: string) => void
  ) {
    this.root = scene.add.container(0, 0).setVisible(false);
    const count = FORTRESS_SKILL_IDS.length;
    const width = (GAME_WIDTH - 2 * MARGIN - GAP * (count - 1)) / count;
    FORTRESS_SKILL_IDS.forEach((id, i) => {
      const x = MARGIN + width / 2 + i * (width + GAP);
      const button = makeButton(scene, {
        x,
        y: GAME_HEIGHT - 104,
        label: FORTRESS_SKILLS[id].name,
        width,
        height: BUTTON_H,
        onClick: () => onCast(id),
      });
      this.root.add(button);
      this.buttons.set(id, button);
      this.homeX.set(id, x);
    });
  }

  setVisible(visible: boolean): void {
    this.root.setVisible(visible);
  }

  /** Dim a button and count its seconds down while the skill is not ready. */
  setCooldown(skillId: string, leftMs: number): void {
    const { name } = FORTRESS_SKILLS[skillId];
    const button = this.buttons.get(skillId);
    button?.setEnabled(leftMs <= 0);
    button?.setLabel(leftMs > 0 ? `${name} ${Math.ceil(leftMs / 1000)}` : name);
  }

  /** A short shake: the tap was understood, but the skill would do nothing now. */
  refuse(skillId: string): void {
    const button = this.buttons.get(skillId);
    const x = this.homeX.get(skillId);
    if (!button || x === undefined) return;
    this.scene.tweens.killTweensOf(button);
    button.setX(x);
    this.scene.tweens.add({
      targets: button,
      x: { from: x - 10, to: x + 10 },
      duration: 50,
      yoyo: true,
      repeat: 2,
      onComplete: () => button.setX(x),
    });
  }
}
