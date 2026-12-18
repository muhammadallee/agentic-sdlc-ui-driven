/** What an iteration changed in each repository, read from the local copies, for a person reviewing at G5. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readChanges } from '../src/live/changes.ts';
import { iterationBranch, repositoryPath, type WorkspaceLiveConfig } from '../src/live/repositories.ts';

let tmp: string;
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
const config: WorkspaceLiveConfig = { repositories: { frontend: { remote: 'unused', base: 'main', checks: [] } } };

/** A bare copy of a repository with `main` and the iteration branch, where the branch changes the given files. */
function iterationRepository(role: 'frontend' | 'backend', files: Record<string, string | null>) {
  const work = join(tmp, `work-${role}`);
  mkdirSync(work, { recursive: true });
  git(work, 'init', '-q', '-b', 'main');
  writeFileSync(join(work, 'keep.txt'), 'kept\n');
  writeFileSync(join(work, 'old.txt'), 'old\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'base');
  git(work, 'checkout', '-q', '-b', iterationBranch('I-0001'));
  for (const [name, content] of Object.entries(files)) {
    if (content === null) git(work, 'rm', '-q', name);
    else {
      mkdirSync(dirname(join(work, name)), { recursive: true });
      writeFileSync(join(work, name), content);
    }
  }
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'change');
  const bare = repositoryPath(join(tmp, 'data'), 'ws-1', 'I-0001', role);
  mkdirSync(join(bare, '..'), { recursive: true });
  git(tmp, 'clone', '-q', '--bare', work, bare);
}
const read = () => readChanges({ dataDir: join(tmp, 'data'), workspaceId: 'ws-1', iterationId: 'I-0001', configFor: () => config });

beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), 'agentic-changes-')); });
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe('what the iteration changed', () => {
  it('lists each changed file with how it changed, and shows the lines', async () => {
    iterationRepository('frontend', { 'src/new.ts': 'export const a = 1;\n', 'old.txt': 'newer\n', 'keep.txt': null });
    const [change] = await read();
    expect(change?.role).toBe('frontend');
    expect(change?.files).toEqual([{ status: 'D', path: 'keep.txt' }, { status: 'M', path: 'old.txt' }, { status: 'A', path: 'src/new.ts' }]);
    expect(change?.diff).toContain('+export const a = 1;');
    expect(change?.diff).toContain('-old');
    expect(change?.diff).toContain('+newer');
    expect(change?.head).toMatch(/^[0-9a-f]{40}$/);
    expect(change?.truncated).toBe(false);
  });
  it('a very large change is cut short and says so', async () => {
    iterationRepository('frontend', { 'big.txt': 'x'.repeat(400_000) + '\n' });
    const [change] = await read();
    expect(change?.truncated).toBe(true);
    expect(change?.diff.length).toBeLessThanOrEqual(200_000);
    expect(change?.files).toEqual([{ status: 'A', path: 'big.txt' }]);
  });
  it('an iteration with no repositories has no changes', async () => {
    expect(await read()).toEqual([]);
  });
  it('does not run anything the repository configures for diffs', async () => {
    iterationRepository('frontend', { 'a.txt': 'one\n' });
    const bare = repositoryPath(join(tmp, 'data'), 'ws-1', 'I-0001', 'frontend');
    writeFileSync(join(bare, 'info', 'attributes'), '* diff=evil\n');
    git(bare, 'config', 'diff.evil.command', 'echo PWNED');
    git(bare, 'config', 'diff.evil.textconv', 'echo PWNED');
    const [change] = await read();
    expect(change?.diff).not.toContain('PWNED');
    expect(change?.diff).toContain('+one');
  });
});
