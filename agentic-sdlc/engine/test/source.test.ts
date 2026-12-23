/** Existing source: a person points at a clone, and it is only read. */
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { forExistingSystem, simulatedRecommendation, validateSelection } from '../src/architecture/catalogue.ts';
import { openEngine, type Actor, type Engine } from '../src/index.ts';
import { discoveryRunner } from '../src/live/discovery.ts';
import { git } from '../src/live/repositories.ts';
import { withoutCredential } from '../src/live/source.ts';
import { createLiveService } from '../src/live/service.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
let dir: string;
let engine: Engine;
let ws: string;
let clone: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'agentic-source-'));
  const remote = join(dir, 'shop-api');
  mkdirSync(join(remote, 'src'), { recursive: true });
  writeFileSync(join(remote, 'pom.xml'), '<project/>');
  writeFileSync(join(remote, 'src/A.java'), 'class A {}');
  const at = { gitDir: join(remote, '.git'), workTree: remote };
  await git(['init', '--quiet', '-b', 'develop', remote]);
  await git(['add', '.'], at);
  await git(['commit', '--quiet', '-m', 'seed'], at);
  clone = join(dir, 'clone');
  await git(['clone', '--quiet', remote, clone]);
  engine = openEngine({ dataDir: join(dir, 'data') });
  ws = engine.createWorkspace(owner, { name: 'Shop' }, { idempotency_key: randomUUID() }).id;
});
afterEach(() => { engine.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const brownfield = (mode = 'simulated') => engine.createIteration(owner, { workspace_id: ws, title: 'Discounts', flow: 'brownfield', requirements: 'Add discounts.', mode }, { idempotency_key: randomUUID() }).iteration_id;

describe('linking existing source', () => {
  it('finds the remote, the branch and what is in it', async () => {
    const report = await engine.linkSource(owner, ws, { path: join(clone, 'src') });
    expect(report).toMatchObject({ role: 'backend', base: 'develop', files: 2, languages: ['Java'], build: ['pom.xml'], warnings: [] });
    expect(engine.sources(ws).backend).toMatchObject({ remote: report.remote });
  });
  it('does not write to the clone, not even its index', async () => {
    // A changed time stamp is what makes `git status` refresh the index.
    utimesSync(join(clone, 'pom.xml'), new Date(), new Date(Date.now() + 60_000));
    const before = readFileSync(join(clone, '.git/index'));
    await engine.linkSource(owner, ws, { path: clone });
    expect(readFileSync(join(clone, '.git/index')).equals(before)).toBe(true);
  });
  it('tells the part from the commit, not from what is checked out', async () => {
    const web = join(dir, 'web');
    const at = { gitDir: join(web, '.git'), workTree: web };
    mkdirSync(web);
    await git(['init', '--quiet', '-b', 'main', web]);
    writeFileSync(join(web, 'package.json'), JSON.stringify({ dependencies: { react: '19' } }));
    await git(['add', '.'], at);
    await git(['commit', '--quiet', '-m', 'web'], at);
    const copy = join(dir, 'web-clone');
    await git(['clone', '--quiet', web, copy]);
    writeFileSync(join(copy, 'package.json'), '{}');
    expect((await engine.linkSource(owner, ws, { path: copy })).role).toBe('frontend');
  });
  it('says what is in the folder but not in GitLab', async () => {
    writeFileSync(join(clone, 'new.txt'), 'x');
    await git(['commit', '--quiet', '--allow-empty', '-m', 'local'], { gitDir: join(clone, '.git'), workTree: clone });
    expect((await engine.linkSource(owner, ws, { path: clone })).warnings).toEqual([expect.stringContaining('not committed'), expect.stringContaining('1 commit that is not on develop')]);
  });
  it.each([
    ['relative/path', /full path/],
    ['C:/no/such/folder-here', /no folder|full path/],
  ])('refuses %s', async (path, message) => {
    await expect(engine.linkSource(owner, ws, { path })).rejects.toThrow(message);
  });
  it('refuses a folder that is no clone, and a branch that does not exist', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'agentic-plain-'));
    try {
      await expect(engine.linkSource(owner, ws, { path: plain })).rejects.toThrow(/not a git repository/);
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
    await expect(engine.linkSource(owner, ws, { path: clone, base: 'nope' })).rejects.toThrow(/no branch nope/);
    await expect(engine.linkSource(owner, ws, { path: clone, base: '--upload-pack=x' })).rejects.toThrow(/branch name/);
  });
  it('is for owners and operators', async () => {
    await expect(engine.linkSource({ id: 'v', role: 'viewer' }, ws, { path: clone })).rejects.toThrow(/may not choose/);
  });
  it('never keeps the token of a clone address', () => {
    expect(withoutCredential('https://oauth2:glpat-secret@gitlab.com/acme/api.git')).toBe('https://gitlab.com/acme/api.git');
    expect(withoutCredential('git@gitlab.com:acme/api.git')).toBe('git@gitlab.com:acme/api.git');
  });
  it('warns when the hand-written file names another repository', async () => {
    mkdirSync(join(dir, 'data/config/workspaces'), { recursive: true });
    writeFileSync(join(dir, `data/config/workspaces/${ws}.json`), JSON.stringify({ repositories: { backend: { remote: 'git@other:x.git' } } }));
    expect((await engine.linkSource(owner, ws, { path: clone })).warnings).toEqual([expect.stringContaining('names another backend repository')]);
  });
});

