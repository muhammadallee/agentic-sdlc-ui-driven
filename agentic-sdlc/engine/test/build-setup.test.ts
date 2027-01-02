/** Nothing is spent on a build before the projects, the commands, the place they run in and the database are there. */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { simulatedRecommendation } from '../src/architecture/catalogue.ts';
import type { Repositories } from '../src/gitlab/service.ts';
import { openEngine, type Actor, type Command, type Engine, type PhaseContext, type SetupRow } from '../src/index.ts';
import { inspectBuildSetup, type BuildSetupOptions } from '../src/live/build-setup.ts';
import { proposeChecks, readChecks } from '../src/live/checks.ts';
import { readConfig } from '../src/live/config.ts';
import { git } from '../src/live/repositories.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
const operator: Actor = { id: 'op', role: 'operator' };
const container = { install: [['npm', 'ci', '--ignore-scripts']], checks: [['npm', 'test']], place: { kind: 'container' as const, runtime: 'docker' as const, image: 'node:22-bookworm' } };
let dir: string;
let engine: Engine;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'agentic-setup-')); });
afterEach(() => { engine?.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const workspace = (name = 'Shop') => engine.createWorkspace(owner, { name }, { idempotency_key: randomUUID() }).id;
const write = (path: string, value: unknown) => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), JSON.stringify(value)); };

