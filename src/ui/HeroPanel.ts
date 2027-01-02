import Phaser from 'phaser';
import { BOTTOM_SHIFT } from '../dimensions';
import { COLORS, FONT, FONT_FAMILY, HEX } from './theme';
import { Chip } from './Chip';
import { makeButton, type Button } from './Button';
import { canPromote, gearNames, type Hero, heroStats } from '../systems/hero';
import type { Ranks } from '../systems/meta';
import type { Worn } from '../systems/worn';

/** A command the player can arm from the hero panel, then aim with a map tap. */
export type HeroCommand = 'move' | 'guard' | 'assist' | 'gather';

export interface HeroPanelConfig {
  /** What the hero is doing, in words for the player. */
  describe: (hero: Hero) => string;
  onCommand: (cmd: HeroCommand) => void;
  onPromote: () => void;
  /** Asked for twice in a row: the hero shall leave for good. */
  onSendAway: () => void;
  onClose: () => void;
}

/** What a hero can be told to do right now. */
export interface HeroDuty {
  /** Why the hero takes no orders at all, or null. */
  noOrders: string | null;
  /** What the hero has from cards, in place of their own gear. */
  worn?: Worn;
  /** The upgrades that count for every hero. */
  ranks?: Ranks;
  /** Whether heroes work now; during a fight they are only moved and posted. */
  canWork: boolean;
  /** Why the hero cannot be sent away, or null. */
  staysBecause: string | null;
}

/** Bottom sheet: pin to the bottom of the device-aspect canvas (see BuildPanel). */
/** Panel screen band (design px) — taps here are UI, not map taps. */
export const HERO_PANEL_TOP = 660 + BOTTOM_SHIFT;
const PANEL_BOTTOM = 1070 + BOTTOM_SHIFT;
const PANEL_X = 12;
const PANEL_W = 696;
/** Height of the lower row of buttons. */
const LOWER_H = 82;

/** The second tap counts only after this, so that a double tap sends nobody away. */
const CONFIRM_AFTER_MS = 600;

const COMMANDS: Array<{ id: HeroCommand; title: string; sub: string }> = [
  { id: 'move', title: 'Move', sub: 'walk to' },
  { id: 'guard', title: 'Guard', sub: 'hold post' },
  { id: 'assist', title: 'Assist', sub: 'build, repair' },
  { id: 'gather', title: 'Gather', sub: 'harvest' },
];

/**
 * Per-hero management panel, shown when a hero is selected. Lists the hero's
 * derived stats and current task, exposes the four task commands (arm one, then
 * tap a target cell on the map), and a Promote control. Mirrors the BuildPanel
 * pattern and lives in the scene's fixed UI layer.
 */
export class HeroPanel {
  readonly root: Phaser.GameObjects.Container;
  private readonly nameText: Phaser.GameObjects.Text;
  private readonly statsText: Phaser.GameObjects.Text;
  private readonly gearText: Phaser.GameObjects.Text;
  private readonly taskText: Phaser.GameObjects.Text;
  private readonly commandChips = new Map<HeroCommand, Chip>();
  private readonly promoteChip: Chip;
  private readonly sendAwayChip: Chip;
  /** When "Send away" was tapped for the first time, or null. */
  private askedAt: number | null = null;
  private duty: HeroDuty = { noOrders: null, canWork: true, staysBecause: null };
  private opened = false;
  private armed: HeroCommand | null = null;
  private hero: Hero | null = null;

