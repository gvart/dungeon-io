import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../../dimensions';
import { RAID_RULES } from '../../data/enemies';
import type { DerivedStats } from '../../data/attributes';
import { LOOT } from '../../data/loot';
import { WAVES } from '../../data/waves';
import { FORTRESS_SKILL_IDS, FORTRESS_SKILLS } from '../../data/fortressSkills';
import { STRONGHOLD_ID } from '../../data/structures';
import type { FortressState } from '../../systems/grid';
import type { Hero } from '../../systems/hero';
import { findChange, type LootCard } from '../../systems/loot';
import { inFight, isStanding } from '../../systems/morale';
import {
  canStartRaid,
  castSkill,
  type Fighter,
  isShielded,
  occupationLeftMs,
  raidersLeft,
  type RaidEvent,
  type RaidState,
  settleHeroes,
  skillCooldownMs,
} from '../../systems/raid';
import { isBetterRun, loadBestRun, recordRun, type RunScore } from '../../systems/bestRun';
import {
  callNextWave,
  chooseCard,
  earlyBonus,
  giveUpRun,
  isBreak,
  resumeRun,
  runFelled,
  type RunState,
  startRun,
  tickRun,
  waveToughness,
} from '../../systems/waves';
import { clearRun, loadRun, saveRun } from '../../systems/runSave';
import { loadMeta, payForRun, type Ranks } from '../../systems/meta';
import { heroSkill, skillLock, skillReach, useHeroSkill } from '../../systems/heroSkills';
import { heroPlaces } from '../../systems/housing';
import { randomSeed } from '../../systems/rng';
import type { TerrainType } from '../../systems/terrain';
import { findName, type Worn } from '../../systems/worn';
import { type Button, makeButton } from '../../ui/Button';
import { HeroSkillBar } from '../../ui/HeroSkillBar';
import { LootPrompt, type LootCardText } from '../../ui/LootPrompt';
import { SkillBar } from '../../ui/SkillBar';
import { playFight, playSound } from '../../ui/sounds';
import { COLORS, FONT, FONT_FAMILY, HEX } from '../../ui/theme';
import { CELL, cellCenter, PAWN_RADIUS, type Point, stepPos } from './cells';
import { FightEffects } from './FightEffects';
import type { HeroSprite } from './HeroSprite';
import type { MapCamera } from './MapCamera';
import { RaiderSprite } from './RaiderSprite';
import { MAX_STEPS_PER_FRAME, STEP_MS } from './simStep';
import { SpeedButton } from './SpeedButton';
import { spreadApart } from './spreadApart';

/** How long the camera shows the arriving raiders before it turns to the heroes. */
const RAID_INTRO_MS = 2000;
/** How long the reason for a refused skill is shown, in raid time. */
const REFUSAL_MS = 2000;
/** Where the line in the header may reach, the sound button being to its right. */
const HUD_LEFT = 20;
const HUD_RIGHT = GAME_WIDTH - 116;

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

/** Like "+14 attack, -0.1 speed": every stat of a find that changes. */
function changeText(change: DerivedStats): string {
  const parts: Array<[number, string, number]> = [
    [change.attack, 'attack', 0],
    [change.hp, 'health', 0],
    [change.critPct, '% crit', 0],
    [change.moveSpeed, 'speed', 1],
  ];
  return parts
    .map(([by, name, digits]) => [by.toFixed(digits), name])
    .filter(([by]) => Number(by) !== 0)
    .map(
      ([by, name]) => `${by.startsWith('-') ? '' : '+'}${by}${name[0] === '%' ? '' : ' '}${name}`
    )
    .join(', ');
}

/** What a finished run hands to the Results scene. */
export interface RunResult {
  run: RunScore;
  /** The best run so far, this one included. */
  best: RunScore;
  isBest: boolean;
  /** The player ended it; the fortress did not fall. */
  gaveUp: boolean;
  /** Crowns earned with it, already paid. */
  crowns: number;
}

