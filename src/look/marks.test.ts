import { describe, expect, it } from 'vitest';
import { MARK_NAMES, MARKS, paintMark } from './marks';
import { TEXELS } from './pixelArt';

describe('marks on the ground', () => {
  it.each(MARK_NAMES)('%s fills its cell and uses only known signs', (name) => {
    const { rows } = MARKS[name];
    expect(rows).toHaveLength(TEXELS);
    for (const row of rows) expect(row).toMatch(/^[.k#]{16}$/);
  });

  it.each(MARK_NAMES)('%s lets most of the ground through', (name) => {
    const alpha = paintMark(name).filter((_, i) => i % 4 === 3);
    const covered = alpha.filter((a) => a > 0).length / alpha.length;
    expect(covered).toBeGreaterThan(0.03);
    expect(covered).toBeLessThan(0.7);
  });

  it('have shapes that differ without their colour', () => {
    const shapes = MARK_NAMES.map((name) => MARKS[name].rows.join('\n').replaceAll('k', '#'));
    expect(new Set(shapes).size).toBe(MARK_NAMES.length);
  });
});
