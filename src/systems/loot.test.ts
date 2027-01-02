import { describe, expect, it } from 'vitest';
import { LOOT } from '../data/loot';
import { WAVES } from '../data/waves';
import { createInitialFortress, indexOf } from './grid';
import { expForLevel, gearNames, type Hero, heroStats, makePlayerHero } from './hero';
import { drawCards, type LootCard, takeCard } from './loot';
import type { Fighter } from './raid';
import type { TerrainType } from './terrain';
import { callNextWave, chooseCard, type RunState, startRun, tickRun } from './waves';
import { findMods, type Worn, type WornInRun } from './worn';

const TICK = 100;

function hero(id: string, level = 1, str = 8): Hero {
  const own = makePlayerHero(id, id, { str, agi: 5, int: 5, vit: 8 }, 7, 12);
  own.level = level;
  return own;
}

/** A run on flat grass whose first wave is about to be beaten. */
function beforeBreak(heroes: Hero[], seed = 1) {
  const state = createInitialFortress(1);
  state.cells[indexOf(state, 8, 12)] = { structureId: 'stronghold' };
  const terrain = new Array<TerrainType>(state.cells.length).fill('grass');
  const run: RunState = startRun(state, terrain, heroes, seed)!;
  run.raid.groups = [];
  for (const r of run.raid.raiders) r.hp = 0;
  const tick = () => tickRun(run, state, terrain, TICK);
  return { run, state, terrain, tick };
}

const fighters = (...heroes: Hero[]): Fighter[] => beforeBreak(heroes).run.raid.fighters;
const draw = (team: Fighter[], wave = 1, worn: WornInRun = new Map()) =>
  Array.from({ length: 200 }, (_, seed) => drawCards(seed, wave, team, worn));
const kinds = (hands: LootCard[][]) => new Set(hands.flat().map((c) => c.kind));

describe('the cards after a wave', () => {
  it('are three, the same for the same seed, and differ between seeds and waves', () => {
    const team = fighters(hero('a', 4), hero('b'));
    const hands = draw(team);
    expect(hands.every((h) => h.length === LOOT.cards)).toBe(true);
    expect(draw(team)).toEqual(hands);
    expect(draw(team, 2)).not.toEqual(hands);
    expect(new Set(hands.map((h) => JSON.stringify(h))).size).toBeGreaterThan(20);
  });

  it('only offer what does something', () => {
    const team = fighters(hero('a'), hero('b'));
    expect(kinds(draw(team))).toEqual(new Set(['gear', 'supper'])); // nobody is out
    team[0].hp -= 1;
    team[1].fled = true;
    expect(kinds(draw(team))).toEqual(new Set(['gear', 'supper', 'secondWind']));
    for (const hand of draw(team)) {
      for (const card of hand) {
        if (card.kind === 'gear') expect(card.heroId).toBe('a');
        if (card.kind === 'secondWind') expect(card.heroId).toBe('b');
      }
    }
  });

  it('respect the level gear asks for, and do not offer what is no better', () => {
    const gear = (team: Fighter[], worn?: WornInRun) =>
      new Set(
        draw(team, 1, worn)
          .flat()
          .flatMap((c) => (c.kind === 'gear' ? c.gearId : []))
      );
    expect(gear(fighters(hero('a')))).toEqual(new Set(['iron-sword', 'leather-armor']));
    expect(gear(fighters(hero('a', 4)))).toEqual(new Set(LOOT.gearIds));
    const best: Worn = {
      gear: {
        weapon: { gearId: 'war-axe', rarity: 'epic' },
        armor: { gearId: 'plate-armor', rarity: 'epic' },
      },
      suppers: 0,
    };
    expect(gear(fighters(hero('a', 4)), new Map([['a', best]]))).toEqual(new Set());
  });

  it('get rarer with the waves', () => {
    const share = (wave: number): number => {
      const gear = draw(fighters(hero('a', 4)), wave)
        .flat()
        .filter((c) => c.kind === 'gear');
      return gear.filter((c) => c.rarity !== 'common').length / gear.length;
    };
    expect(share(1)).toBeGreaterThan(0.15);
    expect(share(1)).toBeLessThan(0.45);
    expect(share(10)).toBeGreaterThan(share(1) + 0.2);
  });
});

