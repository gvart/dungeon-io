import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../dimensions';
import { RAID_RULES } from '../data/enemies';
import type { FortressSkillEffect } from '../data/fortressSkills';
import { MORALE } from '../data/morale';
import { STRONGHOLD_ID } from '../data/structures';
import type { MapFigures, ScreenPoint, Spot, StageParts } from '../scenes/fortress/MapStage';
import { fighterOf, spotOf } from '../scenes/fortress/spots';
import { STEP_MS } from '../scenes/fortress/simStep';
import {
  inBounds,
  isCellBuildable,
  isCleared,
  structureBuildProgress,
  structureHealth,
} from '../systems/grid';
import type { Hero } from '../systems/hero';
import { isStanding, isWavering } from '../systems/morale';
import { isWalkable } from '../systems/pathfind';
import { arrowRangeAt, raidRoute, type RaidEvent, type RaidState } from '../systems/raid';
import { terrainAt, type TerrainType } from '../systems/terrain';
import { Battle } from './Battle';
import { damageStep, SITE_STEPS } from './carve';
import { gearSeen } from './gear';
import { type Hurt, type Mark, MapView, type RaiderKind } from './MapView';
import { placeOf, type Point } from './motion';
import { NumberLabels } from './NumberLabels';
import type { FragileStage } from './SpareStage';
import { dutyOf, type Member } from './troupe';

/** How near to a hero's chest a touch must be, in CSS pixels. */
const TOUCH = 26;
/** How long a cell says that nothing can be done there. */
const REFUSE_MS = 280;
/** Time scale of a camera glide, as in the old look. */
const GLIDE_MS = 350;
const KINDS: readonly string[] = ['raider', 'runner', 'brute'] satisfies RaiderKind[];

/** The map in pixel 2.5D: three.js draws on a canvas of its own under Phaser's. */
export class LookStage implements FragileStage {
  private readonly parts: StageParts;
  private readonly view: MapView;
  private readonly battle: Battle;
  private readonly layer: Phaser.GameObjects.Container;
  private readonly numbers: NumberLabels;
  /** Names for the raids, as raiders of each one are numbered from the start. */
  private readonly raids = new WeakMap<RaidState, number>();
  private raidCount = 0;
  private members: Member[] = [];
  private selectedId: string | null = null;
  /** Since the last step of the world, to draw what lies between two. */
  private sinceStepMs = 0;
  private structuresDrawn = '';
  private grid = false;
  private way = false;
  private posts = false;
  private refused: { col: number; row: number; leftMs: number } | null = null;
  private marksStale = true;

  constructor(parts: StageParts) {
    this.parts = parts;
    const { scene, state, terrain, uiCamera } = parts;
    this.view = new MapView(state, terrain);
    const { canvas: over } = scene.game;
    Object.assign(this.view.canvas.style, { position: 'absolute', pointerEvents: 'none' });
    over.style.position = 'relative';
    over.before(this.view.canvas);
    scene.cameras.main.setBackgroundColor('rgba(0,0,0,0)');

    this.layer = scene.add.container(0, 0);
    this.layer.cameraFilter |= uiCamera.id;
    this.numbers = new NumberLabels(scene, () => 1 / this.cssPerUnit(), this.layer);
    this.battle = new Battle(this.view, state.cols, (n) => this.numbers.show(n));

    this.fit();
    const hold = this.stronghold();
    this.view.lookAt(hold?.x ?? state.cols / 2, hold?.z ?? state.rows / 2);

    scene.scale.on(Phaser.Scale.Events.RESIZE, this.fit, this);
    scene.events.on(Phaser.Scenes.Events.POST_UPDATE, this.frame, this);
  }

  get canvas(): HTMLCanvasElement {
    return this.view.canvas;
  }

  /** Whoever made the stage ends it, with the scene or before. */
  destroy(): void {
    const { scene } = this.parts;
    scene.scale.off(Phaser.Scale.Events.RESIZE, this.fit, this);
    scene.events.off(Phaser.Scenes.Events.POST_UPDATE, this.frame, this);
    this.layer.destroy();
    this.view.canvas.remove();
    this.view.dispose();
  }

  // --- Size and places ------------------------------------------------------

  /** CSS pixels in one design pixel. */
  private cssPerUnit(): number {
    return (this.parts.scene.game.canvas.clientWidth || GAME_WIDTH) / GAME_WIDTH;
  }

  /** Lie exactly under Phaser's canvas. */
  private fit(): void {
    const over = this.parts.scene.game.canvas;
    const { insets } = this.parts;
    const scale = this.cssPerUnit();
    this.view.canvas.style.left = `${over.offsetLeft}px`;
    this.view.canvas.style.top = `${over.offsetTop}px`;
    this.view.resize(over.clientWidth || GAME_WIDTH, over.clientHeight || GAME_HEIGHT);
    this.view.leaveRoom(insets.top * scale, insets.bottom * scale);
  }

