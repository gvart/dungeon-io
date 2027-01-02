import { loadMeta } from '../systems/meta';
import { makeButton } from '../ui/Button';
import { COLORS, FONT, FONT_FAMILY } from '../ui/theme';
import { BaseScene } from './BaseScene';
import type { RunResult } from './fortress/FortressRaid';

const PANEL_W = 600;
const PANEL_H = 492;
const ROW_H = 72;

/** Minutes and seconds, as `7:05`. */
function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

const wavesText = (n: number): string => `${n} ${n === 1 ? 'wave' : 'waves'}`;

/** What a run came to, beside the best one, and the way into the next. */
export class ResultsScene extends BaseScene {
  constructor() {
    super('Results');
  }

  create({ run, best, isBest, gaveUp, crowns = 0 }: Partial<RunResult>): void {
    this.enter();
    const top = this.cy - 300;
    this.heading(gaveUp ? 'You gave up the run' : 'The fortress has fallen', top - 90);
    this.panel(this.cx, top + PANEL_H / 2, PANEL_W, PANEL_H);

    if (run && best) {
      const rows: [string, string][] = [
        ['Waves beaten', `${run.waves}`],
        ['Time survived', clock(run.timeMs)],
        ['Raiders felled', `${run.felled}`],
        [
          'Best run',
          best.waves > 0 ? `${wavesText(best.waves)}, ${clock(best.timeMs)}` : 'none yet',
        ],
        ['Crowns', `+${crowns}, now ${loadMeta().crowns}`],
      ];
      rows.forEach(([name, value], i) => this.row(name, value, top + 62 + i * ROW_H));
      const note = isBest ? 'A new best run!' : 'Your heroes will recover.';
      this.add
        .text(this.cx, top + 62 + rows.length * ROW_H, note, {
          fontFamily: FONT_FAMILY,
          fontSize: FONT.body,
          color: isBest ? COLORS.gold : COLORS.text,
        })
        .setOrigin(0.5);
    }

    makeButton(this, {
      x: this.cx,
      y: top + PANEL_H + 76,
      label: 'Play again',
      variant: 'primary',
      onClick: () => this.goTo('Fortress', { startRun: true }),
    });
    makeButton(this, {
      x: this.cx,
      y: top + PANEL_H + 188,
      label: 'Strengthen the fortress',
      variant: 'secondary',
      width: PANEL_W,
      onClick: () => this.goTo('Upgrades'),
    });
    makeButton(this, {
      x: this.cx,
      y: top + PANEL_H + 300,
      label: 'To the fortress',
      variant: 'secondary',
      onClick: () => this.goTo('Fortress'),
    });
  }

  private row(name: string, value: string, y: number): void {
    const style = { fontFamily: FONT_FAMILY, fontSize: FONT.body, color: COLORS.text };
    const edge = PANEL_W / 2 - 40;
    this.add.text(this.cx - edge, y, name, style).setOrigin(0, 0.5);
    this.add.text(this.cx + edge, y, value, { ...style, color: COLORS.gold }).setOrigin(1, 0.5);
  }
}
