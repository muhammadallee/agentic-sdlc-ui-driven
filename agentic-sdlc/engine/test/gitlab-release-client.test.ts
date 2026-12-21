/** The GitLab calls a coordinated release makes, against the in-memory server. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createReleaseClient, type ReleaseClient } from '../src/gitlab/release-client.ts';
import { startFakeGitLab, type FakeGitLab } from './fixtures/fake-gitlab.ts';

let gl: FakeGitLab;
let client: ReleaseClient;
let id: number;
const sha = (c: string) => c.repeat(40);

beforeEach(async () => {
  gl = await startFakeGitLab();
  id = gl.addProject('acme/web').id;
  gl.commit(id, sha('a'), 'tree-1');
  gl.commit(id, sha('b'), 'tree-2');
  gl.commit(id, sha('c'), 'tree-1');
  client = createReleaseClient({ baseUrl: gl.url, token: gl.token });
});
afterEach(() => gl.close());

describe('comparing commits', () => {
  it('lists what the candidate adds, oldest first, and says whether the files differ', async () => {
    expect(await client.compare(id, sha('a'), sha('b'))).toEqual({ treeChanged: true, commits: [sha('b')], paths: ['changed'] });
  });
  it('commits that end where they started leave the files unchanged', async () => {
    expect(await client.compare(id, sha('a'), sha('c'))).toEqual({ treeChanged: false, commits: [sha('b'), sha('c')], paths: [] });
  });
  it('a commit that does not exist is an error, not "no changes"', async () => {
    await expect(client.compare(id, sha('a'), sha('f'))).rejects.toMatchObject({ kind: 'unexpected' });
  });
});

describe('pipelines and jobs', () => {
  it('returns what GitLab knows about runs of one commit', async () => {
    gl.pipelines.push({ id: 7, project_id: id, sha: sha('b'), status: 'success', ref: 'main', source: 'push' });
    gl.pipelines.push({ id: 8, project_id: id, sha: sha('c'), status: 'failed', ref: 'main', source: 'push' });
    expect(await client.pipelines(id, sha('b'))).toEqual([{ id: 7, sha: sha('b'), ref: 'main', source: 'push', status: 'success' }]);
  });
  it('returns the jobs of a pipeline', async () => {
    gl.jobs.push({ id: 71, pipeline_id: 7, name: 'test', status: 'success', allow_failure: false });
    expect(await client.jobs(id, 7)).toEqual([{ id: 71, name: 'test', status: 'success', allow_failure: false }]);
  });
});

describe('tag protection', () => {
  it('a pattern nobody protected is null, and a protected one reports who may create tags that match it', async () => {
    expect(await client.tagProtection(id, 'v*')).toBeNull();
    await client.protectTags(id, 'v*', 40);
    expect(await client.tagProtection(id, 'v*')).toEqual({ create: [40] });
  });
  it('removing it makes the pattern unprotected again', async () => {
    await client.protectTags(id, 'v*', 40);
    await client.unprotectTags(id, 'v*');
    expect(await client.tagProtection(id, 'v*')).toBeNull();
  });
});

describe('tags', () => {
  it('a tag that does not exist is null', async () => {
    expect(await client.tag(id, 'v1.0.0.0')).toBeNull();
  });
  it('a created tag points at the exact commit and carries its message', async () => {
    await client.createTag(id, 'v1.0.0.0', sha('b'), 'Release R-0001');
    expect(await client.tag(id, 'v1.0.0.0')).toEqual({ sha: sha('b'), message: 'Release R-0001' });
  });
  it('creating a tag that exists is refused by the server and nothing moves', async () => {
    await client.createTag(id, 'v1.0.0.0', sha('b'), 'first');
    await expect(client.createTag(id, 'v1.0.0.0', sha('c'), 'second')).rejects.toThrow();
    expect((await client.tag(id, 'v1.0.0.0'))?.sha).toBe(sha('b'));
  });
});

describe('releases and assets', () => {
  it('a release that does not exist is null', async () => {
    expect(await client.release(id, 'v1.0.0.0')).toBeNull();
  });
  it('a created release has its description and asset links', async () => {
    await client.createTag(id, 'v1.0.0.0', sha('b'), 'x');
    const links = [{ name: 'release-notes.docx', url: 'https://gitlab.example.com/notes' }];
    await client.createRelease(id, { tag: 'v1.0.0.0', name: '1.0.0.0', description: 'First release', links });
    expect(await client.release(id, 'v1.0.0.0')).toEqual({ description: 'First release', links });
  });
  it('a package file comes back byte for byte', async () => {
    const bytes = new Uint8Array([0, 1, 2, 255, 10, 13]);
    await client.putPackageFile(id, 'release-docs', '1.0.0.0', 'notes.docx', bytes);
    expect(await client.packageFile(id, 'release-docs', '1.0.0.0', 'notes.docx')).toEqual(bytes);
  });
  it('a package file that is not there is null', async () => {
    expect(await client.packageFile(id, 'release-docs', '1.0.0.0', 'notes.docx')).toBeNull();
  });
  it('knows the download address of a package file', () => {
    expect(client.packageFileUrl(id, 'release-docs', '1.0.0.0', 'notes.docx')).toBe(`${gl.url}/api/v4/projects/${id}/packages/generic/release-docs/1.0.0.0/notes.docx`);
  });
});

describe('documents through a merge request', () => {
  it('commits files onto a new branch started from an exact commit', async () => {
    await client.commitFiles(id, { branch: 'feature-agentic/release-1.0.0.0', startSha: sha('b'), message: 'docs', files: [{ path: 'artifacts/releases/1.0.0.0/notes.md', content: new TextEncoder().encode('# Notes\n') }] });
    expect(await client.file(id, 'artifacts/releases/1.0.0.0/notes.md', 'feature-agentic/release-1.0.0.0')).toEqual(new TextEncoder().encode('# Notes\n'));
  });
  it('a merge request reports the commits it brought, including the merge commit', async () => {
    const iid = gl.openMergeRequest(id, 'feature-agentic/i-0001', 'main', [sha('d'), sha('e')]);
    gl.mergeInto(id, iid, sha('9'), 'tree-9');
    expect(await client.mergedCommits(id, 'feature-agentic/i-0001', 'main')).toEqual(expect.arrayContaining([sha('d'), sha('e'), sha('9')]));
  });
  it('a merge request that is not merged accounts for no commits', async () => {
    gl.openMergeRequest(id, 'feature-agentic/i-0001', 'main', [sha('d')]);
    expect(await client.mergedCommits(id, 'feature-agentic/i-0001', 'main')).toBeNull();
  });
});

describe('failures', () => {
  it('a wrong token is classified as unauthorized and is not in the message', async () => {
    const wrong = createReleaseClient({ baseUrl: gl.url, token: 'glpat-something-else-entirely' });
    const error = await wrong.tag(id, 'v1.0.0.0').catch((e: unknown) => e as Error);
    expect(error).toMatchObject({ kind: 'unauthorized' });
    expect(String(error)).not.toContain('glpat-something-else-entirely');
  });
  it('a dropped connection is a network error', async () => {
    gl.dropReplyTo('POST', /tags$/);
    await expect(client.createTag(id, 'v1.0.0.0', sha('b'), 'x')).rejects.toMatchObject({ kind: 'network' });
  });
});
