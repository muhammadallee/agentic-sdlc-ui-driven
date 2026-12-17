import { describe, expect, it } from 'vitest';
import { diffLines } from '../src/diff.ts';

const show = (a: string, b: string) => diffLines(a, b).map((l) => `${{ same: ' ', added: '+', removed: '-' }[l.kind]}${l.text}`);

describe('diffLines', () => {
  it.each([
    ['identical', 'a\nb', 'a\nb', [' a', ' b']],
    ['a changed line', 'a\nb\nc', 'a\nX\nc', [' a', '-b', '+X', ' c']],
    ['an inserted line', 'a\nc', 'a\nb\nc', [' a', '+b', ' c']],
    ['a removed line', 'a\nb\nc', 'a\nc', [' a', '-b', ' c']],
    ['a repeated line', 'a\na', 'a', [' a', '-a']],
    ['nothing in common', 'a', 'b', ['-a', '+b']],
  ])('%s', (_name, before, after, expected) => {
    expect(show(before, after)).toEqual(expected);
  });
  it('falls back to remove-all, add-all for very large documents', () => {
    const big = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join('\n');
    const lines = diffLines(big, `${big}\nmore`);
    expect(lines).toHaveLength(6001);
  });
});