describe('the build waits until everything is there', () => {
  let rows: SetupRow[];
  let looks: { workspaceId: string; roles: readonly string[] }[];
  let calls: PhaseContext[];
  let id: string;
  const missing: SetupRow = { id: 'gitlab', group: 'projects', fix: 'gitlab', ok: false, label: 'GitLab projects', detail: 'none' };
  const open = (withSetup = true) => {
    engine = openEngine({
      dataDir: dir,
      liveRunner: {
        run: (ctx) => {
          calls.push(ctx);
          const content = `# ${ctx.phase}\n`;
          return Promise.resolve(ctx.phase === 'specify' ? { content, questions: [] }
            : ctx.phase === 'architecture_assess' ? { content, recommendation: { ...simulatedRecommendation('rev'), simulated: false } }
              : ctx.phase === 'verification' ? { content, verification: { passed: calls.filter((c) => c.phase === 'verification').length > 1, findings: 'one test fails' } } : { content });
        },
      },
      ...(withSetup ? { buildSetup: (workspaceId, roles) => { looks.push({ workspaceId, roles }); return Promise.resolve(rows); } } : {}),
    });
  };
  const doc = () => engine.getIteration(id);
  const run = (command: Command, actor = owner) => engine.execute(actor, id, command, { idempotency_key: randomUUID(), expected_revision: doc().revision });
  const built = () => calls.filter((c) => c.phase === 'implementation').length;
  async function throughG4(mode: 'live' | 'simulated' = 'live') {
    id = engine.createIteration(owner, { workspace_id: workspace(), title: 'Bookmarks', flow: 'feature', requirements: 'Save bookmarks.', mode }, { idempotency_key: randomUUID() }).iteration_id;
    run({ type: 'start' });
    for (const gate of ['G1', 'G2', 'G3', 'G4'] as const) {
      await engine.runUntilIdle();
      for (const q of doc().state === 'WAITING_CLARIFICATION' ? doc().questions?.items ?? [] : []) if (!q.answer) run({ type: 'answer', question_id: q.id, answer: 'Yes.' });
      await engine.runUntilIdle();
      if (gate === 'G3') {
        run({ type: 'select_architecture', selection: { backend: { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] }, frontend: { organization: 'feature_based_spa' } } });
        await engine.runUntilIdle();
      }
      run({ type: 'decide_gate', gate_id: gate, decision: { action: 'APPROVE' } });
    }
  }
  beforeEach(() => { rows = [missing]; looks = []; calls = []; });

  it('asks a person after G4, before an agent writes code', async () => {
    open();
    await throughG4();
    await engine.runUntilIdle();
    expect(doc()).toMatchObject({ state: 'WAITING_CLARIFICATION', waiting_for: 'build_setup', setup: { ready_for: null, asked: true } });
    expect(built()).toBe(0);
    expect(looks[0]?.roles).toEqual(['backend', 'frontend']);
    expect(await engine.buildSetup(id)).toEqual([missing]);
  });
  it('does not begin by itself when the last row is settled', async () => {
    open();
    await throughG4();
    await engine.runUntilIdle();
    rows = [];
    await engine.buildSetup(id);
    await engine.runUntilIdle();
    expect(built()).toBe(0);
    run({ type: 'start_build' });
    await engine.runUntilIdle();
    expect(built()).toBeGreaterThan(0);
  });
  it('looks again when a person starts it, and asks again if something is still missing', async () => {
    open();
    await throughG4();
    await engine.runUntilIdle();
    run({ type: 'start_build' });
    await engine.runUntilIdle();
    expect(looks).toHaveLength(2);
    expect(doc().waiting_for).toBe('build_setup');
    expect(built()).toBe(0);
  });
  it('begins right after G4 when nothing is missing, and looks again before another pass', async () => {
    rows = [{ ...missing, ok: true }];
    open();
    await throughG4();
    await engine.runUntilIdle();
    // The first verification fails, so a second pass runs.
    expect(built()).toBe(2);
    expect(looks).toHaveLength(2);
    expect(doc()).toMatchObject({ state: 'WAITING_GATE', setup: { asked: false } });
  });
  it('is for a person who may start work, and only while it waits for that', async () => {
    open();
    await throughG4();
    expect(() => run({ type: 'start_build' })).toThrow(/not waiting for its build/);
    await engine.runUntilIdle();
    expect(() => run({ type: 'start_build' }, { id: 'v', role: 'viewer' })).toThrow(/may not/);
    run({ type: 'start_build' }, operator);
  });
  it('stays asked across a restart', async () => {
    open();
    await throughG4();
    await engine.runUntilIdle();
    engine.close();
    open();
    await engine.runUntilIdle();
    expect(doc().waiting_for).toBe('build_setup');
    expect(built()).toBe(0);
  });
  it('blocks with the reason when it cannot be looked up', async () => {
    engine = openEngine({ dataDir: dir, liveRunner: { run: (ctx) => Promise.resolve(ctx.phase === 'architecture_assess' ? { content: '#', recommendation: { ...simulatedRecommendation('rev'), simulated: false } } : { content: '#', questions: [] }) }, buildSetup: () => Promise.reject(new Error('no disk')) });
    await throughG4();
    await engine.runUntilIdle();
    expect(doc()).toMatchObject({ state: 'BLOCKED', blocker: expect.stringContaining('no disk') });
  });
  it('asks nothing of a simulated iteration, or of a service without this check', async () => {
    open();
    await throughG4('simulated');
    await engine.runUntilIdle();
    expect(looks).toEqual([]);
    expect(await engine.buildSetup(id)).toEqual([]);
    engine.close();
    open(false);
    await throughG4();
    await engine.runUntilIdle();
    expect(built()).toBeGreaterThan(0);
  });
});

