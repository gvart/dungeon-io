import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../dimensions';
import { type Button, makeButton } from './Button';
import { COLORS, FONT, FONT_FAMILY, TEX } from './theme';

/** What the button of one hero shows right now. */
export interface HeroSkillView {
  id: string;
  /** Tile of the hero in the sheet of characters. */
  frame: number;
  skill: string;
  /** How many the skill would reach. */
  reach: number;
  /** Why it cannot be used any more, or not now. */
  lock: string | null;
}

/** 96 of 720 are 48 px on a phone 360 wide. */
const BUTTON_H = 96;
const MARGIN = 12;
const GAP = 8;
const ROW_GAP = 10;
/** More heroes than this stand in two rows. */
const MOST_IN_ROW = 6;
/** Just above the fortress skills. */
const BOTTOM = GAME_HEIGHT - 168;
const MAX_WIDTH = 168;

interface HeroButton {
  button: Button;
  name: Phaser.GameObjects.Text;
  reach: Phaser.GameObjects.Text;
}

/** One button per hero, with face and skill, above the fortress skills in a fight. */
export class HeroSkillBar {
  readonly root: Phaser.GameObjects.Container;
  /** The upper edge of the buttons. */
  top = BOTTOM;
  private readonly buttons = new Map<string, HeroButton>();

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly onUse: (heroId: string) => void
  ) {
    this.root = scene.add.container(0, 0).setVisible(false);
  }

  setVisible(visible: boolean): void {
    this.root.setVisible(visible);
  }

  sync(heroes: readonly HeroSkillView[]): void {
    if (heroes.length !== this.buttons.size || !heroes.every(({ id }) => this.buttons.has(id))) {
      this.build(heroes);
    }
    for (const { id, skill, reach, lock } of heroes) {
      const shown = this.buttons.get(id)!;
      const ready = lock === null && reach > 0;
      const color = ready && this.scene.textures.exists(TEX.btnGrey) ? COLORS.bg : COLORS.text;
      shown.button.setEnabled(ready);
      shown.name.setText(lock ?? skill);
      shown.reach.setText(lock ? '' : `${reach}`);
      for (const text of [shown.name, shown.reach]) {
        if (text.style.color !== color) text.setColor(color); // each call draws it anew
      }
    }
  }

  private build(heroes: readonly HeroSkillView[]): void {
    this.root.removeAll(true);
    this.buttons.clear();
    const rows = heroes.length > MOST_IN_ROW ? 2 : 1;
    const inRow = Math.ceil(heroes.length / rows);
    const room = (GAME_WIDTH - 2 * MARGIN - GAP * (inRow - 1)) / inRow;
    const width = Math.min(MAX_WIDTH, room);
    this.top = BOTTOM - rows * BUTTON_H - (rows - 1) * ROW_GAP;
    heroes.forEach(({ id, frame }, i) => {
      const row = Math.floor(i / inRow);
      const count = Math.min(inRow, heroes.length - row * inRow);
      const x = GAME_WIDTH / 2 + ((i % inRow) - (count - 1) / 2) * (width + GAP);
      const y = this.top + BUTTON_H / 2 + row * (BUTTON_H + ROW_GAP);
      this.buttons.set(id, this.makeOne(id, frame, x, y, width));
    });
  }

  private makeOne(id: string, frame: number, x: number, y: number, width: number): HeroButton {
    const button = makeButton(this.scene, {
      x,
      y,
      label: '',
      variant: 'secondary',
      width,
      height: BUTTON_H,
      onClick: () => this.onUse(id),
    });
    const text = (tx: number, ty: number, size: string) =>
      this.scene.add.text(tx, ty, '', { fontFamily: FONT_FAMILY, fontSize: size }).setOrigin(0.5);
    const reach = text(24, -16, FONT.button);
    const name = text(0, 26, FONT.small);
    button.add([reach, name]);
    if (this.scene.textures.exists(TEX.heroSheet)) {
      button.add(this.scene.add.sprite(-18, -16, TEX.heroSheet, frame).setScale(3));
    }
    this.root.add(button);
    return { button, name, reach };
  }
}
