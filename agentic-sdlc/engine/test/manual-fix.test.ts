/** Fixing an iteration's code by hand in GitLab: publish the branch, notice new commits, bring them back. Real git throughout. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EngineError } from '../src/engine/errors.ts';
import { importManualFix, manualFixStatus, publishManualFix, webLinksFor } from '../src/live/manual-fix.ts';
import { iterationBranch, repositoryPath, type WorkspaceLiveConfig } from '../src/live/repositories.ts';

let tmp: string;
let remote: string;
let config: WorkspaceLiveConfig;
let envFor: (remote: string) => Promise<NodeJS.ProcessEnv>;
const BRANCH = iterationBranch('I-0001');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Pat', '-c', 'user.email=pat@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
const where = () => ({ dataDir: join(tmp, 'data'), workspaceId: 'ws-1', iterationId: 'I-0001', configFor: () => config, envFor: (r: string) => envFor(r) });
const local = () => repositoryPath(join(tmp, 'data'), 'ws-1', 'I-0001', 'frontend');
const localHead = () => git(local(), 'rev-parse', BRANCH);
const remoteHead = () => git(remote, 'rev-parse', `refs/heads/${BRANCH}`);

/** Someone else, in GitLab's editor, committing on the iteration branch. */
function commitInGitLab(file: string, content: string, message: string) {
  const person = join(tmp, `person-${Math.random().toString(36).slice(2)}`);
  git(tmp, 'clone', '-q', '-b', BRANCH, remote, person);
  writeFileSync(join(person, file), content);
  git(person, 'add', '-A');
  git(person, 'commit', '-q', '-m', message);
  git(person, 'push', '-q', 'origin', BRANCH);
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-manual-fix-'));
  remote = join(tmp, 'remote.git');
  const seed = join(tmp, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q', '-b', 'main');
  writeFileSync(join(seed, 'a.txt'), 'a\n');
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'base');
  git(tmp, 'clone', '-q', '--bare', seed, remote);
  // The engine's own copy, with the iteration branch holding one commit that the remote does not have.
  mkdirSync(join(tmp, 'data', 'repositories', 'ws-1', 'I-0001'), { recursive: true });
  git(tmp, 'clone', '-q', '--bare', remote, local());
  const work = join(tmp, 'work');
  git(tmp, 'clone', '-q', local(), work);
  git(work, 'checkout', '-q', '-b', BRANCH);
  writeFileSync(join(work, 'b.txt'), 'broken\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'agent attempt');
  git(work, 'push', '-q', 'origin', BRANCH);
  git(work, 'push', '-q', remote, BRANCH);
  config = { repositories: { frontend: { remote, base: 'main', checks: [] } } };
  envFor = () => Promise.resolve({});
});
afterEach(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('links into GitLab', () => {
  it('builds the branch and editor addresses from an https remote', () => {
    expect(webLinksFor('https://gitlab.example.com/acme/shop/web.git', 'feature-agentic/i-0001')).toEqual({
      project: 'https://gitlab.example.com/acme/shop/web',
      branch: 'https://gitlab.example.com/acme/shop/web/-/tree/feature-agentic/i-0001',
      edit: 'https://gitlab.example.com/acme/shop/web/-/edit/feature-agentic/i-0001/',
      ide: 'https://gitlab.example.com/-/ide/project/acme/shop/web/edit/feature-agentic/i-0001/-/',
    });
  });
  it('has none for a local path, and none with credentials in the address', () => {
    expect(webLinksFor('C:/repos/web.git', 'b')).toBeNull();
    expect(webLinksFor('/srv/git/web.git', 'b')).toBeNull();
    expect(webLinksFor('https://user:secret@gitlab.example.com/a/b.git', 'b')?.project).toBe('https://gitlab.example.com/a/b');
  });
});

describe('where the branch stands', () => {
  it('on GitLab with the same commit, it is in sync', async () => {
    const [state] = await manualFixStatus(where());
    expect(state).toMatchObject({ role: 'frontend', branch: BRANCH, state: 'in_sync' });
    expect(state?.local_head).toBe(localHead());
    expect(state?.remote_head).toBe(localHead());
  });
  it('a branch GitLab does not have is unpublished', async () => {
    git(remote, 'update-ref', '-d', `refs/heads/${BRANCH}`);
    const [state] = await manualFixStatus(where());
    expect(state).toMatchObject({ state: 'unpublished', remote_head: null });
  });
  it('a commit made in GitLab shows up as a remote change', async () => {
    commitInGitLab('b.txt', 'fixed\n', 'Fix b');
    const [state] = await manualFixStatus(where());
    expect(state?.state).toBe('remote_changed');
    expect(state?.remote_head).toBe(remoteHead());
    expect(state?.remote_head).not.toBe(state?.local_head);
  });
  it('uses the credentials the service holds for that remote', async () => {
    const url = 'https://git.example.invalid/web.git';
    config = { repositories: { frontend: { remote: url, base: 'main', checks: [] } } };
    envFor = (r) => Promise.resolve(r === url ? { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${remote.replaceAll('\\', '/')}.insteadOf`, GIT_CONFIG_VALUE_0: url } : {});
    expect((await manualFixStatus(where()))[0]?.state).toBe('in_sync');
  });
});

describe('publishing', () => {
  it('pushes the iteration branch when GitLab does not have it', async () => {
    git(remote, 'update-ref', '-d', `refs/heads/${BRANCH}`);
    const [state] = await publishManualFix(where());
    expect(state?.state).toBe('in_sync');
    expect(remoteHead()).toBe(localHead());
  });
  it('never overwrites commits somebody else made there', async () => {
    commitInGitLab('b.txt', 'fixed\n', 'Fix b');
    const before = remoteHead();
    await expect(publishManualFix(where())).rejects.toBeInstanceOf(EngineError);
    expect(remoteHead()).toBe(before);
  });
  it('never touches the base branch', async () => {
    const main = git(remote, 'rev-parse', 'refs/heads/main');
    git(remote, 'update-ref', '-d', `refs/heads/${BRANCH}`);
    await publishManualFix(where());
    expect(git(remote, 'rev-parse', 'refs/heads/main')).toBe(main);
  });
});

describe('bringing the commits back', () => {
  it('moves the engine\'s branch forward to what was committed in GitLab and names the commits', async () => {
    commitInGitLab('b.txt', 'fixed\n', 'Fix b');
    commitInGitLab('c.txt', 'more\n', 'Add c');
    const before = localHead();
    const [result] = await importManualFix(where());
    expect(result).toMatchObject({ role: 'frontend', from: before, to: remoteHead() });
    expect(result?.commits.map((c) => [c.author, c.title])).toEqual([['Pat', 'Add c'], ['Pat', 'Fix b']]);
    expect(localHead()).toBe(remoteHead());
    expect(git(local(), 'show', `${BRANCH}:b.txt`)).toBe('fixed');
  });
  it('with nothing new, reports nothing and changes nothing', async () => {
    const before = localHead();
    expect(await importManualFix(where())).toEqual([{ role: 'frontend', from: before, to: before, commits: [] }]);
  });
  it('refuses to merge histories that have split, and leaves the engine\'s branch alone', async () => {
    commitInGitLab('b.txt', 'fixed\n', 'Fix b');
    // The engine's copy gained a commit of its own that GitLab does not have.
    const work = join(tmp, 'work');
    git(work, 'commit', '-q', '--allow-empty', '-m', 'only here');
    git(work, 'push', '-q', local(), `HEAD:refs/heads/${BRANCH}`);
    const before = localHead();
    await expect(importManualFix(where())).rejects.toMatchObject({ code: 'conflict' });
    expect(localHead()).toBe(before);
  });
});
