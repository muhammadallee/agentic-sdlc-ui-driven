/**
 * A coordinated release from authorization to published, against the in-memory GitLab.
 * The acceptance criteria of plan section 12 that belong to M4 are named on their tests.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EngineError } from '../src/engine/errors.ts';
import type { Actor, IterationDoc } from '../src/engine/types.ts';
import { createReleaseClient } from '../src/gitlab/release-client.ts';
import { createGitLabClient } from '../src/gitlab/client.ts';
import { openJournal, type Db } from '../src/journal/db.ts';
import { releaseService, type ReleaseDoc, type ReleaseProfile, type ReleaseService } from '../src/release/service.ts';
import { startFakeGitLab, type FakeGitLab } from './fixtures/fake-gitlab.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
const approver: Actor = { id: 'sam', role: 'approver' };
const sha = (c: string) => c.repeat(40);
const ws = 'ws-1';

let tmp: string;
let db: Db;
let gl: FakeGitLab;
let web: number;
let api: number;
let ops: number;
let iterations: IterationDoc[];
let profile: ReleaseProfile | null;
let service: ReleaseService;
let events: string[];
let claim: (workspaceId: string) => Promise<void>;
/** What each iteration's verification recorded as the commit a person reviewed, per repository. */
let reviewed: Record<string, Partial<Record<'frontend' | 'backend', string>>>;

function open(): ReleaseService {
  return releaseService({
    db,
    iterations: () => iterations,
    reviewedHeads: (iteration) => reviewed[iteration.id] ?? {},
    profileFor: () => profile,
    claim: (workspaceId) => claim(workspaceId),
    guard: { assertOpen: () => undefined, during: (_, work) => work() },
    connect: () => Promise.resolve({
      projects: { frontend: web, backend: api, orchestration: ops },
      release: createReleaseClient({ baseUrl: gl.url, token: gl.token }),
      gitlab: createGitLabClient({ baseUrl: gl.url, token: gl.token }),
    }),
    emit: (type) => void events.push(type),
  });
}
function completed(id: string, title: string): IterationDoc {
  return { id, workspace_id: ws, title, flow: 'feature', mode: 'live', state: 'COMPLETED' } as IterationDoc;
}
/** Merges an iteration's branch into main of a project, as a person would in GitLab. */
function merge(project: number, iteration: string, commit: string, head: string, tree: string) {
  const iid = gl.openMergeRequest(project, `feature-agentic/${iteration.toLowerCase()}`, 'main', [commit]);
  gl.mergeInto(project, iid, head, tree);
}
let pipelineId = 0;
function pipeline(project: number, status = 'success', jobs: Record<string, string> = {}) {
  const head = gl.projects.get(pathOf(project))?.branches.get('main') ?? '';
  const id = ++pipelineId;
  gl.pipelines.push({ id, project_id: project, sha: head, status, ref: 'main', source: 'push' });
  const names = project === ops ? ['integration', 'security'] : ['test'];
  for (const name of names) gl.jobs.push({ id: id * 10 + gl.jobs.length, pipeline_id: id, name, status: jobs[name] ?? 'success', allow_failure: false });
}
const pathOf = (project: number) => (project === web ? 'acme/web' : project === api ? 'acme/api' : 'acme/agentic-sdlc');

