import Phaser from 'phaser';
import { playSound } from './sounds';
import { COLORS, FONT, FONT_FAMILY, HEX, TEX, TOUCH_MIN } from './theme';

export type ButtonVariant = 'primary' | 'secondary';
/** Drawn glyph rendered instead of a text label (no asset needed). */
export type ButtonIcon = 'back' | 'build' | 'raid' | 'sound' | 'muted';

export interface ButtonConfig {
  x: number;
  y: number;
  label: string;
  onClick: () => void;
  variant?: ButtonVariant;
  width?: number;
  height?: number;
  /** When set, the button shows this drawn icon, and `label` in small letters below it. */
  icon?: ButtonIcon;
}

/**
 * Reusable, touch-friendly button.
 *
 * Renders a Kenney nine-slice background when the texture is loaded; otherwise
 * falls back to a drawn rounded rectangle. That fallback is the clean swap
 * point for art — the game builds and runs with or without the PNGs present.
 */
export class Button extends Phaser.GameObjects.Container {
  private readonly bgTex?: string;
  private readonly bgTexPressed?: string;
  private nineUp?: Phaser.GameObjects.NineSlice;
  private ninePressed?: Phaser.GameObjects.NineSlice;
  private gfx?: Phaser.GameObjects.Graphics;
  private icon?: Phaser.GameObjects.Graphics;
  private label?: Phaser.GameObjects.Text;
  private readonly btnW: number;
  private readonly btnH: number;
  /** Armed once a press starts on this button; survives a stray pointerout. */
  private armed = false;
  /** Current pressed *visual* state (decoupled from `armed`). */
  private pressedVisual = false;
  private enabled = true;
  private iconKind?: ButtonIcon;
  private readonly onClick: () => void;

  constructor(scene: Phaser.Scene, config: ButtonConfig) {
    super(scene, config.x, config.y);
    this.onClick = config.onClick;

    const variant = config.variant ?? 'primary';
    this.btnW = Math.max(config.width ?? 360, TOUCH_MIN);
    this.btnH = Math.max(config.height ?? 96, TOUCH_MIN);

    if (variant === 'primary') {
      this.bgTex = TEX.btnBlue;
      this.bgTexPressed = TEX.btnBluePressed;
    } else {
      this.bgTex = TEX.btnGrey;
      this.bgTexPressed = TEX.btnGreyPressed;
    }

    const hasArt = !!this.bgTex && scene.textures.exists(this.bgTex);
    if (hasArt) {
      // buttonLong art is ~190x49 with rounded ends and a bottom "depth" edge.
      this.nineUp = scene.add.nineslice(
        0,
        0,
        this.bgTex!,
        undefined,
        this.btnW,
        this.btnH,
        16,
        16,
        8,
        12
      );
      this.ninePressed = scene.add
        .nineslice(0, 0, this.bgTexPressed!, undefined, this.btnW, this.btnH, 16, 16, 8, 12)
        .setVisible(false);
      this.add([this.nineUp, this.ninePressed]);
    } else {
      this.gfx = scene.add.graphics();
      this.add(this.gfx);
      this.drawFallback(false);
    }

    if (config.icon) {
      this.icon = scene.add.graphics();
      this.iconKind = config.icon;
      this.add(this.icon);
      const name = scene.add
        .text(0, this.btnH / 2 + 18, config.label, {
          fontFamily: FONT_FAMILY,
          fontSize: FONT.small,
          color: COLORS.text,
          stroke: COLORS.bg,
          strokeThickness: 6,
        })
        .setOrigin(0.5);
      this.add(name);
    } else {
      this.label = scene.add
        .text(0, hasArt ? -2 : 0, config.label, {
          fontFamily: FONT_FAMILY,
          fontSize: FONT.button,
          fontStyle: variant === 'primary' ? 'bold' : 'normal',
        })
        .setOrigin(0.5);
      this.add(this.label);
    }
    this.paintFace();

    this.setSize(this.btnW, this.btnH);
    this.setInteractive({
      // Phaser adds a container's display origin (half its size) before this test,
      // so the area starts at 0,0 and not at the top-left corner around the center.
      hitArea: new Phaser.Geom.Rectangle(0, 0, this.btnW, this.btnH),
      hitAreaCallback: Phaser.Geom.Rectangle.Contains,
      useHandCursor: true,
    });

    this.on('pointerover', () => {
      if (!this.armed) this.setScale(1.03);
    });
    // A tap on a touch screen frequently emits a stray pointerout between down
    // and up (finger micro-movement). Reset the visuals but stay *armed* so the
    // following pointerup still counts as a click — otherwise taps silently
    // do nothing on mobile.
    this.on('pointerout', () => {
      this.setScale(1);
      this.showPressed(false);
    });
    this.on('pointerdown', () => {
      this.armed = true;
      this.showPressed(true);
    });
    // Phaser fires `pointerup` only while the pointer is "over" the object and
    // `pointerupoutside` otherwise — but a touch tap routinely emits a stray
    // pointerout first, so the release lands as `pointerupoutside` even though
    // the finger never left the button. Resolve both the same way: if the press
    // started here and the release coordinates are inside our bounds, it's a
    // click. A genuine drag-off releases outside the bounds and is ignored.
    this.on('pointerup', (p: Phaser.Input.Pointer) => this.resolveTap(p));
    this.on('pointerupoutside', (p: Phaser.Input.Pointer) => this.resolveTap(p));

    scene.add.existing(this);
  }

