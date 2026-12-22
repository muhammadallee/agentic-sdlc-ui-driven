/**
 * The M6 release scenario (AC-50): feature release 1.0.0.0 from one computer, then defect release
 * 1.0.0.1 from another. The two have separate journals and share nothing but GitLab.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Actor, IterationDoc } from '../src/engine/types.ts';
import { createGitLabClient } from '../src/gitlab/client.ts';
import { createReleaseClient } from '../src/gitlab/release-client.ts';
import { openJournal, type Db } from '../src/journal/db.ts';
import { git } from '../src/live/repositories.ts';
import { releaseClaim } from '../src/live/service.ts';
import { writerLease } from '../src/portable/lease.ts';
import { releaseService, type ReleaseDoc, type ReleaseService } from '../src/release/service.ts';
import { startFakeGitLab, type FakeGitLab } from './fixtures/fake-gitlab.ts';

const approver: Actor = { id: 'sam', role: 'approver' };
const sha = (c: string) => c.repeat(40);
const ws = 'ws-1';

interface Machine {
  dir: string;
  db: Db;
  iterations: IterationDoc[];
  releases: ReleaseService;
}
let gl: FakeGitLab;
let web: number;
let api: number;
let ops: number;
let machines: Machine[];
let pipelineId: number;

/** Set by a test that uses the real writer lease: the repository both computers keep it in. */
let leaseRemote: string | null = null;

function machine(withBackend = true): Machine {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-machine-'));
  if (leaseRemote) {
    mkdirSync(join(dir, 'config', 'workspaces'), { recursive: true });
    writeFileSync(join(dir, 'config', 'workspaces', `${ws}.json`), JSON.stringify({ repositories: { frontend: { remote: leaseRemote, base: 'main', checks: [] } } }));
  }
  const db = openJournal(dir);
  const iterations: IterationDoc[] = [];
  const releases = releaseService({
    db,
    iterations: () => iterations,
    profileFor: () => ({ jobs: { frontend: ['test'], backend: ['test'], orchestration: ['integration', 'security'] } }),
    claim: leaseRemote ? releaseClaim({ dataDir: dir, tokenFor: () => Promise.resolve(null) }) : () => Promise.resolve(),
    guard: { assertOpen: () => undefined, during: (_, work) => work() },
    connect: () => Promise.resolve({
      projects: { frontend: web, ...(withBackend ? { backend: api } : {}), orchestration: ops },
      release: createReleaseClient({ baseUrl: gl.url, token: gl.token }),
      gitlab: createGitLabClient({ baseUrl: gl.url, token: gl.token }),
    }),
    emit: () => undefined,
  });
  const created = { dir, db, iterations, releases };
  machines.push(created);
  return created;
}
function completed(on: Machine, id: string, title: string, flow: IterationDoc['flow']) {
  on.iterations.push({ id, workspace_id: ws, title, flow, mode: 'live', state: 'COMPLETED' } as IterationDoc);
}
function merge(project: number, iteration: string, commit: string, head: string, tree: string) {
  const iid = gl.openMergeRequest(project, `feature-agentic/${iteration.toLowerCase()}`, 'main', [commit]);
  gl.mergeInto(project, iid, head, tree);
}
function pipeline(project: number, status = 'success') {
  const head = [...gl.projects.values()].find((p) => p.id === project)?.branches.get('main') ?? '';
  const id = ++pipelineId;
  gl.pipelines.push({ id, project_id: project, sha: head, status, ref: 'main', source: 'push' });
  for (const name of project === ops ? ['integration', 'security'] : ['test']) gl.jobs.push({ id: id * 10 + gl.jobs.length, pipeline_id: id, name, status: 'success', allow_failure: false });
}
async function settle(on: Machine): Promise<ReleaseDoc> {
  for (let i = 0; i < 40; i++) if (!(await on.releases.tick())) break;
  const doc = on.releases.list().at(-1);
  if (!doc) throw new Error('this computer has no release');
  return doc;
}
async function untilPipelines(on: Machine, head: string): Promise<ReleaseDoc> {
  const preview = await on.releases.preview(ws);
  await on.releases.authorize(approver, ws, { version: preview.version, confirm: preview.hash, accept_commits: [] });
  await settle(on);
  const mr = [...gl.mergeRequests].reverse().find((m) => m.state === 'opened' && m.source_branch.startsWith(`feature-agentic/release-${preview.version}`));
  if (!mr) throw new Error('no documentation merge request was opened');
  mr.commits = [gl.projects.get('acme/agentic-sdlc')?.branches.get(mr.source_branch) ?? ''];
  gl.mergeInto(ops, mr.iid, head, `docs-${preview.version}`);
  return settle(on);
}
const tagsOf = (version: string) => [...gl.tags.keys()].filter((k) => k.endsWith(`/v${version}`)).sort();