async function authorize(actor: Actor = approver, accept: string[] = []): Promise<ReleaseDoc> {
  const preview = await service.preview(ws, accept);
  return service.authorize(actor, ws, { version: preview.version, confirm: preview.hash, accept_commits: accept });
}
/** Ticks until nothing moves any more, and returns where the release stands. */
async function settle(id = 'R-0001'): Promise<ReleaseDoc> {
  for (let i = 0; i < 40; i++) if (!(await service.tick())) break;
  return service.get(id);
}
function mergeDocs(head = sha('7'), version = '1.0.0.0') {
  const mr = [...gl.mergeRequests].reverse().find((m) => m.state === 'opened' && m.source_branch.startsWith(`feature-agentic/release-${version}`));
  if (!mr) throw new Error('no documentation merge request was opened');
  mr.commits = [gl.projects.get('acme/agentic-sdlc')?.branches.get(mr.source_branch) ?? ''];
  // A reauthorization reuses the version but the generated notes contain a new release ID.
  gl.mergeInto(ops, mr.iid, head, `docs-${mr.source_branch}`);
}
async function untilPipelines() {
  await authorize();
  await settle();
  mergeDocs();
  return settle();
}
const tags = () => [...gl.tags.keys()].sort();

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-release-'));
  db = openJournal(tmp);
  gl = await startFakeGitLab();
  web = gl.addProject('acme/web').id;
  api = gl.addProject('acme/api').id;
  ops = gl.addProject('acme/agentic-sdlc').id;
  // Every project starts from the empty master commit that provisioning created.
  for (const [project, anchor] of [[web, sha('1')], [api, sha('2')], [ops, sha('3')]] as const) {
    gl.commit(project, anchor, 'empty');
    gl.projects.get(pathOf(project))?.branches.set('master', anchor);
  }
  // One completed feature, which changed the frontend only.
  merge(web, 'I-0001', sha('a'), sha('b'), 'web-v1');
  iterations = [completed('I-0001', 'Saved links')];
  profile = { jobs: { frontend: ['test'], backend: ['test'], orchestration: ['integration', 'security'] } };
  events = [];
  claim = () => Promise.resolve();
  reviewed = {};
  pipelineId = 0;
  service = open();
});
afterEach(async () => {
  db.close();
  await gl.close();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('the writer lease of the workspace', () => {
  const held = () => Promise.reject(new EngineError('conflict', 'This workspace is being worked on from desktop.'));
  it('a release cannot be authorized while another computer holds it', async () => {
    const preview = await service.preview(ws);
    claim = held;
    await expect(service.authorize(approver, ws, { version: preview.version, confirm: preview.hash })).rejects.toThrow(/being worked on from desktop/);
    expect(service.list()).toEqual([]);
  });
  it('losing it before the documents are prepared changes nothing in GitLab, and the release says why it waits', async () => {
    await authorize();
    claim = held;
    gl.mutations.length = 0;
    const doc = await settle();
    expect(doc.status).toMatch(/being worked on from desktop/);
    expect(gl.mutations).toEqual([]);
  });
  it('losing it once pipelines are green creates no tag, and the release goes on when it is back', async () => {
    await untilPipelines();
    pipeline(web);
    pipeline(ops);
    claim = held;
    await settle();
    expect(tags()).toEqual([]);
    claim = () => Promise.resolve();
    expect((await settle()).state).toBe('PUBLISHED');
  });
  it('is asked for again before each tag', async () => {
    await untilPipelines();
    pipeline(web);
    pipeline(ops);
    claim = () => (gl.tags.size > 0 ? held() : Promise.resolve());
    const doc = await settle();
    expect(gl.tags.size).toBe(1);
    expect(doc.state).toBe('PARTIAL_TAG');
    claim = () => Promise.resolve();
    service.command(owner, doc.id, { type: 'resume', expected_revision: doc.revision });
    expect((await settle()).state).toBe('PUBLISHED');
  });
});

describe('an iteration is merged when every repository it changed is merged, from the commit that was reviewed', () => {
  /** A second iteration that changed both repositories. Only the frontend part has been merged by someone. */
  function twoRepositories() {
    iterations.push(completed('I-0002', 'Both sides'));
    reviewed['I-0002'] = { frontend: sha('d'), backend: sha('f') };
  }
  it('does not advance while one of its two repositories is not merged', async () => {
    twoRepositories();
    merge(web, 'I-0002', sha('d'), sha('c'), 'web-v2');
    await authorize();
    const doc = await settle();
    expect(doc.state).toBe('WAITING_MERGES');
    expect(doc.status).toContain('I-0002');
    expect(doc.status).toContain('backend');
    expect(doc.status).not.toContain('frontend');
  });
  it('is recorded with the commits each repository was reviewed at, in what the approver authorizes', async () => {
    twoRepositories();
    expect((await service.preview(ws)).iterations.find((i) => i.id === 'I-0002')).toMatchObject({ heads: { frontend: sha('d'), backend: sha('f') } });
  });
  it('is refused at authorization when a merge request from its branch holds other commits than the reviewed ones', async () => {
    twoRepositories();
    merge(web, 'I-0002', sha('9'), sha('c'), 'web-v2');
    const preview = await service.preview(ws);
    expect(preview.problems.join('\n')).toContain('I-0002: the frontend merge request holds other commits than the reviewed commit');
    await expect(authorize()).rejects.toThrow(/reviewed commit/);
  });
  it('blocks when a merge request from its reused branch is merged after authorization, instead of waiting for the right one', async () => {
    twoRepositories();
    await authorize();
    await settle();
    merge(web, 'I-0002', sha('9'), sha('c'), 'web-v2');
    const doc = await settle();
    expect(doc).toMatchObject({ state: 'BLOCKED', status: expect.stringContaining('I-0002: the frontend merge request holds other commits than the reviewed commit') });
  });
  it('still relies on any merged repository for an iteration that recorded no reviewed commits', async () => {
    await authorize();
    expect((await settle()).state).toBe('PREPARING_DOCS');
  });
});

describe('what a release would contain', () => {
  it('shows each repository with its baseline, its candidate and whether it changed', async () => {
    const preview = await service.preview(ws);
    expect(preview).toMatchObject({
      version: '1.0.0.0',
      iterations: [{ id: 'I-0001', title: 'Saved links' }],
      components: [
        { role: 'frontend', baseline: sha('1'), candidate: sha('b'), changed: true },
        { role: 'backend', baseline: sha('2'), candidate: sha('2'), changed: false },
        { role: 'orchestration', baseline: sha('3'), candidate: sha('3'), changed: false },
      ],
      problems: [],
    });
  });
  it('with no changes anywhere there is nothing to release (AC-34)', async () => {
    iterations = [];
    gl.projects.get('acme/web')?.branches.set('main', sha('1'));
    expect((await service.preview(ws)).problems).toEqual(['Nothing has changed since the last release, so there is nothing to release.']);
    await expect(authorize()).rejects.toThrow(/nothing to release/);
  });
  it('a commit nobody approved blocks authorization until the approver names it (AC-38)', async () => {
    gl.commit(web, sha('e'), 'web-hotfix');
    const preview = await service.preview(ws);
    expect(preview.unapproved).toEqual([{ role: 'frontend', sha: sha('e') }]);
    await expect(authorize()).rejects.toThrow(/not part of any selected iteration/);
    expect((await authorize(approver, [sha('e')])).state).toBe('AUTHORIZED');
  });
  it('a tag of the proposed name that already exists is reported before anything is prepared', async () => {
    gl.tags.set(`${web}/v1.0.0.0`, { sha: sha('f'), message: 'by hand' });
    const preview = await service.preview(ws);
    expect(preview.problems).toEqual([expect.stringMatching(/frontend: tag v1\.0\.0\.0 already exists at f{12}.*will not be moved/)]);
    await expect(authorize()).rejects.toThrow(/tag v1\.0\.0\.0 already exists/);
    expect(events).not.toContain('release.authorized');
  });
  it('the same holds for the orchestration project, which is tagged too', async () => {
    gl.tags.set(`${ops}/v1.0.0.0`, { sha: sha('f'), message: 'by hand' });
    expect((await service.preview(ws)).problems).toEqual([expect.stringMatching(/orchestration: tag v1\.0\.0\.0 already exists/)]);
  });
  it('a tag on a repository that will not be tagged is not a problem', async () => {
    gl.tags.set(`${api}/v1.0.0.0`, { sha: sha('f'), message: 'by hand' });
    expect((await service.preview(ws)).problems).toEqual([]);
  });
  it('an iteration that is not completed is not offered', async () => {
    iterations.push({ ...completed('I-0002', 'Half done'), state: 'RUNNING' });
    expect((await service.preview(ws)).iterations.map((i) => i.id)).toEqual(['I-0001']);
  });
  it('a simulated iteration is not offered', async () => {
    iterations.push({ ...completed('I-0002', 'Pretend'), mode: 'simulated' });
    expect((await service.preview(ws)).iterations.map((i) => i.id)).toEqual(['I-0001']);
  });
});

describe('authorization (AC-51)', () => {
  it('nothing is created before it, however green CI is', async () => {
    pipeline(web);
    await settle().catch(() => undefined);
    expect(gl.mutations).toEqual([]);
  });
  it.each(['operator', 'viewer'] as const)('%s cannot give it', async (role) => {
    await expect(authorize({ id: 'x', role })).rejects.toThrow(/may not/);
  });
  it('it is refused when the repositories changed since the approver looked', async () => {
    const preview = await service.preview(ws);
    merge(web, 'I-0001', sha('c'), sha('d'), 'web-v2');
    await expect(service.authorize(approver, ws, { version: preview.version, confirm: preview.hash, accept_commits: [] })).rejects.toThrow(/changed since/);
  });
  it('it is refused for a version that is not valid', async () => {
    const preview = await service.preview(ws);
    await expect(service.authorize(approver, ws, { version: '1.0', confirm: preview.hash, accept_commits: [] })).rejects.toThrow(/major\.minor\.hotfix\.build/);
  });
  it('one release at a time per workspace', async () => {
    await authorize();
    await expect(authorize()).rejects.toThrow(/R-0001 is still/);
  });
});

describe('documents first (AC-37)', () => {
  it('a merge request with both documents, as Markdown and DOCX, is opened on the orchestration project', async () => {
    await authorize();
    const doc = await settle();
    expect(doc).toMatchObject({ state: 'PREPARING_DOCS', status: expect.stringContaining('to be merged') });
    const files = [...gl.files.keys()].filter((k) => k.startsWith(`${ops}/feature-agentic/release-1.0.0.0-r-0001/`)).map((k) => k.split('/').at(-1)).sort();
    expect(files).toEqual(['release-notes.docx', 'release-notes.md', 'transition-plan.docx', 'transition-plan.md']);
    expect(tags()).toEqual([]);
  });
  it('asking again does not open a second one', async () => {
    await authorize();
    await settle();
    await settle();
    expect(gl.mergeRequests.filter((m) => m.project_id === ops)).toHaveLength(1);
  });
  it('rejects an unrelated file inside the documents MR and never trusts it after cancellation', async () => {
    await authorize();
    await settle();
    const mr = gl.mergeRequests.find((m) => m.project_id === ops && m.state === 'opened')!;
    gl.files.set(`${ops}/${mr.source_branch}/src/unrelated.ts`, new Uint8Array([42]));
    mergeDocs();
    const blocked = await settle();
    expect(blocked).toMatchObject({ state: 'BLOCKED', status: expect.stringContaining('src/unrelated.ts') });
    expect(tags()).toEqual([]);
    service.command(owner, blocked.id, { type: 'cancel', expected_revision: blocked.revision });
    expect((await service.preview(ws)).unapproved).toContainEqual({ role: 'orchestration', sha: sha('7') });
  });
  it('does not auto-approve a documents branch merged after cancellation', async () => {
    await authorize();
    const waiting = await settle();
    service.command(owner, waiting.id, { type: 'cancel', expected_revision: waiting.revision });
    mergeDocs();
    expect((await service.preview(ws)).unapproved).toContainEqual({ role: 'orchestration', sha: sha('7') });
  });
  it('once it is merged, the orchestration repository is a changed participant', async () => {
    const doc = await untilPipelines();
    expect(doc.state).toBe('WAITING_PIPELINES');
    expect(doc.components.find((c) => c.role === 'orchestration')).toMatchObject({ changed: true, candidate: sha('7') });
  });
});

describe('the pipeline gate', () => {
  it('no pipeline yet: waiting, no tags (AC-35)', async () => {
    expect((await untilPipelines()).state).toBe('WAITING_PIPELINES');
    expect(tags()).toEqual([]);
  });
  it('one green and one still running: waiting, no tags (AC-35)', async () => {
    await untilPipelines();
    pipeline(web);
    pipeline(ops, 'running');
    expect((await settle()).state).toBe('WAITING_PIPELINES');
    expect(tags()).toEqual([]);
  });
  it.each(['failed', 'canceled', 'skipped', 'manual'])('one green and one %s: blocked, no tags anywhere (AC-35)', async (status) => {
    await untilPipelines();
    pipeline(web);
    pipeline(ops, status);
    expect(await settle()).toMatchObject({ state: 'BLOCKED', status: expect.stringContaining(status) });
    expect(tags()).toEqual([]);
  });
  it('a green pipeline for an older commit is not evidence (AC-35)', async () => {
    await untilPipelines();
    pipeline(ops);
    gl.pipelines.push({ id: 99, project_id: web, sha: sha('a'), status: 'success', ref: 'main', source: 'push' });
    expect((await settle()).state).toBe('WAITING_PIPELINES');
    expect(tags()).toEqual([]);
  });
  it('the cross-repository security check failing blocks the release (AC-43)', async () => {
    await untilPipelines();
    pipeline(web);
    pipeline(ops, 'success', { security: 'failed' });
    expect(await settle()).toMatchObject({ state: 'BLOCKED', status: expect.stringContaining('security') });
    expect(tags()).toEqual([]);
  });
  it('without a release profile nothing can be called proven', async () => {
    profile = null;
    await untilPipelines();
    pipeline(web);
    pipeline(ops);
    expect(await settle()).toMatchObject({ state: 'BLOCKED', status: expect.stringContaining('release profile') });
    expect(tags()).toEqual([]);
  });
  it('the approver is shown which jobs will have to pass', async () => {
    expect((await service.preview(ws)).required_jobs).toEqual({ frontend: ['test'], backend: ['test'], orchestration: ['integration', 'security'] });
  });
  it('dropping a failing job from the profile after authorization does not make it optional', async () => {
    await untilPipelines();
    profile = { jobs: { frontend: ['test'], backend: ['test'], orchestration: ['integration'] } };
    pipeline(web);
    pipeline(ops, 'success', { security: 'failed' });
    expect(await settle()).toMatchObject({ state: 'BLOCKED', status: expect.stringContaining('security') });
    expect(tags()).toEqual([]);
  });
  it('a profile that changed while the approver was reading has to be reviewed again', async () => {
    const preview = await service.preview(ws);
    profile = { jobs: { frontend: ['test'], backend: ['test'], orchestration: ['integration'] } };
    await expect(service.authorize(approver, ws, { version: preview.version, confirm: preview.hash, accept_commits: [] })).rejects.toThrow(/changed since/);
  });
  it('main moving after authorization blocks (AC-38)', async () => {
    await untilPipelines();
    gl.commit(web, sha('e'), 'web-late');
    pipeline(web);
    pipeline(ops);
    expect(await settle()).toMatchObject({ state: 'BLOCKED', status: expect.stringContaining('frontend') });
    expect(tags()).toEqual([]);
  });
  it('a commit slipped into the orchestration project next to the documents blocks (AC-38)', async () => {
    await authorize();
    await settle();
    mergeDocs();
    gl.commit(ops, sha('8'), 'ops-unreviewed');
    expect(await settle()).toMatchObject({ state: 'BLOCKED', status: expect.stringContaining('orchestration') });
  });
});

describe('tagging and publishing', () => {
  async function green() {
    await untilPipelines();
    pipeline(web);
    pipeline(ops);
  }
  it('checks main again after the tag intent is saved (AC-38)', async () => {
    await green();
    await service.tick();
    await service.tick();
    expect(service.get('R-0001').state).toBe('TAGGING');
    gl.commit(web, sha('e'), 'late');
    expect(await settle()).toMatchObject({ state: 'BLOCKED', status: expect.stringContaining('frontend') });
    expect(tags()).toEqual([]);
  });
  it('records the green pipeline that actually allowed tagging', async () => {
    await green();
    await service.tick();
    await service.tick();
    pipeline(web);
    expect((await settle()).evidence.frontend?.pipeline_id).toBe(pipelineId);
  });
  it('preserves partial tags when even an unchanged participant drifts on resume', async () => {
    await green();
    gl.failOn('POST', new RegExp(`/projects/${ops}/repository/tags`));
    const partial = await settle();
    gl.commit(api, sha('e'), 'late');
    service.command(owner, partial.id, { type: 'resume', expected_revision: partial.revision });
    expect(await settle()).toMatchObject({ state: 'PARTIAL_TAG', status: expect.stringContaining('backend') });
    expect(tags()).toEqual([`${web}/v1.0.0.0`]);
  });
  it('the last green pipeline is enough: changed repositories are tagged and published with no further click (AC-33, AC-36)', async () => {
    await green();
    const doc = await settle();
    expect(doc.state).toBe('PUBLISHED');
    expect(gl.tags.get(`${web}/v1.0.0.0`)?.sha).toBe(sha('b'));
    expect(gl.tags.get(`${ops}/v1.0.0.0`)?.sha).toBe(sha('7'));
    expect(tags()).toEqual([`${web}/v1.0.0.0`, `${ops}/v1.0.0.0`].sort());
    expect(gl.releases.has(`${api}/v1.0.0.0`)).toBe(false);
  });
  it('when all three changed, all three get the same tag (AC-32)', async () => {
    merge(api, 'I-0001', sha('c'), sha('d'), 'api-v1');
    await untilPipelines();
    pipeline(web);
    pipeline(api);
    pipeline(ops);
    expect((await settle()).state).toBe('PUBLISHED');
    expect(tags()).toEqual([`${web}/v1.0.0.0`, `${api}/v1.0.0.0`, `${ops}/v1.0.0.0`].sort());
  });
  it('the published record holds the evidence and the asset checksums (AC-49)', async () => {
    await green();
    const doc = await settle();
    expect(doc.evidence.frontend).toMatchObject({ pipeline_id: 1 });
    expect(doc.assets.map((a) => a.name)).toEqual(['release-notes.docx', 'transition-plan.docx', 'release-manifest.json']);
    for (const asset of doc.assets) expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(gl.packages.size).toBe(3);
  });
  it('a manifest of every component, tagged or not, is published with the release (AC-42)', async () => {
    await green();
    await settle();
    const entry = [...gl.packages].find(([key]) => key.endsWith('release-manifest.json'));
    const manifest: unknown = JSON.parse(Buffer.from(entry?.[1] ?? new Uint8Array()).toString('utf8'));
    expect(manifest).toMatchObject({
      release_id: 'R-0001',
      version: '1.0.0.0',
      iterations: ['I-0001'],
      components: {
        frontend: { project_id: web, baseline_sha: sha('1'), candidate_sha: sha('b'), changed: true, tag: 'v1.0.0.0', pipeline_id: 1 },
        backend: { project_id: api, baseline_sha: sha('2'), candidate_sha: sha('2'), changed: false, tag: null },
        orchestration: { project_id: ops, baseline_sha: sha('3'), candidate_sha: sha('7'), changed: true, tag: 'v1.0.0.0' },
      },
      assets: [{ name: 'release-notes.docx' }, { name: 'transition-plan.docx' }],
    });
  });
  it('a failure after the first tag stops at PARTIAL_TAG and waits for a person (AC-39)', async () => {
    await green();
    gl.failOn('POST', new RegExp(`/projects/${ops}/repository/tags`));
    expect((await settle()).state).toBe('PARTIAL_TAG');
    expect(tags()).toEqual([`${web}/v1.0.0.0`]);
    expect((await settle()).state).toBe('PARTIAL_TAG');
  });
  it('resuming keeps the first tag and finishes the release (AC-39)', async () => {
    await green();
    gl.failOn('POST', new RegExp(`/projects/${ops}/repository/tags`));
    const partial = await settle();
    service.command(owner, partial.id, { type: 'resume', expected_revision: partial.revision });
    expect((await settle()).state).toBe('PUBLISHED');
    expect(tags()).toEqual([`${web}/v1.0.0.0`, `${ops}/v1.0.0.0`].sort());
  });
  it('a required pipeline that turned red after the first tag stops the remaining tags', async () => {
    await green();
    gl.failOn('POST', new RegExp(`/projects/${ops}/repository/tags`));
    const partial = await settle();
    pipeline(ops, 'failed');
    service.command(owner, partial.id, { type: 'resume', expected_revision: partial.revision });
    expect(await settle()).toMatchObject({ state: 'PARTIAL_TAG', status: expect.stringContaining('failed') });
    expect(tags()).toEqual([`${web}/v1.0.0.0`]);
  });
  it('a partial release cannot be canceled', async () => {
    await green();
    gl.failOn('POST', new RegExp(`/projects/${ops}/repository/tags`));
    const partial = await settle();
    expect(() => service.command(owner, partial.id, { type: 'cancel', expected_revision: partial.revision })).toThrow();
  });
  it('a tag of that name at another commit blocks with nothing created (AC-40)', async () => {
    await green();
    gl.tags.set(`${ops}/v1.0.0.0`, { sha: sha('f'), message: 'by hand' });
    expect(await settle()).toMatchObject({ state: 'BLOCKED', status: expect.stringContaining('already exists') });
    expect(tags()).toEqual([`${ops}/v1.0.0.0`]);
  });
  it('a failure while publishing stops at PARTIAL_PUBLISH, and resuming finishes it (AC-41)', async () => {
    await green();
    gl.failOn('POST', new RegExp(`/projects/${ops}/releases`));
    const partial = await settle();
    expect(partial.state).toBe('PARTIAL_PUBLISH');
    service.command(approver, partial.id, { type: 'resume', expected_revision: partial.revision });
    expect((await settle()).state).toBe('PUBLISHED');
    expect(gl.packages.size).toBe(3);
  });
  it('a restart between any two steps carries on from the journal', async () => {
    await green();
    for (let i = 0; i < 40; i++) {
      service = open();
      if (!(await service.tick())) break;
    }
    expect(service.get('R-0001').state).toBe('PUBLISHED');
    expect(tags()).toEqual([`${web}/v1.0.0.0`, `${ops}/v1.0.0.0`].sort());
  });
  it('emits the state changes in order', async () => {
    await green();
    await settle();
    expect(events).toEqual(['release.authorized', 'release.waiting_merges', 'release.preparing_docs', 'release.waiting_pipelines', 'release.ready_to_tag', 'release.tagging', 'release.tagged', 'release.publishing', 'release.published']);
  });
});

describe('people', () => {
  it('a blocked release can be canceled while no tag exists', async () => {
    await untilPipelines();
    pipeline(web, 'failed');
    pipeline(ops);
    const blocked = await settle();
    expect(service.command(owner, blocked.id, { type: 'cancel', expected_revision: blocked.revision }).state).toBe('CANCELED');
  });
  it('unblocking walks through merges, documents and pipelines again on fresh evidence', async () => {
    await untilPipelines();
    pipeline(web, 'failed');
    pipeline(ops);
    const blocked = await settle();
    pipeline(web);
    service.command(approver, blocked.id, { type: 'unblock', expected_revision: blocked.revision });
    expect((await settle()).state).toBe('PUBLISHED');
  });
  it('a command against an old revision is refused', async () => {
    const doc = await authorize();
    expect(() => service.command(owner, doc.id, { type: 'cancel', expected_revision: doc.revision - 1 })).toThrow(/changed since/);
  });
});

describe('authorizing again after a cancellation', () => {
  async function cancel() {
    const doc = service.get('R-0001');
    service.command(owner, doc.id, { type: 'cancel', expected_revision: doc.revision });
  }
  async function finishSecond() {
    await authorize();
    expect(await settle('R-0002')).toMatchObject({ state: 'PREPARING_DOCS', status: expect.stringContaining('to be merged') });
    mergeDocs(sha('9'));
    await settle('R-0002');
    pipeline(web);
    pipeline(ops);
    return settle('R-0002');
  }
  it('works when the first documents were never merged', async () => {
    await authorize();
    await settle();
    await cancel();
    expect((await finishSecond()).state).toBe('PUBLISHED');
    expect(gl.tags.get(`${ops}/v1.0.0.0`)?.sha).toBe(sha('9'));
  });
  it('works when the first documents were already merged, without asking anyone to accept them', async () => {
    await untilPipelines();
    await cancel();
    expect((await service.preview(ws)).unapproved).toEqual([]);
    expect((await finishSecond()).state).toBe('PUBLISHED');
    expect(gl.tags.get(`${ops}/v1.0.0.0`)?.sha).toBe(sha('9'));
  });
  it('documents left behind by a canceled release are not by themselves something to release (AC-34)', async () => {
    await untilPipelines();
    await cancel();
    merge(web, 'I-0001', sha('c'), sha('d'), 'empty');
    expect((await service.preview(ws)).problems).toEqual(['Nothing has changed since the last release, so there is nothing to release.']);
  });
});

describe('the release after this one (AC-42)', () => {
  it('starts from what was published, including for the repository that was not tagged', async () => {
    await untilPipelines();
    pipeline(web);
    pipeline(ops);
    expect((await settle()).state).toBe('PUBLISHED');

    merge(api, 'I-0002', sha('c'), sha('d'), 'api-v1');
    iterations.push(completed('I-0002', 'Links API'));
    expect(await service.preview(ws)).toMatchObject({
      version: '1.0.0.1',
      iterations: [{ id: 'I-0002' }],
      components: [
        { role: 'frontend', baseline: sha('b'), candidate: sha('b'), changed: false },
        { role: 'backend', baseline: sha('2'), candidate: sha('d'), changed: true },
        { role: 'orchestration', baseline: sha('7'), candidate: sha('7'), changed: false },
      ],
      problems: [],
    });
  });
});
