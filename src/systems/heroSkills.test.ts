import { describe, expect, it } from 'vitest';
import type { Attributes } from '../data/attributes';
import { createInitialFortress, type FortressState, indexOf } from './grid';
import { type Hero, createStarterRoster, makePlayerHero } from './hero';
import { heroSkill, skillLock, skillReach, useHeroSkill } from './heroSkills';
import { isWalkable } from './pathfind';
import { type Fighter, type RaidState, startRaid, tickRaid } from './raid';
import { generateTerrain, type TerrainType } from './terrain';
import { isBreak, startRun, tickRun } from './waves';

const TICK = 100;
const HOLD = { col: 8, row: 12 };
const LOW: Attributes = { str: 2, agi: 2, int: 2, vit: 2 };

/** A hero best at one thing, with 4 INT unless that is it: skills are 1.2 times as strong. */
function hero(id: string, best: Partial<Attributes>, col: number, row: number): Hero {
  return makePlayerHero(id, id, { ...LOW, int: 4, ...best }, col, row);
}

/** Flat grass, and raiders put where the test wants them. */
function fight(heroes: Hero[], raiders: Array<[col: number, row: number]>) {
  const state: FortressState = createInitialFortress(1);
  state.cells[indexOf(state, HOLD.col, HOLD.row)] = { structureId: 'stronghold' };
  const terrain = new Array<TerrainType>(state.cells.length).fill('grass');
  const groups = [{ atMs: 0, enemyId: 'raider', count: raiders.length }];
  const raid = startRaid(state, terrain, heroes, 1, groups)!;
  raid.raiders.forEach((r, i) => {
    Object.assign(r, { col: raiders[i][0], row: raiders[i][1], hp: 1000, maxHp: 1000 });
  });
  const lost = () => raid.raiders.map((r) => 1000 - r.hp);
  return { raid, state, terrain, lost, fighters: raid.fighters };
}

describe('which skill a hero has', () => {
  it.each([
    [{ str: 9 }, 'Cleave'],
    [{ agi: 9 }, 'Flurry'],
    [{ int: 9 }, 'Mend'],
    [{ vit: 9 }, 'Shield'],
    [{ str: 9, vit: 9 }, 'Cleave'],
    [{ agi: 9, int: 9, vit: 9 }, 'Flurry'],
    [{ int: 9, vit: 9 }, 'Mend'],
  ])('is told by the highest attribute: %j gives %s', (attributes, name) => {
    expect(heroSkill(hero('a', attributes, 0, 0)).name).toBe(name);
  });
});

describe('Cleave', () => {
  it('hits every raider beside the hero, corners included, for twice the attack', () => {
    const { raid, fighters, lost } = fight(
      [hero('a', { str: 9 }, 5, 5)],
      [
        [5, 5],
        [6, 6],
        [4, 5],
        [7, 5],
      ]
    );
    expect(skillReach(raid, fighters[0])).toBe(3);
    const events = useHeroSkill(raid, 'a')!;
    const blow = fighters[0].attack * 2 * 1.2;
    lost().forEach((n, i) => expect(n).toBeCloseTo([blow, blow, blow, 0][i], 6));
    expect(events.every((e) => e.type === 'raiderHit' && !e.crit)).toBe(true);
  });

  it('cheers the heroes for whoever falls by it, and can win the wave', () => {
    const { raid, state, terrain, fighters } = fight([hero('a', { str: 9 }, 5, 5)], [[5, 6]]);
    raid.raiders[0].hp = 1;
    fighters[0].morale = 50;
    expect(useHeroSkill(raid, 'a')!.map((e) => e.type)).toEqual(['raiderHit', 'raiderFell']);
    expect(fighters[0].morale).toBe(54);
    tickRaid(raid, state, terrain, TICK);
    expect(raid.outcome).toBe('won');
  });
});

describe('Flurry', () => {
  it('hits the three healthiest raiders within 3 cells for 2.5 times the attack', () => {
    const { raid, fighters, lost } = fight(
      [hero('a', { agi: 9 }, 5, 5)],
      [
        [8, 8],
        [5, 6],
        [2, 5],
        [5, 2],
        [9, 5],
      ]
    );
    raid.raiders[1].hp = 900;
    expect(skillReach(raid, fighters[0])).toBe(3);
    useHeroSkill(raid, 'a');
    const blow = fighters[0].attack * 2.5 * 1.2;
    lost().forEach((n, i) => expect(n).toBeCloseTo([blow, 100, blow, blow, 0][i], 6));
  });
});

