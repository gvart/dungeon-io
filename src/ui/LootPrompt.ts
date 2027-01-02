import Phaser from 'phaser';
import { LOOT, type RarityId } from '../data/loot';
import { Chip } from './Chip';
import { COLORS, FONT, FONT_FAMILY, HEX } from './theme';

/** What one card shows. */
export interface LootCardText {
  title: string;
  /** What it does, and for whom. */
  sub: string;
  /** Colors the frame; absent for what has no rarity. */
  rarity?: RarityId;
}

const FRAME: Record<RarityId, number> = {
  common: HEX.panelBorder,
  rare: HEX.rare,
  epic: HEX.epic,
};

/** From below "Give up" to above the footer, also on the shortest screen. */
const TOP = 350;
const CARD = { width: 640, height: 176, gap: 18 };
const TITLE_HEIGHT = 56;
/** The cards come up in mid-fight: a tap meant for the map must not take one. */
const LOCK_MS = 800;

/** The three cards after a beaten wave, over the map. One tap takes a card. */
export class LootPrompt {
  readonly root: Phaser.GameObjects.Container;
  private readonly chips: Chip[];
  private lockedMs = 0;

  constructor(scene: Phaser.Scene, onTake: (index: number) => void) {
    this.root = scene.add.container(0, 0).setVisible(false).setDepth(45);
    const x = scene.scale.width / 2;
    const height = TITLE_HEIGHT + LOOT.cards * (CARD.height + CARD.gap);
    const bg = scene.add.graphics();
    bg.fillStyle(HEX.panel, 0.95).lineStyle(2, HEX.gold, 1);
    bg.fillRoundedRect(x - CARD.width / 2 - 18, TOP, CARD.width + 36, height, 18);
    bg.strokeRoundedRect(x - CARD.width / 2 - 18, TOP, CARD.width + 36, height, 18);
    const title = scene.add
      .text(x, TOP + TITLE_HEIGHT / 2, 'Take one', {
        fontFamily: FONT_FAMILY,
        fontSize: FONT.button,
        color: COLORS.gold,
      })
      .setOrigin(0.5);
    this.chips = Array.from(
      { length: LOOT.cards },
      (_, i) =>
        new Chip(scene, {
          x,
          y: TOP + TITLE_HEIGHT + CARD.height / 2 + i * (CARD.height + CARD.gap),
          w: CARD.width,
          h: CARD.height,
          title: '',
          sub: '',
          large: true,
          onTap: () => {
            if (this.root.visible && this.lockedMs <= 0) onTake(i);
          },
        })
    );
    this.root.add([bg, title, ...this.chips]);
  }

  show(cards: readonly LootCardText[]): void {
    this.lockedMs = LOCK_MS;
    this.chips.forEach((chip, i) => {
      const { title, sub, rarity } = cards[i];
      chip
        .setTitle(title)
        .setSub(sub)
        .setFrame(rarity ? FRAME[rarity] : HEX.panelBorder)
        .setEnabled(false);
    });
    this.root.setVisible(true);
  }

  /** Let the cards be taken after a moment. */
  tick(dt: number): void {
    if (this.lockedMs <= 0) return;
    this.lockedMs -= dt;
    if (this.lockedMs <= 0) for (const chip of this.chips) chip.setEnabled(true);
  }

  hide(): void {
    this.root.setVisible(false);
  }
}
