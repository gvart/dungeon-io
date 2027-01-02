import Phaser from 'phaser';
import { META, UPGRADE_IDS, UPGRADES, type UpgradeId } from '../data/meta';
import { buyRank, loadMeta, nextPrice, rankFactor } from '../systems/meta';
import { type Button, makeButton } from '../ui/Button';
import { COLORS, FONT, FONT_FAMILY } from '../ui/theme';
import { BaseScene } from './BaseScene';

const PANEL_W = 640;
const PANEL_H = 230;
const PANEL_GAP = 24;

const crownsText = (n: number): string => `${n} ${n === 1 ? 'Crown' : 'Crowns'}`;
/** Like "+16%": what a rank gives. */
const gainText = (rank: number): string => `+${Math.round((rankFactor(rank) - 1) * 100)}%`;

interface Row {
  rank: Phaser.GameObjects.Text;
  effect: Phaser.GameObjects.Text;
  buy: Button;
}

/** Where crowns are spent on what makes every later run stronger. */
export class UpgradesScene extends BaseScene {
  private crowns!: Phaser.GameObjects.Text;
  private rows = new Map<UpgradeId, Row>();

  constructor() {
    super('Upgrades');
  }

  create(): void {
    this.enter();
    const top = this.cy - 260;
    this.heading('Strengthen\nthe fortress', top - 220);
    this.crowns = this.words(this.cx, top - 110, FONT.button, COLORS.gold).setOrigin(0.5);
    this.subtitle('Counts from your next run on', top - 60);

    this.rows = new Map(
      UPGRADE_IDS.map((id, i) => [id, this.row(id, top + i * (PANEL_H + PANEL_GAP))])
    );

    const below = top + UPGRADE_IDS.length * (PANEL_H + PANEL_GAP);
    makeButton(this, {
      x: this.cx,
      y: below + 60,
      label: 'To the fortress',
      variant: 'primary',
      onClick: () => this.goTo('Fortress'),
    });
    makeButton(this, {
      x: this.cx,
      y: below + 180,
      label: 'Main menu',
      variant: 'secondary',
      onClick: () => this.goTo('MainMenu'),
    });
    this.refresh();
  }

  private row(id: UpgradeId, top: number): Row {
    this.panel(this.cx, top + PANEL_H / 2, PANEL_W, PANEL_H);
    const [left, right] = [this.cx - PANEL_W / 2 + 36, this.cx + PANEL_W / 2 - 36];
    this.words(left, top + 44, FONT.button, COLORS.gold).setText(UPGRADES[id].name);
    return {
      rank: this.words(right, top + 44, FONT.body, COLORS.text).setOrigin(1, 0.5),
      effect: this.words(left, top + 92, FONT.small, COLORS.text),
      buy: makeButton(this, {
        x: this.cx,
        y: top + PANEL_H - 62,
        label: '',
        width: PANEL_W - 72,
        height: 84,
        onClick: () => {
          buyRank(id);
          this.refresh();
        },
      }),
    };
  }

  /** Show what there is, and what can be paid for. */
  private refresh(): void {
    const { crowns, ranks } = loadMeta();
    this.crowns.setText(crownsText(crowns));
    for (const [id, { rank, effect, buy }] of this.rows) {
      const at = ranks[id];
      const price = nextPrice(at);
      rank.setText(`Rank ${at} of ${META.maxRank}`);
      const now = `All heroes ${gainText(at)} ${UPGRADES[id].what}`;
      effect.setText(price === null ? now : `${now}, next ${gainText(at + 1)}`);
      buy
        .setLabel(price === null ? 'Top rank' : `Buy for ${crownsText(price)}`)
        .setEnabled(price !== null && price <= crowns);
    }
  }

  private words(x: number, y: number, size: string, color: string): Phaser.GameObjects.Text {
    return this.add
      .text(x, y, '', { fontFamily: FONT_FAMILY, fontSize: size, color })
      .setOrigin(0, 0.5);
  }
}
