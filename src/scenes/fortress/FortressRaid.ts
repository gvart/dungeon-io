import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../../dimensions';
import { RAID_RULES } from '../../data/enemies';
import { WAVES } from '../../data/waves';
import { FORTRESS_SKILL_IDS, FORTRESS_SKILLS } from '../../data/fortressSkills';
import { STRONGHOLD_ID } from '../../data/structures';
import type { FortressState } from '../../systems/grid';
import type { Hero } from '../../systems/hero';
import { inFight, isStanding } from '../../systems/morale';
import {
  canStartRaid,
  castSkill,
  occupationLeftMs,
  raidersLeft,
  type RaidState,
  settleHeroes,
  skillCooldownMs,
} from '../../systems/raid';
import { isBetterRun, loadBestRun, recordRun, type RunScore } from '../../systems/bestRun';
import {
  callNextWave,
  earlyBonus,
  giveUpRun,
  isBreak,
  resumeRun,
  runFelled,
  type RunState,
  startRun,
  tickRun,
} from '../../systems/waves';
import { clearRun, loadRun, saveRun } from '../../systems/runSave';
import { heroPlaces } from '../../systems/housing';
import { randomSeed } from '../../systems/rng';
import type { TerrainType } from '../../systems/terrain';
import { type Button, makeButton } from '../../ui/Button';
import { SkillBar } from '../../ui/SkillBar';
import { COLORS, FONT, FONT_FAMILY } from '../../ui/theme';
import type { MapStage, ScreenPoint } from './MapStage';
import { MAX_STEPS_PER_FRAME, STEP_MS } from './simStep';
import { fighterOf, isOut, spotOf } from './spots';

/** How long the camera shows the arriving raiders before it turns to the heroes. */
const RAID_INTRO_MS = 2000;
/** How long the reason for a refused skill is shown, in raid time. */
const REFUSAL_MS = 2000;

/** Footer during a break: this button, and Build moved aside for it. */
const NEXT_WAVE = { x: 270, width: 400, height: 96 };
const BUILD_X_IN_BREAK = 570;
/** It lies where a skill was: a tap meant for the skill must not cost the break. */
const NEXT_WAVE_LOCK_MS = 1000;

/** Below the alert, which is two lines high during a break. */
const GIVE_UP = { x: 124, y: 290, width: 200, height: 84 };
/** The second tap counts only after this long, so that a double tap ends nothing. */
const CONFIRM_AFTER_MS = 600;
/** How long the button asks before it goes back to what it was. */
const ASK_MS = 3000;

/** What a finished run hands to the Results scene. */
export interface RunResult {
  run: RunScore;
  /** The best run so far, this one included. */
  best: RunScore;
  isBest: boolean;
  /** The player ended it; the fortress did not fall. */
  gaveUp: boolean;
}

/** What a raid is played on, and the scene's own parts that it uses. */
export interface RaidStage {
  scene: Phaser.Scene;
  state: FortressState;
  terrain: readonly TerrainType[];
  /** The live roster; recruits join it. */
  heroes: readonly Hero[];
  map: MapStage;
  uiLayer: Phaser.GameObjects.Container;
  hudText: Phaser.GameObjects.Text;
  /** The ordinary footer, which the skills replace during a fight. */
  footer: { back: Button; raid: Button; build: Button };
}

/** What the scene does when something happens in a run. */
export interface RaidHost {
  /** A wave comes: close what has no place in a fight. */
  onWave(): void;
  /** The fight went on by at least one step. */
  onTicked(): void;
  onStructureBroken(): void;
  /** A wave is over, and a break begins: keep what was earned. */
  onBreak(): void;
  /** The fortress has fallen, or the player gave up. */
  onRunOver(result: RunResult): void;
  /** Draw everybody where they are now. */
  syncRaid(raid: RaidState): void;
  updateHud(): void;
}

