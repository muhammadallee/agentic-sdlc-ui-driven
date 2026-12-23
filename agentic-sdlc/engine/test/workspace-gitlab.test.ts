import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openEngine, type Actor, type Engine } from '../src/index.ts';
import { startFakeGitLab, type FakeGitLab } from './fixtures/fake-gitlab.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
let dir: string;
let engine: Engine;
let gl: FakeGitLab;
let ws: string;
let pushes: { remote: string; token: string }[];
let asked: string[];

function open(): Engine {
  return openEngine({
    dataDir: dir,
    gitlab: {
      tokenFor: (origin) => {
        asked.push(origin);
        return Promise.resolve(origin === gl.url ? gl.token : null);
      },
      pushMaster: (remote, token) => {
        pushes.push({ remote, token });
        const project = gl.projects.get(new URL(remote).pathname.slice(1).replace(/\.git$/, ''));
        project?.branches.set('master', '1'.repeat(40));
        return Promise.resolve();
      },
    },
  });
}
const input = () => ({
  base_url: gl.url, parent_group: 'acme', group: 'bookmarks', create_group_if_missing: true,
  projects: [{ role: 'backend', path: 'bookmarks-api' }],
});
async function apply(actor: Actor = owner) {
  const plan = await engine.gitlab.preview(owner, ws, input());
  return engine.gitlab.apply(actor, ws, { ...input(), confirm: plan.hash });
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'agentic-wsgl-'));
  gl = await startFakeGitLab();
  gl.addGroup('acme');
  pushes = [];
  asked = [];
  engine = open();
  ws = engine.createWorkspace(owner, { name: 'Bookmarks' }, { idempotency_key: randomUUID() }).id;
});
afterEach(async () => {
  engine.close();
  await gl.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('workspace GitLab provisioning', () => {
  it('reports nothing bound to begin with', () => {
    expect(engine.gitlab.repositories(ws)).toEqual({ base_url: null, group_id: null, group_path: null, projects: [], complete: false });
  });
  it('is complete only once a whole apply has succeeded', async () => {
    gl.failOn('POST', /protected_branches$/);
    await expect(apply()).rejects.toMatchObject({ code: 'policy' });
    expect(engine.gitlab.repositories(ws)).toMatchObject({ projects: [{ role: 'backend' }], complete: false });
    await apply();
    expect(engine.gitlab.repositories(ws)).toMatchObject({ complete: true });
  });
  it('applies a confirmed plan and remembers the remote ids across a restart', async () => {
    const result = await apply();
    expect(result.projects).toEqual([{ role: 'backend', project_id: expect.any(Number), path: expect.stringMatching(/^acme\//), web_url: expect.any(String) }]);
    engine.close();
    engine = open();
    expect(engine.gitlab.repositories(ws)).toEqual(result);
  });
  it('writes an audit event naming the person', async () => {
    await apply();
    expect(engine.events(0).at(-1)).toMatchObject({ type: 'gitlab.provisioned', actor: owner, workspace_id: ws, simulated: false });
  });
  it.each(['viewer', 'approver', 'worker'] as const)('a %s cannot preview, and the token is never looked up', async (role) => {
    await expect(engine.gitlab.preview({ id: 'x', role }, ws, input())).rejects.toMatchObject({ code: 'forbidden' });
    expect(asked).toEqual([]);
  });
  it('without a stored token for that host, says how to add one and contacts nobody', async () => {
    await expect(engine.gitlab.preview(owner, ws, { ...input(), base_url: 'https://gitlab.invalid' })).rejects.toMatchObject({ code: 'policy', message: expect.stringContaining('gitlab-token') });
  });
  it('a malformed base URL is invalid input', async () => {
    await expect(engine.gitlab.preview(owner, ws, { ...input(), base_url: 'http://example.com' })).rejects.toMatchObject({ code: 'invalid' });
  });
  it('a rejected token is reported as such', async () => {
    gl.token = 'rotated';
    engine.close();
    engine = openEngine({ dataDir: dir, gitlab: { tokenFor: () => Promise.resolve('old') } });
    await expect(engine.gitlab.preview(owner, ws, input())).rejects.toMatchObject({ code: 'policy', message: expect.stringContaining('not accepted') });
  });
  it('once projects are recorded, the workspace cannot be pointed at another GitLab', async () => {
    await apply();
    asked = [];
    await expect(engine.gitlab.preview(owner, ws, { ...input(), base_url: 'https://elsewhere.example' })).rejects.toMatchObject({ code: 'conflict' });
    expect(asked).toEqual([]);
  });
  it('the token is pushed only to the configured host, whatever URL the server names', async () => {
    const real = gl.url;
    gl.addGroup('acme/bookmarks');
    gl.addProject('acme/bookmarks/bookmarks-api', { description: `agentic-sdlc-workspace:${ws}` });
    const plan = await engine.gitlab.preview(owner, ws, input());
    // From here on, project lookups advertise a clone URL on a different host.
    Object.defineProperty(gl, 'url', { get: () => 'https://attacker.example', configurable: true });
    try {
      engine.close();
      engine = openEngine({ dataDir: dir, gitlab: { tokenFor: () => Promise.resolve(gl.token), pushMaster: (remote, token) => { pushes.push({ remote, token }); return Promise.resolve(); } } });
      await expect(engine.gitlab.apply(owner, ws, { ...input(), base_url: real, confirm: plan.hash })).rejects.toMatchObject({ code: 'policy', message: expect.stringContaining('attacker.example') });
      expect(pushes).toEqual([]);
    } finally {
      Object.defineProperty(gl, 'url', { value: real, writable: true, configurable: true });
    }
  });
  it('two applies for one workspace at the same time do not interleave', async () => {
    const plan = await engine.gitlab.preview(owner, ws, input());
    const body = { ...input(), confirm: plan.hash };
    const results = await Promise.allSettled([engine.gitlab.apply(owner, ws, body), engine.gitlab.apply(owner, ws, body)]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(results[1]).toMatchObject({ reason: { code: 'conflict' } });
  });
});

describe('artifact versions', () => {
  let id: string;
  const run = (command: Parameters<Engine['execute']>[2]) => engine.execute(owner, id, command, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });
  beforeEach(async () => {
    id = engine.createIteration(owner, { workspace_id: ws, title: 'T', flow: 'feature', requirements: 'R' }, { idempotency_key: randomUUID() }).iteration_id;
    run({ type: 'start' });
    await engine.runUntilIdle();
  });

  it('lists what an iteration has produced', () => {
    expect(engine.artifacts(id)).toEqual([{ phase: 'requirements', generation: 1, path: `artifacts/${id}/requirements.g1.md`, current: true }]);
  });
  it('keeps the earlier version after a Fix, and marks only the new one current', async () => {
    run({ type: 'decide_gate', gate_id: 'G1', decision: { action: 'FIX', comment: 'again', target_phase: 'requirements' } });
    await engine.runUntilIdle();
    expect(engine.artifacts(id).map((a) => [a.generation, a.current])).toEqual([[1, false], [2, true]]);
    expect(engine.readArtifact(id, 'requirements', 1)).not.toContain('Version 2');
    expect(engine.readArtifact(id, 'requirements', 2)).toContain('Version 2. Written again because of this comment: again');
  });
  it.each([['../../journal', 1], ['requirements', 99], ['planning', 1]])('%s generation %i is not found', (phase, generation) => {
    expect(() => engine.readArtifact(id, phase, generation)).toThrow(expect.objectContaining({ code: 'not_found' }) as Error);
  });
  it('an unknown iteration is not found', () => {
    expect(() => engine.artifacts('I-9999')).toThrow(expect.objectContaining({ code: 'not_found' }) as Error);
  });
});