  leaveRoom(panelTop: number | null, dtMs: number): void {
    const { insets } = this.parts;
    const scale = this.cssPerUnit();
    const bottom = panelTop === null ? insets.bottom : GAME_HEIGHT - panelTop;
    const share = 1 - Math.exp(-dtMs / GLIDE_MS);
    this.view.leaveRoom(insets.top * scale, bottom * scale, share);
  }

  private stronghold(): Point | null {
    const { cells, cols } = this.parts.state;
    const at = cells.findIndex((c) => c?.structureId === STRONGHOLD_ID);
    return at < 0 ? null : { x: (at % cols) + 0.5, z: Math.floor(at / cols) + 0.5 };
  }

  private groundAt(x: number, y: number): Point | null {
    const scale = this.cssPerUnit();
    return this.view.groundAt(x * scale, y * scale);
  }

  // --- Each frame -----------------------------------------------------------

  private frame(_time: number, realMs: number): void {
    // A fight at double speed sets this, so that everything drawn keeps up with it.
    const dtMs = realMs * this.parts.scene.tweens.timeScale;
    this.sinceStepMs += dtMs;
    if (this.refused && (this.refused.leftMs -= dtMs) <= 0) {
      this.refused = null;
      this.marksStale = true;
    }
    if (this.marksStale) this.drawMarks();
    this.battle.age(dtMs);
    this.numbers.age(dtMs);
    this.battle.draw(Math.min(1, this.sinceStepMs / STEP_MS), this.selectedId);
  }

  // --- Ground and structures ------------------------------------------------

  clearGround(): void {
    this.structuresChanged();
  }

  structuresChanged(): void {
    const { state } = this.parts;
    this.marksStale = true;
    this.structuresDrawn = this.structuresNow();
    this.view.syncStructures((col, row) => structureHealth(state.cells[row * state.cols + col]));
  }

  private hurt(): Hurt[] {
    const { cells, cols } = this.parts.state;
    return cells.flatMap((cell, i) =>
      cell?.damage
        ? [{ col: i % cols, row: Math.floor(i / cols), health: structureHealth(cell) }]
        : []
    );
  }

  /** What is to be seen of the structures: changes with each step of damage and of building. */
  private structuresNow(): string {
    return this.parts.state.cells
      .map((cell, i) => {
        if (!cell) return '';
        const risen = Math.floor(structureBuildProgress(cell) * SITE_STEPS);
        return `${i}${cell.structureId}${risen}${damageStep(structureHealth(cell))}`;
      })
      .join();
  }

  showGrid(on: boolean): void {
    this.grid = on;
    this.marksStale = true;
  }

  showWay(on: boolean): void {
    if (on === this.way) return;
    this.way = on;
    this.marksStale = true;
  }

  syncMarks(showPosts: boolean): void {
    if (showPosts !== this.posts) {
      this.posts = showPosts;
      this.marksStale = true;
    }
    if (this.structuresNow() !== this.structuresDrawn) this.structuresChanged();
    this.view.setHurt(this.hurt());
  }

  refuse(col: number, row: number): void {
    this.refused = { col, row, leftMs: REFUSE_MS };
    this.marksStale = true;
  }

  private drawMarks(): void {
    this.marksStale = false;
    const { state, terrain } = this.parts;
    const { cols } = state;
    // One sign for each cell: what comes later counts more.
    const signs = new Map<number, Mark>();
    const put = (cell: number, name: Mark['name'], turn = 0): void => {
      signs.set(cell, { name, col: cell % cols, row: Math.floor(cell / cols), turn });
    };
    state.cells.forEach((_, cell) => {
      const [col, row] = [cell % cols, Math.floor(cell / cols)];
      const isFree = !state.cells[cell] && isCellBuildable(state, terrain, col, row);
      if (this.grid && isFree) put(cell, 'free');
      if (!this.posts || !isWalkable(state, terrain, col, row)) return;
      if (arrowRangeAt(state, col, row) > 0) put(cell, 'post');
    });
    if (this.way) {
      const route = raidRoute(state, terrain);
      route.forEach((cell, i) => {
        if (i === 0) {
          put(cell, 'entry');
          return;
        }
        const from = route[i - 1];
        const [dx, dz] = [
          (cell % cols) - (from % cols),
          Math.floor(cell / cols) - Math.floor(from / cols),
        ];
        put(cell, 'way', Math.atan2(dx, dz));
      });
    }
    if (this.refused) put(this.refused.row * cols + this.refused.col, 'blocked');
    this.view.setMarks([...signs.values()]);
  }

  // --- Heroes and raiders ---------------------------------------------------

  syncHeroes(figures: MapFigures): void {
    const { heroes, selectedId, raid, isFighting } = figures;
    this.selectedId = selectedId;
    const members = [
      ...heroes.flatMap((h) => this.heroMember(h, raid, isFighting) ?? []),
      ...(raid ? this.raiderMembers(raid) : []),
    ];
    // A tap syncs too, between two steps: whoever walks must not stop for it.
    const moved =
      members.length !== this.members.length || members.some((m, i) => differs(m, this.members[i]));
    this.members = members;
    if (!moved && this.sinceStepMs < STEP_MS * 1.5) {
      this.battle.troupe.refresh(members);
      return;
    }
    this.battle.troupe.observe(members);
    this.sinceStepMs = Math.min(STEP_MS, Math.max(0, this.sinceStepMs - STEP_MS));
  }