  /** Change the text of a button without an icon. */
  setLabel(label: string): this {
    this.label?.setText(label);
    return this;
  }

  /** Change the glyph of a button that has one. */
  setIcon(icon: ButtonIcon): this {
    this.iconKind = icon;
    this.paintFace();
    return this;
  }

  /** A disabled button goes dark but stays readable, and ignores taps. */
  setEnabled(enabled: boolean): this {
    if (this.enabled === enabled) return this;
    this.enabled = enabled;
    this.paintFace();
    return this;
  }

  /** Dark label on the light plates, light label on a darkened or drawn one. */
  private paintFace(): void {
    const light = !this.nineUp || !this.enabled;
    for (const plate of [this.nineUp, this.ninePressed]) {
      if (this.enabled) plate?.clearTint();
      else plate?.setTint(HEX.disabledTint);
    }
    this.gfx?.setAlpha(this.enabled ? 1 : 0.6);
    this.label?.setColor(light ? COLORS.text : COLORS.bg);
    if (this.icon && this.iconKind) {
      this.drawIcon(this.icon, this.iconKind, light ? HEX.text : HEX.bg);
    }
  }

  /** Settle a release: fire onClick when armed and released within the hit area. */
  private resolveTap(p: Phaser.Input.Pointer): void {
    this.setScale(1);
    this.showPressed(false);
    if (!this.armed) return;
    this.armed = false;
    if (!this.enabled) return;
    // Test the release against the configured button rectangle (the same
    // `btnW×btnH` hit area), NOT `getBounds()` — a Container's bounds are the
    // union of its children, so a Graphics/icon or short text label would shrink
    // the tap zone to a tiny inner region and most taps would miss.
    const m = this.getWorldTransformMatrix();
    const hw = (this.btnW / 2) * Math.abs(m.scaleX);
    const hh = (this.btnH / 2) * Math.abs(m.scaleY);
    if (Math.abs(p.x - m.tx) > hw || Math.abs(p.y - m.ty) > hh) return;
    const { scene } = this; // the button may be gone after its click
    this.onClick();
    playSound(scene, 'tap');
  }

  /** Swap to the pressed/unpressed visual (independent of the armed state). */
  private showPressed(pressed: boolean): void {
    if (this.pressedVisual === pressed) return;
    this.pressedVisual = pressed;
    if (this.nineUp && this.ninePressed) {
      this.nineUp.setVisible(!pressed);
      this.ninePressed.setVisible(pressed);
    } else {
      this.drawFallback(pressed);
    }
  }

  /** Draw a simple vector glyph centered on the button (no texture needed). */
  private drawIcon(g: Phaser.GameObjects.Graphics, icon: ButtonIcon, color: number): void {
    g.clear();
    if (icon === 'back') {
      // Left-pointing chevron arrow.
      g.lineStyle(8, color, 1);
      g.beginPath();
      g.moveTo(12, -22);
      g.lineTo(-14, 0);
      g.lineTo(12, 22);
      g.strokePath();
      g.lineBetween(-14, 0, 22, 0);
    } else if (icon === 'raid') {
      // Crossed swords: blades, then a guard across each hilt.
      g.lineStyle(7, color, 1);
      g.lineBetween(-20, -22, 16, 18);
      g.lineBetween(20, -22, -16, 18);
      g.lineBetween(4, 20, 20, 6);
      g.lineBetween(-4, 20, -20, 6);
    } else if (icon === 'sound' || icon === 'muted') {
      // A speaker, with waves or crossed out.
      g.fillStyle(color, 1);
      g.fillRect(-24, -8, 10, 16);
      g.fillTriangle(-20, 0, -2, -20, -2, 20);
      g.lineStyle(5, color, 1);
      if (icon === 'muted') {
        g.lineBetween(8, -9, 26, 9);
        g.lineBetween(26, -9, 8, 9);
      } else {
        g.beginPath().arc(0, 0, 13, -0.8, 0.8).strokePath();
        g.beginPath().arc(0, 0, 24, -0.8, 0.8).strokePath();
      }
    } else {
      // Hammer: angled head + handle.
      g.fillStyle(color, 1);
      // Handle.
      g.fillRect(-4, -6, 8, 30);
      // Head.
      g.fillRoundedRect(-22, -24, 44, 16, 4);
    }
  }

  private drawFallback(pressed: boolean): void {
    if (!this.gfx) return;
    const fill = pressed ? HEX.buttonFillDown : HEX.buttonFill;
    const r = 16;
    this.gfx.clear();
    this.gfx.fillStyle(fill, 1);
    this.gfx.lineStyle(2, HEX.gold, 0.9);
    this.gfx.fillRoundedRect(-this.btnW / 2, -this.btnH / 2, this.btnW, this.btnH, r);
    this.gfx.strokeRoundedRect(-this.btnW / 2, -this.btnH / 2, this.btnW, this.btnH, r);
  }
}

/** Convenience factory mirroring scene.add.* ergonomics. */
export function makeButton(scene: Phaser.Scene, config: ButtonConfig): Button {
  return new Button(scene, config);
}