describe('how a repository is checked', () => {
  let ws: string;
  beforeEach(() => { engine = openEngine({ dataDir: dir }); ws = workspace(); });
  const view = async (role: string) => (await engine.checks(ws)).find((v) => v.role === role);

  it('proposes the commands of the starter, and says nobody has decided yet', async () => {
    expect(await view('frontend')).toMatchObject({ answer: null, decided_by: null, proposal: { install: [['npm', 'ci', '--ignore-scripts']], checks: [['npm', 'run', 'lint'], ['npm', 'run', 'typecheck'], ['npm', 'run', 'test', '--if-present'], ['npm', 'run', 'build'], ['npm', 'run', 'e2e']], place: { kind: 'container', image: expect.stringMatching(/playwright:v1\.66\.1/) } } });
    expect(await view('backend')).toMatchObject({ answer: null, proposal: { checks: [['mvn', '-B', 'verify']], place: { kind: 'this_computer' } } });
  });
  it('keeps an answer, records who gave it, and uses it for the checks', async () => {
    write(`config/sources/${ws}.json`, {});
    write(`config/workspaces/${ws}.json`, { repositories: { frontend: { remote: 'https://git.example/web.git', checks: [['old']], timeout_minutes: 7 } } });
    await engine.setChecks(operator, ws, 'frontend', container);
    expect(await view('frontend')).toMatchObject({ decided_by: 'person', answer: container, remote: 'https://git.example/web.git' });
    expect(readConfig(dir, ws).repositories.frontend).toEqual({ remote: 'https://git.example/web.git', base: 'main', timeout_minutes: 7, checks: [['npm', 'test']], container: { runtime: 'docker', image: 'node:22-bookworm', network: 'none', prepare: [['npm', 'ci', '--ignore-scripts']] } });
    expect(engine.events(0).at(-1)).toMatchObject({ type: 'checks.changed', actor: operator, workspace_id: ws });
  });
  it('installs first when the checks run on this computer', async () => {
    write(`config/workspaces/${ws}.json`, { repositories: { frontend: { remote: 'https://git.example/web.git' } } });
    await engine.setChecks(owner, ws, 'frontend', { ...container, place: { kind: 'this_computer' } });
    expect(readConfig(dir, ws).repositories.frontend).toMatchObject({ checks: [['npm', 'ci', '--ignore-scripts'], ['npm', 'test']] });
    expect(readConfig(dir, ws).repositories.frontend?.container).toBeUndefined();
  });
  it('asks again when the repository has another address', async () => {
    write(`config/workspaces/${ws}.json`, { repositories: { frontend: { remote: 'https://git.example/web.git' } } });
    await engine.setChecks(owner, ws, 'frontend', container);
    write(`config/workspaces/${ws}.json`, { repositories: { frontend: { remote: 'https://git.example/other.git' } } });
    expect(await view('frontend')).toMatchObject({ answer: null });
    expect(readConfig(dir, ws).repositories.frontend?.checks).toEqual([]);
  });
  it('takes a hand-written file with a container as the answer, and one without as a proposal', async () => {
    write(`config/workspaces/${ws}.json`, { repositories: { frontend: { remote: 'a', checks: [['npm', 'test']], container: { image: 'node:22' } }, backend: { remote: 'b', checks: [['make', 'check']] } } });
    expect(await view('frontend')).toMatchObject({ decided_by: 'file', answer: { place: { image: 'node:22' } } });
    expect(await view('backend')).toMatchObject({ answer: null, proposal: { checks: [['make', 'check']] } });
  });
  it('lets only an owner run them directly on this computer', async () => {
    await expect(engine.setChecks(operator, ws, 'backend', { ...container, place: { kind: 'this_computer' } })).rejects.toThrow(/Only an owner/);
    await expect(engine.setChecks({ id: 'a', role: 'approver' }, ws, 'backend', container)).rejects.toThrow(/may not/);
    expect(existsSync(join(dir, `config/checks/${ws}.json`))).toBe(false);
  });
  it.each([
    ['no check', { ...container, checks: [] }],
    ['an option in place of an image', { ...container, place: { kind: 'container', image: '--privileged' } }],
    ['an unknown field', { ...container, network: 'bridge' }],
  ])('refuses %s', async (_name, input) => {
    await expect(engine.setChecks(owner, ws, 'backend', input)).rejects.toMatchObject({ code: 'invalid' });
  });
  it('does not know a part that is no repository, or a workspace that does not exist', async () => {
    await expect(engine.setChecks(owner, ws, 'docs', container)).rejects.toMatchObject({ code: 'invalid' });
    await expect(engine.checks('nope')).rejects.toThrow();
  });
  it('counts a damaged file as nothing answered', () => {
    mkdirSync(join(dir, 'config/checks'), { recursive: true });
    writeFileSync(join(dir, `config/checks/${ws}.json`), '{');
    expect(readChecks(dir, ws)).toEqual({});
  });
  it('proposes what the repository itself has', () => {
    expect(proposeChecks('frontend', { files: ['package.json'], manifest: JSON.stringify({ scripts: { test: 'x', start: 'y' } }) })).toMatchObject({ checks: [['npm', 'run', 'test']], place: { image: 'node:22-bookworm' } });
    // Unit tests that the agents add later are run too.
    expect(proposeChecks('frontend', { files: ['package.json'], manifest: JSON.stringify({ scripts: { lint: 'x', build: 'y' } }) }).checks).toEqual([['npm', 'run', 'lint'], ['npm', 'run', 'test', '--if-present'], ['npm', 'run', 'build']]);
    expect(proposeChecks('backend', { files: ['build.gradle.kts'], manifest: null }).checks).toEqual([['gradle', 'build']]);
    expect(proposeChecks('frontend', { files: ['package.json'], manifest: 'not json' }).checks).toEqual([['npm', 'test']]);
  });
});

