/** Merge requests for a live iteration: real git against a local remote, REST against the fake GitLab. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PhaseBlockedError, type PhaseContext } from '../src/engine/phase-runner.ts';
import type { IterationDoc } from '../src/engine/types.ts';
import { createGitLabClient } from '../src/gitlab/client.ts';
import { mergeRunner } from '../src/live/merge.ts';
import type { RepositoryRole, WorkspaceLiveConfig } from '../src/live/repositories.ts';
import { startFakeGitLab, type FakeGitLab } from './fixtures/fake-gitlab.ts';

const BRANCH = 'feature-agentic/i-0001';

let tmp: string;
let dataDir: string;
let gl: FakeGitLab;
let config: WorkspaceLiveConfig;
let projectIds: Partial<Record<RepositoryRole, number>>;
let heads: Partial<Record<RepositoryRole, string>>;
let remotes: Partial<Record<RepositoryRole, string>>;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' }).trim();
}
function implemented(role: RepositoryRole, options: { changed: boolean }) {
  const work = join(tmp, `seed-${role}`);
  mkdirSync(work);
  git(work, 'init', '-q', '-b', 'main');
  writeFileSync(join(work, 'README.md'), 'seed\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'seed');
  const remote = join(tmp, `remote-${role}.git`);
  git(tmp, 'clone', '-q', '--bare', work, remote);
  git(work, 'checkout', '-q', '-b', BRANCH);
  if (options.changed) writeFileSync(join(work, `${role}.txt`), 'new\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'work');
  const local = join(dataDir, `repositories/ws-1/I-0001/${role}.git`);
  mkdirSync(dirname(local), { recursive: true });
  git(tmp, 'clone', '-q', '--bare', work, local);
  heads[role] = git(work, 'rev-parse', 'HEAD');
  remotes[role] = remote;
  config.repositories[role] = { remote, base: 'main', checks: [] };
  projectIds[role] = gl.addProject(`acme/bookmarks/${role}`, { default_branch: 'main', branches: { main: 'a'.repeat(40) } }).id;
}
function ctx(verified: Partial<Record<RepositoryRole, string>> = heads): PhaseContext {
  const commits = Object.entries(verified).map(([role, sha]) => `- ${role}: \`${sha}\``).join('\n');
  return {
    doc: { id: 'I-0001', workspace_id: 'ws-1', title: 'Saved bookmarks', flow: 'feature', mode: 'live' } as IterationDoc,
    phase: 'merge', generation: 1, inputs: { verification: `# Verification\n\n## Commits\n\n${commits}\n\n## Checks\n` },
    findings: null, signal: new AbortController().signal,
  };
}
const run = (context: PhaseContext = ctx()) => mergeRunner({
  dataDir,
  configFor: () => config,
  gitlabFor: () => Promise.resolve({ client: createGitLabClient({ baseUrl: gl.url, token: gl.token }), origin: gl.url, projectIds }),
}).run(context);
const blockedWith = async (pattern: RegExp) => {
  const error = await run().then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(PhaseBlockedError);
  expect((error as Error).message).toMatch(pattern);
};
const requests = (role: RepositoryRole) => gl.mergeRequests.filter((mr) => mr.project_id === projectIds[role]);
function merge(role: RepositoryRole, pipeline: string | null = 'success') {
  const mr = requests(role)[0];
  if (!mr) throw new Error('no merge request to merge');
  mr.state = 'merged';
  mr.commits = [heads[role] ?? ''];
  if (pipeline) gl.pipelines.push({ id: gl.pipelines.length + 1, project_id: mr.project_id, sha: heads[role] ?? '', status: pipeline });
}

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-merge-'));
  dataDir = join(tmp, 'data');
  gl = await startFakeGitLab();
  config = { repositories: {} };
  projectIds = {};
  heads = {};
  remotes = {};
});
afterEach(async () => {
  await gl.close();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('a branch name that was used before', () => {
  it('an older merged request from the same branch name does not count as this work being merged', async () => {
    implemented('frontend', { changed: true });
    const project = projectIds.frontend ?? 0;
    // Another computer's I-0001, merged long ago. GitLab has also run a green pipeline for our push.
    gl.mergeRequests.push({ iid: 1, project_id: project, source_branch: BRANCH, target_branch: 'main', title: 'someone else', state: 'merged', commits: ['c'.repeat(40)] });
    gl.pipelines.push({ id: 1, project_id: project, sha: heads.frontend ?? '', status: 'success' });
    await blockedWith(/waiting for .*merge_requests\/2 to be merged/);
    expect(requests('frontend').map((mr) => mr.state)).toEqual(['merged', 'opened']);
  });
});

describe('opening merge requests (AC-06)', () => {
  it('pushes the verified branch and opens a merge request into main', async () => {
    implemented('backend', { changed: true });
    await blockedWith(/waiting for .*merge_requests\/1/i);
    expect(git(remotes.backend ?? '', 'rev-parse', BRANCH)).toBe(heads.backend);
    expect(requests('backend')).toMatchObject([{ source_branch: BRANCH, target_branch: 'main', state: 'opened', title: 'I-0001: Saved bookmarks' }]);
  });
  it('refuses to drop a verified participant when its configuration disappears', async () => {
    implemented('backend', { changed: true });
    implemented('frontend', { changed: true });
    delete config.repositories.backend;
    await blockedWith(/backend.*verified/i);
    expect(gl.mergeRequests).toEqual([]);
    expect(() => git(remotes.frontend ?? '', 'rev-parse', '--verify', BRANCH)).toThrow();
  });
  it('a repository the iteration did not change gets no branch and no merge request', async () => {
    implemented('backend', { changed: true });
    implemented('frontend', { changed: false });
    await blockedWith(/waiting/i);
    expect(requests('frontend')).toEqual([]);
    expect(() => git(remotes.frontend ?? '', 'rev-parse', '--verify', BRANCH)).toThrow();
  });
  it('main is never pushed to', async () => {
    implemented('backend', { changed: true });
    const main = git(remotes.backend ?? '', 'rev-parse', 'main');
    await blockedWith(/waiting/i);
    expect(git(remotes.backend ?? '', 'rev-parse', 'main')).toBe(main);
  });
  it('running again finds the merge request it already opened', async () => {
    implemented('backend', { changed: true });
    await blockedWith(/waiting/i);
    await blockedWith(/waiting/i);
    expect(requests('backend')).toHaveLength(1);
  });
  it('a reply lost after GitLab created the merge request does not produce a second one (AC-28)', async () => {
    implemented('backend', { changed: true });
    gl.dropReplyTo('POST', /merge_requests$/);
    await expect(run()).rejects.toThrow();
    await blockedWith(/waiting/i);
    expect(requests('backend')).toHaveLength(1);
  });
});

describe('before anything leaves the machine (AC-31)', () => {
  it('a branch that moved after it was verified is not pushed', async () => {
    implemented('backend', { changed: true });
    const context = ctx({ backend: 'b'.repeat(40) });
    await expect(run(context)).rejects.toThrow(/changed after it was verified/);
    expect(() => git(remotes.backend ?? '', 'rev-parse', '--verify', BRANCH)).toThrow();
    expect(requests('backend')).toEqual([]);
  });
  it('a branch with no verification record is not pushed', async () => {
    implemented('backend', { changed: true });
    await expect(run(ctx({}))).rejects.toThrow(PhaseBlockedError);
    expect(requests('backend')).toEqual([]);
  });
  it('one bad repository stops all of them', async () => {
    implemented('backend', { changed: true });
    implemented('frontend', { changed: true });
    await expect(run(ctx({ backend: heads.backend ?? '', frontend: 'b'.repeat(40) }))).rejects.toThrow(/changed after it was verified/);
    expect(gl.mergeRequests).toEqual([]);
  });
  it('a workspace with no GitLab project for a changed repository blocks', async () => {
    implemented('backend', { changed: true });
    projectIds = {};
    await blockedWith(/no GitLab project is bound for the backend/);
  });
});

describe('waiting for the pipeline after the merge', () => {
  /** The merge request is already merged: only CI on the merged commit is outstanding. */
  const runWaiting = (sleeps: number[], onSleep: (n: number) => void, signal = new AbortController().signal) => mergeRunner({
    dataDir, configFor: () => config,
    gitlabFor: () => Promise.resolve({ client: createGitLabClient({ baseUrl: gl.url, token: gl.token }), origin: gl.url, projectIds }),
    pipelineWait: { totalMs: 30_000, everyMs: 10_000, sleep: (ms) => { sleeps.push(ms); onSleep(sleeps.length); return Promise.resolve(); } },
  }).run({ ...ctx(), signal });
  const pipeline = () => gl.pipelines[gl.pipelines.length - 1];

  it('waits for a running pipeline instead of making a person unblock again', async () => {
    implemented('backend', { changed: true });
    await blockedWith(/waiting/i);
    merge('backend', 'running');
    const sleeps: number[] = [];
    const output = await runWaiting(sleeps, (n) => { if (n === 2 && pipeline()) pipeline()!.status = 'success'; });
    expect(output.content).toContain('succeeded');
    expect(sleeps).toEqual([10_000, 10_000]);
  });
  it('waits for a pipeline that has not started yet', async () => {
    implemented('backend', { changed: true });
    await blockedWith(/waiting/i);
    merge('backend', null);
    const sleeps: number[] = [];
    const output = await runWaiting(sleeps, (n) => {
      if (n === 1) gl.pipelines.push({ id: 1, project_id: projectIds.backend ?? 0, sha: heads.backend ?? '', status: 'success' });
    });
    expect(output.content).toContain('succeeded');
    expect(sleeps).toHaveLength(1);
  });
  it('gives up after the time allowed and says the pipeline is still running', async () => {
    implemented('backend', { changed: true });
    await blockedWith(/waiting/i);
    merge('backend', 'running');
    const sleeps: number[] = [];
    await expect(runWaiting(sleeps, () => undefined)).rejects.toThrow(/pipeline for .* is running/);
    expect(sleeps).toEqual([10_000, 10_000, 10_000]);
  });
  it.each(['failed', 'canceled', 'skipped'])('does not wait for a pipeline that has already ended as %s', async (status) => {
    implemented('backend', { changed: true });
    await blockedWith(/waiting/i);
    merge('backend', status);
    const sleeps: number[] = [];
    await expect(runWaiting(sleeps, () => undefined)).rejects.toThrow(new RegExp(status));
    expect(sleeps).toEqual([]);
  });
  it.each([[0, 0], [1, 6]])('the wait follows the iteration: %s minutes means %s checks', async (minutes, checks) => {
    implemented('backend', { changed: true });
    await blockedWith(/waiting/i);
    merge('backend', 'running');
    const sleeps: number[] = [];
    const own = { ...ctx(), doc: { ...ctx().doc, settings: { pipeline_wait_minutes: minutes } } } as unknown as ReturnType<typeof ctx>;
    await expect(mergeRunner({
      dataDir, configFor: () => config,
      gitlabFor: () => Promise.resolve({ client: createGitLabClient({ baseUrl: gl.url, token: gl.token }), origin: gl.url, projectIds }),
      pipelineWait: { totalMs: 30_000, everyMs: 10_000, sleep: (ms) => { sleeps.push(ms); return Promise.resolve(); } },
    }).run(own)).rejects.toThrow(/is running/);
    expect(sleeps).toHaveLength(checks);
  });
  it('does not wait for a person to merge', async () => {
    implemented('backend', { changed: true });
    const sleeps: number[] = [];
    await expect(runWaiting(sleeps, () => undefined)).rejects.toThrow(/waiting for/);
    expect(sleeps).toEqual([]);
  });
  it('stops waiting when the phase is stopped', async () => {
    implemented('backend', { changed: true });
    await blockedWith(/waiting/i);
    merge('backend', 'running');
    const stop = new AbortController();
    const sleeps: number[] = [];
    await expect(runWaiting(sleeps, () => stop.abort(), stop.signal)).rejects.toThrow(/is running/);
    expect(sleeps).toHaveLength(1);
  });
});