/**
 * The raid side of the Fortress scene: runs the waves and the breaks between them,
 * tells the map what happens in the fight, moves the camera with the fight and owns the raid part
 * of the HUD. Created anew with each visit to the scene. Each break is saved, so
 * that a run survives a reload of the page; leaving the scene ends it.
 */
export class FortressRaid {
  /** The run under way; once it is over the scene moves on to the results. */
  private run: RunState | null = null;
  /** The best run before this one. */
  private bestBefore: RunScore | null = null;
  private readonly skillBar: SkillBar;
  private readonly hint: Phaser.GameObjects.Text;
  private readonly alert: Phaser.GameObjects.Text;
  private readonly nextWave: Button;
  private readonly giveUp: Button;
  /** How long "Give up" has been asking "Really?"; null while it does not. */
  private askedForMs: number | null = null;
  private readonly buildX: number;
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
    this.nextWave = makeButton(scene, {
      x: NEXT_WAVE.x,
      y: stage.footer.raid.y,
      label: 'Next wave now',
      width: NEXT_WAVE.width,
      height: NEXT_WAVE.height,
      onClick: () => this.hurry(),
    }).setVisible(false);
    this.giveUp = makeButton(scene, {
      ...GIVE_UP,
      label: 'Give up',
      variant: 'secondary',
      onClick: () => this.tapGiveUp(),
    }).setVisible(false);
    this.buildX = stage.footer.build.x;
    uiLayer.add([this.skillBar.root, this.nextWave, this.giveUp, this.hint, this.alert]);
  }

  /** Whether a run is under way, breaks included. */
  isActive(): boolean {
    return this.run !== null;
  }

  /** Whether raiders are being fought right now. */
  isFighting(): boolean {
    return !!this.run && !isBreak(this.run);
  }

  /** Whether a touch lands on a button that lies over the map. */
  isOverButton(p: ScreenPoint): boolean {
    return (
      this.giveUp.visible &&
      Math.abs(p.x - GIVE_UP.x) <= GIVE_UP.width / 2 &&
      Math.abs(p.y - GIVE_UP.y) <= GIVE_UP.height / 2
    );
  }

  /** The player took over the camera. */
  stopFollowing(): void {
    this.following = false;
  }

  /** Leaving the scene ends the run; heroes pick their orders up again. */
  abandon(): void {
    const raid = this.run?.raid;
    if (raid && !raid.outcome) settleHeroes(raid, this.stage.state, this.stage.terrain);
    if (this.run) clearRun();
  }

  /** The raid under way, or the one before the break; null outside of a run. */
  current(): RaidState | null {
    return this.run?.raid ?? null;
  }

  /** Whether a hero has fallen or fled in this run, and is out until its end. */
  isOut(hero: Hero): boolean {
    return isOut(this.current(), hero);
  }

  /** What to say of a hero who takes no orders now, or null. */
  noOrdersReason(hero: Hero): string | null {
    const fighter = fighterOf(this.current(), hero);
    if (!fighter) return null;
    if (fighter.hp <= 0) return 'Fallen: back after this run';
    if (fighter.fled) return 'Fled: back after this run';
    return fighter.fleeing ? 'Fleeing: Rally turns them around' : null;
  }

  begin(): void {
    if (this.run) return;
    const { state, terrain, heroes } = this.stage;
    const run = startRun(state, terrain, heroes, randomSeed());
    if (!run) return;
    this.run = run;
    this.bestBefore = loadBestRun();
    this.acc = 0;
    this.showWave(run);
  }

  /** Go on with the run that a reload of the page interrupted, if there is one. */
  resume(): void {
    const saved = loadRun();
    if (this.run || !saved) return;
    const { state, terrain, heroes } = this.stage;
    this.run = resumeRun(saved, state, terrain, heroes);
    if (!this.run) {
      clearRun();
      return;
    }
    this.bestBefore = loadBestRun();
    this.host.syncRaid(this.run.raid);
    this.host.updateHud();
  }

  /** A tap on "Next wave now". */
  private hurry(): void {
    const { run } = this;
    if (!run) return;
    if (!callNextWave(run, this.stage.state, this.stage.terrain)) {
      // No wave can come any more, say for want of open ground to enter on.
      if (run.over) this.finish(run);
      return;
    }
    this.acc = 0;
    this.showWave(run);
  }

  /** The first tap on "Give up" asks, the second ends the run. */
  private tapGiveUp(): void {
    const { run } = this;
    if (!run || run.over) return;
    if (this.askedForMs === null) {
      this.askedForMs = 0;
      this.giveUp.setLabel('Really?');
    } else if (this.askedForMs >= CONFIRM_AFTER_MS) {
      giveUpRun(run, this.stage.state, this.stage.terrain);
      this.finish(run, true);
    }
  }

  /** Stop asking when nobody answers. */
  private tickGiveUp(dt: number): void {
    if (this.askedForMs === null) return;
    this.askedForMs += dt;
    if (this.askedForMs < ASK_MS) return;
    this.askedForMs = null;
    this.giveUp.setLabel('Give up');
  }

  /** A new wave enters: look at it, whatever the player was doing. */
  private showWave(run: RunState): void {
    this.following = true;
    this.refusal = { text: '', untilMs: 0 };
    this.stage.map.clearRaiders();
    this.host.onWave();
    this.host.syncRaid(run.raid);
    this.host.updateHud();
  }

  /** The fight, or the clock of a break, in which the scene ticks the world. */
  update(dt: number): void {
    const { run } = this;
    if (!run || run.over) return;
    this.tickGiveUp(dt);
    if (this.following && this.isFighting()) this.followFight(run.raid, dt);
    this.acc = Math.min(this.acc + dt, STEP_MS * MAX_STEPS_PER_FRAME);
    if (this.acc < STEP_MS) return;
    const { wave } = run;
    while (this.acc >= STEP_MS) {
      this.acc -= STEP_MS;
      const inBreak = isBreak(run);
      const events = tickRun(run, this.stage.state, this.stage.terrain, STEP_MS);
      this.stage.map.showEvents(run.raid, events);
      if (events.some((e) => e.type === 'structureBroken')) this.host.onStructureBroken();
      if (inBreak !== isBreak(run) || run.over) {
        this.acc = 0;
        break;
      }
    }
    if (run.over) {
      this.finish(run);
    } else if (run.wave !== wave) {
      this.showWave(run);
    } else if (isBreak(run)) {
      if (run.breakLeftMs === WAVES.breakMs) this.beginBreak(run);
      this.host.updateHud();
    } else {
      this.host.syncRaid(run.raid);
      this.host.updateHud();
      this.host.onTicked();
    }
  }

  private beginBreak(run: RunState): void {
    this.stage.map.clearRaiders();
    this.host.syncRaid(run.raid);
    if (run.beaten > 0) recordRun(this.score(run));
    this.host.onBreak();
    saveRun(run);
  }

  private finish(run: RunState, gaveUp = false): void {
    clearRun();
    const score = this.score(run);
    // After a reload the record may be this very run's, so an equal one counts too.
    const isBest = score.waves > 0 && (!this.bestBefore || !isBetterRun(this.bestBefore, score));
    if (isBest) recordRun(score);
    this.host.syncRaid(run.raid);
    // After giving up, the screen stays as it is while it fades out.
    if (!gaveUp) this.host.updateHud();
    const best = isBest ? score : (this.bestBefore ?? score);
    this.host.onRunOver({ run: score, best, isBest, gaveUp });
  }

  private score(run: RunState): RunScore {
    return { waves: run.beaten, timeMs: run.clockMs, felled: runFelled(run) };
  }

  /** A tap on a skill button. */
  private useSkill(skillId: string): void {
    const raid = this.run?.raid;
    if (!raid || raid.outcome) return;
    const events = castSkill(raid, this.stage.state, skillId);
    const { effect, refusal, refusalAllDown } = FORTRESS_SKILLS[skillId];
    if (!events) {
      this.skillBar.refuse(skillId);
      const standing = raid.fighters.some(isStanding);
      const text = standing ? refusal : (refusalAllDown ?? refusal);
      this.refusal = { text, untilMs: raid.clockMs + REFUSAL_MS };
      this.updateHud();
      return;
    }
    this.refusal = { text: '', untilMs: 0 };
    this.stage.map.showSkill(raid, effect, events);
    this.host.syncRaid(raid);
    this.host.updateHud();
  }

  /**
   * Keep the fight in view, as it often happens beyond the edge of the screen:
   * first the raiders who arrive, then the heroes, then the stronghold.
   */
  private followFight(raid: RaidState, dt: number): void {
    const arriving = raid.clockMs < RAID_INTRO_MS;
    const standing = raid.fighters.filter(inFight).map((f) => spotOf(raid, f.hero));
    this.stage.map.glideTo(arriving ? raid.raiders : standing, dt);
  }

  /** The top line, the alert below it, and what the footer allows right now. */
  updateHud(): void {
    const { run } = this;
    const { state, hudText, footer } = this.stage;
    const fighting = this.isFighting();
    const inBreak = !!run && isBreak(run);
    if (run && fighting) {
      const left = Math.max(0, Math.ceil((RAID_RULES.withdrawMs - run.raid.clockMs) / 1000));
      const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      hudText.setText(`Wave ${run.wave}   Raiders ${raidersLeft(run.raid)}   Time ${time}`);
    } else {
      const housed = `${this.stage.heroes.length}/${heroPlaces(state)}`;
      hudText.setText(`Resources ${state.resources}   Level ${state.level}   Heroes ${housed}`);
    }
    this.updateAlert();

    footer.back.setVisible(!run);
    footer.raid.setVisible(!run);
    footer.build.setVisible(!fighting).setX(inBreak ? BUILD_X_IN_BREAK : this.buildX);
    this.nextWave
      .setVisible(inBreak)
      .setEnabled(!!run && run.breakLeftMs <= WAVES.breakMs - NEXT_WAVE_LOCK_MS);
    this.giveUp.setVisible(!!run);
    this.skillBar.setVisible(fighting);
    if (run && fighting) {
      const { raid } = run;
      for (const id of FORTRESS_SKILL_IDS) this.skillBar.setCooldown(id, skillCooldownMs(raid, id));
      this.hint.setText(raid.clockMs < this.refusal.untilMs ? this.refusal.text : '');
      return;
    }
    if (inBreak) {
      const bonus = earlyBonus(run);
      this.hint.setText(bonus > 0 ? `Now: +${bonus} resources` : '');
      return;
    }

    const ready = canStartRaid(state, this.stage.terrain);
    const finished = state.cells.some(
      (c) => c?.structureId === STRONGHOLD_ID && c.build === undefined
    );
    footer.raid.setEnabled(ready);
    this.hint.setText(
      ready ? '' : finished ? 'No way in for raiders: clear some trees' : 'Build a stronghold first'
    );
  }

  /** The countdown to the fall of the fortress, or to the next wave. */
  private updateAlert(): void {
    const { run } = this;
    if (run && isBreak(run)) {
      const won = run.raid.outcome === 'won';
      const last = run.resumed
        ? 'Your run goes on'
        : won
          ? `Wave ${run.wave} beaten: +${RAID_RULES.rewardResources} resources`
          : `Wave ${run.wave} withdrew: no reward`;
      const next = `Wave ${run.wave + 1} in ${Math.ceil(run.breakLeftMs / 1000)}`;
      this.alert.setColor(COLORS.gold).setText(`${last}\n${next}`);
      return;
    }
    const occupation = run && !run.over ? occupationLeftMs(run.raid) : null;
    this.alert
      .setColor(COLORS.danger)
      .setText(occupation === null ? '' : `The fortress falls in ${Math.ceil(occupation / 1000)}`);
  }
}
