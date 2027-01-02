import { describe, expect, it } from 'vitest';
import { serializeHeroes } from '../systems/heroSave';
import { raidersLeft, tickRaid } from '../systems/raid';
import { createRecruitState } from '../systems/recruit';
import { SAVE_KEY } from '../systems/save';
import { createTestFight, demoSave } from './testFight';

const count = (fight: ReturnType<typeof createTestFight>, id: string): number =>
  fight.state.cells.filter((c) => c?.structureId === id).length;

describe('createTestFight', () => {
  it('shows 9 raiders, 3 heroes, a stronghold, walls and 2 towers', () => {
    const fight = createTestFight();
    expect(fight.raid.raiders).toHaveLength(9);
    expect(fight.heroes).toHaveLength(3);
    expect(count(fight, 'stronghold')).toBe(1);
    expect(count(fight, 'tower')).toBe(2);
    expect(count(fight, 'wall')).toBeGreaterThan(5);
  });

  it('is a fight that the rules bring to an end', () => {
    const { raid, state, terrain } = createTestFight();
    for (let i = 0; i < 3000 && !raid.outcome; i++) tickRaid(raid, state, terrain, 100);
    expect(raid.outcome).not.toBeNull();
    expect(raidersLeft(raid)).toBeLessThan(9);
  });

  it('uses a copy of the own fortress, and only ever reads the save', () => {
    const own = { ...demoSave(), resources: 77 };
    const { heroes } = createTestFight();
    const saved: Record<string, string> = {
      [SAVE_KEY]: JSON.stringify(own),
      'fortgion.heroes.v1': JSON.stringify(
        serializeHeroes({ heroes: [heroes[0]], recruit: createRecruitState(1), nodes: [] })
      ),
    };
    // Only getItem exists here: any attempt to write or delete would throw.
    const fight = createTestFight({ getItem: (key) => saved[key] ?? null });
    expect(fight.state.resources).toBe(77);
    expect(fight.heroes).toHaveLength(1);
  });

  it.each(['{broken', '{"v":1}', 'null'])('falls back to the made-up fortress for %s', (text) => {
    const fight = createTestFight({ getItem: () => text });
    expect(fight.state.resources).toBe(demoSave().resources);
  });
});