describe('what a card does', () => {
  it('multiplies what gear gives by its rarity, but not its drawbacks', () => {
    expect(findMods({ gearId: 'war-axe', rarity: 'common' })).toEqual({ attack: 10, critPct: 3 });
    expect(findMods({ gearId: 'war-axe', rarity: 'rare' }).attack).toBeCloseTo(16);
    expect(findMods({ gearId: 'plate-armor', rarity: 'epic' })).toEqual({
      hp: 108,
      moveSpeed: -0.1,
    });
  });

  it('gives new armor at once, in place of the own one, which stays with the hero', () => {
    const own = hero('a');
    own.equipment = { armor: 'leather-armor', weapon: 'iron-sword' };
    const { run, state, terrain, tick } = beforeBreak([own]);
    const [f] = run.raid.fighters;
    const { maxHp, attack } = f;
    tick();
    f.hp = maxHp - 10;
    run.cards = [{ kind: 'gear', gearId: 'leather-armor', rarity: 'epic', heroId: 'a' }];
    chooseCard(run, state, 0);
    expect(f.maxHp).toBeCloseTo(maxHp + 28); // 20 x 2.4 instead of 20
    expect(f.hp).toBeCloseTo(maxHp + 18);
    callNextWave(run, state, terrain);
    expect(run.raid.fighters[0]).toMatchObject({ maxHp: f.maxHp, hp: f.hp, attack });
    expect(own.equipment).toEqual({ armor: 'leather-armor', weapon: 'iron-sword' });
    expect(heroStats(own).hp).toBe(maxHp);
    expect(gearNames(own, run.worn.get('a'))).toEqual(['Iron Sword', 'Leather Armor, epic']);
    expect(gearNames(own)).toEqual(['Iron Sword', 'Leather Armor']);
  });

  it('does not heal by a level that was won with the wave', () => {
    const own = hero('a');
    own.exp = expForLevel(1) - 1;
    const { run, state, tick } = beforeBreak([own]);
    const [f] = run.raid.fighters;
    const { maxHp } = f;
    tick();
    expect(own.level).toBe(2);
    expect(heroStats(own).hp).toBeGreaterThan(maxHp);
    f.hp = 10;
    run.cards = [{ kind: 'gear', gearId: 'iron-sword', rarity: 'common', heroId: 'a' }];
    chooseCard(run, state, 0);
    expect(f.hp).toBe(10);
    expect(f.maxHp).toBe(heroStats(own).hp);
  });

  it('does not heal by ranks either', () => {
    const [f] = fighters(hero('a'));
    f.hp = 10;
    const sword: LootCard = { kind: 'gear', gearId: 'iron-sword', rarity: 'common', heroId: 'a' };
    takeCard(sword, [f], new Map(), createInitialFortress(1), { hardy: 5, sharp: 0 });
    expect(f.hp).toBe(10);
  });

  it('brings the strongest hero who is out back with half health', () => {
    const team = fighters(hero('weak'), hero('strong', 1, 12), hero('here', 1, 15));
    team[0].hp = 0;
    Object.assign(team[1], { hp: 5, fled: true, morale: 0 });
    const card = draw(team)
      .flat()
      .find((c) => c.kind === 'secondWind')!;
    expect(card).toMatchObject({ heroId: 'strong' });
    takeCard(card, team, new Map(), createInitialFortress(1));
    expect(team[1]).toMatchObject({ fled: false, hp: team[1].maxHp / 2, morale: 60 });
    expect(team[0].hp).toBe(0);
  });

  it('keeps what suppers add for the whole run, also under new armor', () => {
    const own = hero('a');
    const { run, state, terrain, tick } = beforeBreak([own]);
    const { maxHp } = run.raid.fighters[0];
    tick();
    takeCard({ kind: 'supper' }, run.raid.fighters, run.worn, state);
    run.cards = [{ kind: 'supper' }];
    chooseCard(run, state, 0);
    expect(run.raid.fighters[0].maxHp).toBeCloseTo(maxHp * 1.2);
    callNextWave(run, state, terrain);
    expect(run.raid.fighters[0].maxHp).toBeCloseTo(maxHp * 1.2);
    const armor: LootCard = { kind: 'gear', gearId: 'leather-armor', rarity: 'rare', heroId: 'a' };
    takeCard(armor, run.raid.fighters, run.worn, state);
    expect(run.raid.fighters[0].maxHp).toBeCloseTo((maxHp + 32) * 1.2);
    expect(heroStats(own).hp).toBe(maxHp);
  });

  it('feeds those standing, and pays resources', () => {
    const team = fighters(hero('a'), hero('b'), hero('c'));
    const { maxHp } = team[0];
    [team[0].hp, team[1].hp, team[2].hp] = [10, maxHp - 1, 0];
    const state = createInitialFortress(1);
    const { resources } = state;
    takeCard({ kind: 'supper' }, team, new Map(), state);
    expect(team.map((f) => f.maxHp)).toEqual([maxHp * 1.1, maxHp * 1.1, maxHp]);
    expect(team.map((f) => f.hp)).toEqual([10 + maxHp * 1.1 * 0.4, maxHp * 1.1, 0]);
    takeCard({ kind: 'resources', amount: 30 }, team, new Map(), state);
    expect(state.resources).toBe(resources + 30);
  });
});

describe('choosing in a run', () => {
  it('holds the break until a card is taken, and takes only one', () => {
    const { run, state, terrain, tick } = beforeBreak([hero('a'), hero('b')]);
    tick();
    expect(run.cards).toHaveLength(3);
    for (let i = 0; i < 10; i++) tick();
    expect(run.breakLeftMs).toBe(WAVES.breakMs);
    expect(callNextWave(run, state, terrain)).toBe(false);
    expect(chooseCard(run, state, 3)).toBe(false);
    expect(chooseCard(run, state, 1)).toBe(true);
    expect(chooseCard(run, state, 1)).toBe(false);
    tick();
    expect(run.breakLeftMs).toBe(WAVES.breakMs - TICK);
  });

  it('offers none after a wave that only withdrew', () => {
    const { run, tick } = beforeBreak([hero('a')]);
    run.raid.raiders[0].hp = 1e6;
    run.raid.clockMs = 180_000;
    tick();
    expect(run.raid.outcome).toBe('withdrawn');
    expect(run.cards).toBeNull();
  });
});
