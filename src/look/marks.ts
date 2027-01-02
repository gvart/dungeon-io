/**
 * Flat signs on the ground, one cell wide and 16x16 pixels, in the grid of the
 * ground textures. Pure: text in, palette colours out. Own work.
 *
 * `k` is ink, `.` lets the ground through, and `#` takes the colour of the mark.
 * All but the quiet `free` have an edge of ink, to read on grass, dirt and stone alike,
 * and a shape of its own, so that nobody has to tell red from gold.
 */
import { type Colour, PALETTE } from './palette';
import { TEXELS } from './pixelArt';

/** The upper left quarter, mirrored to both sides. */
const fourfold = (quarter: readonly string[]): string[] => {
  const half = quarter.map((row) => row + [...row].reverse().join(''));
  return [...half, ...[...half].reverse()];
};
const EMPTY = '.'.repeat(TEXELS);
/** The left half, mirrored to the right. */
const twofold = (left: readonly string[]): string[] =>
  left.map((row) => row + [...row].reverse().join(''));

export const MARKS = {
  /** The way raiders come: points to the lower edge, turn it to where they go. */
  way: {
    colour: 'theirs',
    rows: [
      EMPTY,
      EMPTY,
      EMPTY,
      ...twofold([
        '..kkk...',
        '..k##k..',
        '..k###k.',
        '...k###k',
        '....k###',
        '.....k##',
        '......k#',
        '.......k',
      ]),
      EMPTY,
      EMPTY,
      EMPTY,
      EMPTY,
      EMPTY,
    ],
  },
  /** Where raiders enter the map. */
  entry: {
    colour: 'theirs',
    rows: fourfold([
      '.....kkk',
      '...kk###',
      '..k#####',
      '.k###kkk',
      '.k##k...',
      'k##k....',
      'k##k..kk',
      'k##k..k#',
    ]),
  },
  /** A post a hero can guard. */
  post: {
    colour: 'gold',
    rows: fourfold([
      '........',
      '.kkkkkk.',
      '.k####k.',
      '.k#kkkk.',
      '.k#k....',
      '.k#k....',
      '.kkk....',
      '........',
    ]),
  },
  /** Open ground to build on, quiet because there are many of them. */
  free: {
    colour: 'paper',
    rows: fourfold([
      '........',
      '.###....',
      '.#......',
      '.#......',
      '........',
      '........',
      '........',
      '........',
    ]),
  },
  /** Nothing can be built here. */
  blocked: {
    colour: 'theirsLight',
    rows: fourfold([
      '........',
      '........',
      '..kkk...',
      '..k##k..',
      '..k###k.',
      '...k###k',
      '....k###',
      '.....k##',
    ]),
  },
} as const satisfies Record<string, { colour: Colour; rows: readonly string[] }>;
export type MarkName = keyof typeof MARKS;
export const MARK_NAMES = Object.keys(MARKS) as MarkName[];

/** A mark as RGBA bytes, row by row from the top; where the ground shows, alpha is 0. */
export function paintMark(name: MarkName): Uint8ClampedArray<ArrayBuffer> {
  const { colour, rows } = MARKS[name];
  const out = new Uint8ClampedArray(TEXELS * TEXELS * 4);
  rows.forEach((row, y) =>
    [...row].forEach((sign, x) => {
      if (sign === '.') return;
      const rgb = parseInt(PALETTE[sign === 'k' ? 'ink' : colour].slice(1), 16);
      out.set([rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255], (y * TEXELS + x) * 4);
    })
  );
  return out;
}
