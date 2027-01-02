import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../../dimensions';
import { RAID_RULES } from '../../data/enemies';
import { FORTRESS_SKILL_IDS, FORTRESS_SKILLS } from '../../data/fortressSkills';
import { STRONGHOLD_ID } from '../../data/structures';
import type { FortressState } from '../../systems/grid';
import type { Hero } from '../../systems/hero';
import {
  canStartRaid,
  castSkill,
  occupationLeftMs,
  raidersLeft,
  type RaidEvent,
  type RaidState,
  settleHeroes,
  skillCooldownMs,
  startRaid,
  tickRaid,
} from '../../systems/raid';
import { heroPlaces } from '../../systems/housing';
import { randomSeed } from '../../systems/rng';
import type { TerrainType } from '../../systems/terrain';
import type { Button } from '../../ui/Button';
import { RaidResultPanel } from '../../ui/RaidResultPanel';
import { SkillBar } from '../../ui/SkillBar';
import { COLORS, FONT, FONT_FAMILY } from '../../ui/theme';
import { CELL, cellCenter, PAWN_RADIUS, type Point, stepPos } from './cells';
import { FightEffects } from './FightEffects';
import type { HeroSprite } from './HeroSprite';
import type { MapCamera } from './MapCamera';
import { RaiderSprite } from './RaiderSprite';
import { MAX_STEPS_PER_FRAME, STEP_MS } from './simStep';

/** How long the camera shows the arriving raiders before it turns to the heroes. */
const RAID_INTRO_MS = 2000;
/** How long the reason for a refused skill is shown, in raid time. */
const REFUSAL_MS = 2000;

/** What a raid is played on, and the scene's own parts that it uses. */
export interface RaidStage {
  scene: Phaser.Scene;
  state: FortressState;
  terrain: readonly TerrainType[];
  /** The live roster; recruits join it. */
  heroes: readonly Hero[];
  heroSprites: ReadonlyMap<string, HeroSprite>;
  mapLayer: Phaser.GameObjects.Container;
  uiLayer: Phaser.GameObjects.Container;
  mapCam: MapCamera;
  hudText: Phaser.GameObjects.Text;
  /** The ordinary footer, which the skills replace during a fight. */
  footer: { back: Button; raid: Button; build: Button };
}

/** What the scene does when something happens in a raid. */
export interface RaidHost {
  /** Close what has no place in a raid. */
  onBegin(): void;
  /** The raid went on by at least one step. */
  onTicked(): void;
  onStructureBroken(): void;
  /** Won, lost or withdrawn; the result panel is open. */
  onOutcome(): void;
  /** The result panel was dismissed. */
  onEnd(): void;
  syncHeroes(): void;
  updateHud(): void;
  /** Where a hero is drawn. */
  heroPos(hero: Hero): Point;
}

/**
 * The raid side of the Fortress scene: runs the raid, draws raiders and blows,
 * moves the camera with the fight and owns the raid part of the HUD. Created anew
 * with each visit to the scene. The raid itself is never saved.
 */
export class FortressRaid {
  /** The raid under way, kept until its result panel is dismissed. */
  private raid: RaidState | null = null;
  private readonly raiderSprites = new Map<string, RaiderSprite>();
  private readonly effects: FightEffects;
  private readonly skillBar: SkillBar;
  private readonly hint: Phaser.GameObjects.Text;
  private readonly alert: Phaser.GameObjects.Text;
  private readonly result: RaidResultPanel;
  /** Why the last skill was refused, and the raid time until which to say so. */
  private refusal = { text: '', untilMs: 0 };
  /** The camera follows the fight until the player moves the map. */
  private following = false;
  private acc = 0;

  constructor(
    private readonly stage: RaidStage,
    private readonly host: RaidHost
  ) {
    const { scene, uiLayer } = stage;
    this.effects = new FightEffects(scene, stage.mapLayer);
    this.skillBar = new SkillBar(scene, (id) => this.useSkill(id));
    const overMap = { stroke: COLORS.bg, strokeThickness: 6, align: 'center' };
    this.hint = scene.add
      .text(GAME_WIDTH / 2, GAME_HEIGHT - 32, '', {
        fontFamily: FONT_FAMILY,
        fontSize: FONT.small,
        color: COLORS.text,
        ...overMap,
      })
      .setOrigin(0.5);
    this.alert = scene.add
      .text(GAME_WIDTH / 2, 190, '', {
        fontFamily: FONT_FAMILY,
        fontSize: FONT.button,
        color: COLORS.danger,
        ...overMap,
      })
      .setOrigin(0.5);
    this.result = new RaidResultPanel(scene, () => this.end());
    uiLayer.add([this.skillBar.root, this.hint, this.alert, this.result.root]);
  }

  /** Whether a raid is under way or its result is still shown. */
  isActive(): boolean {
    return this.raid !== null;
  }

