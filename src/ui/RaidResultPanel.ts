import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../dimensions';
import { RAID_RULES } from '../data/enemies';
import type { RaidOutcome } from '../systems/raid';
import { makeButton } from './Button';
import { COLORS, FONT, FONT_FAMILY, HEX } from './theme';

const PANEL_W = 600;
const PANEL_H = 380;

/** The panel that closes a raid. It covers the whole screen until dismissed. */
export class RaidResultPanel {
  readonly root: Phaser.GameObjects.Container;
  private readonly title: Phaser.GameObjects.Text;
  private readonly body: Phaser.GameObjects.Text;
  private opened = false;

  constructor(scene: Phaser.Scene, onContinue: () => void) {
    const cx = GAME_WIDTH / 2;
    const cy = GAME_HEIGHT / 2;
    const left = cx - PANEL_W / 2;
    const top = cy - PANEL_H / 2;
    this.root = scene.add.container(0, 0).setVisible(false);

    const bg = scene.add.graphics();
    bg.fillStyle(HEX.bg, 0.6);
    bg.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
    bg.fillStyle(HEX.panel, 0.98);
    bg.lineStyle(2, HEX.gold, 1);
    bg.fillRoundedRect(left, top, PANEL_W, PANEL_H, 18);
    bg.strokeRoundedRect(left, top, PANEL_W, PANEL_H, 18);
    // Swallows taps, so that no button under the panel reacts.
    const shield = scene.add.zone(cx, cy, GAME_WIDTH, GAME_HEIGHT).setInteractive();

    this.title = scene.add
      .text(cx, top + 70, '', {
        fontFamily: FONT_FAMILY,
        fontSize: FONT.heading,
        color: COLORS.gold,
        fontStyle: 'bold',
      })
      .setOrigin(0.5);
    this.body = scene.add
      .text(cx, top + 165, '', {
        fontFamily: FONT_FAMILY,
        fontSize: FONT.body,
        color: COLORS.text,
        align: 'center',
        lineSpacing: 8,
        wordWrap: { width: PANEL_W - 60 },
      })
      .setOrigin(0.5);
    const button = makeButton(scene, {
      x: cx,
      y: top + PANEL_H - 80,
      label: 'Continue',
      onClick: onContinue,
    });
    this.root.add([shield, bg, this.title, this.body, button]);
  }

  isOpen(): boolean {
    return this.opened;
  }

  show(outcome: RaidOutcome, standing: number): void {
    const { rewardResources, rewardExp } = RAID_RULES;
    const text: Record<RaidOutcome, [string, string]> = {
      won: [
        'Raid beaten',
        `+${rewardResources} resources\nHeroes standing: ${standing}, +${rewardExp} exp each`,
      ],
      lost: ['Fortress taken', 'Nobody was left to defend it.\nYour heroes will recover.'],
      withdrawn: ['Raiders withdrew', 'The fortress holds,\nbut there is no reward.'],
    };
    this.title.setText(text[outcome][0]);
    this.body.setText(text[outcome][1]);
    this.opened = true;
    this.root.setVisible(true);
  }

  hide(): void {
    this.opened = false;
    this.root.setVisible(false);
  }
}
