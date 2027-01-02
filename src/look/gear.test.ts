import { describe, expect, it } from 'vitest';
import { GEAR } from '../data/gear';
import { ARMOURS, gearSeen, WEAPONS } from './gear';

describe('gear on a hero', () => {
  it('has a model for every weapon and armour there is', () => {
    const ids = (slot: string): string[] =>
      Object.values(GEAR).flatMap((g) => (g.slot === slot ? g.id : []));
    expect([...WEAPONS].sort()).toEqual(ids('weapon').sort());
    expect([...ARMOURS].sort()).toEqual(ids('armor').sort());
  });

  it('shows weapon and armour, and leaves out what it does not know', () => {
    const worn = { weapon: 'war-axe', armor: 'leather-armor', trinket: 'swift-charm' };
    expect(gearSeen(worn)).toEqual({ weapon: 'war-axe', armour: 'leather-armor' });
    expect(gearSeen({ weapon: 'spoon' })).toEqual({});
  });
});
