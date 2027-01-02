import type { RaidEvent } from '../systems/raid';
import { type Arrow, type MapView } from './MapView';
import type { Point } from './motion';
import type { NumberAt } from './numbers';
import { Troupe } from './troupe';

/** How long the arrows of a volley fall, and from how high. */
const RAIN_MS = 450;
const RAIN_HEIGHT = 9;
/** How long one arrow or spear of a hero takes, and how long arrows stick. */
const SHOT_MS = 180;
const STICK_MS = 350;
/** Three arrows for each raider hit: beside him, and how much later. */
const RAIN: readonly (readonly [number, number, number])[] = [
  [-0.2, 0.1, 0],
  [0.18, -0.12, 90],
  [0.02, 0.22, 170],
];
/** Numbers begin clear of the health bar, which says more. */
const NUMBER_HEIGHT = 2.15;

/** An arrow on its way. Before its time (`ageMs` below 0) it waits at its beginning. */
interface FlyingArrow {
  from: Arrow;
  to: Arrow;
  ageMs: number;
  flightMs: number;
}

/** A number to show, and where on the screen, in CSS pixels. */
export type ShowNumber = (number: NumberAt) => void;

/** What the eye sees of a fight on a {@link MapView}: figures, blows, arrows, numbers. */
export class Battle {
  readonly troupe = new Troupe();
  private arrows: FlyingArrow[] = [];
  private landing: { events: readonly RaidEvent[]; inMs: number }[] = [];

  constructor(
    private readonly view: MapView,
    private readonly cols: number,
    private readonly showNumber: ShowNumber
  ) {}

  /** Blows and healing, as they happen. */
  react(events: readonly RaidEvent[]): void {
    // Blows that fall together become one number, or nine raiders bury a hero in sixes.
    const sums = new Map<
      string,
      { damage: number; colour: 'paper' | 'goldLight' | 'theirsLight' }
    >();
    for (const event of events) {
      if (event.type === 'structureHit') {
        const at = {
          x: (event.cell % this.cols) + 0.5,
          z: Math.floor(event.cell / this.cols) + 0.5,
        };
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
      } else if (event.type === 'heroCheered') {
        this.troupe.hit(event.heroId);
      } else if (event.type === 'arrowShot' || event.type === 'struckOver') {
        this.shoot(event.heroId, event.raiderId);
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

  /** The rules count the hits of a volley at once; the eye sees them when the arrows land. */
  volley(events: readonly RaidEvent[]): void {
    for (const event of events) {
      if (event.type === 'raiderFell') this.troupe.fallIn(event.raiderId, RAIN_MS);
      const at = event.type === 'raiderHit' && this.troupe.spot(event.raiderId);
      if (!at) continue;
      for (const [dx, dz, lateMs] of RAIN) {
        const to = { x: at.x + dx, y: 0, z: at.z + dz };
        const from = { ...to, y: RAIN_HEIGHT };
        this.arrows.push({ from, to, ageMs: -lateMs, flightMs: RAIN_MS });
      }
    }
    this.landing.push({ events, inMs: RAIN_MS });
  }

  private shoot(heroId: string, raiderId: string): void {
    const from = this.troupe.spot(heroId);
    const to = this.troupe.spot(raiderId);
    if (!from || !to) return;
    const way = { x: to.x - from.x, y: -0.5, z: to.z - from.z };
    this.arrows.push({
      from: { ...from, y: 1.1, way },
      to: { ...to, y: 0.6, way },
      ageMs: 0,
      flightMs: SHOT_MS,
    });
  }

  private number(at: Point, what: Omit<NumberAt, 'x' | 'y'>): void {
    this.showNumber({ ...what, ...this.view.screenAt(at.x, NUMBER_HEIGHT, at.z) });
  }

  age(dtMs: number): void {
    this.troupe.age(dtMs);
    for (const l of this.landing) {
      l.inMs -= dtMs;
      if (l.inMs <= 0) this.react(l.events);
    }
    this.landing = this.landing.filter((l) => l.inMs > 0);
    for (const a of this.arrows) a.ageMs += dtMs;
    this.arrows = this.arrows.filter((a) => a.ageMs < a.flightMs + STICK_MS);
  }

  /** Draw the moment at `share` of the way from the last tick to the next. */
  draw(share: number, selected: string | null): void {
    const { heroes, raiders } = this.troupe.pawns(share, selected);
    this.view.render(heroes, raiders, this.arrows.map(arrowNow));
  }
}

function arrowNow({ from, to, ageMs, flightMs }: FlyingArrow): Arrow {
  const t = Math.min(1, Math.max(0, ageMs / flightMs));
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    z: from.z + (to.z - from.z) * t,
    way: from.way,
  };
}