describe('what is looked at', () => {
  const WS = 'ws-1';
  let remote: string;
  let bound: Repositories;
  const base = (over: Partial<BuildSetupOptions> = {}): BuildSetupOptions => ({
    dataDir: dir, workspaceId: WS, roles: ['frontend'], bound, readiness: { status: 'NOT_CONFIGURED', reasons: ['No database is linked.'], profile: null } as never, data: 'unknown',
    envFor: () => Promise.resolve({}), hasToken: () => Promise.resolve(true), runtimeAnswers: () => Promise.resolve(true), ...over,
  });
  const look = async (over: Partial<BuildSetupOptions> = {}) => Object.fromEntries((await inspectBuildSetup(base(over))).map((r) => [r.id, r]));
  const answered = (image = 'node:22') => write(`config/checks/${WS}.json`, { frontend: { ...container, place: { ...container.place, image }, remote: null, actor_id: 'ali', at: 'now' } });
  beforeEach(async () => {
    remote = join(dir, 'web');
    await git(['init', '--quiet', '-b', 'main', remote]);
    await git(['commit', '--quiet', '--allow-empty', '-m', 'seed'], { gitDir: join(remote, '.git'), workTree: remote });
    write(`config/workspaces/${WS}.json`, { repositories: { frontend: { remote } } });
    bound = { base_url: 'https://git.example', group_id: 1, group_path: 'acme/shop', complete: true, projects: [{ role: 'orchestration', project_id: 1, path: 'acme/shop/sdlc', web_url: 'https://git.example/acme/shop/sdlc' }, { role: 'frontend', project_id: 2, path: null, web_url: null }] };
  });

  it('finds everything in place', async () => {
    answered();
    const rows = await look();
    expect(Object.values(rows).filter((r) => !r.ok)).toEqual([]);
    expect(Object.keys(rows)).toEqual(['gitlab', 'token', 'project:frontend', 'code:frontend', 'checks:frontend', 'runtime:docker']);
  });
  it('names a missing project only for a part the plan changes', async () => {
    const rows = await look({ roles: ['backend', 'frontend'] });
    expect(rows['project:backend']).toMatchObject({ ok: false, fix: 'gitlab' });
    expect(rows['project:frontend']?.ok).toBe(true);
    expect((await look())['project:backend']).toBeUndefined();
  });
  it('asks for the database only when a backend is built', async () => {
    expect((await look()).database).toBeUndefined();
    expect((await look({ roles: ['backend'] })).database).toMatchObject({ ok: false, detail: expect.stringContaining('No database is linked.') });
    expect((await look({ roles: ['backend'], data: 'existing' })).database).toMatchObject({ ok: false });
    for (const data of ['none', 'new'] as const) expect((await look({ roles: ['backend'], data })).database, data).toBeUndefined();
  });
  it('new data is tested in an Oracle that the tests start, so something has to be there to start it', async () => {
    write(`config/workspaces/${WS}.json`, { repositories: { backend: { remote } } });
    const here = (place: object) => write(`config/checks/${WS}.json`, { backend: { install: [], checks: [['mvn', 'verify']], place, remote: null, actor_id: 'ali', at: 'now' } });
    here({ kind: 'this_computer' });
    const asked: string[] = [];
    const only = (found: string | null) => (runtime: string) => { asked.push(runtime); return Promise.resolve(runtime === found); };
    expect((await look({ roles: ['backend'], data: 'new', runtimeAnswers: only('podman') })).throwaway).toMatchObject({ ok: true });
    expect((await look({ roles: ['backend'], data: 'new', runtimeAnswers: only(null) })).throwaway).toMatchObject({ ok: false, detail: expect.stringContaining('Docker or Podman') });
    asked.length = 0;
    expect((await look({ roles: ['backend'], data: 'none', runtimeAnswers: only(null) })).throwaway).toBeUndefined();
    expect(asked).toEqual([]);
  });
  it('asks how the checks run until somebody has said it', async () => {
    expect((await look())['checks:frontend']).toMatchObject({ ok: false, fix: 'checks', role: 'frontend' });
  });
  it('stops when the addresses are not the same project', async () => {
    write(`config/workspaces/${WS}.json`, { repositories: { frontend: { remote: 'https://git.example/other/web.git' } } });
    bound.projects[1] = { role: 'frontend', project_id: 2, path: 'acme/shop/web', web_url: 'https://git.example/acme/shop/web' };
    const rows = await look();
    expect(rows['address:frontend']).toMatchObject({ ok: false, detail: expect.stringContaining('https://git.example/other/web.git') });
    expect(rows['code:frontend']).toBeUndefined();
  });
  it('accepts two spellings of one address', async () => {
    write(`config/workspaces/${WS}.json`, { repositories: { frontend: { remote: 'git@git.example:acme/shop/web.git' } } });
    bound.projects[1] = { role: 'frontend', project_id: 2, path: 'acme/shop/web', web_url: 'https://git.example/acme/shop/web' };
    expect((await look({ hasToken: () => Promise.resolve(false), envFor: () => Promise.resolve({ GIT_SSH_COMMAND: 'false' }) }))['address:frontend']?.ok).toBe(true);
  });
  it('says so when the token, the branch or the container program is missing', async () => {
    answered();
    write(`config/workspaces/${WS}.json`, { repositories: { frontend: { remote, base: 'release' } } });
    const rows = await look({ hasToken: () => Promise.resolve(false), runtimeAnswers: () => Promise.resolve(false) });
    expect(rows.token).toMatchObject({ ok: false, detail: expect.stringContaining('gitlab-token.mjs https://git.example') });
    expect(rows['code:frontend']).toMatchObject({ ok: false, detail: expect.stringContaining('no branch release') });
    expect(rows['runtime:docker']).toMatchObject({ ok: false, detail: expect.stringContaining('Docker does not answer') });
  });
  it('uses the GitLab project when nothing else names an address', () => {
    rmSync(join(dir, `config/workspaces/${WS}.json`));
    bound.projects[1] = { role: 'frontend', project_id: 2, path: 'acme/shop/web', web_url: 'https://git.example/acme/shop/web' };
    expect(readConfig(dir, WS, bound).repositories).toEqual({ frontend: { remote: 'https://git.example/acme/shop/web.git', base: 'main', checks: [] } });
  });
  it('reports a file that cannot be used, and looks no further', async () => {
    writeFileSync(join(dir, `config/workspaces/${WS}.json`), '{');
    expect((await look()).file).toMatchObject({ ok: false, detail: expect.stringContaining('not valid JSON') });
    expect(readFileSync(join(dir, `config/workspaces/${WS}.json`), 'utf8')).toBe('{');
  });
});