describe('completion', () => {
  it('succeeds once the merge request is merged and its pipeline succeeded', async () => {
    implemented('backend', { changed: true });
    await blockedWith(/waiting/i);
    merge('backend');
    const output = await run();
    expect(output.content).toContain('merged');
    expect(output.content).toContain(heads.backend);
  });
  it('one merged out of two is not done', async () => {
    implemented('backend', { changed: true });
    implemented('frontend', { changed: true });
    await blockedWith(/waiting/i);
    merge('backend');
    await blockedWith(/frontend/);
  });
  it.each(['failed', 'running', 'canceled', 'skipped'])('merged with a %s pipeline is not done', async (status) => {
    implemented('backend', { changed: true });
    await blockedWith(/waiting/i);
    merge('backend', status);
    await blockedWith(new RegExp(status));
  });
  it('merged with no pipeline at all is not done', async () => {
    implemented('backend', { changed: true });
    await blockedWith(/waiting/i);
    merge('backend', null);
    await blockedWith(/no pipeline/);
  });
  it('a merge request closed without merging needs a person', async () => {
    implemented('backend', { changed: true });
    await blockedWith(/waiting/i);
    const mr = requests('backend')[0];
    if (mr) mr.state = 'closed';
    await blockedWith(/closed without being merged/);
    expect(requests('backend')).toHaveLength(1);
  });
  it('nothing changed anywhere: there is nothing to merge', async () => {
    implemented('backend', { changed: false });
    const output = await run();
    expect(output.content).toContain('No repository was changed');
    expect(gl.mutations).toEqual([]);
  });
});