/** What a raid is played on, and the scene's own parts that it uses. */
export interface RaidStage {
  scene: Phaser.Scene;
  state: FortressState;
  terrain: readonly TerrainType[];
  /** The live roster; recruits join it. */
  heroes: readonly Hero[];
  heroSprites: ReadonlyMap<string, HeroSprite>;
  mapLayer: Phaser.GameObjects.Container;
  /** The part of the map layer under the heroes. */
  raiderLayer: Phaser.GameObjects.Container;
  uiLayer: Phaser.GameObjects.Container;
  mapCam: MapCamera;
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
  /** A card was taken: resources or heroes may have changed. */
  onLootTaken(): void;
  /** The fortress has fallen, or the player gave up. */
  onRunOver(result: RunResult): void;
  syncHeroes(): void;
  updateHud(): void;
  /** Where a hero is drawn. */
  heroPos(hero: Hero): Point;
  /** The tile of a hero in the sheet of characters. */
  heroFrame(hero: Hero): number;
  /** Whether a panel lies where the skills of the heroes are. */
  isPanelOpen(): boolean;
}

/**
 * The raid side of the Fortress scene: runs the waves and the breaks between them,
 * draws raiders and blows, moves the camera with the fight and owns the raid part
 * of the HUD. Created anew with each visit to the scene. Each break is saved, so
 * that a run survives a reload of the page; leaving the scene ends it.
 */
export class FortressRaid {
  /** The run under way; once it is over the scene moves on to the results. */
  private run: RunState | null = null;
  /** The best run before this one. */
  private bestBefore: RunScore | null = null;
  /** How far each unit is drawn from its true place, so that none covers another. */
  private offsets = new Map<string, Point>();
  private readonly raiderSprites = new Map<string, RaiderSprite>();
  private readonly effects: FightEffects;
  private readonly skillBar: SkillBar;
  private readonly heroBar: HeroSkillBar;
  private readonly hint: Phaser.GameObjects.Text;
  private readonly alert: Phaser.GameObjects.Text;
  private readonly nextWave: Button;
  private readonly giveUp: Button;
  private readonly loot: LootPrompt;
  private readonly speed: SpeedButton;
  /** How long "Give up" has been asking "Really?"; null while it does not. */
  private askedForMs: number | null = null;
  private readonly buildX: number;
  /** Why the last skill was refused, and the raid time until which to say so. */
  private refusal = { text: '', untilMs: 0 };
  /** The camera follows the fight until the player moves the map. */
  private following = false;
  private acc = 0;
  /** The upgrades bought so far; none can be bought while this scene is open. */
  private readonly bought = loadMeta().ranks;
  /** Whether a run could begin, as of the last look at the HUD outside of one. */
  private ready = false;

  constructor(
    private readonly stage: RaidStage,
    private readonly host: RaidHost
  ) {
    const { scene, uiLayer } = stage;
    this.effects = new FightEffects(scene, stage.mapLayer);
    this.skillBar = new SkillBar(scene, (id) => this.useSkill(id));
    this.heroBar = new HeroSkillBar(scene, (heroId) => this.useHeroSkill(heroId));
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
    this.loot = new LootPrompt(scene, (index) => this.takeLoot(index));
    this.speed = new SpeedButton(scene);
    this.buildX = stage.footer.build.x;
    uiLayer.add([
      this.skillBar.root,
      this.heroBar.root,
      this.nextWave,
      this.giveUp,
      this.speed.root,
      this.hint,
      this.alert,
    ]);
    uiLayer.add(this.loot.root);
  }

  /** Whether a run is under way, breaks included. */
  isActive(): boolean {
    return this.run !== null;
  }

  /** Whether raiders are being fought right now. */
  isFighting(): boolean {
    return !!this.run && !isBreak(this.run);
  }

  /** Whether the player has a card to take before the break goes on. */
  isChoosing(): boolean {
    return !!this.run && !this.run.over && this.run.cards !== null;
  }

  /** Whether a touch is not for the map: on a button over it, or while cards are open. */
  isOverButton(p: Point): boolean {
    const overGiveUp =
      this.giveUp.visible &&
      Math.abs(p.x - GIVE_UP.x) <= GIVE_UP.width / 2 &&
      Math.abs(p.y - GIVE_UP.y) <= GIVE_UP.height / 2;
    return (
      this.isChoosing() ||
      overGiveUp ||
      this.speed.contains(p) ||
      p.y >= GAME_HEIGHT - this.barHeight()
    );
  }

  /** Whether a raid could begin now. */
  canBegin(): boolean {
    return this.ready;
  }