  /** Whether the result panel covers the screen. */
  isResultOpen(): boolean {
    return this.result.isOpen();
  }

  /** The player took over the camera. */
  stopFollowing(): void {
    this.following = false;
  }

  /** Leaving the scene ends a raid without reward; heroes pick their orders up again. */
  abandon(): void {
    const { raid } = this;
    if (raid && !raid.outcome) settleHeroes(raid, this.stage.state, this.stage.terrain);
  }

  /** The step a hero takes toward a raider, if one is under way. */
  chaseStep(hero: Hero): { to: number; frac: number } | null {
    return this.raid?.fighters.find((f) => f.hero === hero)?.step ?? null;
  }

  /** Whether a hero lies on the ground in the current raid. */
  hasFallen(hero: Hero): boolean {
    return !!this.raid?.fighters.some((f) => f.hero === hero && f.hp <= 0);
  }

  begin(): void {
    if (this.raid) return;
    const raid = startRaid(this.stage.state, this.stage.terrain, this.stage.heroes, randomSeed());
    if (!raid) return;
    this.raid = raid;
    this.following = true;
    this.refusal = { text: '', untilMs: 0 };
    this.acc = 0;
    this.host.onBegin();
    this.syncRaid(raid);
    this.host.updateHud();
  }

  /** The raid replaces the ordinary world tick: no building, no recruits. */
  update(dt: number): void {
    const { raid } = this;
    if (!raid || raid.outcome) return; // the result panel is open
    if (this.following) this.followFight(raid, dt);
    this.acc = Math.min(this.acc + dt, STEP_MS * MAX_STEPS_PER_FRAME);
    if (this.acc < STEP_MS) return;
    while (this.acc >= STEP_MS) {
      this.acc -= STEP_MS;
      this.showRaidEvents(raid, tickRaid(raid, this.stage.state, this.stage.terrain, STEP_MS));
    }
    this.syncRaid(raid);
    this.host.updateHud();
    this.host.onTicked();

    if (raid.outcome) {
      this.result.show(raid.outcome, raid.fighters.filter((f) => f.hp > 0).length);
      this.host.onOutcome();
    }
  }

  /** Show what happened in the fight; `big` numbers are for skills. */
  private showRaidEvents(raid: RaidState, events: readonly RaidEvent[], big = false): void {
    for (const event of events) {
      if (event.type === 'structureBroken') {
        this.host.onStructureBroken();
      } else if (event.type === 'structureHit') {
        const { cols } = this.stage.state;
        const at = cellCenter(event.cell % cols, Math.floor(event.cell / cols));
        this.effects.number(at, `${Math.round(event.damage)}`, COLORS.muted);
      } else if (event.type === 'heroHit' || event.type === 'heroHealed') {
        const sprite = this.stage.heroSprites.get(event.heroId);
        if (!sprite) continue;
        if (event.type === 'heroHit') {
          this.flashPawn(sprite);
          this.effects.number(sprite, `${Math.round(event.damage)}`, COLORS.danger, big);
        } else {
          this.effects.number(sprite, `+${Math.round(event.amount)}`, COLORS.heal, big);
        }
      } else if (event.type === 'raiderHit') {
        this.flashPawn(this.raiderSprites.get(event.raiderId));
        const at = this.raiderPos(raid, event.raiderId);
        const label = `${Math.round(event.damage)}${event.crit ? '!' : ''}`;
        if (at) this.effects.number(at, label, event.crit || big ? COLORS.gold : COLORS.text, big);
      }
    }
  }

  private raiderPos(raid: RaidState, raiderId: string): Point | null {
    const raider = raid.raiders.find((r) => r.id === raiderId);
    return raider ? stepPos(this.stage.state.cols, raider.col, raider.row, raider.step) : null;
  }

  /** A tap on a skill button. */
  private useSkill(skillId: string): void {
    const { raid } = this;
    if (!raid || raid.outcome) return;
    const events = castSkill(raid, this.stage.state, skillId);
    const { effect, refusal, refusalAllDown } = FORTRESS_SKILLS[skillId];
    if (!events) {
      this.skillBar.refuse(skillId);
      const standing = raid.fighters.some((f) => f.hp > 0);
      const text = standing ? refusal : (refusalAllDown ?? refusal);
      this.refusal = { text, untilMs: raid.clockMs + REFUSAL_MS };
      this.updateHud();
      return;
    }
    this.refusal = { text: '', untilMs: 0 };
    if (effect.kind === 'strike') {
      const targets = events.flatMap((e) =>
        e.type === 'raiderHit' ? (this.raiderPos(raid, e.raiderId) ?? []) : []
      );
      this.effects.volley(this.strongholdPos(), (effect.range + 0.5) * CELL, targets);
    } else {
      this.effects.rally(
        events.flatMap((e) =>
          e.type === 'heroHealed' ? (this.stage.heroSprites.get(e.heroId) ?? []) : []
        )
      );
    }
    this.showRaidEvents(raid, events, true);
    this.syncRaid(raid);
    this.host.updateHud();
  }

