import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createGitLabClient, type GitLabClient } from '../src/gitlab/client.ts';
import { pushEmptyMaster } from '../src/gitlab/initial-commit.ts';
import { applyProvisioning, ensureIterationBranch, previewProvisioning, type IdStore, type ProvisionRequest } from '../src/gitlab/provision.ts';
import { startFakeGitLab, type FakeGitLab } from './fixtures/fake-gitlab.ts';

const SHA = '1'.repeat(40);
let gl: FakeGitLab;
let client: GitLabClient;
let ids: Map<string, number>;
let store: IdStore;
const request: ProvisionRequest = {
  workspaceId: 'ws-1', workspaceName: 'Bookmarks', parentGroup: 'acme', group: 'bookmarks', createGroupIfMissing: true,
  projects: [{ role: 'orchestration', path: 'agentic-sdlc' }, { role: 'frontend', path: 'bookmarks-web' }, { role: 'backend', path: 'bookmarks-api' }],
};
/** Stands in for the git push: the fake server has no git, so it records the branch. */
const pushMaster = (remote: string) => {
  const path = new URL(remote).pathname.slice(1).replace(/\.git$/, '');
  const project = gl.projects.get(path);
  if (!project) throw new Error(`push to unknown project ${path}`);
  project.branches.set('master', SHA);
  project.default_branch ??= 'master';
  return Promise.resolve();
};
const preview = (req = request) => previewProvisioning(client, req, store);
async function apply(req = request) {
  return applyProvisioning(client, req, (await preview(req)).hash, store, pushMaster);
}

beforeEach(async () => {
  gl = await startFakeGitLab();
  gl.addGroup('acme');
  client = createGitLabClient({ baseUrl: gl.url, token: gl.token });
  ids = new Map();
  store = { get: (key) => ids.get(key) ?? null, put: (key, id) => void ids.set(key, id), remove: (key) => void ids.delete(key) };
});
afterEach(() => gl.close());