  /** The wave before the break that is under way, or null. */
  breakAfterWave(): number | null {
    return this.run && isBreak(this.run) ? this.run.wave : null;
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

  /** How much of the bottom of the screen the skills cover. */
  barHeight(): number {
    return this.heroBar.root.visible ? GAME_HEIGHT - this.heroBar.top : 0;
  }

  /** How far a unit is drawn from its true place. */
  offset(unitId: string): Point {
    return this.offsets.get(unitId) ?? { x: 0, y: 0 };
  }

  /** The step a hero takes toward a raider, if one is under way. */
  chaseStep(hero: Hero): { to: number; frac: number } | null {
    return this.fighterOf(hero)?.step ?? null;
  }

  /** Whether a hero has fallen or fled in this run, and is out until its end. */
  isOut(hero: Hero): boolean {
    const fighter = this.fighterOf(hero);
    return !!fighter && !isStanding(fighter);
  }

  /** What to say of a hero who takes no orders now, or null. */
  noOrdersReason(hero: Hero): string | null {
    const fighter = this.fighterOf(hero);
    if (!fighter) return null;
    if (fighter.hp <= 0) return 'Fallen: back after this run';
    if (fighter.fled) return 'Fled: back after this run';
    return fighter.fleeing ? 'Fleeing: Rally turns them around' : null;
  }

  /** What a hero has from cards in this run. */
  wornBy(hero: Hero): Worn | undefined {
    return this.run?.worn.get(hero.id);
  }

  /** The upgrades that count now: a run keeps those it began with. */
  ranks(): Ranks {
    return this.run?.ranks ?? this.bought;
  }

  private fighterOf(hero: Hero): Fighter | undefined {
    return this.run?.raid.fighters.find((f) => f.hero === hero);
  }

  begin(): void {
    if (this.run) return;
    const { state, terrain, heroes } = this.stage;
    const run = startRun(state, terrain, heroes, randomSeed(), this.bought);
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
    this.syncRaid(this.run.raid);
    this.offerLoot(this.run);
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
    playSound(this.stage.scene, 'horn');
    this.following = true;
    this.refusal = { text: '', untilMs: 0 };
    this.clearRaiders();
    this.host.onWave();
    this.syncRaid(run.raid);
    this.host.updateHud();
  }

  /** The fight, or the clock of a break, in which the scene ticks the world. */
  update(dt: number): void {
    const { run } = this;
    if (!run || run.over) return;
    this.tickGiveUp(dt);
    this.loot.tick(dt);
    if (this.isChoosing()) return;
    // Faster means more steps, never longer ones, so the same fight ends the same.
    const { speed } = this.speed;
    if (this.following && this.isFighting()) this.followFight(run.raid, dt * speed);
    this.acc = Math.min(this.acc + dt * speed, STEP_MS * MAX_STEPS_PER_FRAME * speed);
    if (this.acc < STEP_MS) return;
    const { wave } = run;
    while (this.acc >= STEP_MS) {
      this.acc -= STEP_MS;
      const inBreak = isBreak(run);
      const events = tickRun(run, this.stage.state, this.stage.terrain, STEP_MS);
      playFight(this.stage.scene, events);
      this.showRaidEvents(run.raid, events);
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
      this.syncRaid(run.raid);
      this.host.updateHud();
      this.host.onTicked();
    }
  }

  private beginBreak(run: RunState): void {
    this.clearRaiders();
    this.syncRaid(run.raid);
    if (run.raid.outcome === 'won') playSound(this.stage.scene, 'waveWon');
    if (run.beaten > 0) recordRun(this.score(run));
    this.host.onBreak();
    saveRun(run);
    this.offerLoot(run);
  }

  /** Show the cards, if there are any to choose from. */
  private offerLoot(run: RunState): void {
    if (run.cards) this.loot.show(run.cards.map((card) => this.cardText(run, card)));
  }

  /** A tap on a card: the countdown of the break begins. */
  private takeLoot(index: number): void {
    const { run } = this;
    if (!run || !chooseCard(run, this.stage.state, index)) return;
    this.loot.hide();
    this.syncRaid(run.raid);
    saveRun(run);
    this.host.onLootTaken();
  }

  private cardText(run: RunState, card: LootCard): LootCardText {
    if (card.kind === 'resources') {
      return { title: 'Supplies', sub: `+${card.amount} resources` };
    }
    if (card.kind === 'supper') {
      const [heal, more] = [LOOT.supperHeal, LOOT.supperHealth].map((n) => Math.round(n * 100));
      return { title: 'Supper', sub: `All standing: ${heal}% healed, +${more}% full health` };
    }
    const { hero } = run.raid.fighters.find((f) => f.hero.id === card.heroId)!;
    if (card.kind === 'secondWind') {
      return { title: 'Second wind', sub: `${hero.name} comes back, half healed` };
    }
    const { gearId, rarity } = card;
    const change = findChange(hero, run.worn.get(hero.id), gearId, rarity, run.ranks);
    return { title: findName(card), sub: `${hero.name}: ${changeText(change)}`, rarity };
  }

  private finish(run: RunState, gaveUp = false): void {
    clearRun(); // first, so that no reload can bring back a run that was paid
    const crowns = payForRun(run.beaten);
    this.loot.hide();
    const score = this.score(run);
    // After a reload the record may be this very run's, so an equal one counts too.
    const isBest = score.waves > 0 && (!this.bestBefore || !isBetterRun(this.bestBefore, score));
    if (isBest) recordRun(score);
    this.syncRaid(run.raid);
    // After giving up, the screen stays as it is while it fades out.
    if (!gaveUp) {
      playSound(this.stage.scene, 'lost');
      this.host.updateHud();
    }
    const best = isBest ? score : (this.bestBefore ?? score);
    this.host.onRunOver({ run: score, best, isBest, gaveUp, crowns });
  }

  private score(run: RunState): RunScore {
    return { waves: run.beaten, timeMs: run.clockMs, felled: runFelled(run) };
  }

  private clearRaiders(): void {
    this.raiderSprites.forEach((s) => s.destroy());
    this.raiderSprites.clear();
    this.offsets.clear();
  }

  /** Show what happened in the fight; `big` numbers are for skills. */
  private showRaidEvents(raid: RaidState, events: readonly RaidEvent[], big = false): void {
    for (const event of events) {
      if (event.type === 'arrowShot' || event.type === 'struckOver') {
        const from = this.stage.heroSprites.get(event.heroId);
        const to = this.raiderPos(raid, event.raiderId);
        if (!from || !to) continue;
        if (event.type === 'arrowShot') this.effects.arrow(from, to);
        else this.effects.thrust(from, to);
      } else if (event.type === 'structureBroken') {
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
    if (effect.kind === 'strike') {
      const targets = events.flatMap((e) =>
        e.type === 'raiderHit' ? (this.raiderPos(raid, e.raiderId) ?? []) : []
      );
      this.effects.volley(this.strongholdPos(), (effect.range + 0.5) * CELL, targets);
    } else {
      this.effects.rally(
        events.flatMap((e) =>
          e.type === 'heroCheered' || e.type === 'heroHealed'
            ? (this.stage.heroSprites.get(e.heroId) ?? [])
            : []
        )
      );
    }
    playSound(this.stage.scene, effect.kind === 'strike' ? 'volley' : 'rally');
    playFight(this.stage.scene, events);
    this.showRaidEvents(raid, events, true);
    this.syncRaid(raid);
    this.host.updateHud();
  }

  /** A tap on the button of a hero. */
  private useHeroSkill(heroId: string): void {
    const raid = this.run?.raid;
    const fighter = raid?.fighters.find((f) => f.hero.id === heroId);
    const events = raid && useHeroSkill(raid, heroId);
    if (!raid || !fighter || !events) return;
    const { effect } = heroSkill(fighter.hero);
    const at = this.host.heroPos(fighter.hero);
    this.effects.reach(
      at,
      (effect.range + 0.5) * CELL,
      effect.kind === 'strike' ? HEX.gold : effect.kind === 'mend' ? HEX.heroHealth : HEX.heroMorale
    );
    if (effect.kind === 'strike') {
      for (const e of events) {
        const to = e.type === 'raiderHit' && this.raiderPos(raid, e.raiderId);
        if (to) this.effects.thrust(at, to);
      }
    } else {
      playSound(this.stage.scene, 'rally');
      const reached = new Set(events.flatMap((e) => ('heroId' in e ? [e.heroId] : [])));
      this.effects.rally([...reached].flatMap((id) => this.stage.heroSprites.get(id) ?? []));
    }
    playFight(this.stage.scene, events);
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
      points = raid.fighters.filter(inFight).map((f) => this.host.heroPos(f.hero));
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

  /** Outside of a fight: draw heroes who share a spot a little apart. */
  spreadHeroes(): void {
    const standing = this.stage.heroes.filter((h) => !this.isOut(h));
    this.drawApart(new Map(standing.map((h) => [h.id, this.truePos(h)])));
  }

  /** Where a hero is by the rules, without the shift of the drawing. */
  private truePos(hero: Hero): Point {
    const { x, y } = this.host.heroPos(hero);
    const shifted = this.offset(hero.id);
    return { x: x - shifted.x, y: y - shifted.y };
  }

  private drawApart(at: ReadonlyMap<string, Point>): void {
    const apart = spreadApart([...at.values()]);
    this.offsets = new Map(
      [...at].map(([id, p], i) => [id, { x: apart[i].x - p.x, y: apart[i].y - p.y }])
    );
  }

  /** Draw everybody where they are now, a little apart where they would overlap. */
  private syncRaid(raid: RaidState): void {
    const { scene, state, raiderLayer, heroSprites } = this.stage;
    const at = new Map<string, Point>();
    for (const f of raid.fighters) {
      if (isStanding(f)) at.set(f.hero.id, this.truePos(f.hero));
    }
    for (const r of raid.raiders) {
      if (r.hp > 0) at.set(r.id, stepPos(state.cols, r.col, r.row, r.step));
    }
    this.drawApart(at);

    this.host.syncHeroes();
    for (const f of raid.fighters) {
      heroSprites.get(f.hero.id)?.setCondition(f, this.isFighting() && isShielded(raid, f));
    }
    for (const raider of raid.raiders) {
      let sprite = this.raiderSprites.get(raider.id);
      const pos = at.get(raider.id);
      if (!pos) {
        sprite?.destroy();
        this.raiderSprites.delete(raider.id);
        continue;
      }
      if (!sprite) {
        sprite = new RaiderSprite(scene, raider, PAWN_RADIUS);
        raiderLayer.add(sprite);
        this.raiderSprites.set(raider.id, sprite);
      }
      const { x, y } = this.offset(raider.id);
      sprite.sync(pos.x + x, pos.y + y, raider);
    }
  }

  /** A short jolt on whoever takes a blow. */
  private flashPawn(sprite: Phaser.GameObjects.Container | undefined): void {
    if (!sprite) return;
    this.stage.scene.tweens.add({ targets: sprite, scale: { from: 1.25, to: 1 }, duration: 160 });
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
    // Beside the sound button, however long the line gets.
    hudText.setScale(Math.min(1, (HUD_RIGHT - HUD_LEFT) / Math.max(1, hudText.width)));
    hudText.setX(Math.min(GAME_WIDTH / 2, HUD_RIGHT - hudText.displayWidth / 2));
    this.updateAlert();

    footer.back.setVisible(!run);
    footer.raid.setVisible(!run);
    const choosing = this.isChoosing();
    footer.build.setVisible(!fighting && !choosing).setX(inBreak ? BUILD_X_IN_BREAK : this.buildX);
    this.nextWave
      .setVisible(inBreak && !choosing)
      .setEnabled(!!run && run.breakLeftMs <= WAVES.breakMs - NEXT_WAVE_LOCK_MS);
    this.giveUp.setVisible(!!run);
    this.skillBar.setVisible(fighting);
    this.speed.setFighting(fighting);
    this.heroBar.setVisible(fighting && !this.host.isPanelOpen());
    if (run && fighting) {
      const { raid } = run;
      this.heroBar.sync(
        raid.fighters.map((f) => ({
          id: f.hero.id,
          frame: this.host.heroFrame(f.hero),
          skill: heroSkill(f.hero).name,
          reach: skillReach(raid, f),
          lock: skillLock(f),
        }))
      );
      for (const id of FORTRESS_SKILL_IDS) this.skillBar.setCooldown(id, skillCooldownMs(raid, id));
      this.hint.setText(raid.clockMs < this.refusal.untilMs ? this.refusal.text : '');
      return;
    }
    if (inBreak) {
      const bonus = choosing ? 0 : earlyBonus(run);
      this.hint.setText(bonus > 0 ? `Now: +${bonus} resources` : '');
      return;
    }

    this.ready = canStartRaid(state, this.stage.terrain);
    footer.raid.setEnabled(this.ready);
    this.hint.setText('');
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
      const wave = `${waveToughness(run.seed, run.wave + 1) > 1 ? 'Tougher wave' : 'Wave'} ${run.wave + 1}`;
      const next = run.cards ? `${wave} waits` : `${wave} in ${Math.ceil(run.breakLeftMs / 1000)}`;
      this.alert.setColor(COLORS.gold).setText(`${last}\n${next}`);
      return;
    }
    const occupation = run && !run.over ? occupationLeftMs(run.raid) : null;
    this.alert
      .setColor(COLORS.danger)
      .setText(occupation === null ? '' : `The fortress falls in ${Math.ceil(occupation / 1000)}`);
  }
}
