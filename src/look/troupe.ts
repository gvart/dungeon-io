/**
 * Brings the figures of the rules to life: how they walk, turn, strike, flash and
 * fall between two ticks. Pure: no engine, and it draws nothing. The rules say after
 * each tick where everybody is ({@link Troupe.observe}); {@link Troupe.pawns} then
 * gives, for any moment in between, what a {@link MapView} is to draw.
 */
import type { SeenGear } from './gear';
import type { Pawn, RaiderKind, Work } from './MapView';
import type { Hero } from '../systems/hero';
import type { TerrainType } from '../systems/terrain';
import { inRanks, pawnTurn, type Point, rest, type Walk, walkTo } from './motion';

const BLOW_MS = 380;
/** From one blow of an axe or hammer to the next, while a hero works. */
const WORK_MS = 900;
const FLASH_MS = 160;
const FALL_MS = 500;
/** How long the fallen lie there before they are gone. */
const LIE_MS = 400;
/** Nobody walks this far in one tick, in cells: whoever does was put there. */
const LEAP = 1.5;
/** Every other figure stands this much out of line, or a full line could only push sideways. */
const OUT_OF_LINE = 0.12;
/** How long a figure takes to get most of the way to its place in the band. */
const SETTLE_MS = 260;
/** Nobody stands closer to one of his own side than this, if there is room, in cells. */
const ELBOW_ROOM = 0.75;
const ELBOW_MS = 45;
/** Nor further than this from where the rules have him. */
const FURTHEST = 1.5;

/** A hero or raider, as the rules see it after a tick. */
export interface Member {
  id: string;
  side: 'ours' | 'theirs';
  /** In cells, part of the way into the next one while it walks. */
  at: Point;
  hp: number;
  maxHp: number;
  /** Time until the next blow, and from one blow to the next; without them it never strikes. */
  cooldownMs?: number;
  intervalMs?: number;
  /** Stays where it fell, instead of being gone after a moment. */
  stays?: boolean;
  /** Without a bar, such as a hero between two raids. */
  unhurt?: boolean;
  kind?: RaiderKind;
  /** What a hero is busy with, and the middle of the cell where. */
  work?: Work;
  workAt?: Point;
  gear?: SeenGear;
  guard?: boolean;
  morale?: number;
  alarm?: boolean;
}

interface Shown extends Walk {
  member: Member;
  turn: number;
  blowMs: number;
  workMs: number;
  flashMs: number;
  fallMs: number;
  /** Where it stands beside its place, and where it should, if several share a cell. */
  off: Point;
  offGoal: Point;
  /** How much of that is for being out of line. */
  nudge: number;
}

const isUp = (s: Shown): boolean => s.member.hp > 0;

/**
 * Ranks are counted cell by cell, so bands on neighbouring cells would stand in each
 * other. This moves the figures as they are seen, a little at a time: moving their
 * places in the ranks instead makes them twitch.
 */
function makeRoom(band: readonly Shown[], dtMs: number): void {
  const push = (1 - Math.exp(-dtMs / ELBOW_MS)) / 2;
  for (let i = 0; i < band.length; i++) {
    for (let k = i + 1; k < band.length; k++) {
      const [a, b] = [band[i], band[k]];
      const x = b.to.x + b.off.x - a.to.x - a.off.x;
      const z = b.to.z + b.off.z - a.to.z - a.off.z;
      const apart = Math.hypot(x, z);
      if (apart >= ELBOW_ROOM) continue;
      // Two on the very same spot part sideways.
      const [wayX, wayZ] = apart > 0.001 ? [x / apart, z / apart] : [1, 0];
      const by = (ELBOW_ROOM - apart) * push;
      a.off.x -= wayX * by;
      a.off.z -= wayZ * by;
      b.off.x += wayX * by;
      b.off.z += wayZ * by;
    }
  }
  for (const { off } of band) {
    const shrink = Math.min(1, FURTHEST / (Math.hypot(off.x, off.z) || 1));
    off.x *= shrink;
    off.z *= shrink;
  }
}

export class Troupe {
  private readonly shown = new Map<string, Shown>();
  private arrivals = 0;

  /** Take over where everybody is after a tick. Who is not in the list any more is gone. */
  observe(members: readonly Member[]): void {
    const here = new Set(members.map((m) => m.id));
    for (const id of this.shown.keys()) if (!here.has(id)) this.shown.delete(id);
    for (const m of members) {
      const s = this.shown.get(m.id);
      if (!s || Math.hypot(m.at.x - s.to.x, m.at.z - s.to.z) > LEAP) {
        this.shown.set(m.id, this.arrive(m, s));
        continue;
      }
      // Who has fallen lies still, and does not go over its last step again.
      if (m.hp > 0) walkTo(s, m.at);
      else rest(s);
      // A cooldown that starts anew means that a blow was struck just now.
      const before = s.member.cooldownMs ?? 0;
      const now = m.cooldownMs ?? 0;
      if (m.hp > 0 && now > before && now > (m.intervalMs ?? Infinity) / 2) s.blowMs = 0;
    }
    this.refresh(members);
    for (const side of ['ours', 'theirs'] as const) {
      const up = this.standing(side);
      inRanks(up.map((s) => s.trail)).forEach(({ x, z }, i) => {
        // Whoever has his place to himself stands right on it.
        up[i].offGoal = { x, z: x || z ? z - up[i].nudge : z };
      });
    }
  }

