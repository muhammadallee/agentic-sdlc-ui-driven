/** Creating tags and publishing a release, including every way it can stop halfway (plan 7.3 steps 6 to 9). */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createReleaseClient, type ReleaseClient } from '../src/gitlab/release-client.ts';
import { publishRelease, tagRelease, type ReleaseIntent } from '../src/release/execute.ts';
import { startFakeGitLab, type FakeGitLab } from './fixtures/fake-gitlab.ts';

let gl: FakeGitLab;
let client: ReleaseClient;
let web: number;
let api: number;
let ops: number;
let intent: ReleaseIntent;
const sha = (c: string) => c.repeat(40);
const tagOf = (project: number) => gl.tags.get(`${project}/v1.0.0.0`);

beforeEach(async () => {
  gl = await startFakeGitLab();
  web = gl.addProject('acme/web').id;
  api = gl.addProject('acme/api').id;
  ops = gl.addProject('acme/agentic-sdlc').id;
  client = createReleaseClient({ baseUrl: gl.url, token: gl.token });
  intent = {
    release_id: 'R-0001', version: '1.0.0.0',
    components: [
      { role: 'frontend', project_id: web, sha: sha('a') },
      { role: 'backend', project_id: api, sha: sha('b') },
      { role: 'orchestration', project_id: ops, sha: sha('c') },
    ],
  };
});
afterEach(() => gl.close());

describe('tagging', () => {
  it('every changed repository gets the same tag, each at its own exact commit (AC-32)', async () => {
    expect(await tagRelease(client, intent)).toEqual({ status: 'tagged' });
    expect([tagOf(web)?.sha, tagOf(api)?.sha, tagOf(ops)?.sha]).toEqual([sha('a'), sha('b'), sha('c')]);
  });
  it('a repository that is not in the intent gets nothing (AC-33)', async () => {
    intent.components = intent.components.filter((c) => c.role !== 'backend');
    await tagRelease(client, intent);
    expect(tagOf(api)).toBeUndefined();
    expect(gl.mutations.filter((m) => m.includes(`/projects/${api}/`))).toEqual([]);
  });
  it('running it again changes nothing', async () => {
    await tagRelease(client, intent);
    gl.mutations.length = 0;
    expect(await tagRelease(client, intent)).toEqual({ status: 'tagged' });
    expect(gl.mutations).toEqual([]);
  });
});

