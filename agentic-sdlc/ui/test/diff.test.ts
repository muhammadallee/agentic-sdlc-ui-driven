import { describe, expect, it } from 'vitest';
import { diffLines, splitDiff } from '../src/diff.ts';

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

describe('splitDiff', () => {
  it('cuts a repository diff into its files, with deleted and binary ones named too', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts', '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -1 +1 @@', '-x', '+diff --git is only text here',
      'diff --git a/old.ts b/old.ts', 'deleted file mode 100644', '--- a/old.ts', '+++ /dev/null', '@@ -1 +0,0 @@', '-gone',
      'diff --git a/logo.png b/logo.png', 'Binary files a/logo.png and b/logo.png differ', '',
    ].join('\n');
    const files = splitDiff(diff);
    expect(files.map((f) => f.path)).toEqual(['src/a.ts', 'old.ts', 'logo.png']);
    expect(files[0]?.lines.at(-1)).toBe('+diff --git is only text here');
  });
  it('is empty for no diff', () => expect(splitDiff('')).toEqual([]));
});