describe('Mend', () => {
  const team = () =>
    fight(
      [
        hero('a', { int: 10 }, 5, 5),
        hero('b', { vit: 9 }, 10, 5),
        hero('c', { str: 9 }, 5, 7),
        hero('far', { str: 9 }, 11, 5),
      ],
      [[0, 0]]
    );

  it('gives the friend worst off within 5 cells 40% of full health, and 20 morale', () => {
    const { raid, fighters } = team();
    const [a, b, c, far] = fighters;
    a.hp = a.maxHp * 0.5;
    b.hp = b.maxHp * 0.2;
    c.hp = 0;
    far.hp = 1;
    b.morale = 30;
    expect(skillReach(raid, a)).toBe(1);
    useHeroSkill(raid, 'a');
    expect(b.hp / b.maxHp).toBeCloseTo(0.2 + 0.4 * 1.5, 6);
    expect(b.morale).toBe(50);
    expect([a.hp / a.maxHp, c.hp, far.hp]).toEqual([0.5, 0, 1]);
  });

  it('stops at full health, and goes by morale when nobody is hurt', () => {
    const { raid, fighters } = team();
    fighters[1].morale = 90;
    fighters[2].morale = 60;
    useHeroSkill(raid, 'a');
    expect(fighters.map((f) => f.morale)).toEqual([100, 90, 80, 100]);
    expect(fighters.every((f) => f.hp === f.maxHp)).toBe(true);
  });

  it('turns a friend around who is running away', () => {
    const { raid, fighters } = team();
    Object.assign(fighters[1], { morale: 0, fleeing: true });
    useHeroSkill(raid, 'a');
    expect(fighters[1]).toMatchObject({ morale: 20, fleeing: false });
  });

  it('is refused when nobody needs it, and is not used up by that', () => {
    const { raid, fighters } = team();
    fighters[3].hp = 1; // out of reach
    expect(skillReach(raid, fighters[0])).toBe(0);
    expect(useHeroSkill(raid, 'a')).toBeNull();
    expect(skillLock(fighters[0])).toBeNull();
    fighters[2].hp--;
    expect(useHeroSkill(raid, 'a')).not.toBeNull();
  });
});

describe('Shield', () => {
  /** One blow of a raider on a hero, as health and morale lost. */
  function blow(shields: number, change: (f: Fighter[], raid: RaidState) => void = () => {}) {
    const game = fight(
      [hero('a', { vit: 9 }, 5, 5), hero('b', { vit: 9 }, 5, 4), hero('hit', { str: 9 }, 7, 5)],
      [[8, 5]]
    );
    const { raid, state, terrain, fighters } = game;
    // All stay where they are and strike nobody.
    for (const f of fighters) f.cooldownMs = 1e9;
    for (const id of ['a', 'b'].slice(0, shields)) expect(useHeroSkill(raid, id)).not.toBeNull();
    change(fighters, raid);
    const hit = fighters[2];
    const before = { hp: hit.hp, morale: hit.morale };
    const events = tickRaid(raid, state, terrain, TICK);
    expect(events.some((e) => e.type === 'heroHit' && e.heroId === 'hit')).toBe(true);
    return { hp: before.hp - hit.hp, morale: before.morale - hit.morale };
  }

  it('halves a blow and what it does to morale for friends within 2 cells', () => {
    const plain = blow(0);
    const shielded = blow(1);
    expect(shielded.hp).toBeCloseTo(plain.hp / 2, 6);
    expect(shielded.morale).toBeCloseTo(plain.morale / 2, 6);
  });

  it('does not add up', () => {
    expect(blow(2)).toEqual(blow(1));
  });

  it.each([
    ['its hero has fallen', (f: Fighter[]) => void (f[0].hp = 0)],
    ['its hero runs away', (f: Fighter[]) => void (f[0].fleeing = true)],
    ['its hero is 3 cells away', (f: Fighter[]) => void (f[0].hero.col = 4)],
    // 6 s, and 5% more for each of 4 INT
    ['its time is over', (_: Fighter[], raid: RaidState) => void (raid.clockMs = 7200 - TICK)],
  ])('is gone when %s', (_name, change) => {
    expect(blow(1, change)).toEqual(blow(0));
  });

  it('holds until its time is over', () => {
    expect(blow(1, (_, raid) => void (raid.clockMs = 7100 - TICK))).toEqual(blow(1));
  });
});