describe('a brownfield iteration on linked source', () => {
  it('names the source in the baseline and offers to keep the change in the existing service', async () => {
    await engine.linkSource(owner, ws, { path: clone });
    const id = brownfield();
    expect(engine.getIteration(id).source).toMatchObject({ name: 'shop-api', base: 'develop' });
    engine.execute(owner, id, { type: 'start' }, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });
    await engine.runUntilIdle();
    // The source is a service, so where the work belongs is decided first.
    engine.execute(owner, id, { type: 'decide_service', decision: { action: 'enhance', service_id: 'shop-api' } }, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });
    await engine.runUntilIdle();
    expect(engine.readArtifact(id, 'discovery', 1)).toMatch(/`shop-api`, branch `develop`/);
    expect(JSON.stringify(engine.getIteration(id))).not.toContain(clone.replaceAll('\\', '\\\\'));
  });
  it('reads that repository in live mode without a hand-written file', async () => {
    await engine.linkSource(owner, ws, { path: clone });
    const service = createLiveService({ dataDir: join(dir, 'data'), guidelinesDir: fileURLToPath(new URL('../../guidelines', import.meta.url)), agent: () => Promise.reject(new Error('no agent')), specKitInit: () => Promise.resolve(), tokenFor: () => Promise.resolve(null) });
    // It got past finding and cloning the repository: only the agent is missing.
    const ctx = { doc: { ...engine.getIteration(brownfield()), id: 'I-0009' }, phase: 'discovery' as const, generation: 1, inputs: {}, findings: null, signal: new AbortController().signal };
    await expect(service.runner.run(ctx)).rejects.toThrow('no agent');
  });
  it('takes the source of the part that is built, and stops when a chosen part has none', async () => {
    await engine.linkSource(owner, ws, { path: clone, role: 'backend' });
    const create = (builds?: string) => engine.getIteration(engine.createIteration(owner, { workspace_id: ws, title: 'T', flow: 'brownfield', requirements: 'R', ...(builds ? { builds } : {}) }, { idempotency_key: randomUUID() }).iteration_id);
    expect(create('frontend').source).toBeUndefined();
    expect(create('backend').source?.role).toBe('backend');
    await engine.linkSource(owner, ws, { path: clone, role: 'frontend' });
    expect(create('frontend').source?.role).toBe('frontend');
    expect(create().source?.role).toBe('backend');
    const runner = discoveryRunner({ dataDir: join(dir, 'data'), guidelinesDir: fileURLToPath(new URL('../../guidelines', import.meta.url)), agent: () => Promise.reject(new Error('no agent')), configFor: () => ({ repositories: { backend: { remote: clone, base: 'develop', checks: [] } } }) });
    const run = (doc: ReturnType<typeof create>) => runner.run({ doc, phase: 'discovery', generation: 1, inputs: {}, findings: null, signal: new AbortController().signal });
    await expect(run(create('frontend'))).rejects.toThrow(/no existing source for the frontend/);
    // One existing part and one new one is a normal request.
    await expect(run(create('both'))).rejects.toThrow('no agent');
  });
  it('says where to choose the source when there is none', async () => {
    const runner = discoveryRunner({ dataDir: join(dir, 'data'), guidelinesDir: '', agent: () => Promise.reject(new Error('no agent')), configFor: () => ({ repositories: {} }) });
    await expect(runner.run({ doc: engine.getIteration(brownfield()), phase: 'discovery', generation: 1, inputs: {}, findings: null, signal: new AbortController().signal })).rejects.toThrow(/Workspaces page/);
  });
});

it('a change to an existing system can only go where it was offered to go', () => {
  const rec = forExistingSystem(simulatedRecommendation('r'));
  const choose = (topology: string) => validateSelection({ backend: { organization: 'feature_based', topology, optional_patterns: [] }, frontend: { organization: 'feature_based_spa' }, rationale: 'because' }, rec);
  expect(choose('modular_monolith')).toMatchObject({ ok: false, message: expect.stringContaining('existing, microservices') });
  expect(choose('microservices')).toMatchObject({ ok: true });
  expect(choose('existing')).toMatchObject({ ok: true });
});
