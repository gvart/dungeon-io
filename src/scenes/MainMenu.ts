import { GAME_HEIGHT } from '../dimensions';
import { COLORS, FONT, FONT_FAMILY } from '../ui/theme';
import { makeButton } from '../ui/Button';
import { BaseScene } from './BaseScene';

/** Title screen. Entry point of the gameplay loop. */
export class MainMenuScene extends BaseScene {
  constructor() {
    super('MainMenu');
  }

  create(): void {
    this.enter();

    this.heading('FORTGION', this.cy - 340, FONT.title);
    this.subtitle('Build your fortress. Outlast the raids.', this.cy - 250);

    makeButton(this, {
      x: this.cx,
      y: this.cy,
      label: 'Play',
      variant: 'primary',
      width: 360,
      height: 96,
      onClick: () => this.goTo('Fortress'),
    });

    this.add
      .text(this.cx, GAME_HEIGHT - 60, 'Build. Defend. Hold out.', {
        fontFamily: FONT_FAMILY,
        fontSize: FONT.small,
        color: COLORS.muted,
      })
      .setOrigin(0.5);
  }
}