describe('a skill', () => {
  it('works once in a wave, and not for the fallen, the fled and the fleeing', () => {
    const { raid, fighters } = fight([hero('a', { str: 9 }, 5, 5)], [[5, 6]]);
    const [f] = fighters;
    expect(useHeroSkill(raid, 'nobody')).toBeNull();
    for (const [change, lock] of [
      [{ hp: 0 }, 'Fallen'],
      [{ fled: true }, 'Fled'],
      [{ fleeing: true }, 'Fleeing'],
    ] as const) {
      const before = { ...f };
      Object.assign(f, change);
      expect(skillLock(f)).toBe(lock);
      expect(useHeroSkill(raid, 'a')).toBeNull();
      Object.assign(f, before);
    }
    expect(useHeroSkill(raid, 'a')).not.toBeNull();
    expect(skillLock(f)).toBe('Used');
    expect(useHeroSkill(raid, 'a')).toBeNull();
  });
});

/** The starter team as the game places it: around a stronghold near the map center. */
function starterRun(seed: number) {
  const state = createInitialFortress(seed);
  const terrain = generateTerrain(seed, state.cols, state.rows);
  const fromCenter = (p: { col: number; row: number }): number =>
    Math.abs(p.col - state.cols / 2) + Math.abs(p.row - state.rows / 2);
  const near = state.cells
    .map((_, i) => ({ col: i % state.cols, row: Math.floor(i / state.cols) }))
    .filter(({ col, row }) => isWalkable(state, terrain, col, row))
    .sort((a, b) => fromCenter(a) - fromCenter(b));
  const heroes = createStarterRoster(seed);
  heroes.forEach((h, i) => Object.assign(h, near[i]));
  state.cells[indexOf(state, near[3].col, near[3].row)] = { structureId: 'stronghold' };
  return { run: startRun(state, terrain, heroes, seed)!, state, terrain };
}

type Player = (raid: RaidState) => void;

const atOnce: Player = (raid) => {
  for (const f of raid.fighters) useHeroSkill(raid, f.hero.id);
};

/** Waits for three raiders in reach, or for a friend under 45% of health. */
const wellTimed: Player = (raid) => {
  const inNeed = (f: Fighter) => f.hp > 0 && !f.fled && f.hp < f.maxHp * 0.45;
  for (const f of raid.fighters) {
    const strikes = heroSkill(f.hero).effect.kind === 'strike';
    if (strikes ? skillReach(raid, f) >= 3 : raid.fighters.some(inNeed)) {
      useHeroSkill(raid, f.hero.id);
    }
  }
};

function wavesBeaten(seed: number, player: Player): number {
  const { run, state, terrain } = starterRun(seed);
  for (let t = 0; t < 3.6e6 && !run.over; t += TICK) {
    tickRun(run, state, terrain, TICK);
    run.cards = null; // no loot: this is about skills alone
    if (!isBreak(run)) player(run.raid);
  }
  return run.beaten;
}

describe('in a run', () => {
  it('is ready again with the next wave', () => {
    const { run, state, terrain } = starterRun(1);
    for (const r of run.raid.raiders) r.hp = 0;
    run.raid.groups = [];
    run.raid.fighters[0].skillUsed = true;
    for (let t = 0; t < 60_000 && run.wave === 1; t += TICK) {
      tickRun(run, state, terrain, TICK);
      run.cards = null;
    }
    expect(run.wave).toBe(2);
    expect(run.raid.fighters[0].skillUsed).toBe(false);
  });

  it('helps, and more so when well timed', () => {
    const mean = (player: Player): number => {
      let sum = 0;
      for (let seed = 0; seed < 60; seed++) sum += wavesBeaten(seed, player);
      return sum / 60;
    };
    const [none, first, timed] = [() => {}, atOnce, wellTimed].map(mean);
    console.log(`hero skills, mean waves: none ${none}, at once ${first}, well timed ${timed}`);
    expect(first).toBeGreaterThan(none);
    expect(timed).toBeGreaterThan(first + 0.5);
  }, 120_000);
});