  syncRaid(figures: MapFigures & { raid: RaidState }): void {
    this.syncHeroes(figures);
  }

  /** Nothing to forget: raiders go by the name of their raid as well. */
  clearRaiders(): void {}

  private heroMember(hero: Hero, raid: RaidState | null, isFighting: boolean): Member | null {
    const { state } = this.parts;
    const spot = spotOf(raid, hero);
    const f = fighterOf(raid, hero);
    if (f?.fled) return null;
    const at = placeOf(spot, spot.step, state.cols);
    const gear = gearSeen(hero.equipment);
    const base = { id: hero.id, side: 'ours' as const, at, gear, stays: true };
    const duty = dutyOf(hero, (col, row) => this.groundType(col, row));
    if (!f) return { ...base, hp: 1, maxHp: 1, unhurt: true, ...duty };
    return {
      ...base,
      hp: f.hp,
      maxHp: f.maxHp,
      cooldownMs: f.cooldownMs,
      intervalMs: RAID_RULES.heroAttackIntervalMs,
      morale: f.morale / MORALE.max,
      alarm: isWavering(f) || (isStanding(f) && f.fleeing),
      // Nobody works during a fight.
      ...(isFighting ? { guard: duty.guard } : duty),
    };
  }

  private groundType(col: number, row: number): TerrainType | null {
    const { state, terrain } = this.parts;
    if (!inBounds(state, col, row) || isCleared(state, col, row)) return null;
    return terrainAt(terrain, state.cols, col, row);
  }

  private raiderName(raid: RaidState, id: string): string {
    let number = this.raids.get(raid);
    if (number === undefined) this.raids.set(raid, (number = ++this.raidCount));
    return `${number} ${id}`;
  }

  private raiderMembers(raid: RaidState): Member[] {
    return raid.raiders.map((r) => ({
      id: this.raiderName(raid, r.id),
      side: 'theirs',
      at: placeOf(r, r.step, this.parts.state.cols),
      hp: r.hp,
      maxHp: r.def.hp,
      cooldownMs: r.cooldownMs,
      intervalMs: r.def.attackIntervalMs,
      kind: KINDS.includes(r.def.id) ? (r.def.id as RaiderKind) : 'raider',
    }));
  }

  // --- What happens in a fight ----------------------------------------------

  showEvents(raid: RaidState, events: readonly RaidEvent[]): void {
    this.battle.react(this.named(raid, events));
  }

  showSkill(raid: RaidState, effect: FortressSkillEffect, events: readonly RaidEvent[]): void {
    const named = this.named(raid, events);
    if (effect.kind === 'strike') this.battle.volley(named);
    else this.battle.react(named);
  }

  private named(raid: RaidState, events: readonly RaidEvent[]): RaidEvent[] {
    return events.map((e) =>
      'raiderId' in e ? { ...e, raiderId: this.raiderName(raid, e.raiderId) } : e
    );
  }

  // --- Camera and touch -----------------------------------------------------

  pan(from: ScreenPoint, to: ScreenPoint): void {
    const scale = this.cssPerUnit();
    this.view.pan(from.x * scale, from.y * scale, to.x * scale, to.y * scale);
  }

  zoomBy(factor: number, x: number, y: number): void {
    const scale = this.cssPerUnit();
    this.view.zoomBy(factor, x * scale, y * scale);
  }

  glideTo(spots: readonly Spot[], dtMs: number): void {
    const points = spots.map((s) => placeOf(s, s.step, this.parts.state.cols));
    const hold = this.stronghold();
    if (points.length === 0 && hold) points.push(hold);
    if (points.length === 0) return;
    const x = points.reduce((sum, p) => sum + p.x, 0) / points.length;
    const z = points.reduce((sum, p) => sum + p.z, 0) / points.length;
    this.view.glideTo(x, z, 1 - Math.exp(-dtMs / GLIDE_MS));
  }

  cellAt(x: number, y: number): { col: number; row: number } | null {
    const at = this.groundAt(x, y);
    if (!at) return null;
    const [col, row] = [Math.floor(at.x), Math.floor(at.z)];
    return inBounds(this.parts.state, col, row) ? { col, row } : null;
  }

  heroAt(x: number, y: number): string | null {
    const scale = this.cssPerUnit();
    let best: string | null = null;
    let nearest = TOUCH;
    for (const { id, side } of this.members) {
      const at = side === 'ours' && this.battle.troupe.spot(id);
      if (!at) continue;
      const p = this.view.screenAt(at.x, 0.5, at.z);
      const apart = Math.hypot(p.x - x * scale, p.y - y * scale);
      if (apart < nearest) [best, nearest] = [id, apart];
    }
    return best;
  }
}

/** Whether a step of the world lies between two looks at somebody. */
function differs(now: Member, before: Member): boolean {
  return (
    now.id !== before.id ||
    now.at.x !== before.at.x ||
    now.at.z !== before.at.z ||
    now.cooldownMs !== before.cooldownMs
  );
}