  private strongholdPos(): Point {
    const hold = this.stage.state.cells.findIndex((c) => c?.structureId === STRONGHOLD_ID);
    return cellCenter(hold % this.stage.state.cols, Math.floor(hold / this.stage.state.cols));
  }

  /**
   * Keep the fight in view, as it often happens beyond the edge of the screen:
   * first the raiders who arrive, then the heroes, then the stronghold.
   */
  private followFight(raid: RaidState, dt: number): void {
    let points: Point[];
    if (raid.clockMs < RAID_INTRO_MS) {
      points = raid.raiders.map((r) => stepPos(this.stage.state.cols, r.col, r.row, r.step));
    } else {
      points = raid.fighters.filter((f) => f.hp > 0).map((f) => this.host.heroPos(f.hero));
    }
    if (points.length === 0) {
      points = [this.strongholdPos()];
    }
    const mean = (pick: (p: Point) => number): number =>
      points.reduce((sum, p) => sum + pick(p), 0) / points.length;
    this.stage.mapCam.glideTo(
      mean((p) => p.x),
      mean((p) => p.y),
      dt
    );
  }

  /** Dismiss the result: the map goes back to normal and the fallen stand up. */
  end(): void {
    this.raid = null;
    this.acc = 0;
    this.result.hide();
    this.raiderSprites.forEach((s) => s.destroy());
    this.raiderSprites.clear();
    this.stage.heroSprites.forEach((s) => s.setHealth(null));
    this.host.onEnd();
    this.host.syncHeroes();
    this.host.updateHud();
  }

  private syncRaid(raid: RaidState): void {
    this.host.syncHeroes();
    for (const f of raid.fighters) this.stage.heroSprites.get(f.hero.id)?.setHealth(f.hp / f.maxHp);
    for (const raider of raid.raiders) {
      let sprite = this.raiderSprites.get(raider.id);
      if (raider.hp <= 0) {
        sprite?.destroy();
        this.raiderSprites.delete(raider.id);
        continue;
      }
      if (!sprite) {
        sprite = new RaiderSprite(this.stage.scene, raider, PAWN_RADIUS);
        this.stage.mapLayer.add(sprite);
        this.raiderSprites.set(raider.id, sprite);
      }
      const { x, y } = stepPos(this.stage.state.cols, raider.col, raider.row, raider.step);
      sprite.sync(x, y, raider);
    }
  }

  /** A short jolt on whoever takes a blow. */
  private flashPawn(sprite: Phaser.GameObjects.Container | undefined): void {
    if (!sprite) return;
    this.stage.scene.tweens.add({ targets: sprite, scale: { from: 1.25, to: 1 }, duration: 160 });
  }

  /** The top line, the occupation alert, and what the footer allows right now. */
  updateHud(): void {
    const { raid } = this;
    const { state, hudText, footer } = this.stage;
    if (raid) {
      const secondsLeft = Math.ceil((RAID_RULES.withdrawMs - raid.clockMs) / 1000);
      const clock = Math.max(0, secondsLeft);
      const time = `${Math.floor(clock / 60)}:${String(clock % 60).padStart(2, '0')}`;
      hudText.setText(`Raiders left: ${raidersLeft(raid)}    Time: ${time}`);
    } else {
      const housed = `${this.stage.heroes.length}/${heroPlaces(state)}`;
      hudText.setText(`Resources ${state.resources}   Level ${state.level}   Heroes ${housed}`);
    }
    const occupation = raid && !raid.outcome ? occupationLeftMs(raid) : null;
    this.alert.setText(
      occupation === null ? '' : `The fortress falls in ${Math.ceil(occupation / 1000)}`
    );

    const fighting = !!raid && !raid.outcome;
    Object.values(footer).forEach((b) => b.setVisible(!fighting));
    this.skillBar.setVisible(fighting);
    if (fighting) {
      for (const id of FORTRESS_SKILL_IDS) this.skillBar.setCooldown(id, skillCooldownMs(raid, id));
      this.hint.setText(raid.clockMs < this.refusal.untilMs ? this.refusal.text : '');
      return;
    }

    const ready = canStartRaid(state, this.stage.terrain);
    const finished = state.cells.some(
      (c) => c?.structureId === STRONGHOLD_ID && c.build === undefined
    );
    footer.raid.setEnabled(!raid && ready);
    footer.build.setEnabled(!raid);
    this.hint.setText(
      raid || ready
        ? ''
        : finished
          ? 'No way in for raiders: clear some trees'
          : 'Build a stronghold first'
    );
  }
}