  /** Take over what changed between two ticks, such as health after a skill. */
  refresh(members: readonly Member[]): void {
    for (const m of members) {
      const s = this.shown.get(m.id);
      if (!s) continue;
      if (m.hp > 0) s.fallMs = 0;
      s.member = m;
    }
  }

  private arrive(member: Member, before?: Shown): Shown {
    return {
      member,
      from: member.at,
      to: member.at,
      turn: before?.turn ?? 0,
      walked: 0,
      walking: false,
      blowMs: BLOW_MS,
      workMs: 0,
      flashMs: 0,
      fallMs: 0,
      off: { x: 0, z: 0 },
      offGoal: { x: 0, z: 0 },
      nudge: before?.nudge ?? (this.arrivals++ % 2) * OUT_OF_LINE,
      trail: [member.at],
    };
  }

  private standing(side: Member['side']): Shown[] {
    return [...this.shown.values()].filter((s) => s.member.side === side && isUp(s));
  }

  /** Light up after a hit. */
  hit(id: string): void {
    const s = this.shown.get(id);
    if (s) s.flashMs = FLASH_MS;
  }

  /** Who is down by now falls only after a while, when the arrow lands. */
  fallIn(id: string, ms: number): void {
    const s = this.shown.get(id);
    if (s) s.fallMs = -ms;
  }

  /** Where the eye sees it after the last tick, or nothing if it is not there. */
  spot(id: string): Point | null {
    const s = this.shown.get(id);
    return s ? { x: s.to.x + s.off.x, z: s.to.z + s.off.z } : null;
  }

  age(dtMs: number): void {
    const share = 1 - Math.exp(-dtMs / SETTLE_MS);
    for (const s of this.shown.values()) {
      s.blowMs += dtMs;
      s.flashMs = Math.max(0, s.flashMs - dtMs);
      if (!isUp(s)) s.fallMs += dtMs;
      const busy = isUp(s) && s.member.work && !s.walking;
      s.workMs = busy ? s.workMs + dtMs : 0;
      if (s.workMs >= WORK_MS) {
        s.workMs %= WORK_MS;
        s.blowMs = 0;
      }
      s.off.x += (s.offGoal.x - s.off.x) * share;
      s.off.z += (s.offGoal.z - s.off.z) * share;
    }
    for (const side of ['ours', 'theirs'] as const) makeRoom(this.standing(side), dtMs);
  }

  /** What to draw at `share` of the way from the last tick to the next, with one hero chosen or none. */
  pawns(share: number, selected: string | null): { heroes: Pawn[]; raiders: Pawn[] } {
    const places = (side: Member['side']) => this.standing(side).map((s) => s.to);
    const [ours, theirs] = [places('ours'), places('theirs')];
    const heroes: Pawn[] = [];
    const raiders: Pawn[] = [];
    for (const s of this.shown.values()) {
      const m = s.member;
      const own = m.side === 'ours';
      const up = isUp(s);
      if (!up && !m.stays && s.fallMs > FALL_MS + LIE_MS) continue;
      // Foes come first; only with none about does a hero look at his work.
      if (up) {
        const turned = pawnTurn(s.turn, s, own ? theirs : ours);
        s.turn = turned === s.turn && m.workAt ? pawnTurn(s.turn, s, [m.workAt]) : turned;
      }
      // Raiders come in bands: their bars only show once they are hurt.
      const bar = up && !m.unhurt && (own || m.hp < m.maxHp);
      (own ? heroes : raiders).push({
        x: s.from.x + (s.to.x - s.from.x) * share + s.off.x,
        z: s.from.z + (s.to.z - s.from.z) * share + s.off.z,
        turn: s.turn,
        walked: s.walking ? s.walked : null,
        strike: up && s.blowMs < BLOW_MS ? s.blowMs / BLOW_MS : 0,
        flash: s.flashMs / FLASH_MS,
        health: bar ? m.hp / m.maxHp : null,
        fallen: up ? 0 : Math.min(1, Math.max(0, s.fallMs / FALL_MS)),
        selected: m.id === selected,
        kind: m.kind,
        work: up ? m.work : undefined,
        ...m.gear,
        guard: up && m.guard,
        morale: m.morale,
        alarm: up && m.alarm,
      });
    }
    return { heroes, raiders };
  }
}

/** What a hero is busy with between two fights, from his task. */
export function dutyOf(
  hero: Pick<Hero, 'task'>,
  terrainAt: (col: number, row: number) => TerrainType | null
): Pick<Member, 'work' | 'workAt' | 'guard'> {
  const { kind, targetCol: col, targetRow: row } = hero.task;
  if (kind === 'guard') return { guard: true };
  if ((kind !== 'gather' && kind !== 'assistBuild') || col === undefined || row === undefined) {
    return {};
  }
  const gathers = terrainAt(col, row) === 'rock' ? 'miner' : 'woodcutter';
  return {
    work: kind === 'assistBuild' ? 'builder' : gathers,
    workAt: { x: col + 0.5, z: row + 0.5 },
  };
}