beforeEach(async () => {
  gl = await startFakeGitLab();
  web = gl.addProject('acme/web').id;
  api = gl.addProject('acme/api').id;
  ops = gl.addProject('acme/agentic-sdlc').id;
  for (const [project, path, anchor] of [[web, 'acme/web', sha('1')], [api, 'acme/api', sha('2')], [ops, 'acme/agentic-sdlc', sha('3')]] as const) {
    gl.commit(project, anchor, 'empty');
    gl.projects.get(path)?.branches.set('master', anchor);
  }
  machines = [];
  pipelineId = 0;
});
afterEach(async () => {
  for (const m of machines) {
    m.db.close();
    rmSync(m.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  await gl.close();
});

/** Computer A delivers a feature that changes all three repositories and publishes 1.0.0.0. */
async function firstRelease(): Promise<Machine> {
  const a = machine();
  merge(web, 'I-0001', sha('a'), sha('b'), 'web-v1');
  merge(api, 'I-0001', sha('c'), sha('d'), 'api-v1');
  completed(a, 'I-0001', 'Saved links', 'feature');
  await untilPipelines(a, sha('7'));
  for (const project of [web, api, ops]) pipeline(project);
  expect((await settle(a)).state).toBe('PUBLISHED');
  return a;
}

describe('two computers and the real writer lease', () => {
  let folder: string;
  beforeEach(async () => {
    folder = mkdtempSync(join(tmpdir(), 'agentic-lease-'));
    const source = join(folder, 'source');
    await git(['init', '--quiet', '-b', 'main', source]);
    const at = { gitDir: join(source, '.git'), workTree: source };
    await git(['commit', '--quiet', '--allow-empty', '-m', 'start'], at);
    leaseRemote = join(folder, 'remote.git');
    await git(['clone', '--quiet', '--bare', source, leaseRemote]);
  });
  afterEach(() => {
    leaseRemote = null;
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  it('the second one cannot release until the first gives the workspace up', async () => {
    const [a, b] = [machine(), machine()];
    merge(web, 'I-0001', sha('a'), sha('b'), 'web-v1');
    for (const m of [a, b]) completed(m, 'I-0001', 'Saved links', 'feature');
    const authorize = async (m: Machine) => {
      const preview = await m.releases.preview(ws);
      return m.releases.authorize(approver, ws, { version: preview.version, confirm: preview.hash, accept_commits: [] });
    };
    await authorize(a);
    await expect(authorize(b)).rejects.toThrow(/being worked on from/);
    expect(b.releases.list()).toEqual([]);
    await writerLease({ dataDir: a.dir, workspaceId: ws, remote: leaseRemote ?? '', host: readFileSync(join(a.dir, 'host-id'), 'utf8').trim() }).release();
    expect((await authorize(b)).state).toBe('AUTHORIZED');
  });
  it('a computer with no repository configured cannot release', async () => {
    const a = machine();
    writeFileSync(join(a.dir, 'config', 'workspaces', `${ws}.json`), JSON.stringify({ repositories: {} }));
    merge(web, 'I-0001', sha('a'), sha('b'), 'web-v1');
    completed(a, 'I-0001', 'Saved links', 'feature');
    const preview = await a.releases.preview(ws);
    await expect(a.releases.authorize(approver, ws, { version: preview.version, confirm: preview.hash, accept_commits: [] })).rejects.toThrow(/no repository is configured/);
  });
});

describe('a release from a second computer', () => {
  it('publishes 1.0.0.0 with all three repositories changed, from the first computer', async () => {
    await firstRelease();
    expect(tagsOf('1.0.0.0')).toEqual([`${web}/v1.0.0.0`, `${api}/v1.0.0.0`, `${ops}/v1.0.0.0`].sort());
  });

  it('a computer that has never released anything learns the last release from GitLab', async () => {
    await firstRelease();
    const b = machine();
    merge(api, 'I-0002', sha('e'), sha('f'), 'api-v2');
    completed(b, 'I-0002', 'Deleting twice shows an error', 'defect_fix');
    expect(await b.releases.preview(ws)).toMatchObject({
      version: '1.0.0.1',
      iterations: [{ id: 'I-0002', flow: 'defect_fix' }],
      components: [
        { role: 'frontend', baseline: sha('b'), candidate: sha('b'), changed: false },
        { role: 'backend', baseline: sha('d'), candidate: sha('f'), changed: true },
        { role: 'orchestration', baseline: sha('7'), candidate: sha('7'), changed: false },
      ],
      unapproved: [],
      problems: [],
    });
  });

  it('will not reuse a version that another computer published', async () => {
    await firstRelease();
    const b = machine();
    merge(api, 'I-0002', sha('e'), sha('f'), 'api-v2');
    completed(b, 'I-0002', 'Deleting twice shows an error', 'defect_fix');
    const preview = await b.releases.preview(ws);
    await expect(b.releases.authorize(approver, ws, { version: '1.0.0.0', confirm: preview.hash, accept_commits: [] })).rejects.toThrow(/already been used/);
  });

  it('a repository added to the workspace after the last release starts from its master branch, and its earlier commits need accepting', async () => {
    const a = machine(false);
    merge(web, 'I-0001', sha('a'), sha('b'), 'web-v1');
    completed(a, 'I-0001', 'Saved links', 'feature');
    await untilPipelines(a, sha('7'));
    for (const project of [web, ops]) pipeline(project);
    expect((await settle(a)).state).toBe('PUBLISHED');

    const b = machine();
    merge(api, 'I-0002', sha('e'), sha('f'), 'api-v2');
    completed(b, 'I-0002', 'A backend arrives', 'feature');
    expect(await b.releases.preview(ws)).toMatchObject({
      version: '1.0.0.1',
      components: [
        { role: 'frontend', baseline: sha('b'), candidate: sha('b'), changed: false },
        { role: 'backend', baseline: sha('2'), candidate: sha('f'), changed: true },
        { role: 'orchestration', baseline: sha('7'), candidate: sha('7'), changed: false },
      ],
      problems: [],
    });
  });

  it('still refuses when the other computer\'s manifest names a repository this workspace has bound differently', async () => {
    await firstRelease();
    const b = machine();
    b.releases = releaseService({
      db: b.db, iterations: () => b.iterations, profileFor: () => ({ jobs: {} }), emit: () => undefined,
      claim: () => Promise.resolve(),
      guard: { assertOpen: () => undefined, during: (_, work) => work() },
      connect: () => Promise.resolve({
        projects: { frontend: web + 1000, backend: api, orchestration: ops },
        release: createReleaseClient({ baseUrl: gl.url, token: gl.token }), gitlab: createGitLabClient({ baseUrl: gl.url, token: gl.token }),
      }),
    });
    expect((await b.releases.preview(ws)).problems).toEqual([expect.stringContaining('was published from another computer')]);
  });

  it('refuses to guess when the other computer\'s release has no readable manifest', async () => {
    await firstRelease();
    for (const key of [...gl.packages.keys()]) if (key.endsWith('release-manifest.json')) gl.packages.delete(key);
    const b = machine();
    merge(api, 'I-0002', sha('e'), sha('f'), 'api-v2');
    completed(b, 'I-0002', 'Deleting twice shows an error', 'defect_fix');
    expect((await b.releases.preview(ws)).problems).toEqual([expect.stringContaining('1.0.0.0 was published from another computer, but its release-manifest.json')]);
  });

  it('an iteration that came over by handoff after it was already released is not offered again', async () => {
    await firstRelease();
    const b = machine();
    completed(b, 'I-0001', 'Saved links', 'feature');
    merge(api, 'I-0002', sha('e'), sha('f'), 'api-v2');
    completed(b, 'I-0002', 'Deleting twice shows an error', 'defect_fix');
    expect((await b.releases.preview(ws)).iterations.map((i) => i.id)).toEqual(['I-0002']);
  });

  it('publishes 1.0.0.1 for the changed subset, through a failure before any tag and a failure between tags', async () => {
    const a = await firstRelease();
    const b = machine();
    merge(api, 'I-0002', sha('e'), sha('f'), 'api-v2');
    completed(b, 'I-0002', 'Deleting twice shows an error', 'defect_fix');
    await untilPipelines(b, sha('8'));

    // Failure before tags: one required pipeline is red.
    pipeline(api, 'failed');
    pipeline(ops);
    let doc = await settle(b);
    expect(doc.state).toBe('BLOCKED');
    expect(tagsOf('1.0.0.1')).toEqual([]);

    // Fixed. Then GitLab fails after the first of the two tags.
    pipeline(api);
    gl.failOn('POST', new RegExp(`/projects/${ops}/repository/tags`));
    b.releases.command(approver, doc.id, { type: 'unblock', expected_revision: doc.revision });
    doc = await settle(b);
    expect(doc.state).toBe('PARTIAL_TAG');
    expect(tagsOf('1.0.0.1')).toEqual([`${api}/v1.0.0.1`]);

    b.releases.command(approver, doc.id, { type: 'resume', expected_revision: doc.revision });
    doc = await settle(b);
    expect(doc).toMatchObject({ state: 'PUBLISHED', version: '1.0.0.1', iterations: [{ id: 'I-0002' }] });
    expect(tagsOf('1.0.0.1')).toEqual([`${api}/v1.0.0.1`, `${ops}/v1.0.0.1`].sort());
    expect(tagsOf('1.0.0.0')).toHaveLength(3);

    // And the first computer, in turn, sees what the second one did.
    merge(web, 'I-0003', sha('5'), sha('6'), 'web-v2');
    completed(a, 'I-0003', 'Link folders', 'feature');
    expect(await a.releases.preview(ws)).toMatchObject({
      version: '1.0.0.2',
      iterations: [{ id: 'I-0003' }],
      components: [
        { role: 'frontend', baseline: sha('b'), candidate: sha('6'), changed: true },
        { role: 'backend', baseline: sha('f'), candidate: sha('f'), changed: false },
        { role: 'orchestration', baseline: sha('8'), candidate: sha('8'), changed: false },
      ],
      problems: [],
    });
  });
});