describe('error classification', () => {
  it('a missing project is null', async () => {
    await expect(client.project('acme/nope')).resolves.toBeNull();
  });
  it('a bad token is unauthorized, not missing', async () => {
    const bad = createGitLabClient({ baseUrl: gl.url, token: 'wrong' });
    await expect(bad.project('acme/nope')).rejects.toMatchObject({ kind: 'unauthorized' });
  });
  it.each([
    [403, 'forbidden'], [500, 'unexpected'], [302, 'unexpected'],
  ])('HTTP %i is %s', async (status, kind) => {
    const server = createServer((_req, res) => res.writeHead(status, { location: 'http://127.0.0.1:1/', connection: 'close' }).end());
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const c = createGitLabClient({ baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, token: 't' });
    await expect(c.project('a/b')).rejects.toMatchObject({ kind });
    server.close();
  });
  it('a 200 that is not JSON is unexpected', async () => {
    const server = createServer((_req, res) => res.writeHead(200, { connection: 'close' }).end('<html>sign in</html>'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const c = createGitLabClient({ baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, token: 't' });
    await expect(c.project('a/b')).rejects.toMatchObject({ kind: 'unexpected' });
    server.close();
  });
  it('nothing listening is a network error', async () => {
    await gl.close();
    await expect(client.project('a/b')).rejects.toMatchObject({ kind: 'network' });
  });
  it.each(['not a url', 'ftp://gitlab.example.com', 'https://user:pw@gitlab.example.com', 'http://gitlab.example.com', 'https://gitlab.example.com/?x=1'])('%s is a malformed base URL', (baseUrl) => {
    expect(() => createGitLabClient({ baseUrl, token: 't' })).toThrow(expect.objectContaining({ kind: 'malformed_url' }) as Error);
  });
  it('error text never contains the token', async () => {
    const bad = createGitLabClient({ baseUrl: gl.url, token: 'glpat-very-secret' });
    const error = await bad.project('acme/x').catch((e: unknown) => e as Error);
    expect(`${String(error)} ${JSON.stringify(error)}`).not.toContain('glpat-very-secret');
  });
});

describe('preview', () => {
  it('lists what would be created and changes nothing', async () => {
    const plan = await preview();
    expect(plan.blockers).toEqual([]);
    expect(plan.items.map((i) => [i.action, i.path])).toEqual([
      ['create', 'acme/bookmarks'], ['create', 'acme/bookmarks/agentic-sdlc'], ['create', 'acme/bookmarks/bookmarks-web'], ['create', 'acme/bookmarks/bookmarks-api'],
    ]);
    expect(gl.mutations).toEqual([]);
  });
  it('a parent group that answers 404 blocks: GitLab says 404 for "not allowed to see it" too', async () => {
    const plan = await preview({ ...request, parentGroup: 'someone-else' });
    expect(plan.blockers.join(' ')).toMatch(/someone-else.*not found, or this token cannot see it/);
  });
  it('a missing product group blocks when creating it was not requested', async () => {
    const plan = await preview({ ...request, createGroupIfMissing: false });
    expect(plan.blockers.join(' ')).toMatch(/acme\/bookmarks does not exist/);
  });
  it('a token without the api scope blocks', async () => {
    gl.scopes = ['read_api'];
    expect((await preview()).blockers.join(' ')).toMatch(/api scope/);
  });
  it('a same-named project that this workspace did not create blocks', async () => {
    gl.addGroup('acme/bookmarks');
    gl.addProject('acme/bookmarks/bookmarks-api', { description: 'payroll', default_branch: 'main', branches: { main: SHA } });
    expect((await preview()).blockers.join(' ')).toMatch(/bookmarks-api already exists/);
  });
  it('one of our projects that has history but no master blocks, so nothing is pushed over it', async () => {
    gl.addGroup('acme/bookmarks');
    gl.addProject('acme/bookmarks/bookmarks-api', { description: 'agentic-sdlc-workspace:ws-1', default_branch: 'trunk', branches: { trunk: SHA } });
    expect((await preview()).blockers.join(' ')).toMatch(/has history but no master/);
  });
  it('another workspace id that merely starts with ours is not ours', async () => {
    gl.addGroup('acme/bookmarks');
    gl.addProject('acme/bookmarks/bookmarks-api', { description: 'agentic-sdlc-workspace:ws-12' });
    expect((await preview()).blockers.join(' ')).toMatch(/bookmarks-api already exists/);
  });
});

describe('apply', () => {
  it('a new project ends with master and main, main as default, and both protected', async () => {
    await apply();
    const project = gl.projects.get('acme/bookmarks/bookmarks-api');
    expect(Object.fromEntries(project?.branches ?? [])).toEqual({ master: SHA, main: SHA });
    expect(project?.default_branch).toBe('main');
    expect(Object.fromEntries(project?.protections ?? [])).toEqual({
      main: { push: 0, merge: 40, force: false },
      master: { push: 0, merge: 0, force: false },
    });
  });
  it('running it again changes nothing (AC-02)', async () => {
    await apply();
    gl.mutations = [];
    expect((await preview()).items.every((i) => i.action === 'reuse')).toBe(true);
    await apply();
    expect(gl.mutations).toEqual([]);
  });
  it('records every remote id, and which projects this workspace created', async () => {
    await apply();
    expect([...ids.keys()].sort()).toEqual(['created:backend', 'created:frontend', 'created:orchestration', 'group', 'project:backend', 'project:frontend', 'project:orchestration']);
  });
  it('a project we created is still ours after someone edits its description in GitLab', async () => {
    await apply();
    const project = gl.projects.get('acme/bookmarks/bookmarks-api');
    if (project) project.description = 'REST API for the bookmarks product';
    const plan = await preview();
    expect(plan.blockers).toEqual([]);
    expect(plan.items.every((i) => i.action === 'reuse')).toBe(true);
  });
  it('refuses a confirmation for a plan that no longer matches GitLab', async () => {
    const stale = (await preview()).hash;
    gl.addGroup('acme/bookmarks', 'agentic-sdlc-workspace:ws-1');
    await expect(applyProvisioning(client, request, stale, store, pushMaster)).rejects.toThrow(/changed since you reviewed/);
    expect(gl.mutations).toEqual([]);
  });
  it('refuses to do anything while there is a blocker', async () => {
    gl.scopes = ['read_api'];
    await expect(apply()).rejects.toThrow(/api scope/);
    expect(gl.mutations).toEqual([]);
  });
  it('replaces the protection GitLab puts on a first pushed branch', async () => {
    gl.addGroup('acme/bookmarks');
    const project = gl.addProject('acme/bookmarks/bookmarks-api', { description: 'agentic-sdlc-workspace:ws-1', default_branch: 'master', branches: { master: SHA } });
    project.protections.set('master', { push: 40, merge: 40, force: false });
    await apply();
    expect(project.protections.get('master')).toEqual({ push: 0, merge: 0, force: false });
  });
});

describe('what people read in GitLab', () => {
  it('new groups and projects get a plain description without an id', async () => {
    await apply();
    expect(gl.groups.get('acme/bookmarks')?.description).toBe('Bookmarks. Set up by Agentic SDLC.');
    expect([...gl.projects.values()].map((p) => p.description)).toEqual([
      'Delivery documents for Bookmarks. Set up by Agentic SDLC.', 'Frontend code for Bookmarks. Set up by Agentic SDLC.', 'Backend code for Bookmarks. Set up by Agentic SDLC.',
    ]);
  });
  it('an earlier description with the long id is replaced, and the project stays ours', async () => {
    gl.addGroup('acme/bookmarks', 'agentic-sdlc-workspace:ws-1');
    const project = gl.addProject('acme/bookmarks/bookmarks-api', { description: 'agentic-sdlc-workspace:ws-1', default_branch: 'master', branches: { master: SHA } });
    expect((await preview()).items.find((i) => i.kind === 'group')).toMatchObject({ action: 'finish', steps: [expect.stringMatching(/readable/)] });
    await apply();
    expect(project.description).toBe('Backend code for Bookmarks. Set up by Agentic SDLC.');
    expect(gl.groups.get('acme/bookmarks')?.description).not.toContain('ws-1');
    const again = await preview();
    expect(again.blockers).toEqual([]);
    expect(again.items.every((i) => i.action === 'reuse')).toBe(true);
  });
  it('the readable description alone does not make a project ours', async () => {
    gl.addGroup('acme/bookmarks');
    gl.addProject('acme/bookmarks/bookmarks-api', { description: 'Backend code for Bookmarks. Set up by Agentic SDLC.' });
    expect((await preview()).blockers.join(' ')).toMatch(/bookmarks-api already exists/);
  });
  it('a project created just before a crash is recognised afterwards', async () => {
    gl.addGroup('acme/bookmarks');
    gl.addProject('acme/bookmarks/bookmarks-api', { description: 'Backend code for Bookmarks. Set up by Agentic SDLC.' });
    ids.set('creating:backend:acme/bookmarks/bookmarks-api', 1);
    await apply();
    expect(ids.has('created:backend')).toBe(true);
    expect([...ids.keys()].some((k) => k.startsWith('creating:'))).toBe(false);
  });
});

describe('interruptions (AC-28)', () => {
  it('a project that was created but whose reply was lost is found, not created twice', async () => {
    gl.dropReplyTo('POST', /\/api\/v4\/projects$/);
    await apply();
    expect([...gl.projects.keys()].sort()).toEqual(['acme/bookmarks/agentic-sdlc', 'acme/bookmarks/bookmarks-api', 'acme/bookmarks/bookmarks-web']);
    expect(gl.mutations.filter((m) => m === 'POST /api/v4/projects')).toHaveLength(3);
  });
  it('a group that was created but whose reply was lost is found', async () => {
    gl.dropReplyTo('POST', /\/api\/v4\/groups$/);
    await apply();
    expect(gl.mutations.filter((m) => m === 'POST /api/v4/groups')).toHaveLength(1);
  });
  it('a failure halfway keeps the ids verified so far', async () => {
    gl.failOn('POST', /protected_branches$/);
    await expect(apply()).rejects.toMatchObject({ kind: 'unexpected' });
    expect(ids.has('group')).toBe(true);
    expect(ids.has('project:orchestration')).toBe(true);
  });
  it('after a failure the next preview shows what is left, and applying it finishes the job', async () => {
    gl.failOn('POST', /protected_branches$/);
    await expect(apply()).rejects.toThrow();
    const plan = await preview();
    expect(plan.items.find((i) => i.path.endsWith('/agentic-sdlc'))?.action).toBe('finish');
    await apply();
    expect((await preview()).items.every((i) => i.action === 'reuse')).toBe(true);
    expect(gl.projects.size).toBe(3);
  });
});

describe('binding an existing project', () => {
  it('proposes changes for a different default branch and changes nothing on it (AC-03)', async () => {
    gl.addGroup('acme/bookmarks');
    const existing = gl.addProject('acme/bookmarks/legacy-api', { description: 'live since 2019', default_branch: 'develop', branches: { develop: SHA } });
    const req: ProvisionRequest = { ...request, projects: [{ role: 'backend', path: 'legacy-api', bindProjectId: existing.id }] };
    const plan = await preview(req);
    expect(plan.blockers).toEqual([]);
    expect(plan.proposals.join(' ')).toMatch(/default branch is develop/);
    await apply(req);
    expect(gl.mutations).toEqual([]);
    expect(Object.fromEntries(existing.branches)).toEqual({ develop: SHA });
    expect(ids.get('project:backend')).toBe(existing.id);
  });
  it('proposes protection when main is unprotected, and does not apply it', async () => {
    gl.addGroup('acme/bookmarks');
    const existing = gl.addProject('acme/bookmarks/legacy-api', { default_branch: 'main', branches: { main: SHA } });
    const req: ProvisionRequest = { ...request, projects: [{ role: 'backend', path: 'legacy-api', bindProjectId: existing.id }] };
    expect((await preview(req)).proposals.join(' ')).toMatch(/main is not protected/);
    await apply(req);
    expect(existing.protections.size).toBe(0);
  });
  it('a bound id that cannot be found blocks', async () => {
    gl.addGroup('acme/bookmarks');
    const req: ProvisionRequest = { ...request, projects: [{ role: 'backend', path: 'legacy-api', bindProjectId: 999999 }] };
    expect((await preview(req)).blockers.join(' ')).toMatch(/999999/);
  });
});

describe('iteration branches', () => {
  let projectId: number;
  beforeEach(() => {
    gl.addGroup('acme/bookmarks');
    projectId = gl.addProject('acme/bookmarks/api', { default_branch: 'main', branches: { main: SHA } }).id;
  });
  const project = () => gl.projects.get('acme/bookmarks/api');

  it('starts from the exact commit main is at', async () => {
    await expect(ensureIterationBranch(client, projectId, 'I-0001', null)).resolves.toEqual({ branch: 'feature-agentic/I-0001', base_commit: SHA });
  });
  it('a replay with the recorded base reuses the branch even after work landed on it', async () => {
    await ensureIterationBranch(client, projectId, 'I-0001', null);
    project()?.branches.set('feature-agentic/I-0001', '2'.repeat(40));
    gl.mutations = [];
    await expect(ensureIterationBranch(client, projectId, 'I-0001', SHA)).resolves.toEqual({ branch: 'feature-agentic/I-0001', base_commit: SHA });
    expect(gl.mutations).toEqual([]);
  });
  it('a branch created just before a crash is adopted', async () => {
    project()?.branches.set('feature-agentic/I-0001', SHA);
    await expect(ensureIterationBranch(client, projectId, 'I-0001', null)).resolves.toMatchObject({ base_commit: SHA });
  });
  it('a branch with that name and unknown history is not adopted', async () => {
    project()?.branches.set('feature-agentic/I-0001', '3'.repeat(40));
    await expect(ensureIterationBranch(client, projectId, 'I-0001', null)).rejects.toThrow(/already exists/);
  });
  it.each(['main', '../main', 'I-0001 x', ''])('%j is not accepted as an iteration id', async (id) => {
    await expect(ensureIterationBranch(client, projectId, id, null)).rejects.toThrow(/not an iteration id/);
  });
});

describe('the empty master commit', () => {
  let dir: string;
  let remote: string;
  const git = (...args: string[]) => execFileSync('git', ['-C', remote, ...args], { encoding: 'utf8' }).trim();
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'agentic-push-'));
    remote = join(dir, 'remote.git');
    execFileSync('git', ['init', '--bare', '-q', remote]);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  it('pushes one commit with no files to master', async () => {
    await pushEmptyMaster(remote, 'unused');
    expect(git('rev-list', '--count', 'master')).toBe('1');
    expect(git('ls-tree', 'master')).toBe('');
  });
  it('is the same commit every time, so a repeat is a no-op', async () => {
    await pushEmptyMaster(remote, 'unused');
    const first = git('rev-parse', 'master');
    await pushEmptyMaster(remote, 'unused');
    expect(git('rev-parse', 'master')).toBe(first);
  });
  it('refuses to move a master that already has other history', async () => {
    const tree = execFileSync('git', ['-C', remote, 'mktree'], { input: '', encoding: 'utf8' }).trim();
    const other = execFileSync('git', ['-C', remote, 'commit-tree', tree, '-m', 'theirs'], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@invalid', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@invalid' } }).trim();
    git('update-ref', 'refs/heads/master', other);
    await expect(pushEmptyMaster(remote, 'unused')).rejects.toThrow();
    expect(git('rev-parse', 'master')).toBe(other);
  });
  it('a failed push does not put the token in the error', async () => {
    const token = 'glpat-do-not-print';
    const error = await pushEmptyMaster('http://127.0.0.1:1/x/y.git', token).catch((e: unknown) => e as Error);
    const text = `${String(error)} ${JSON.stringify(error)}`;
    expect(text).not.toContain(token);
    expect(text).not.toContain(Buffer.from(`oauth2:${token}`).toString('base64'));
  });
});

it('a bound project that disappears after the preview is not replaced by a new one', async () => {
  gl.addGroup('acme/bookmarks');
  const mine = gl.addProject('acme/bookmarks/api', { default_branch: 'main', branches: { main: SHA } });
  const bound = { ...request, projects: [{ role: 'backend' as const, path: 'bookmarks-api', bindProjectId: mine.id }] };
  const { hash } = await preview(bound);
  let asked = 0;
  const losing: GitLabClient = { ...client, project: (ref) => (++asked > 1 ? Promise.resolve(null) : client.project(ref)) };
  await expect(applyProvisioning(losing, bound, hash, store, pushMaster)).rejects.toThrow(/no longer visible/);
  expect(gl.mutations).toEqual([]);
});
