import Phaser from 'phaser';
import type { FortressSkillEffect } from '../../data/fortressSkills';
import { getStructure, STRONGHOLD_ID } from '../../data/structures';
import { type FortressState, getCell, inBounds, structureBuildProgress } from '../../systems/grid';
import { isStanding } from '../../systems/morale';
import type { RaidEvent, RaidState } from '../../systems/raid';
import type { TerrainType } from '../../systems/terrain';
import { COLORS, FONT_FAMILY, HEX } from '../../ui/theme';
import { CELL, cellCenter, PAWN_RADIUS, type Point, stepPos } from './cells';
import { FightEffects } from './FightEffects';
import { HeroAppearances } from './heroAppearance';
import { HeroSprite } from './HeroSprite';
import { MapCamera, type MapInsets } from './MapCamera';
import type { MapFigures, MapStage, ScreenPoint, Spot } from './MapStage';
import { RaiderSprite } from './RaiderSprite';
import { isOut, spotOf } from './spots';
import { spreadApart } from './spreadApart';
import { StructureMarks } from './StructureMarks';
import { TerrainRenderer } from './TerrainRenderer';

/** Tap-pick radius (world px) for selecting a pawn — forgiving for touch. */
const HERO_PICK_RADIUS = 36;

/**
 * The map seen from straight above, drawn by Phaser from tiles and sprites on the
 * scene's main camera.
 */
