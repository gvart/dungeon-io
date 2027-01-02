/**
 * The style test at `?look=1`: one raid in the new look, on a page of its own. It
 * is loaded only there, so the game itself does not get heavier, and it never
 * writes to a save. `?look=1&mine=1` shows it in a copy of the own fortress.
 */
import Phaser from 'phaser';
import { RAID_RULES } from '../data/enemies';
import { FORTRESS_SKILLS } from '../data/fortressSkills';
import { canDraw } from './canDraw';
import { isHeroUp, placeOf, type Point } from './motion';
import {
  castSkill,
  type Fighter,
  raidersLeft,
  type RaidEvent,
  skillCooldownMs,
  tickRaid,
} from '../systems/raid';
import { commandMove } from '../systems/task';
import { HudScene, type HudPort } from './HudScene';
import { type Arrow, MapView } from './MapView';
import type { NumberAt } from './numbers';
import { createTestFight, type TestFight } from './testFight';
import { type Member, Troupe } from './troupe';

/** The skill buttons at the lower edge with the gap above them, in CSS pixels. */
const BUTTONS_HIGH = 84;
const STEP_MS = 100;
/** How long the reason for a refused skill is shown. */
const REFUSAL_MS = 2000;
const MAX_STEPS = 5;
const ARROW_MS = 450;
const RESULTS = { won: 'Raid beaten!', lost: 'Fortress lost', withdrawn: 'They gave up' };

interface FlyingArrow extends Arrow {
  ageMs: number;
}

class StyleTest implements HudPort {
  private fight!: TestFight;
  private view!: MapView;
  private troupe = new Troupe();
  private arrows: FlyingArrow[] = [];
  private landing: { events: RaidEvent[]; inMs: number }[] = [];
  private acc = 0;
  private selected: string | null = null;
  /** Why the last skill was refused, and for how much longer to say so. */
  private refusal = { text: '', leftMs: 0 };
  /** The camera follows the fight until the player moves it. */
  private follow = true;
  private size = { w: 1, h: 1 };
  readonly hud = new HudScene(this);

  constructor(
    private readonly host: HTMLElement,
    private readonly own: boolean
  ) {
    this.start();
  }

  private start(): void {
    this.view?.canvas.remove();
    this.view?.dispose();
    this.fight = createTestFight(this.own ? localStorage : undefined);
    this.view = new MapView(this.fight.state, this.fight.terrain);
    this.view.setDusk(1);
    this.view.canvas.style.cssText += ';position:absolute;inset:0;z-index:0';
    this.host.prepend(this.view.canvas);
    this.troupe = new Troupe();
    this.arrows = [];
    this.landing = [];
    this.acc = 0;
    this.selected = null;
    this.refusal = { text: '', leftMs: 0 };
    this.follow = true;
    this.fit();
    const hold = this.hold();
    this.view.lookAt(hold.x, hold.z);
    this.troupe.observe(this.members());
  }

  private hold(): { x: number; z: number } {
    const { state, raid } = this.fight;
    const cell = raid.distance.indexOf(0);
    return { x: (cell % state.cols) + 0.5, z: Math.floor(cell / state.cols) + 0.5 };
  }

  // --- HudPort --------------------------------------------------------------

  tick(dtMs: number): void {
    const { raid, state, terrain } = this.fight;
    this.acc = Math.min(this.acc + dtMs, STEP_MS * MAX_STEPS);
    while (this.acc >= STEP_MS) {
      this.acc -= STEP_MS;
      const events = tickRaid(raid, state, terrain, STEP_MS);
      this.troupe.observe(this.members());
      this.react(events);
    }
    this.age(dtMs);
    this.refusal.leftMs -= dtMs;
    this.draw();
    const cooldowns: Record<string, number> = {};
    for (const id of Object.keys(FORTRESS_SKILLS)) cooldowns[id] = skillCooldownMs(raid, id);
    this.hud.show({
      raidersLeft: raidersLeft(raid),
      heroesUp: raid.fighters.filter(isHeroUp).length,
      cooldowns,
      result: raid.outcome && RESULTS[raid.outcome],
      hint: this.refusal.leftMs > 0 ? this.refusal.text : '',
    });
  }

