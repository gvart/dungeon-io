import Phaser from 'phaser';
import { COLORS, FONT, FONT_FAMILY, HEX } from '../../ui/theme';

interface Point {
  x: number;
  y: number;
}

const NUMBER_MS = 750;
const ARROWS_PER_TARGET = 3;

/**
 * Short-lived drawings of a fight on the map layer: floating numbers and what the
 * fortress skills do. Nothing here affects the simulation.
 */
export class FightEffects {
  /** Number texts at rest, reused because creating one is slow on a phone. */
  private readonly spare: Phaser.GameObjects.Text[] = [];

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly layer: Phaser.GameObjects.Container
  ) {}

  /** A number that rises from a point and fades. `big` ones stand out from plain blows. */
  number(at: Point, label: string, color: string, big = false): void {
    const text = this.spare.pop() ?? this.createText();
    // Spread them a little, as several blows often land on one pawn at once.
    const x = at.x + Phaser.Math.Between(-16, 16);
    text
      .setText(label)
      .setColor(color)
      .setScale(big ? 1.5 : 1)
      .setPosition(x, at.y - 30)
      .setAlpha(1)
      .setVisible(true);
    this.layer.bringToTop(text);
    this.scene.tweens.add({
      targets: text,
      y: at.y - 78,
      alpha: { from: 1, to: 0 },
      ease: 'Quad.easeIn',
      duration: big ? NUMBER_MS * 1.5 : NUMBER_MS,
      onComplete: () => this.spare.push(text.setVisible(false)),
    });
  }

  /** Arrows rain on the targets; the area the volley covers lights up. */
  volley(center: Point, reach: number, targets: readonly Point[]): void {
    const area = this.drawing(center);
    const corners = [
      { x: 0, y: -reach },
      { x: reach, y: 0 },
      { x: 0, y: reach },
      { x: -reach, y: 0 },
    ];
    area.fillStyle(HEX.gold, 0.16).fillPoints(corners, true);
    area.lineStyle(4, HEX.gold, 0.8).strokePoints(corners, true);
    this.fade(area, 700);

    for (const target of targets) {
      for (let i = 0; i < ARROWS_PER_TARGET; i++) {
        const end = { x: target.x + (i - 1) * 14, y: target.y + (i % 2) * 10 };
        const arrow = this.drawing({ x: end.x - 90, y: end.y - 260 });
        arrow.lineStyle(5, HEX.bg, 1).lineBetween(-12, -35, 0, 0);
        arrow.lineStyle(3, HEX.gold, 1).lineBetween(-12, -35, 0, 0);
        this.scene.tweens.add({
          targets: arrow,
          x: end.x,
          y: end.y,
          delay: i * 50,
          duration: 200,
          onComplete: () => this.fade(arrow, 300),
        });
      }
    }
  }

  /** One arrow from a hero at a tower to a raider. */
  arrow(from: Point, to: Point): void {
    const arrow = this.drawing(from);
    arrow.lineStyle(5, HEX.bg, 1).lineBetween(-28, 0, 0, 0);
    arrow.lineStyle(3, HEX.gold, 1).lineBetween(-28, 0, 0, 0);
    arrow.setRotation(Math.atan2(to.y - from.y, to.x - from.x));
    this.scene.tweens.add({
      targets: arrow,
      x: to.x,
      y: to.y,
      duration: 180,
      onComplete: () => this.fade(arrow, 200),
    });
  }

  /** A spear that grows from a hero over a wall to a raider, and goes back. */
  thrust(from: Point, to: Point): void {
    const reach = Math.hypot(to.x - from.x, to.y - from.y);
    const spear = this.drawing(from);
    spear.lineStyle(7, HEX.bg, 1).lineBetween(0, 0, reach, 0);
    spear.lineStyle(4, HEX.gold, 1).lineBetween(0, 0, reach, 0);
    spear.setRotation(Math.atan2(to.y - from.y, to.x - from.x));
    this.scene.tweens.add({
      targets: spear,
      scaleX: { from: 0.2, to: 1 },
      duration: 110,
      yoyo: true,
      onComplete: () => spear.destroy(),
    });
  }

  /** The cells around a hero that a skill reaches light up for a moment. */
  reach(center: Point, half: number, color: number): void {
    const area = this.drawing(center);
    area.fillStyle(color, 0.2).fillRect(-half, -half, 2 * half, 2 * half);
    area.lineStyle(4, color, 0.9).strokeRect(-half, -half, 2 * half, 2 * half);
    this.fade(area, 700);
  }

  /** A ring of fresh courage around each hero. */
  rally(heroes: readonly Point[]): void {
    for (const hero of heroes) {
      const ring = this.drawing(hero);
      ring.fillStyle(HEX.heroHealth, 0.25).fillCircle(0, 0, 44);
      ring.lineStyle(5, HEX.heroHealth, 1).strokeCircle(0, 0, 44);
      this.scene.tweens.add({ targets: ring, scale: { from: 0.4, to: 1.3 }, duration: 600 });
      this.fade(ring, 600);
    }
  }

  private drawing(at: Point): Phaser.GameObjects.Graphics {
    const g = this.scene.add.graphics().setPosition(at.x, at.y);
    this.layer.add(g);
    return g;
  }

  private fade(g: Phaser.GameObjects.Graphics, duration: number): void {
    this.scene.tweens.add({ targets: g, alpha: 0, duration, onComplete: () => g.destroy() });
  }

  private createText(): Phaser.GameObjects.Text {
    const text = this.scene.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        fontSize: FONT.small,
        stroke: COLORS.bg,
        strokeThickness: 5,
      })
      .setOrigin(0.5);
    this.layer.add(text);
    return text;
  }
}
