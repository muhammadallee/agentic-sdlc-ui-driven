/** How the engine connects the release service to stored bindings, credentials, profiles and the event log. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openEngine, type Engine } from '../src/engine/engine.ts';
import { PhaseBlockedError } from '../src/engine/phase-runner.ts';
import { PHASES, phasesOf } from '../src/engine/types.ts';
import { openJournal } from '../src/journal/db.ts';
import type { HandoffBundle, Portability } from '../src/portable/handoff.ts';
import { startFakeGitLab, type FakeGitLab } from './fixtures/fake-gitlab.ts';

const sha = (c: string) => c.repeat(40);
const ws = '7b0e2f5e-2a39-4d8d-9d55-4f3f4f9f6a01';
let dataDir: string;
let gl: FakeGitLab;
let engine: Engine | null;
let releaseToken: string | null;

function seed(bound = true) {
  const db = openJournal(dataDir);
  db.prepare('INSERT INTO workspaces (id, doc) VALUES (?, ?)').run(ws, JSON.stringify({ id: ws, name: 'Links', oracle_profile: null, created_at: '' }));
  db.prepare('INSERT INTO iterations (id, doc) VALUES (?, ?)').run('I-0001', JSON.stringify({ id: 'I-0001', workspace_id: ws, title: 'Saved links', flow: 'feature', mode: 'live', state: 'COMPLETED', phases: Object.fromEntries(PHASES.map((p) => [p, { status: 'SUCCEEDED', generation: 1, error_class: null, error: null }])) }));
  const bind = db.prepare('INSERT INTO gitlab_bindings (workspace_id, key, value) VALUES (?, ?, ?)');
  const web = gl.addProject('acme/web').id;
  const ops = gl.addProject('acme/agentic-sdlc').id;
  for (const [id, path, anchor] of [[web, 'acme/web', sha('1')], [ops, 'acme/agentic-sdlc', sha('3')]] as const) {
    gl.commit(id, anchor, 'empty');
    gl.projects.get(path)?.branches.set('master', anchor);
  }
  gl.mergeInto(web, gl.openMergeRequest(web, 'feature-agentic/i-0001', 'main', [sha('a')]), sha('b'), 'web-v1');
  if (bound) {
    bind.run(ws, 'base_url', gl.url);
    bind.run(ws, 'project:frontend', String(web));
    bind.run(ws, 'project:orchestration', String(ops));
    bind.run(ws, 'complete', '1');
  }
  db.close();
}
function open(claimWriter: ((workspaceId: string) => Promise<void>) | null = () => Promise.resolve(), portable?: Portability): Engine {
  engine = openEngine({
    dataDir,
    ...(claimWriter ? { claimWriter } : {}),
    ...(portable ? { portable } : {}),
    gitlab: {
      tokenFor: () => Promise.resolve('provisioning-token'),
      releaseTokenFor: () => Promise.resolve(releaseToken),
    },
  });
  return engine;
}
function profile(content: string) {
  mkdirSync(join(dataDir, 'config', 'releases'), { recursive: true });
  writeFileSync(join(dataDir, 'config', 'releases', `${ws}.json`), content);
}

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-engine-releases-'));
  gl = await startFakeGitLab();
  releaseToken = gl.token;
  engine = null;
});
afterEach(async () => {
  engine?.close();
  await gl.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('engine.releases', () => {
  it('previews from the workspace bindings and the completed iterations in the journal', async () => {
    seed();
    expect(await open().releases.preview(ws)).toMatchObject({ version: '1.0.0.0', iterations: [{ id: 'I-0001' }], problems: [] });
  });
  it('a workspace without bound repositories is told to bind them', async () => {
    seed(false);
    await expect(open().releases.preview(ws)).rejects.toMatchObject({ code: 'policy', message: expect.stringContaining('GitLab') });
  });
  it('does not fall back to the provisioning token', async () => {
    seed();
    releaseToken = null;
    await expect(open().releases.preview(ws)).rejects.toMatchObject({ code: 'policy', message: expect.stringContaining('No release token') });
    expect(gl.mutations).toEqual([]);
  });
  it('an unknown workspace is not found', async () => {
    seed();
    await expect(open().releases.preview('../../etc')).rejects.toMatchObject({ code: 'not_found' });
  });
  it('reads the release profile a person wrote for the workspace', async () => {
    seed();
    profile(JSON.stringify({ jobs: { frontend: ['test'], orchestration: ['integration'] } }));
    expect((await open().releases.preview(ws)).required_jobs).toEqual({ frontend: ['test'], orchestration: ['integration'] });
  });
  it('no profile file means no profile', async () => {
    seed();
    expect((await open().releases.preview(ws)).required_jobs).toBeNull();
  });
  it.each([['not json', '{'], ['an unknown role', '{"jobs":{"mobile":["test"]}}'], ['a role with no jobs', '{"jobs":{"frontend":[]}}']])('a profile with %s is refused by name', async (_, content) => {
    seed();
    profile(content);
    await expect(open().releases.preview(ws)).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('release profile') });
  });
  it('cannot be authorized by a service that has no way to hold the writer lease', async () => {
    seed();
    const e = open(null);
    const preview = await e.releases.preview(ws);
    await expect(e.releases.authorize({ id: 'sam', role: 'approver' }, ws, { version: preview.version, confirm: preview.hash })).rejects.toMatchObject({ code: 'policy', message: expect.stringContaining('lease') });
  });
  it('says who holds the lease when another computer does', async () => {
    seed();
    const e = open(() => Promise.reject(new PhaseBlockedError('This workspace is being worked on from desktop.')));
    const preview = await e.releases.preview(ws);
    await expect(e.releases.authorize({ id: 'sam', role: 'approver' }, ws, { version: preview.version, confirm: preview.hash })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('desktop') });
  });
  describe('while work is handed over', () => {
    const owner = { id: 'ali', role: 'owner' } as const;
    /** An import that has begun and does not finish before the test says so. */
    function importing() {
      let finish = () => {};
      const waiting = new Promise<void>((resolve) => void (finish = resolve));
      let unpacked = 0;
      const portable = {
        claim: () => Promise.resolve(), pack: () => Promise.reject(new Error('not used')), snapshot: () => Promise.reject(new Error('not used')),
        read: (value: unknown) => value as HandoffBundle,
        unpack: () => { unpacked += 1; return waiting; },
      } satisfies Portability;
      const start = (e: Engine) => e.importHandoff(owner, { workspace: { id: ws, name: 'Links' }, iteration: { id: 'I-0002', workspace_id: ws, policy_hash: e.policy.hash, revision: 1, flow: 'feature', state: 'PAUSED', phases: Object.fromEntries(phasesOf('feature').map((p) => [p, { status: 'PENDING' }])) }, jobs: [], agent_runs: [] });
      return { portable, start, finish, count: () => unpacked };
    }
    it('an import waits its turn while a release is being authorized', async () => {
      seed();
      const handover = importing();
      let claimed = () => {};
      const claiming = new Promise<void>((resolve) => void (claimed = resolve));
      let release = () => {};
      const e = open(() => { claimed(); return new Promise<void>((resolve) => void (release = resolve)); }, handover.portable);
      const preview = await e.releases.preview(ws);
      const authorizing = e.releases.authorize(owner, ws, { version: preview.version, confirm: preview.hash });
      await claiming;
      await expect(handover.start(e)).rejects.toThrow(/release, a manual fix/);
      expect(handover.count()).toBe(0);
      release();
      expect((await authorizing).state).toBe('AUTHORIZED');
    });
    it('a release is not authorized, moved or commanded', async () => {
      seed();
      const handover = importing();
      const e = open(undefined, handover.portable);
      const preview = await e.releases.preview(ws);
      const input = { version: preview.version, confirm: preview.hash };
      const doc = await e.releases.authorize(owner, ws, input);
      const going = handover.start(e);
      try {
        expect(await e.releases.tick()).toBe(false);
        expect(() => e.releases.command(owner, doc.id, { type: 'cancel', expected_revision: doc.revision })).toThrow(/being handed over/);
        await expect(e.releases.authorize(owner, ws, input)).rejects.toThrow(/being handed over/);
        const oracle = { schema_version: 1, profile_id: 'links', oracle_version: '19c', service_name: 'S', environment: 'test', schema_ref: 'APP', credential_ref: 'vault:links' };
        expect(() => e.linkOracleProfile(owner, ws, oracle)).toThrow(/being handed over/);
        expect(e.releases.get(doc.id)).toEqual(doc);
      } finally {
        handover.finish();
        await going;
      }
      expect(await e.releases.tick()).toBe(true);
    });
  });
  it('release changes are journal events, delivered to listeners', async () => {
    seed();
    const e = open();
    const heard: string[] = [];
    e.onEvent((event) => heard.push(event.type));
    const preview = await e.releases.preview(ws);
    const doc = await e.releases.authorize({ id: 'sam', role: 'approver' }, ws, { version: preview.version, confirm: preview.hash });
    expect(heard).toEqual(['release.authorized']);
    e.releases.command({ id: 'sam', role: 'owner' }, doc.id, { type: 'cancel', expected_revision: doc.revision });
    expect(e.events(0).map((event) => [event.type, event.workspace_id, event.simulated])).toEqual([['release.authorized', ws, false], ['release.canceled', ws, false]]);
  });
});