  tap(x: number, y: number): void {
    const hero = this.heroNear(x, y);
    if (hero) {
      this.selected = this.selected === hero.hero.id ? null : hero.hero.id;
      return;
    }
    const at = this.view.groundAt(x, y);
    const mover = this.fight.raid.fighters.find((f) => f.hero.id === this.selected && f.hp > 0);
    if (!at || !mover) return;
    const { state, terrain } = this.fight;
    if (commandMove(state, terrain, mover.hero, Math.floor(at.x), Math.floor(at.z))) {
      this.selected = null;
    }
  }

  /** The standing hero whose chest is closest to a screen point, within a thumb's width. */
  private heroNear(x: number, y: number): Fighter | null {
    let best: Fighter | null = null;
    let nearest = 26;
    for (const f of this.fight.raid.fighters.filter(isHeroUp)) {
      const at = this.troupe.spot(f.hero.id);
      if (!at) continue;
      const p = this.view.screenAt(at.x, 0.5, at.z);
      const apart = Math.hypot(p.x - x, p.y - y);
      if (apart < nearest) [best, nearest] = [f, apart];
    }
    return best;
  }

  drag(fromX: number, fromY: number, toX: number, toY: number): void {
    this.follow = false;
    this.view.pan(fromX, fromY, toX, toY);
  }

  zoom(factor: number, x: number, y: number): void {
    this.follow = false;
    this.view.zoomBy(factor, x, y);
  }

  resize(width: number, height: number): void {
    this.size = { w: width, h: height };
    this.fit();
  }

  private fit(): void {
    this.view.resize(this.size.w, this.size.h);
    this.view.leaveRoom(0, BUTTONS_HIGH);
  }

  cast(skillId: string): void {
    const { raid, state } = this.fight;
    const events = castSkill(raid, state, skillId);
    if (!events) {
      // While a skill cools down its button says so itself.
      if (raid.outcome || skillCooldownMs(raid, skillId) > 0) return;
      const { refusal, refusalAllDown } = FORTRESS_SKILLS[skillId];
      const text = raid.fighters.some(isHeroUp) ? refusal : (refusalAllDown ?? refusal);
      this.refusal = { text, leftMs: REFUSAL_MS };
      return;
    }
    this.refusal = { text: '', leftMs: 0 };
    this.troupe.refresh(this.members());
    if (skillId !== 'volley') {
      this.react(events);
      return;
    }
    // The rules count the hits at once; the eye sees them when the arrows land.
    this.rainArrows(events);
    this.landing.push({ events, inMs: ARROW_MS });
    for (const event of events) {
      if (event.type === 'raiderFell') this.troupe.fallIn(event.raiderId, ARROW_MS);
    }
  }

  leave(): void {
    window.location.search = '';
  }

  again(): void {
    this.start();
  }

  // --- From the rules to the eye ----------------------------------------------

  private rainArrows(events: readonly RaidEvent[]): void {
    for (const event of events) {
      if (event.type !== 'raiderHit') continue;
      const at = this.troupe.spot(event.raiderId);
      if (!at) continue;
      for (const [dx, dz, late] of [
        [-0.2, 0.1, 0],
        [0.18, -0.12, 90],
        [0.02, 0.22, 170],
      ]) {
        this.arrows.push({
          x: at.x + dx,
          y: 9,
          z: at.z + dz,
          ageMs: -late,
        });
      }
    }
  }

  /** Everybody in the fight, as the rules have it now. */
  private members(): Member[] {
    const { raid, state } = this.fight;
    return [
      ...raid.fighters.map(
        (f): Member => ({
          id: f.hero.id,
          side: 'ours',
          at: placeOf(f.hero, f.step ?? f.hero.task, state.cols),
          hp: f.hp,
          maxHp: f.maxHp,
          cooldownMs: f.cooldownMs,
          intervalMs: RAID_RULES.heroAttackIntervalMs,
        })
      ),
      ...raid.raiders.map(
        (r): Member => ({
          id: r.id,
          side: 'theirs',
          at: placeOf(r, r.step, state.cols),
          hp: r.hp,
          maxHp: r.def.hp,
          cooldownMs: r.cooldownMs,
          intervalMs: r.def.attackIntervalMs,
        })
      ),
    ];
  }