export class PhaserStage implements MapStage {
  private readonly mapLayer: Phaser.GameObjects.Container;
  /** Parts of the map layer, from below: structures, raiders, heroes. */
  private readonly structLayer: Phaser.GameObjects.Container;
  private readonly raiderLayer: Phaser.GameObjects.Container;
  private readonly heroLayer: Phaser.GameObjects.Container;
  private readonly terrainView: TerrainRenderer;
  private readonly structGfx: Phaser.GameObjects.Graphics;
  private readonly gridGfx: Phaser.GameObjects.Graphics;
  private readonly marks: StructureMarks;
  private readonly mapCam: MapCamera;
  private readonly effects: FightEffects;
  private sprites: Phaser.GameObjects.Image[] = [];
  private labels: Phaser.GameObjects.Text[] = [];
  private readonly heroSprites = new Map<string, HeroSprite>();
  private readonly raiderSprites = new Map<string, RaiderSprite>();
  /** Hands each hero a unique character tile from the spritesheet. */
  private readonly heroAppearance = new HeroAppearances();
  /** How far each unit is drawn from its true place, so that none covers another. */
  private offsets = new Map<string, Point>();

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly state: FortressState,
    terrain: readonly TerrainType[],
    /** The camera of the HUD, which must not draw the map. */
    uiCamera: Phaser.Cameras.Scene2D.Camera,
    insets: MapInsets
  ) {
    const { cols, rows } = state;
    scene.cameras.main.setBackgroundColor(HEX.outland);
    this.mapLayer = scene.add.container(0, 0);
    // On the root container it gates the whole subtree, children added later included.
    this.mapLayer.cameraFilter |= uiCamera.id;
    this.terrainView = new TerrainRenderer(
      scene,
      this.mapLayer,
      terrain,
      cols,
      rows,
      CELL,
      state.cleared
    );
    this.structGfx = scene.add.graphics().setDepth(10);
    this.structLayer = scene.add.container(0, 0, [this.structGfx]);
    this.marks = new StructureMarks(scene, state, terrain);
    this.gridGfx = scene.add.graphics().setDepth(20).setVisible(false);
    this.raiderLayer = scene.add.container(0, 0);
    this.heroLayer = scene.add.container(0, 0);
    this.mapLayer.add([
      this.structLayer,
      this.marks.root,
      this.gridGfx,
      this.raiderLayer,
      this.heroLayer,
    ]);
    this.effects = new FightEffects(scene, this.mapLayer);
    this.mapCam = new MapCamera(scene.cameras.main, cols * CELL, rows * CELL, insets);
    this.drawGridLines();
    this.structuresChanged();
  }

  // --- Ground and structures ------------------------------------------------

  clearGround(col: number, row: number): void {
    this.terrainView.eraseCell(col, row);
  }

  showGrid(on: boolean): void {
    this.gridGfx.setVisible(on);
  }

  syncMarks(showPosts: boolean): void {
    this.marks.sync(showPosts);
  }

  private drawGridLines(): void {
    const { cols, rows } = this.state;
    this.gridGfx.lineStyle(1, HEX.gridLine, 0.5);
    for (let c = 0; c <= cols; c++) this.gridGfx.lineBetween(c * CELL, 0, c * CELL, rows * CELL);
    for (let r = 0; r <= rows; r++) this.gridGfx.lineBetween(0, r * CELL, cols * CELL, r * CELL);
  }

  structuresChanged(): void {
    this.structGfx.clear();
    this.labels.forEach((t) => t.destroy());
    this.labels = [];
    this.sprites.forEach((s) => s.destroy());
    this.sprites = [];
    for (let row = 0; row < this.state.rows; row++) {
      for (let col = 0; col < this.state.cols; col++) this.drawStructure(col, row);
    }
  }

  private drawStructure(col: number, row: number): void {
    const cell = getCell(this.state, col, row);
    const def = cell && getStructure(cell.structureId);
    if (!def) return;
    const size = CELL - 10;
    const { x, y } = cellCenter(col, row);
    const isHold = def.category === 'stronghold';
    // Construction sites render dimmed until complete.
    const alpha = structureBuildProgress(cell) < 1 ? 0.5 : 1;

    if (def.texKey && this.scene.textures.exists(def.texKey)) {
      const sprite = this.scene.add
        .image(x, y, def.texKey)
        .setOrigin(0.5)
        .setDepth(10)
        .setAlpha(alpha);
      if (def.category === 'wall') {
        sprite.setDisplaySize(CELL, CELL);
      } else {
        sprite.setScale(Math.min(size / sprite.width, size / sprite.height));
      }
      this.structLayer.add(sprite);
      this.sprites.push(sprite);
      return;
    }

    this.structGfx.fillStyle(def.fillColor, (isHold ? 1 : 0.92) * alpha);
    this.structGfx.lineStyle(isHold ? 3 : 2, isHold ? HEX.gold : HEX.panelBorder, 1);
    this.structGfx.fillRoundedRect(x - size / 2, y - size / 2, size, size, 8);
    this.structGfx.strokeRoundedRect(x - size / 2, y - size / 2, size, size, 8);
    const label = this.scene.add
      .text(x, y, isHold ? 'HOLD' : def.name, {
        fontFamily: FONT_FAMILY,
        fontSize: '13px',
        color: isHold ? COLORS.bg : COLORS.text,
        fontStyle: isHold ? 'bold' : 'normal',
      })
      .setOrigin(0.5)
      .setDepth(10);
    this.structLayer.add(label);
    this.labels.push(label);
  }

  refuse(col: number, row: number): void {
    const { x, y } = cellCenter(col, row);
    const g = this.scene.add.graphics().setDepth(30);
    this.mapLayer.add(g);
    g.fillStyle(HEX.invalid, 0.5);
    g.fillRoundedRect(x - CELL / 2 + 3, y - CELL / 2 + 3, CELL - 6, CELL - 6, 6);
    this.scene.tweens.add({ targets: g, alpha: 0, duration: 280, onComplete: () => g.destroy() });
  }

  // --- Heroes and raiders ---------------------------------------------------

  syncHeroes({ heroes, selectedId, raid, isFighting }: MapFigures): void {
    for (const [id, sprite] of this.heroSprites) {
      if (heroes.some((h) => h.id === id)) continue;
      sprite.destroy();
      this.heroSprites.delete(id);
      this.heroAppearance.release(id);
    }
    if (!isFighting) {
      const standing = heroes.filter((h) => !isOut(raid, h));
      this.drawApart(new Map(standing.map((h) => [h.id, this.pixelOf(spotOf(raid, h))])));
    }
    for (const hero of heroes) {
      let sprite = this.heroSprites.get(hero.id);
      if (!sprite) {
        const frame = this.heroAppearance.frameFor(hero.id);
        sprite = new HeroSprite(this.scene, hero, PAWN_RADIUS, frame);
        this.heroLayer.add(sprite);
        this.heroSprites.set(hero.id, sprite);
      }
      const { x, y } = this.drawnAt(hero.id, this.pixelOf(spotOf(raid, hero)));
      sprite.sync(x, y, hero, hero.id === selectedId);
    }
    // Whoever stands lower is in front, so that nobody covers the health bar of another.
    this.heroLayer.sort('y');
  }

  syncRaid(figures: MapFigures & { raid: RaidState }): void {
    const { raid } = figures;
    const at = new Map<string, Point>();
    for (const f of raid.fighters) {
      if (isStanding(f)) at.set(f.hero.id, this.pixelOf(spotOf(raid, f.hero)));
    }
    for (const r of raid.raiders) {
      if (r.hp > 0) at.set(r.id, this.pixelOf(r));
    }
    this.drawApart(at);

    this.syncHeroes(figures);
    for (const f of raid.fighters) this.heroSprites.get(f.hero.id)?.setCondition(f);
    for (const raider of raid.raiders) {
      let sprite = this.raiderSprites.get(raider.id);
      const pos = at.get(raider.id);
      if (!pos) {
        sprite?.destroy();
        this.raiderSprites.delete(raider.id);
        continue;
      }
      if (!sprite) {
        sprite = new RaiderSprite(this.scene, raider, PAWN_RADIUS);
        this.raiderLayer.add(sprite);
        this.raiderSprites.set(raider.id, sprite);
      }
      const { x, y } = this.drawnAt(raider.id, pos);
      sprite.sync(x, y, raider);
    }
  }

  clearRaiders(): void {
    this.raiderSprites.forEach((s) => s.destroy());
    this.raiderSprites.clear();
    this.offsets.clear();
  }

  /** Where somebody is by the rules, without the shift of the drawing. */
  private pixelOf({ col, row, step }: Spot): Point {
    return stepPos(this.state.cols, col, row, step);
  }

  private drawnAt(id: string, { x, y }: Point): Point {
    const aside = this.offsets.get(id);
    return aside ? { x: x + aside.x, y: y + aside.y } : { x, y };
  }

  /** Draw units who share a spot a little apart. */
  private drawApart(at: ReadonlyMap<string, Point>): void {
    const apart = spreadApart([...at.values()]);
    this.offsets = new Map(
      [...at].map(([id, p], i) => [id, { x: apart[i].x - p.x, y: apart[i].y - p.y }])
    );
  }

  // --- What happens in a fight ----------------------------------------------

  showEvents(raid: RaidState, events: readonly RaidEvent[], big = false): void {
    for (const event of events) {
      if (event.type === 'arrowShot' || event.type === 'struckOver') {
        const from = this.heroSprites.get(event.heroId);
        const to = this.raiderPos(raid, event.raiderId);
        if (!from || !to) continue;
        if (event.type === 'arrowShot') this.effects.arrow(from, to);
        else this.effects.thrust(from, to);
      } else if (event.type === 'structureHit') {
        const at = this.centerOf(event.cell);
        this.effects.number(at, `${Math.round(event.damage)}`, COLORS.muted);
      } else if (event.type === 'heroHit' || event.type === 'heroHealed') {
        const sprite = this.heroSprites.get(event.heroId);
        if (!sprite) continue;
        if (event.type === 'heroHit') {
          this.jolt(sprite);
          this.effects.number(sprite, `${Math.round(event.damage)}`, COLORS.danger, big);
        } else {
          this.effects.number(sprite, `+${Math.round(event.amount)}`, COLORS.heal, big);
        }
      } else if (event.type === 'raiderHit') {
        this.jolt(this.raiderSprites.get(event.raiderId));
        const at = this.raiderPos(raid, event.raiderId);
        const label = `${Math.round(event.damage)}${event.crit ? '!' : ''}`;
        if (at) this.effects.number(at, label, event.crit || big ? COLORS.gold : COLORS.text, big);
      }
    }
  }

  showSkill(raid: RaidState, effect: FortressSkillEffect, events: readonly RaidEvent[]): void {
    if (effect.kind === 'strike') {
      const targets = events.flatMap((e) =>
        e.type === 'raiderHit' ? (this.raiderPos(raid, e.raiderId) ?? []) : []
      );
      this.effects.volley(this.strongholdPos(), (effect.range + 0.5) * CELL, targets);
    } else {
      this.effects.rally(
        events.flatMap((e) =>
          e.type === 'heroCheered' || e.type === 'heroHealed'
            ? (this.heroSprites.get(e.heroId) ?? [])
            : []
        )
      );
    }
    this.showEvents(raid, events, true);
  }

  private raiderPos(raid: RaidState, raiderId: string): Point | null {
    const raider = raid.raiders.find((r) => r.id === raiderId);
    return raider ? this.pixelOf(raider) : null;
  }

  private centerOf(cell: number): Point {
    return cellCenter(cell % this.state.cols, Math.floor(cell / this.state.cols));
  }

  private strongholdPos(): Point {
    return this.centerOf(this.state.cells.findIndex((c) => c?.structureId === STRONGHOLD_ID));
  }

  /** A short jolt on whoever takes a blow. */
  private jolt(sprite: Phaser.GameObjects.Container | undefined): void {
    if (!sprite) return;
    this.scene.tweens.add({ targets: sprite, scale: { from: 1.25, to: 1 }, duration: 160 });
  }

  // --- Camera and touch -----------------------------------------------------

  pan(from: ScreenPoint, to: ScreenPoint): void {
    this.mapCam.panBy(to.x - from.x, to.y - from.y);
  }

  zoomBy(factor: number, x: number, y: number): void {
    this.mapCam.zoomBy(factor, x, y);
  }

  glideTo(spots: readonly Spot[], dtMs: number): void {
    const points = spots.length > 0 ? spots.map((s) => this.pixelOf(s)) : [this.strongholdPos()];
    const mean = (pick: (p: Point) => number): number =>
      points.reduce((sum, p) => sum + pick(p), 0) / points.length;
    this.mapCam.glideTo(
      mean((p) => p.x),
      mean((p) => p.y),
      dtMs
    );
  }

  cellAt(x: number, y: number): { col: number; row: number } | null {
    const at = this.scene.cameras.main.getWorldPoint(x, y);
    const col = Math.floor(at.x / CELL);
    const row = Math.floor(at.y / CELL);
    return inBounds(this.state, col, row) ? { col, row } : null;
  }

  /** By where a hero is drawn, not by the cell, so that one who walks can be tapped. */
  heroAt(x: number, y: number): string | null {
    const at = this.scene.cameras.main.getWorldPoint(x, y);
    let best: string | null = null;
    let nearest = HERO_PICK_RADIUS;
    for (const [id, sprite] of this.heroSprites) {
      if (!sprite.visible) continue; // fled
      const apart = Phaser.Math.Distance.Between(at.x, at.y, sprite.x, sprite.y);
      if (apart <= nearest) [best, nearest] = [id, apart];
    }
    return best;
  }
}