describe('protected tags (plan 7.3 step 6)', () => {
  it('the v* tags are protected for Maintainers before the first tag is created in each repository', async () => {
    await tagRelease(client, intent);
    for (const project of [web, api, ops]) {
      expect(gl.tagProtections.get(`${project}/v*`)).toBe(40);
      const mine = gl.mutations.filter((m) => m.includes(`/projects/${project}/`));
      expect(mine.findIndex((m) => m.includes('/protected_tags'))).toBeGreaterThanOrEqual(0);
      expect(mine.findIndex((m) => m.includes('/protected_tags'))).toBeLessThan(mine.findIndex((m) => m.includes('/repository/tags')));
    }
  });
  it('a pattern open to a wider group stops the release before any change, and is never removed', async () => {
    gl.tagProtections.set(`${ops}/v*`, 30);
    expect(await tagRelease(client, intent)).toMatchObject({ status: 'failed', reason: expect.stringMatching(/orchestration.*v\*.*Maintainers/s) });
    expect(gl.mutations).toEqual([]);
    expect(gl.tagProtections.get(`${ops}/v*`)).toBe(30);
  });
  it.each([
    ['a single user', [{ access_level: 40, user_id: 7 }]],
    ['a group', [{ access_level: 40 }, { access_level: 40, group_id: 3 }]],
    ['a deploy key', [{ access_level: 40, deploy_key_id: 5 }]],
    ['nobody that GitLab names', []],
  ])('a pattern opened to %s stops the release, whatever level GitLab reports', async (_, grants) => {
    gl.tagProtections.set(`${api}/v*`, grants);
    expect(await tagRelease(client, intent)).toMatchObject({ status: 'failed', reason: expect.stringContaining('backend') });
    expect(gl.mutations).toEqual([]);
  });
  it('a retry also looks at the repositories that already have their tag', async () => {
    gl.failOn('POST', new RegExp(`/projects/${api}/repository/tags`));
    await tagRelease(client, intent);
    gl.tagProtections.set(`${web}/v*`, 30);
    gl.mutations.length = 0;
    expect(await tagRelease(client, intent)).toMatchObject({ status: 'partial', reason: expect.stringContaining('frontend'), done: ['frontend'] });
    expect(gl.mutations).toEqual([]);
  });
  it('a retry protects a tagged repository whose rule has gone, before it tags another one', async () => {
    gl.failOn('POST', new RegExp(`/projects/${api}/repository/tags`));
    await tagRelease(client, intent);
    gl.tagProtections.delete(`${web}/v*`);
    gl.mutations.length = 0;
    expect(await tagRelease(client, intent)).toEqual({ status: 'tagged' });
    expect(gl.mutations[0]).toBe(`POST /api/v4/projects/${web}/protected_tags`);
    expect(gl.tagProtections.get(`${web}/v*`)).toBe(40);
  });
  it('a retry that finds every tag in place still looks at the rules', async () => {
    await tagRelease(client, intent);
    gl.tagProtections.set(`${web}/v*`, 30);
    expect(await tagRelease(client, intent)).toMatchObject({ status: 'partial', reason: expect.stringContaining('frontend'), missing: [] });
  });
  it('nothing is protected once the release may no longer write', async () => {
    let allowed = 2;
    const result = await tagRelease(client, intent, () => Promise.resolve(allowed-- > 0 ? null : 'another computer has the workspace'));
    expect(result).toMatchObject({ status: 'partial', done: ['frontend'], reason: 'another computer has the workspace' });
    expect(gl.mutations.filter((m) => !m.includes(`/projects/${web}/`))).toEqual([]);
  });
  it.each([0, 60])('a stricter protection (level %i) is left as it is', async (level) => {
    gl.tagProtections.set(`${web}/v*`, level);
    await tagRelease(client, intent);
    expect(gl.tagProtections.get(`${web}/v*`)).toBe(level);
    expect(gl.mutations.filter((m) => m.includes(`/projects/${web}/protected_tags`))).toEqual([]);
  });
  it('a repository that cannot be protected gets no tag, and the release says why', async () => {
    gl.failOn('POST', new RegExp(`/projects/${api}/protected_tags`));
    const result = await tagRelease(client, intent);
    expect(result).toMatchObject({ status: expect.stringMatching(/failed|partial/) });
    expect(gl.tags.has(`${api}/v1.0.0.0`)).toBe(false);
  });
});

describe('a tag that is already there (AC-40)', () => {
  it('at another commit blocks before any tag is created anywhere', async () => {
    gl.tags.set(`${ops}/v1.0.0.0`, { sha: sha('f'), message: 'Agentic-SDLC release R-0001, version 1.0.0.0' });
    const result = await tagRelease(client, intent);
    expect(result).toMatchObject({ status: 'conflict', reason: expect.stringContaining('orchestration') });
    expect(gl.mutations).toEqual([]);
    expect(tagOf(ops)?.sha).toBe(sha('f'));
  });
  it('made by someone else blocks, even at the right commit', async () => {
    gl.tags.set(`${web}/v1.0.0.0`, { sha: sha('a'), message: 'tagged by hand' });
    expect(await tagRelease(client, intent)).toMatchObject({ status: 'conflict', reason: expect.stringContaining('not created by this release') });
    expect(gl.mutations).toEqual([]);
  });
  it('made by another release blocks', async () => {
    gl.tags.set(`${web}/v1.0.0.0`, { sha: sha('a'), message: 'Agentic-SDLC release R-0009, version 1.0.0.0' });
    expect(await tagRelease(client, intent)).toMatchObject({ status: 'conflict' });
  });
});