  private react(events: readonly RaidEvent[]): void {
    // Blows that fall together become one number, or nine raiders bury a hero in sixes.
    const sums = new Map<
      string,
      { damage: number; colour: 'paper' | 'goldLight' | 'theirsLight' }
    >();
    for (const event of events) {
      if (event.type === 'structureBroken') {
        this.view.syncStructures();
      } else if (event.type === 'structureHit') {
        const { cols } = this.fight.state;
        const at = { x: (event.cell % cols) + 0.5, z: Math.floor(event.cell / cols) + 0.5 };
        this.number(at, { key: `cell ${event.cell}`, amount: event.damage, colour: 'mist' });
      } else if (event.type === 'heroHit' || event.type === 'raiderHit') {
        const ours = event.type === 'heroHit';
        const id = ours ? event.heroId : event.raiderId;
        const sum = sums.get(id) ?? { damage: 0, colour: ours ? 'theirsLight' : 'paper' };
        sum.damage += event.damage;
        if (event.type === 'raiderHit' && event.crit) sum.colour = 'goldLight';
        sums.set(id, sum);
      } else if (event.type === 'heroHealed') {
        const at = this.troupe.spot(event.heroId);
        const key = `heal ${event.heroId}`;
        if (at) this.number(at, { key, amount: event.amount, before: '+', colour: 'heal' });
      }
    }
    for (const [id, { damage, colour }] of sums) {
      const at = this.troupe.spot(id);
      if (!at) continue;
      this.troupe.hit(id);
      const after = colour === 'goldLight' ? '!' : undefined;
      this.number(at, { key: id, amount: damage, after, colour });
    }
  }

  private number(at: Point, what: Omit<NumberAt, 'x' | 'y'>): void {
    // Clear of the health bar, which says more.
    this.hud.showNumber({ ...what, ...this.view.screenAt(at.x, 2.15, at.z) });
  }

  private age(dtMs: number): void {
    this.troupe.age(dtMs);
    for (const l of this.landing) {
      l.inMs -= dtMs;
      if (l.inMs <= 0) this.react(l.events);
    }
    this.landing = this.landing.filter((l) => l.inMs > 0);
    for (const a of this.arrows) {
      a.ageMs += dtMs;
      a.y = Math.max(0, 9 * (1 - Math.max(0, a.ageMs) / ARROW_MS));
    }
    this.arrows = this.arrows.filter((a) => a.ageMs < ARROW_MS + 350);
    if (this.follow) this.followFight(dtMs);
  }

  /** Glide to a point between the stronghold and the raiders nearest to it. */
  private followFight(dtMs: number): void {
    const hold = this.hold();
    const near = this.fight.raid.raiders
      .filter((r) => r.hp > 0)
      .flatMap((r) => this.troupe.spot(r.id) ?? [])
      .sort(
        (a, b) => Math.hypot(a.x - hold.x, a.z - hold.z) - Math.hypot(b.x - hold.x, b.z - hold.z)
      )
      .slice(0, 4);
    const sum = near.reduce((t, p) => ({ x: t.x + p.x, z: t.z + p.z }), { x: 0, z: 0 });
    const goal = near.length
      ? { x: (hold.x + sum.x / near.length) / 2, z: (hold.z + sum.z / near.length) / 2 }
      : hold;
    this.view.glideTo(goal.x, goal.z, 1 - Math.exp(-dtMs / 700));
  }

  private draw(): void {
    const { heroes, raiders } = this.troupe.pawns(this.acc / STEP_MS, this.selected);
    this.view.render(heroes, raiders, this.arrows);
  }

  /** For measuring from outside the page. */
  stats(): object {
    const { raid } = this.fight;
    const { x, z } = this.troupe.spot(raid.fighters[0].hero.id)!;
    return {
      ...this.view.stats(),
      clockMs: raid.clockMs,
      outcome: raid.outcome,
      firstHero: this.view.screenAt(x, 0.5, z),
    };
  }
}

export async function startStyleTest(host: HTMLElement): Promise<void> {
  if (!canDraw(host)) return;
  const font = new FontFace('Fortgion Pixel', 'url(assets/fonts/FortgionPixel.ttf)');
  document.fonts.add(await font.load());
  host.style.position = 'fixed';
  host.style.inset = '0';
  const test = new StyleTest(host, new URLSearchParams(window.location.search).has('mine'));
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: host,
    transparent: true,
    pixelArt: true,
    scale: { mode: Phaser.Scale.RESIZE },
    scene: test.hud,
  });
  game.canvas?.style.setProperty('position', 'absolute');
  Object.assign(window, { styleTest: test });
}
