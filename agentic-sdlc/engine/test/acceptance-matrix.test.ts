/** AC-20: the acceptance matrix is checked, not only written. Rules on a small matrix, then on the real one. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkMatrix } from '../src/acceptance/matrix.ts';

const row = (n: number, status: string, evidence: string) => `| ${String(n).padStart(2, '0')} | Short form ${n} | ${status} | ${evidence} |`;
function matrix(rows: string[], counts: Record<string, number>, total = rows.length) {
  const summary = Object.entries(counts).map(([status, count]) => `| **${status}** | meaning | ${count} |`);
  return [`| Status | Meaning | Count |`, '|---|---|---:|', ...summary, '', '| AC | Short form | Status | Evidence |', '|---|---|---|---|', ...rows].join('\n') + `\n<!-- ${total} -->`;
}
const present = (...paths: string[]) => (path: string) => paths.includes(path);
const check = (text: string, exists = present('engine/test/a.test.ts'), expected = 2) => checkMatrix(text, { exists, expected });

describe('the matrix rules', () => {
  const good = matrix([row(1, 'Proven', '`e/a.test.ts`'), row(2, 'Not built', 'Nothing yet')], { Proven: 1, 'Not built': 1 });
  it('accepts a matrix whose rows, statuses, counts and evidence agree', () => {
    expect(check(good)).toEqual([]);
  });
  it('names a criterion that has no row', () => {
    expect(check(matrix([row(1, 'Proven', '`e/a.test.ts`')], { Proven: 1 }))).toEqual([expect.stringMatching(/AC-02.*no row/)]);
  });
  it('names a criterion listed twice', () => {
    expect(check(matrix([row(1, 'Proven', '`e/a.test.ts`'), row(1, 'Proven', '`e/a.test.ts`'), row(2, 'Not built', 'x')], { Proven: 2, 'Not built': 1 }))).toEqual([expect.stringMatching(/AC-01.*more than once/)]);
  });
  it('rejects an unknown status', () => {
    expect(check(matrix([row(1, 'Done', '`e/a.test.ts`'), row(2, 'Not built', 'x')], { 'Not built': 1 }))).toEqual([expect.stringMatching(/AC-01.*status.*Done/)]);
  });
  it('requires a proven criterion to cite evidence that exists', () => {
    expect(check(matrix([row(1, 'Proven', '`e/missing.test.ts`'), row(2, 'Not built', 'x')], { Proven: 1, 'Not built': 1 }))).toEqual([expect.stringMatching(/AC-01.*engine\/test\/missing\.test\.ts.*does not exist/)]);
    expect(check(matrix([row(1, 'Real run', 'prose only'), row(2, 'Not built', 'x')], { 'Real run': 1, 'Not built': 1 }))).toEqual([expect.stringMatching(/AC-01.*cites no file/)]);
  });
  it('accepts a file in a command or a link as evidence', () => {
    const text = matrix([row(1, 'Proven', '`scripts/launch.mjs --check`'), row(2, 'Proven', '[Run](evidence/linux-run.txt)')], { Proven: 2 });
    expect(check(text, present('scripts/launch.mjs', 'docs/m6/evidence/linux-run.txt'))).toEqual([]);
  });
  it('requires a criterion that is not proven to say what is missing', () => {
    expect(check(matrix([row(1, 'Proven', '`e/a.test.ts`'), row(2, 'Partly', '')], { Proven: 1, Partly: 1 }))).toEqual([expect.stringMatching(/AC-02.*what is missing/)]);
  });
  it('requires the counts in the summary to match the rows', () => {
    expect(check(matrix([row(1, 'Proven', '`e/a.test.ts`'), row(2, 'Not built', 'x')], { Proven: 2, 'Not built': 1 }))).toEqual([expect.stringMatching(/Proven is 2.*1 row/)]);
  });
});

describe('the real matrix', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const text = readFileSync(join(root, 'docs/m6/acceptance-matrix.md'), 'utf8');
  it('has a row for each of the 66 criteria, honest statuses, matching counts and evidence that exists', () => {
    expect(checkMatrix(text, { exists: (path) => existsSync(join(root, path)), expected: 66 })).toEqual([]);
  });
});