  constructor(
    scene: Phaser.Scene,
    private readonly cfg: HeroPanelConfig
  ) {
    this.root = scene.add.container(0, 0).setVisible(false);

    const bg = scene.add.graphics();
    bg.fillStyle(HEX.panel, 0.97);
    bg.lineStyle(2, HEX.panelBorder, 1);
    bg.fillRoundedRect(PANEL_X, HERO_PANEL_TOP, PANEL_W, PANEL_BOTTOM - HERO_PANEL_TOP, 18);
    bg.strokeRoundedRect(PANEL_X, HERO_PANEL_TOP, PANEL_W, PANEL_BOTTOM - HERO_PANEL_TOP, 18);
    this.root.add(bg);

    this.nameText = scene.add
      .text(PANEL_X + 24, HERO_PANEL_TOP + 18, '', {
        fontFamily: FONT_FAMILY,
        fontSize: FONT.body,
        color: COLORS.gold,
        fontStyle: 'bold',
      })
      .setOrigin(0, 0);
    this.statsText = scene.add
      .text(PANEL_X + 24, HERO_PANEL_TOP + 56, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '16px',
        color: COLORS.text,
        lineSpacing: 4,
      })
      .setOrigin(0, 0);
    this.gearText = scene.add
      .text(PANEL_X + 24, HERO_PANEL_TOP + 108, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '15px',
        color: COLORS.gold,
      })
      .setOrigin(0, 0);
    this.taskText = scene.add
      .text(PANEL_X + 24, HERO_PANEL_TOP + 132, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '15px',
        color: COLORS.muted,
      })
      .setOrigin(0, 0);
    this.root.add([this.nameText, this.statsText, this.gearText, this.taskText]);

    // Command chips in a 4-column row.
    const cols = 4;
    const gap = 12;
    const padX = 16;
    const chipW = (PANEL_W - padX * 2 - gap * (cols - 1)) / cols;
    const chipH = 74;
    const rowY = HERO_PANEL_TOP + 196;
    COMMANDS.forEach((cmd, i) => {
      const x = PANEL_X + padX + chipW / 2 + i * (chipW + gap);
      const chip = new Chip(scene, {
        x,
        y: rowY,
        w: chipW,
        h: chipH,
        title: cmd.title,
        sub: cmd.sub,
        onTap: () => this.arm(cmd.id, cfg.onCommand),
      });
      this.commandChips.set(cmd.id, chip);
      this.root.add(chip);
    });

    const lowerY = rowY + 104;
    this.promoteChip = new Chip(scene, {
      x: PANEL_X + padX + 110,
      y: lowerY,
      w: 220,
      h: LOWER_H,
      title: 'Promote',
      sub: '',
      onTap: () => cfg.onPromote(),
    });
    this.root.add(this.promoteChip);

    this.sendAwayChip = new Chip(scene, {
      x: PANEL_X + padX + 340,
      y: lowerY,
      w: 200,
      h: LOWER_H,
      title: 'Send away',
      sub: '',
      onTap: () => {
        const { now } = scene.time;
        if (this.askedAt === null) {
          this.askedAt = now;
          this.refreshSendAway();
        } else if (now - this.askedAt >= CONFIRM_AFTER_MS) {
          cfg.onSendAway();
        }
      },
    });
    this.root.add(this.sendAwayChip);

    const close: Button = makeButton(scene, {
      x: PANEL_W - 120,
      y: lowerY,
      label: 'Close',
      variant: 'secondary',
      width: 200,
      height: LOWER_H,
      onClick: () => cfg.onClose(),
    });
    this.root.add(close);
  }

  isOpen(): boolean {
    return this.opened;
  }

  /** The currently armed command (a map tap aims it), or null. */
  armedCommand(): HeroCommand | null {
    return this.armed;
  }

  clearArmed(): void {
    this.armed = null;
    this.refreshArmed();
  }

  open(hero: Hero): void {
    this.hero = hero;
    this.opened = true;
    this.armed = null;
    this.askedAt = null;
    this.root.setVisible(true);
    this.refresh();
  }

  close(): void {
    this.opened = false;
    this.armed = null;
    this.hero = null;
    this.root.setVisible(false);
  }

  /** Grey out what the hero cannot be told now, and drop an order armed for it. */
  setDuty(duty: HeroDuty): void {
    this.duty = duty;
    if (duty.staysBecause !== null) this.askedAt = null;
    if (this.armed && !this.canOrder(this.armed)) this.armed = null;
    for (const [id, chip] of this.commandChips) chip.setEnabled(this.canOrder(id));
    this.refresh();
  }

  private canOrder(cmd: HeroCommand): boolean {
    return this.duty.noOrders === null && (this.duty.canWork || cmd === 'move' || cmd === 'guard');
  }

  /** Re-read the hero (after a task/level change) and repaint. */
  refresh(): void {
    if (!this.hero) return;
    const h = this.hero;
    const stars = h.stars > 0 ? '  ' + '★'.repeat(h.stars) : '';
    this.nameText.setText(`${h.name}    Lv ${h.level}${stars}`);
    const s = heroStats(h, this.duty.worn, this.duty.ranks);
    this.statsText.setText(
      `HP ${Math.round(s.hp)}    ATK ${Math.round(s.attack)}    Crit ${Math.round(s.critPct)}%\n` +
        `Move ${s.moveSpeed.toFixed(2)}    Work ${s.workSpeed.toFixed(2)}    EXP ${Math.round(h.exp)}`
    );
    this.gearText.setText(gearNames(h, this.duty.worn).join('   ') || 'No gear');
    this.taskText.setText(this.duty.noOrders ?? this.cfg.describe(h));
    this.promoteChip.setEnabled(canPromote(h)).setSub(canPromote(h) ? 'ready' : `Lv ${h.level}`);
    this.refreshArmed();
    this.refreshSendAway();
  }

  private arm(cmd: HeroCommand, onCommand: (c: HeroCommand) => void): void {
    this.armed = this.armed === cmd ? null : cmd;
    this.askedAt = null;
    this.refreshSendAway();
    this.refreshArmed();
    if (this.armed) onCommand(this.armed);
  }

  private refreshSendAway(): void {
    const asked = this.askedAt !== null;
    this.sendAwayChip
      .setEnabled(this.duty.staysBecause === null)
      .setSelected(asked)
      .setTitle(asked ? 'Really?' : 'Send away')
      .setSub(asked ? 'tap again: for good' : (this.duty.staysBecause ?? ''));
  }

  private refreshArmed(): void {
    for (const [id, chip] of this.commandChips) chip.setSelected(this.armed === id);
  }
}
