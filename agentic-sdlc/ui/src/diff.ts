export interface DiffLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

/** Line diff by longest common subsequence. Very large inputs are shown as a full replacement. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  if (a.length * b.length > 4_000_000) {
    return [...a.map((text): DiffLine => ({ kind: 'removed', text })), ...b.map((text): DiffLine => ({ kind: 'added', text }))];
  }
  // common[i][j] = length of the longest common subsequence of a[i..] and b[j..]
  const width = b.length + 1;
  const common = new Uint32Array((a.length + 1) * width);
  const at = (i: number, j: number) => common[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i * width + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const x = a[i];
    const y = b[j];
    if (x !== undefined && x === y) {
      out.push({ kind: 'same', text: x });
      i++;
      j++;
    } else if (x !== undefined && (y === undefined || at(i + 1, j) >= at(i, j + 1))) {
      out.push({ kind: 'removed', text: x });
      i++;
    } else if (y !== undefined) {
      out.push({ kind: 'added', text: y });
      j++;
    }
  }
  return out;
}

/** A repository diff as git prints it, cut into one piece per file. */
export function splitDiff(diff: string): { path: string; lines: string[] }[] {
  return diff.split(/^(?=diff --git )/m).filter((part) => part.startsWith('diff --git ')).map((part) => {
    const lines = part.replace(/\n$/, '').split('\n');
    const named = (prefix: string) => lines.find((l) => l.startsWith(prefix))?.slice(prefix.length);
    return { path: named('+++ b/') ?? named('--- a/') ?? / b\/(.*)$/.exec(lines[0] ?? '')?.[1] ?? '', lines };
  });
}
