import Phaser from 'phaser';
import { FORTRESS_SKILL_IDS, FORTRESS_SKILLS } from '../data/fortressSkills';
import {
  addNumber,
  heightOf,
  NUMBER_MS,
  type NumberAt,
  type RisingNumber,
  textOf,
} from './numbers';
import { PALETTE } from './palette';

/**
 * Menus of the style test: pixel font, pixel icons, hard edges. It lies as a
 * see-through Phaser canvas over the map and takes every touch. One unit here is
 * one CSS pixel, so that a dot is the same size in every letter and icon.
 */

const ICONS_KEY = 'look-icons';
/** Places in the icon strip. */
const ICON = { back: 0, raid: 1, volley: 3, rally: 4, heart: 13, raiders: 15 } as const;
const FONT = 'Fortgion Pixel';
const hex = (name: keyof typeof PALETTE): number => parseInt(PALETTE[name].slice(1), 16);
const SKILL_ICONS: Record<string, number> = { volley: ICON.volley, rally: ICON.rally };

export interface HudPort {
  tick(dtMs: number): void;
  tap(x: number, y: number): void;
  drag(fromX: number, fromY: number, toX: number, toY: number): void;
  zoom(factor: number, x: number, y: number): void;
  resize(width: number, height: number): void;
  cast(skillId: string): void;
  leave(): void;
  again(): void;
}

export interface HudState {
  raidersLeft: number;
  heroesUp: number;
  /** Time until a skill is ready, by id. */
  cooldowns: Record<string, number>;
  /** Shown in the middle when the fight is over. */
  result: string | null;
  /** Why a skill was refused, or empty. */
  hint: string;
}

/** A button: ink rim, light edge above, dark edge below; pressed it sinks. */
class PixelButton extends Phaser.GameObjects.Container {
  private readonly back: Phaser.GameObjects.Graphics;
  private readonly content: Phaser.GameObjects.Container;
  private readonly label: Phaser.GameObjects.Text | null = null;
  private down = false;
  private look = '';

  constructor(
    scene: Phaser.Scene,
    private readonly wide: number,
    private readonly high: number,
    icon: number,
    text: string,
    private readonly main: boolean,
    onPress: () => void
  ) {
    super(scene, 0, 0);
    this.back = scene.add.graphics();
    this.content = scene.add.container(0, 0);
    this.add([this.back, this.content]);
    const image = scene.add.image(0, 0, ICONS_KEY, icon).setScale(2).setOrigin(0);
    image.setPosition(text ? 8 : (wide - 32) / 2, (high - 32) / 2 - 1);
    this.content.add(image);
    if (text) {
      this.label = pixelText(scene, text, 20, main ? 'ink' : 'paper');
      this.label.setPosition(46, high / 2 - 11);
      this.content.add(this.label);
    }
    this.setSize(wide, high);
    // The hit area counts from the upper left corner of the button.
    const area = scene.add.zone(0, 0, wide, high).setOrigin(0).setInteractive();
    this.add(area);
    area.on('pointerdown', () => this.press(true));
    area.on('pointerout', () => this.press(false));
    area.on('pointerup', () => {
      if (!this.down) return;
      this.press(false);
      onPress();
    });
    this.draw(0);
    scene.add.existing(this);
  }

  private press(down: boolean): void {
    this.down = down;
    this.content.y = down ? 2 : 0;
    this.look = '';
  }

  /** `wait` is the share of the cooldown still to go. */
  draw(wait: number, text?: string): void {
    if (text !== undefined && this.label && this.label.text !== text) this.label.setText(text);
    const filled = Math.round(wait * (this.wide - 4));
    const look = `${filled}|${this.down}`;
    if (look === this.look) return;
    this.look = look;
    const { back: g, wide: w, high: h } = this;
    const [face, light, dark] = this.main
      ? (['gold', 'goldLight', 'goldDark'] as const)
      : (['panelLight', 'mist', 'panel'] as const);
    g.clear();
    g.fillStyle(hex('ink')).fillRect(0, 0, w, h);
    g.fillStyle(hex(filled > 0 ? 'panel' : face)).fillRect(2, 2, w - 4, h - 4);
    if (filled > 0) g.fillStyle(hex('panelLight')).fillRect(2, 2, w - 4 - filled, h - 4);
    else if (!this.down) {
      g.fillStyle(hex(light)).fillRect(2, 2, w - 4, 2);
      g.fillStyle(hex(dark)).fillRect(2, h - 5, w - 4, 3);
    }
    this.label?.setColor(PALETTE[this.main && filled === 0 ? 'ink' : 'paper']);
  }
}