describe('failing partway (AC-39)', () => {
  it('a failure on the first tag leaves no tags at all', async () => {
    gl.failOn('POST', new RegExp(`/projects/${web}/repository/tags`));
    expect(await tagRelease(client, intent)).toMatchObject({ status: 'failed' });
    expect(gl.tags.size).toBe(0);
  });
  it('a failure after the first tag is reported as partial, with what exists and what does not', async () => {
    gl.failOn('POST', new RegExp(`/projects/${api}/repository/tags`));
    expect(await tagRelease(client, intent)).toMatchObject({ status: 'partial', done: ['frontend'], missing: ['backend', 'orchestration'] });
    expect(tagOf(web)?.sha).toBe(sha('a'));
  });
  it('the retry keeps the existing tag and creates only the missing ones', async () => {
    gl.failOn('POST', new RegExp(`/projects/${api}/repository/tags`));
    await tagRelease(client, intent);
    gl.mutations.length = 0;
    expect(await tagRelease(client, intent)).toEqual({ status: 'tagged' });
    // api was already protected by the first attempt, so only ops needs it. The web tag is never touched.
    expect(gl.mutations).toEqual([`POST /api/v4/projects/${api}/repository/tags`, `POST /api/v4/projects/${ops}/protected_tags`, `POST /api/v4/projects/${ops}/repository/tags`]);
  });
  it('a tag that was created although the reply was lost counts as created', async () => {
    gl.dropReplyTo('POST', new RegExp(`/projects/${api}/repository/tags`));
    expect(await tagRelease(client, intent)).toEqual({ status: 'tagged' });
  });
  it('nothing is ever deleted', async () => {
    gl.failOn('POST', new RegExp(`/projects/${ops}/repository/tags`));
    await tagRelease(client, intent);
    expect(gl.mutations.filter((m) => m.startsWith('DELETE'))).toEqual([]);
  });
});

describe('publishing', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const assets = [{ name: 'release-notes.docx', content: bytes('notes') }, { name: 'transition-plan.docx', content: bytes('plan') }];
  const publish = () => publishRelease(client, intent, { hostProjectId: ops, description: 'First release.', assets });
  beforeEach(async () => {
    await tagRelease(client, intent);
    gl.mutations.length = 0;
  });

  it('uploads each asset once and gives every tagged repository a release that links to it', async () => {
    const result = await publish();
    expect(result).toEqual({
      status: 'published',
      assets: [
        { name: 'release-notes.docx', sha256: createHash('sha256').update('notes').digest('hex'), url: client.packageFileUrl(ops, 'agentic-release', '1.0.0.0', 'release-notes.docx') },
        { name: 'transition-plan.docx', sha256: expect.stringMatching(/^[0-9a-f]{64}$/), url: client.packageFileUrl(ops, 'agentic-release', '1.0.0.0', 'transition-plan.docx') },
      ],
    });
    expect(gl.packages.size).toBe(2);
    for (const project of [web, api, ops]) expect(gl.releases.get(`${project}/v1.0.0.0`)?.links).toHaveLength(2);
  });
  it('running it again changes nothing', async () => {
    await publish();
    gl.mutations.length = 0;
    expect(await publish()).toMatchObject({ status: 'published' });
    expect(gl.mutations).toEqual([]);
  });
  it('a failure between two releases is partial, and the retry finishes it (AC-41)', async () => {
    gl.failOn('POST', new RegExp(`/projects/${api}/releases`));
    expect(await publish()).toMatchObject({ status: 'partial' });
    gl.mutations.length = 0;
    expect(await publish()).toMatchObject({ status: 'published' });
    expect(gl.mutations).toEqual([`POST /api/v4/projects/${api}/releases`, `POST /api/v4/projects/${ops}/releases`]);
  });
  it('a failed upload is partial and no release is created that would link to it', async () => {
    gl.failOn('PUT', /transition-plan\.docx$/);
    expect(await publish()).toMatchObject({ status: 'partial' });
    expect(gl.releases.size).toBe(0);
  });
  it('an asset that exists with other bytes is a conflict and is not replaced', async () => {
    gl.packages.set(`${ops}/agentic-release/1.0.0.0/release-notes.docx`, bytes('something else'));
    expect(await publish()).toMatchObject({ status: 'conflict', reason: expect.stringContaining('release-notes.docx') });
    expect(gl.mutations).toEqual([]);
  });
  it('a release that exists with other content is a conflict', async () => {
    gl.releases.set(`${web}/v1.0.0.0`, { name: 'x', description: 'written by hand', links: [] });
    expect(await publish()).toMatchObject({ status: 'conflict', reason: expect.stringContaining('frontend') });
  });
  it('refuses to publish while a tag is missing', async () => {
    gl.tags.delete(`${api}/v1.0.0.0`);
    expect(await publish()).toMatchObject({ status: 'conflict', reason: expect.stringContaining('backend') });
    expect(gl.mutations).toEqual([]);
  });
});
