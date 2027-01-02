import { beforeEach, describe, expect, it } from 'vitest';
import { Battle } from './Battle';
import type { Arrow, MapView, Pawn } from './MapView';
import type { NumberAt } from './numbers';
import type { Member } from './troupe';

const COLS = 10;
const member = (id: string, side: Member['side'], x: number, hp = 10): Member => ({
  id,
  side,
  at: { x, z: 2.5 },
  hp,
  maxHp: 10,
});

describe('what the eye sees of a fight', () => {
  let numbers: NumberAt[];
  let arrows: readonly Arrow[];
  let raiders: readonly Pawn[];
  let battle: Battle;

  beforeEach(() => {
    numbers = [];
    const view = {
      screenAt: (x: number, _y: number, z: number) => ({ x, y: z }),
      render: (_: unknown, theirs: readonly Pawn[], flying: readonly Arrow[]) => {
        raiders = theirs;
        arrows = flying;
      },
    };
    battle = new Battle(view as unknown as MapView, COLS, (n) => numbers.push(n));
    battle.troupe.observe([member('hero', 'ours', 2.5), member('foe', 'theirs', 6.5)]);
  });

  it('makes one number of blows that fall together, and marks a critical one', () => {
    battle.react([
      { type: 'raiderHit', raiderId: 'foe', damage: 3, crit: false },
      { type: 'raiderHit', raiderId: 'foe', damage: 4, crit: true },
    ]);
    expect(numbers).toMatchObject([{ key: 'foe', amount: 7, after: '!', colour: 'goldLight' }]);
  });

  it('shows damage to a structure over its cell', () => {
    battle.react([{ type: 'structureHit', cell: 23, damage: 5 }]);
    expect(numbers).toMatchObject([{ amount: 5, x: 3.5, y: 2.5 }]);
  });

  it('shows the hits of a volley only when the arrows land', () => {
    battle.volley([{ type: 'raiderHit', raiderId: 'foe', damage: 30, crit: false }]);
    battle.age(100);
    battle.draw(1, null);
    expect(arrows).toHaveLength(3);
    expect(numbers).toHaveLength(0);
    battle.age(400);
    expect(numbers).toMatchObject([{ amount: 30 }]);
    battle.age(1000);
    battle.draw(1, null);
    expect(arrows).toHaveLength(0);
  });

  it('keeps a raider up until the arrow that felled him lands', () => {
    battle.troupe.refresh([member('hero', 'ours', 2.5), member('foe', 'theirs', 6.5, 0)]);
    battle.volley([{ type: 'raiderFell', raiderId: 'foe' }]);
    battle.age(300);
    battle.draw(1, null);
    expect(raiders[0].fallen).toBe(0);
    battle.age(400);
    battle.draw(1, null);
    expect(raiders[0].fallen).toBeGreaterThan(0);
  });

  it('flies an arrow from the hero who shot to the raider', () => {
    battle.react([{ type: 'arrowShot', heroId: 'hero', raiderId: 'foe' }]);
    battle.age(90);
    battle.draw(1, null);
    expect(arrows[0].x).toBeCloseTo(4.5);
    expect(arrows[0].way!.x).toBeGreaterThan(0);
  });
});
