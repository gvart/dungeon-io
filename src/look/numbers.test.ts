import { describe, expect, it } from 'vitest';
import { addNumber, heightOf, type NumberAt, type RisingNumber, textOf } from './numbers';

const blow = (key: string, x = 100): NumberAt => ({
  key,
  x,
  y: 200,
  amount: 6,
  colour: 'theirsLight',
});
const pass = (list: RisingNumber[], ms: number): void =>
  list.forEach((n) => {
    n.ageMs += ms;
    n.sinceMs += ms;
  });

describe('numbers over a fight', () => {
  it('counts blows of staggered raiders into one number', () => {
    const list: RisingNumber[] = [];
    for (let i = 0; i < 4; i++) {
      addNumber(list, blow('hero'));
      pass(list, 100);
    }
    expect(list.map(textOf)).toEqual(['24']);
  });

  it('begins a new number when the blows go on, clear of the last one', () => {
    const list: RisingNumber[] = [];
    addNumber(list, blow('hero'));
    pass(list, 500);
    addNumber(list, blow('hero'));
    expect(list).toHaveLength(2);
    expect(Math.abs(heightOf(list[0]) - heightOf(list[1]))).toBeGreaterThanOrEqual(18);
  });

  it('keeps targets apart, and marks a critical hit to the end', () => {
    const list: RisingNumber[] = [];
    addNumber(list, { ...blow('a'), after: '!', colour: 'goldLight' });
    addNumber(list, blow('a'));
    addNumber(list, blow('b'));
    expect(list.map(textOf)).toEqual(['12!', '6']);
    expect(list[0].colour).toBe('goldLight');
  });
});
