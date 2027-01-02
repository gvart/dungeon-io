import { describe, expect, it } from 'vitest';
import { dutyOf, type Member, Troupe } from './troupe';

const hero = (more: Partial<Member> = {}): Member => ({
  id: 'h',
  side: 'ours',
  at: { x: 5.5, z: 5.5 },
  hp: 50,
  maxHp: 100,
  cooldownMs: 0,
  intervalMs: 1000,
  ...more,
});
const raider = (more: Partial<Member> = {}): Member =>
  hero({ id: 'r', side: 'theirs', at: { x: 6.5, z: 5.5 }, hp: 40, maxHp: 40, ...more });

/** A troupe that has seen these one after the other. */
const after = (...ticks: Member[][]): Troupe => {
  const troupe = new Troupe();
  for (const members of ticks) troupe.observe(members);
  return troupe;
};

describe('Troupe', () => {
  it('walks between two ticks and stands afterwards', () => {
    const troupe = after([hero()], [hero({ at: { x: 5.7, z: 5.5 } })]);
    const [half] = troupe.pawns(0.5, null).heroes;
    expect(half.x).toBeCloseTo(5.6);
    expect(half.walked).toBeCloseTo(0.2);
    troupe.observe([hero({ at: { x: 5.7, z: 5.5 } })]);
    expect(troupe.pawns(0.5, null).heroes[0].walked).toBeNull();
  });

  it('does not slide across the map to where somebody was put', () => {
    const troupe = after([hero()], [hero({ at: { x: 12.5, z: 5.5 } })]);
    expect(troupe.pawns(0, null).heroes[0]).toMatchObject({ x: 12.5, walked: null });
  });

  it('strikes when a cooldown starts anew, for a moment', () => {
    const troupe = after([hero({ cooldownMs: 50 })], [hero({ cooldownMs: 1000 })]);
    troupe.age(190);
    expect(troupe.pawns(0, null).heroes[0].strike).toBeCloseTo(0.5);
    troupe.age(200);
    expect(troupe.pawns(0, null).heroes[0].strike).toBe(0);
  });

  it('keeps bands on neighbouring cells out of each other, at any frame rate', () => {
    const band = [6.5, 7.5].flatMap((x) =>
      [0, 1, 2].map((i) => raider({ id: `${x}-${i}`, at: { x, z: 5.5 } }))
    );
    for (const frameMs of [16, 50]) {
      const troupe = after(band);
      for (let ms = 0; ms < 2000; ms += frameMs) troupe.age(frameMs);
      const { raiders } = troupe.pawns(0, null);
      raiders.forEach((a, i) => {
        expect(Math.hypot(a.x - band[i].at.x, a.z - band[i].at.z)).toBeLessThan(1.51);
        for (const b of raiders.slice(i + 1)) {
          expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.5);
        }
      });
    }
  });

  it('lets the fallen fall once the arrow lands, lie a while and be gone', () => {
    const troupe = after([raider()]);
    troupe.refresh([raider({ hp: 0 })]);
    troupe.fallIn('r', 450);
    const fallen = (): number | undefined => troupe.pawns(0, null).raiders[0]?.fallen;
    troupe.age(400);
    expect(fallen()).toBe(0);
    troupe.age(300);
    expect(fallen()).toBeCloseTo(0.5);
    troupe.age(700);
    expect(fallen()).toBeUndefined();
  });

  it('keeps a fallen hero on the map until he stands up again', () => {
    const troupe = after([hero()], [hero({ hp: 0, stays: true })]);
    troupe.age(5000);
    expect(troupe.pawns(0, null).heroes[0]).toMatchObject({ fallen: 1, health: null });
    troupe.observe([hero({ hp: 30 })]);
    expect(troupe.pawns(0, null).heroes[0]).toMatchObject({ fallen: 0, health: 0.3 });
  });

  it('forgets who is not there any more', () => {
    const troupe = after([hero(), raider()], [hero()]);
    expect(troupe.pawns(0, null).raiders).toHaveLength(0);
    expect(troupe.spot('r')).toBeNull();
  });

  it('shows a bar for hurt raiders only, and for heroes in a fight', () => {
    const bars = after([hero(), raider(), raider({ id: 'hurt', hp: 10 })]).pawns(0, null);
    expect(bars.heroes[0].health).toBe(0.5);
    expect(bars.raiders.map((p) => p.health)).toEqual([null, 0.25]);
    expect(after([hero({ unhurt: true })]).pawns(0, null).heroes[0].health).toBeNull();
  });

  it('swings the tool again and again, at the tree and not on the way there', () => {
    const work = { work: 'woodcutter', workAt: { x: 6.5, z: 5.5 } } as const;
    const troupe = after([hero(work)], [hero(work)]);
    for (let i = 0; i < 60; i++) troupe.pawns(0, null);
    expect(troupe.pawns(0, null).heroes[0].turn).toBeCloseTo(Math.PI / 2);
    troupe.age(800);
    expect(troupe.pawns(0, null).heroes[0].strike).toBe(0);
    troupe.age(150);
    troupe.age(100);
    expect(troupe.pawns(0, null).heroes[0].strike).toBeGreaterThan(0);

    const walker = after([hero(work)], [hero({ ...work, at: { x: 5.6, z: 5.5 } })]);
    for (let i = 0; i < 20; i++) walker.age(100);
    expect(walker.pawns(0, null).heroes[0].strike).toBe(0);
  });

  it('marks the chosen one', () => {
    const { heroes } = after([hero(), hero({ id: 'other' })]).pawns(0, 'other');
    expect(heroes.map((p) => p.selected)).toEqual([false, true]);
  });
});

describe('dutyOf', () => {
  const at = { targetCol: 3, targetRow: 4 };
  const duty = (kind: 'idle' | 'guard' | 'gather' | 'assistBuild', ground: 'tree' | 'rock') =>
    dutyOf({ task: { kind, ...at } }, () => ground);
  it('gives each work its tool', () => {
    const workAt = { x: 3.5, z: 4.5 };
    expect(duty('gather', 'tree')).toEqual({ work: 'woodcutter', workAt });
    expect(duty('gather', 'rock')).toEqual({ work: 'miner', workAt });
    expect(duty('assistBuild', 'tree')).toEqual({ work: 'builder', workAt });
  });
  it('knows a guard, and who has nothing to do', () => {
    expect(duty('guard', 'tree')).toEqual({ guard: true });
    expect(duty('idle', 'tree')).toEqual({});
  });
});