/** Sizes in steps of 10: the font is drawn on a grid of ten dots. */
function pixelText(
  scene: Phaser.Scene,
  text: string,
  size: 20 | 30 | 40,
  colour: keyof typeof PALETTE
): Phaser.GameObjects.Text {
  return scene.add.text(0, 0, text, {
    fontFamily: `"${FONT}"`,
    fontSize: `${size}px`,
    color: PALETTE[colour],
  });
}

export class HudScene extends Phaser.Scene {
  private top!: Phaser.GameObjects.Container;
  private raiders!: Phaser.GameObjects.Text;
  private heroes!: Phaser.GameObjects.Text;
  private backButton!: PixelButton;
  private readonly skills = new Map<string, PixelButton>();
  private result!: Phaser.GameObjects.Container;
  private hint!: Phaser.GameObjects.Container;
  private hintBack!: Phaser.GameObjects.Graphics;
  private hintText!: Phaser.GameObjects.Text;
  private resultText!: Phaser.GameObjects.Text;
  private numbers: RisingNumber[] = [];
  private readonly labels = new Map<RisingNumber, Phaser.GameObjects.Text>();
  private touch: { x: number; y: number; moved: boolean } | null = null;
  private pinch = 0;

  constructor(private readonly port: HudPort) {
    super('look-hud');
  }

  preload(): void {
    this.load.spritesheet(ICONS_KEY, 'assets/look/icons.png', { frameWidth: 16, frameHeight: 16 });
  }

  create(): void {
    this.input.addPointer(1);
    // Lies under every button, so that only touches on the map get here.
    const ground = this.add.zone(0, 0, 10_000, 10_000).setOrigin(0).setInteractive().setDepth(-1);
    ground.on('pointerdown', (p: Phaser.Input.Pointer) => {
      this.touch = { x: p.x, y: p.y, moved: false };
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => this.moved(p));
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (this.touch && !this.touch.moved) this.port.tap(p.x, p.y);
      // With any finger gone the distance is void: the next one may come down elsewhere.
      this.pinch = 0;
      this.touch = null;
    });
    this.input.on('wheel', (p: Phaser.Input.Pointer, _over: unknown, _dx: number, dy: number) =>
      this.port.zoom(dy > 0 ? 0.9 : 1.1, p.x, p.y)
    );

    this.backButton = new PixelButton(this, 48, 48, ICON.back, '', false, () => this.port.leave());
    for (const id of FORTRESS_SKILL_IDS) {
      const button = new PixelButton(
        this,
        150,
        56,
        SKILL_ICONS[id] ?? ICON.raid,
        FORTRESS_SKILLS[id].name,
        true,
        () => this.port.cast(id)
      );
      this.skills.set(id, button);
    }
    const panel = this.add.graphics();
    panel.fillStyle(hex('ink')).fillRect(0, 0, 190, 48);
    panel.fillStyle(hex('panelLight')).fillRect(2, 2, 186, 44);
    panel.fillStyle(hex('panel')).fillRect(4, 4, 182, 40);
    this.raiders = pixelText(this, '', 20, 'paper').setPosition(50, 13);
    this.heroes = pixelText(this, '', 20, 'paper').setPosition(140, 13);
    this.top = this.add.container(0, 0, [
      panel,
      this.add.image(10, 8, ICONS_KEY, ICON.raiders).setOrigin(0).setScale(2),
      this.raiders,
      this.add.image(100, 8, ICONS_KEY, ICON.heart).setOrigin(0).setScale(2),
      this.heroes,
    ]);

    const box = this.add.graphics();
    box.fillStyle(hex('ink')).fillRect(0, 0, 280, 150);
    box.fillStyle(hex('panelLight')).fillRect(2, 2, 276, 146);
    box.fillStyle(hex('panel')).fillRect(4, 4, 272, 142);
    this.resultText = pixelText(this, '', 30, 'gold').setOrigin(0.5, 0).setPosition(140, 24);
    const again = new PixelButton(this, 160, 52, ICON.raid, 'Again', true, () => this.port.again());
    again.setPosition(60, 78);
    this.result = this.add.container(0, 0, [box, this.resultText, again]).setVisible(false);

