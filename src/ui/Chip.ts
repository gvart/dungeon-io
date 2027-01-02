import Phaser from 'phaser';
import { playSound } from './sounds';
import { COLORS, FONT, FONT_FAMILY, HEX, TOUCH_MIN } from './theme';

export interface ChipConfig {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  sub: string;
  /** Bigger text, for a card. */
  large?: boolean;
  onTap: () => void;
  /** A tap while disabled, say to tell why. */
  onRefused?: () => void;
}

/**
 * A small tappable chip (drawn — no dedicated texture). Supports a selected
 * highlight and a disabled/locked state. Shared by the build panel and any
 * other compact menu; extracted from the old BuildMenu.
 */
export class Chip extends Phaser.GameObjects.Container {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly titleText: Phaser.GameObjects.Text;
  private readonly subText: Phaser.GameObjects.Text;
  private readonly chipW: number;
  private readonly chipH: number;
  private selected = false;
  private frame: number | null = null;
  private enabled = true;
  /** Armed once a press starts on this chip; survives a stray pointerout. */
  private armed = false;
  private readonly onTap: () => void;
  private readonly onRefused?: () => void;

  constructor(scene: Phaser.Scene, cfg: ChipConfig) {
    super(scene, cfg.x, cfg.y);
    this.onTap = cfg.onTap;
    this.onRefused = cfg.onRefused;
    this.chipW = Math.max(cfg.w, TOUCH_MIN);
    this.chipH = Math.max(cfg.h, TOUCH_MIN);

    this.gfx = scene.add.graphics();
    this.add(this.gfx);

    this.titleText = scene.add
      .text(0, cfg.large ? -28 : -12, cfg.title, {
        fontFamily: FONT_FAMILY,
        fontSize: cfg.large ? FONT.button : FONT.small,
        color: COLORS.text,
        fontStyle: 'bold',
      })
      .setOrigin(0.5);
    this.subText = scene.add
      .text(0, cfg.large ? 24 : 14, cfg.sub, {
        fontFamily: FONT_FAMILY,
        fontSize: cfg.large ? '22px' : '14px',
        color: cfg.large ? COLORS.gold : COLORS.muted,
        align: 'center',
      })
      .setOrigin(0.5);
    this.add([this.titleText, this.subText]);

    this.setSize(this.chipW, this.chipH);
    this.setInteractive({
      // Phaser adds a container's display origin (half its size) before this test,
      // so the area starts at 0,0 and not at the top-left corner around the center.
      hitArea: new Phaser.Geom.Rectangle(0, 0, this.chipW, this.chipH),
      hitAreaCallback: Phaser.Geom.Rectangle.Contains,
      useHandCursor: true,
    });
    this.on('pointerdown', () => {
      this.armed = true;
    });
    // Same touch quirk as Button: a stray pointerout turns the release into a
    // `pointerupoutside`, so resolve both by testing the release point against
    // our bounds (independent of Phaser's flaky over/out tracking).
    this.on('pointerup', (p: Phaser.Input.Pointer) => this.resolveTap(p));
    this.on('pointerupoutside', (p: Phaser.Input.Pointer) => this.resolveTap(p));

    this.redraw();
    scene.add.existing(this);
  }

  /** Settle a release in the hit area: fire onTap, or onRefused when disabled. */
  private resolveTap(p: Phaser.Input.Pointer): void {
    if (!this.armed) return;
    this.armed = false;
    // Test against the configured `chipW×chipH` hit area (not `getBounds()`,
    // which is the union of the small child texts — see Button.resolveTap).
    const m = this.getWorldTransformMatrix();
    const hw = (this.chipW / 2) * Math.abs(m.scaleX);
    const hh = (this.chipH / 2) * Math.abs(m.scaleY);
    if (Math.abs(p.x - m.tx) > hw || Math.abs(p.y - m.ty) > hh) return;
    const { scene } = this; // the chip may be gone after its tap
    if (this.enabled) this.onTap();
    else this.onRefused?.();
    playSound(scene, 'tap');
  }

  setSelected(active: boolean): this {
    if (this.selected === active) return this;
    this.selected = active;
    this.redraw();
    return this;
  }

  setEnabled(enabled: boolean): this {
    if (this.enabled === enabled) return this;
    this.enabled = enabled;
    this.redraw();
    return this;
  }

  /** A frame in a color of its own, or null for the usual one. */
  setFrame(color: number | null): this {
    this.frame = color;
    this.redraw();
    return this;
  }

  setSub(sub: string): this {
    this.subText.setText(sub);
    return this;
  }

  setTitle(title: string): this {
    this.titleText.setText(title);
    return this;
  }

  private redraw(): void {
    const r = 12;
    const fill = this.selected ? HEX.buttonFillDown : HEX.buttonFill;
    const border = this.selected ? HEX.selected : (this.frame ?? HEX.panelBorder);
    this.gfx.clear();
    this.gfx.fillStyle(fill, 1);
    this.gfx.lineStyle(this.frame !== null ? 5 : this.selected ? 3 : 2, border, 1);
    this.gfx.fillRoundedRect(-this.chipW / 2, -this.chipH / 2, this.chipW, this.chipH, r);
    this.gfx.strokeRoundedRect(-this.chipW / 2, -this.chipH / 2, this.chipW, this.chipH, r);
    this.setAlpha(this.enabled ? 1 : 0.45);
    this.titleText.setColor(this.enabled ? COLORS.text : COLORS.dim);
  }
}