    this.hintBack = this.add.graphics();
    this.hintText = pixelText(this, '', 20, 'paper').setOrigin(0.5, 0).setPosition(0, 6);
    this.hint = this.add.container(0, 0, [this.hintBack, this.hintText]).setVisible(false);

    this.scale.on('resize', () => this.layout());
    this.layout();
  }

  private layout(): void {
    const { width, height } = this.scale;
    this.backButton.setPosition(12, 12);
    this.top.setPosition(Math.round(width / 2 - 95), 12);
    [...this.skills.values()].forEach((b, i) =>
      b.setPosition(Math.round(width / 2 - 158 + i * 166), height - 56 - 20)
    );
    this.hint.setPosition(Math.round(width / 2), height - 56 - 20 - 46);
    this.result.setPosition(Math.round(width / 2 - 140), Math.round(height * 0.36));
    this.port.resize(width, height);
  }

  private moved(p: Phaser.Input.Pointer): void {
    const { pointer1: a, pointer2: b } = this.input;
    if (a.isDown && b.isDown) {
      const apart = Phaser.Math.Distance.Between(a.x, a.y, b.x, b.y);
      if (this.pinch > 0) this.port.zoom(apart / this.pinch, (a.x + b.x) / 2, (a.y + b.y) / 2);
      this.pinch = apart;
      if (this.touch) this.touch.moved = true;
      return;
    }
    if (!this.touch || !p.isDown) return;
    if (!this.touch.moved && Math.hypot(p.x - this.touch.x, p.y - this.touch.y) < 8) return;
    this.port.drag(this.touch.x, this.touch.y, p.x, p.y);
    this.touch = { x: p.x, y: p.y, moved: true };
  }

  /** A number that rises from a place on the screen, or counts into the one there. */
  showNumber(at: NumberAt): void {
    const n = addNumber(this.numbers, at);
    let label = this.labels.get(n);
    if (!label) {
      label = pixelText(this, '', 20, n.colour).setOrigin(0.5).setDepth(-0.5);
      label.setStroke(PALETTE.ink, 4);
      this.labels.set(n, label);
    }
    label.setText(textOf(n)).setColor(PALETTE[n.colour]);
    this.placeNumber(n, label);
  }

  /** Whole pixels only, so that the dots stay square. */
  private placeNumber(n: RisingNumber, label: Phaser.GameObjects.Text): void {
    label.setPosition(Math.round(n.x), Math.round(heightOf(n)));
  }

  show(state: HudState): void {
    const set = (t: Phaser.GameObjects.Text, v: string): void => {
      if (t.text !== v) t.setText(v);
    };
    set(this.raiders, `${state.raidersLeft}`);
    set(this.heroes, `${state.heroesUp}`);
    for (const [id, button] of this.skills) {
      const left = state.cooldowns[id] ?? 0;
      const { name, cooldownMs } = FORTRESS_SKILLS[id];
      button.draw(left / cooldownMs, left > 0 ? `${Math.ceil(left / 1000)} s` : name);
      button.setVisible(state.result === null);
    }
    this.say(state.result === null ? state.hint : '');
    this.result.setVisible(state.result !== null);
    if (state.result) set(this.resultText, state.result);
  }

  private say(hint: string): void {
    this.hint.setVisible(hint !== '');
    if (hint === '' || hint === this.hintText.text) return;
    this.hintText.setText(hint);
    const wide = 2 * Math.ceil(this.hintText.width / 2) + 24;
    this.hintBack.clear();
    this.hintBack.fillStyle(hex('ink')).fillRect(-wide / 2, 0, wide, 36);
    this.hintBack.fillStyle(hex('panel')).fillRect(-wide / 2 + 2, 2, wide - 4, 32);
  }

  update(_time: number, dt: number): void {
    for (const [n, label] of this.labels) {
      n.ageMs += dt;
      n.sinceMs += dt;
      if (n.ageMs < NUMBER_MS) {
        this.placeNumber(n, label);
      } else {
        label.destroy();
        this.labels.delete(n);
      }
    }
    this.numbers = this.numbers.filter((n) => n.ageMs < NUMBER_MS);
    this.port.tick(dt);
  }
}
