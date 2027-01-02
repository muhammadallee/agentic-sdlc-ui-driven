import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { openEngine, type Engine } from '@agentic-sdlc/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuth, type Auth } from '../src/auth.ts';
import { buildServer } from '../src/server.ts';

const PORT = 4317;
const host = `127.0.0.1:${PORT}`;
const origin = `http://${host}`;

let dataDir: string;
let engine: Engine;
let auth: Auth;
let app: ReturnType<typeof buildServer>;
let cookie: string;
let csrf: string;

async function signIn(role: 'owner' | 'viewer') {
  const res = await app.inject({ method: 'POST', url: '/api/v1/session', headers: { host, origin }, payload: { token: auth.issueLaunchToken({ id: role, role }) } });
  const setCookie = String(res.headers['set-cookie']);
  return { res, cookie: setCookie.split(';')[0]!, csrf: res.json<{ csrf_token: string }>().csrf_token, setCookie };
}
function get(url: string, headers: Record<string, string> = {}) {
  return app.inject({ method: 'GET', url, headers: { host, cookie, ...headers } });
}
function post(url: string, payload: object, headers: Record<string, string> = {}) {
  return app.inject({ method: 'POST', url, payload, headers: { host, origin, cookie, 'x-csrf-token': csrf, 'idempotency-key': randomUUID(), ...headers } });
}
async function newIteration(): Promise<string> {
  const ws = (await post('/api/v1/workspaces', { name: 'Payments' })).json<{ id: string }>();
  return (await post('/api/v1/iterations', { workspace_id: ws.id, title: 'Bookmarks', flow: 'feature', requirements: 'Save bookmarks.' })).json<{ iteration_id: string }>().iteration_id;
}
const revision = (id: string) => engine.getIteration(id).revision;

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-api-'));
  engine = openEngine({ dataDir });
  auth = createAuth();
  app = buildServer({ engine, auth, port: () => PORT });
  ({ cookie, csrf } = await signIn('owner'));
});
afterEach(async () => {
  await app.close();
  engine.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('session', () => {
  it('exchanges a launch token for an HttpOnly, SameSite=Strict cookie', async () => {
    const { res, setCookie } = await signIn('owner');
    expect(res.statusCode).toBe(200);
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Strict/);
  });
  it('a launch token works once', async () => {
    const token = auth.issueLaunchToken({ id: 'x', role: 'owner' });
    const call = () => app.inject({ method: 'POST', url: '/api/v1/session', headers: { host, origin }, payload: { token } });
    expect((await call()).statusCode).toBe(200);
    expect((await call()).statusCode).toBe(401);
  });
  it.each(['/api/v1/iterations', '/api/v1/workspaces', '/api/v1/events', '/api/v1/policy', '/api/v1/session'])('GET %s needs a session', async (url) => {
    expect((await app.inject({ method: 'GET', url, headers: { host } })).statusCode).toBe(401);
  });
  it('returns the signed-in actor and CSRF token after a page reload', async () => {
    expect((await get('/api/v1/session')).json()).toEqual({ actor: { id: 'owner', role: 'owner' }, csrf_token: csrf });
  });
  it('accepts a bearer token without cookies or CSRF, for the CLI', async () => {
    const bearer = auth.issueBearerToken({ id: 'cli', role: 'owner' });
    const res = await app.inject({ method: 'POST', url: '/api/v1/workspaces', headers: { host, authorization: `Bearer ${bearer}`, 'idempotency-key': randomUUID() }, payload: { name: 'From CLI' } });
    expect(res.statusCode).toBe(201);
  });
});

describe('browser attacks', () => {
  it('refuses another origin', async () => {
    expect((await post('/api/v1/workspaces', { name: 'x' }, { origin: 'https://evil.example' })).statusCode).toBe(403);
  });
  it('refuses a cookie-authenticated mutation with no CSRF token', async () => {
    expect((await post('/api/v1/workspaces', { name: 'x' }, { 'x-csrf-token': '' })).statusCode).toBe(403);
    expect(engine.listWorkspaces()).toHaveLength(0);
  });
  it.each(['evil.example', `evil.example:${PORT}`, '127.0.0.1:9999'])('refuses Host %s (DNS rebinding)', async (badHost) => {
    expect((await get('/api/v1/iterations', { host: badHost })).statusCode).toBe(403);
  });
  it('accepts its own page when an extension has rewritten Origin, going by what the browser says', async () => {
    const rewritten = { origin: 'http://127.0.0.1', 'sec-fetch-site': 'same-origin' };
    expect((await get('/api/v1/session', rewritten)).statusCode).toBe(200);
    expect((await post('/api/v1/workspaces', { name: 'x' }, rewritten)).statusCode).toBe(201);
    expect((await post('/api/v1/workspaces', { name: 'y' }, { ...rewritten, 'x-csrf-token': '' })).statusCode).toBe(403);
    expect((await get('/api/v1/session', { ...rewritten, host: 'evil.example' })).statusCode).toBe(403);
  });
  it.each(['same-site', 'cross-site', 'none', ''])('refuses a foreign Origin when the browser says %j', async (site) => {
    expect((await get('/api/v1/session', { origin: 'http://127.0.0.1', 'sec-fetch-site': site })).statusCode).toBe(403);
  });
  it.each(['same-site', 'cross-site'])('refuses a %s request even when Origin was rewritten to look like ours', async (site) => {
    expect((await post('/api/v1/workspaces', { name: 'x' }, { 'sec-fetch-site': site })).statusCode).toBe(403);
  });
  it('refuses to exchange a launch token for another origin', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/session', headers: { host, origin: 'https://evil.example' }, payload: { token: auth.issueLaunchToken({ id: 'x', role: 'owner' }) } });
    expect(res.statusCode).toBe(403);
  });
});

describe('mutations', () => {
  it('returns 202 with a job id and the new revision', async () => {
    const id = await newIteration();
    const res = await post(`/api/v1/iterations/${id}/start`, { expected_revision: revision(id) });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ job_id: expect.any(String), iteration_id: id, revision: revision(id) });
  });
  it('returns 409 for a stale revision', async () => {
    const id = await newIteration();
    const res = await post(`/api/v1/iterations/${id}/start`, { expected_revision: 0 });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: 'conflict' } });
  });
  it('returns 403 to a viewer', async () => {
    const id = await newIteration();
    const viewer = await signIn('viewer');
    const res = await post(`/api/v1/iterations/${id}/start`, { expected_revision: revision(id) }, { cookie: viewer.cookie, 'x-csrf-token': viewer.csrf });
    expect(res.statusCode).toBe(403);
    expect(engine.getIteration(id).state).toBe('READY');
  });
  it('returns 422 without an Idempotency-Key', async () => {
    expect((await post('/api/v1/workspaces', { name: 'x' }, { 'idempotency-key': '' })).statusCode).toBe(422);
  });
  it('returns 422 when the client tries to name the actor', async () => {
    const id = await newIteration();
    expect((await post(`/api/v1/iterations/${id}/start`, { expected_revision: revision(id), actor: { id: 'someone', role: 'owner' } })).statusCode).toBe(422);
  });
  it('returns 404 for an unknown iteration', async () => {
    expect((await get('/api/v1/iterations/I-9999')).statusCode).toBe(404);
  });
  it('a retried request with the same key does not run twice (AC-45)', async () => {
    const id = await newIteration();
    const headers = { 'idempotency-key': randomUUID() };
    const payload = { expected_revision: revision(id) };
    const first = await post(`/api/v1/iterations/${id}/start`, payload, headers);
    const second = await post(`/api/v1/iterations/${id}/start`, payload, headers);
    expect(second.json()).toEqual(first.json());
    expect(engine.events(0).filter((e) => e.type === 'iteration.started')).toHaveLength(1);
  });
  it('refusing to skip G5 comes back as 403 with the reason', async () => {
    const id = await newIteration();
    const step = async (path: string, body: object = {}) => {
      expect((await post(`/api/v1/iterations/${id}/${path}`, { ...body, expected_revision: revision(id) })).statusCode, path).toBe(202);
      await engine.runUntilIdle();
    };
    await step('start');
    await step('gates/G1/decision', { action: 'APPROVE' });
    await step('clarifications/Q1/answer', { answer: 'a' });
    await step('clarifications/Q2/answer', { answer: 'b' });
    await step('gates/G2/decision', { action: 'APPROVE' });
    await step('architecture/selection', { backend: { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] }, frontend: { organization: 'feature_based_spa' } });
    await step('gates/G3/decision', { action: 'APPROVE' });
    await step('gates/G4/decision', { action: 'APPROVE' });
    const res = await post(`/api/v1/iterations/${id}/gates/G5/decision`, { action: 'SKIP', rationale: 'a', risk: 'b', compensating_control: 'c', expected_revision: revision(id) });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: { code: 'policy', message: expect.stringContaining('mandatory') } });
  });
  it('a deferred question blocks and can be unblocked', async () => {
    const id = await newIteration();
    const go = async (path: string, body: object = {}) => {
      const res = await post(`/api/v1/iterations/${id}/${path}`, { ...body, expected_revision: revision(id) });
      await engine.runUntilIdle();
      return res.statusCode;
    };
    await go('start');
    await go('gates/G1/decision', { action: 'APPROVE' });
    expect(await go('clarifications/Q1/defer', { reason: 'ask legal' })).toBe(202);
    expect(engine.getIteration(id).state).toBe('BLOCKED');
    expect(await go('unblock')).toBe(202);
    expect(engine.getIteration(id).state).toBe('WAITING_CLARIFICATION');
  });
});

describe('reads', () => {
  it('serves Oracle readiness without a credential reference', async () => {
    const ws = (await post('/api/v1/workspaces', { name: 'x', oracle_profile: { schema_version: 1, profile_id: 'dev', oracle_version: '23ai', service_name: 'FREEPDB1', environment: 'dev', schema_ref: 'APP', credential_ref: 'os-keychain:secret-entry' } })).json<{ id: string }>();
    const res = await get(`/api/v1/workspaces/${ws.id}/database/readiness`);
    expect(res.json()).toMatchObject({ database_engine: 'oracle', status: 'BLOCKED' });
    expect(res.body).not.toContain('secret-entry');
    expect((await get('/api/v1/workspaces')).body).not.toContain('secret-entry');
    expect(JSON.stringify(engine.events(0))).not.toContain('secret-entry');
  });
  describe('the Oracle check', () => {
    const profile = { schema_version: 1, profile_id: 'dev', oracle_version: '23ai', service_name: 'FREEPDB1', environment: 'dev', schema_ref: 'APP', credential_ref: 'os-keychain:secret-entry' };
    const reopen = async (passed: boolean) => {
      await app.close();
      engine.close();
      engine = openEngine({ dataDir, oracleCheck: () => Promise.resolve({ passed, detail: passed ? 'ok' : 'ORA-12541: no listener' }) });
      app = buildServer({ engine, auth, port: () => PORT });
      ({ cookie, csrf } = await signIn('owner'));
    };
    const workspace = async () => (await post('/api/v1/workspaces', { name: 'x', oracle_profile: profile })).json<{ id: string }>();
    it('makes the workspace READY after a passing run, and says so on the next read', async () => {
      await reopen(true);
      const ws = await workspace();
      const res = await post(`/api/v1/workspaces/${ws.id}/database/check`, {});
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ status: 'READY' });
      expect((await get(`/api/v1/workspaces/${ws.id}/database/readiness`)).json()).toMatchObject({ status: 'READY', checked_at: expect.any(String) });
      expect(res.body).not.toContain('secret-entry');
    });
    it('a profile can be linked to an existing workspace, but not by a viewer', async () => {
      await reopen(true);
      const ws = (await post('/api/v1/workspaces', { name: 'x' })).json<{ id: string }>();
      const put = (session: { cookie: string; csrf: string }) => app.inject({ method: 'PUT', url: `/api/v1/workspaces/${ws.id}/database/profile`, headers: { host, origin, cookie: session.cookie, 'x-csrf-token': session.csrf, 'idempotency-key': randomUUID() }, payload: profile });
      expect((await put(await signIn('viewer'))).statusCode).toBe(403);
      const res = await put({ cookie, csrf });
      expect(res.json()).toMatchObject({ status: 'BLOCKED', profile: { profile_id: profile.profile_id } });
      expect(res.body).not.toContain('credential');
    });
    it('reports a failing run as BLOCKED with the reason', async () => {
      await reopen(false);
      const ws = await workspace();
      expect((await post(`/api/v1/workspaces/${ws.id}/database/check`, {})).json()).toMatchObject({ status: 'BLOCKED', reasons: ['The last test failed: ORA-12541: no listener'] });
    });
    it('is refused to a viewer, and needs an Idempotency-Key', async () => {
      await reopen(true);
      const ws = await workspace();
      const viewer = await signIn('viewer');
      const refused = await app.inject({ method: 'POST', url: `/api/v1/workspaces/${ws.id}/database/check`, headers: { host, origin, cookie: viewer.cookie, 'x-csrf-token': viewer.csrf, 'idempotency-key': randomUUID() }, payload: {} });
      expect(refused.statusCode).toBe(403);
      const missing = await app.inject({ method: 'POST', url: `/api/v1/workspaces/${ws.id}/database/check`, headers: { host, origin, cookie, 'x-csrf-token': csrf }, payload: {} });
      expect(missing.statusCode).toBe(422);
    });
  });
  describe('preferences and reading before approval', () => {
    const live = async (limits?: object) => {
      await app.close();
      engine.close();
      engine = openEngine({ dataDir, liveRunner: { run: (ctx) => Promise.resolve({ content: `# ${ctx.phase}\n` }) } });
      app = buildServer({ engine, auth, port: () => PORT });
      ({ cookie, csrf } = await signIn('owner'));
      const ws = (await post('/api/v1/workspaces', { name: 'Payments' })).json<{ id: string }>();
      const created = (await post('/api/v1/iterations', { workspace_id: ws.id, title: 'x', flow: 'feature', requirements: 'y', mode: 'live', ...(limits ? { limits } : {}) })).json<{ iteration_id: string }>();
      await post(`/api/v1/iterations/${created.iteration_id}/start`, { expected_revision: revision(created.iteration_id) });
      await engine.runUntilIdle();
      return created.iteration_id;
    };
    it('serves the preferences, off by default', async () => {
      expect((await get('/api/v1/preferences')).json()).toMatchObject({ require_documents_viewed: false, iteration_budget_usd: 10, max_implementation_passes: 3, max_job_attempts: 3, agent_model: 'sonnet', pipeline_wait_minutes: 3 });
    });
    it('lets the owner change them and a viewer only read them', async () => {
      const res = await app.inject({ method: 'PUT', url: '/api/v1/preferences', payload: { require_documents_viewed: true }, headers: { host, origin, cookie, 'x-csrf-token': csrf, 'idempotency-key': randomUUID() } });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ require_documents_viewed: true });
      const viewer = await signIn('viewer');
      expect((await app.inject({ method: 'GET', url: '/api/v1/preferences', headers: { host, cookie: viewer.cookie } })).json()).toMatchObject({ require_documents_viewed: true });
      const refused = await app.inject({ method: 'PUT', url: '/api/v1/preferences', payload: { require_documents_viewed: false }, headers: { host, origin, cookie: viewer.cookie, 'x-csrf-token': viewer.csrf, 'idempotency-key': randomUUID() } });
      expect(refused.statusCode).toBe(403);
    });
    it('changes the limits, refuses what is out of bounds, and tells screens the bounds', async () => {
      const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/v1/preferences', payload, headers: { host, origin, cookie, 'x-csrf-token': csrf, 'idempotency-key': randomUUID() } });
      expect((await put({ iteration_budget_usd: 3, max_job_attempts: 5 })).json()).toMatchObject({ iteration_budget_usd: 3, max_job_attempts: 5 });
      expect((await put({ max_implementation_passes: 9 })).statusCode).toBe(422);
      expect((await get('/api/v1/settings')).json()).toMatchObject({ iteration_budget_usd: 3, bounds: { max_implementation_passes: { min: 1, max: 3 }, max_job_attempts: { min: 1, max: 10 } } });
    });
    it('starts an iteration with the global values unless it is given others', async () => {
      await app.inject({ method: 'PUT', url: '/api/v1/preferences', payload: { iteration_budget_usd: 4 }, headers: { host, origin, cookie, 'x-csrf-token': csrf, 'idempotency-key': randomUUID() } });
      const ws = (await post('/api/v1/workspaces', { name: 'Payments' })).json<{ id: string }>();
      const plain = (await post('/api/v1/iterations', { workspace_id: ws.id, title: 'a', flow: 'feature', requirements: 'r' })).json<{ iteration_id: string }>();
      const custom = (await post('/api/v1/iterations', { workspace_id: ws.id, title: 'b', flow: 'feature', requirements: 'r', limits: { max_implementation_passes: 1 } })).json<{ iteration_id: string }>();
      expect(engine.getIteration(plain.iteration_id).settings).toMatchObject({ iteration_budget_usd: 4, max_implementation_passes: 3 });
      expect(engine.getIteration(custom.iteration_id).settings).toMatchObject({ iteration_budget_usd: 4, max_implementation_passes: 1 });
      const bad = await post('/api/v1/iterations', { workspace_id: ws.id, title: 'c', flow: 'feature', requirements: 'r', limits: { max_implementation_passes: 7 } });
      expect(bad.statusCode).toBe(422);
    });
    it('rejects a preference it does not know', async () => {
      const res = await app.inject({ method: 'PUT', url: '/api/v1/preferences', payload: { skip_g5: true }, headers: { host, origin, cookie, 'x-csrf-token': csrf, 'idempotency-key': randomUUID() } });
      expect(res.statusCode).toBe(422);
    });
    it('records that a document was read, and approval then goes through', async () => {
      const id = await live({ require_documents_viewed: true });
      const before = (await get(`/api/v1/iterations/${id}/gate-views`)).json<{ required: boolean; documents: { path: string; viewed: boolean }[] }>();
      expect(before).toMatchObject({ required: true, documents: [{ viewed: false }] });
      const refused = await post(`/api/v1/iterations/${id}/gates/G1/decision`, { action: 'APPROVE', expected_revision: revision(id) });
      expect(refused.statusCode).toBe(403);
      expect(refused.body).toContain(before.documents[0]?.path);
      expect((await post(`/api/v1/iterations/${id}/gate-views`, { path: before.documents[0]?.path })).statusCode).toBe(200);
      expect((await get(`/api/v1/iterations/${id}/gate-views`)).json()).toMatchObject({ documents: [{ viewed: true }] });
      expect((await post(`/api/v1/iterations/${id}/gates/G1/decision`, { action: 'APPROVE', expected_revision: revision(id) })).statusCode).toBe(202);
    });
    it('refuses to record a document that is not in the gate', async () => {
      const id = await live();
      expect((await post(`/api/v1/iterations/${id}/gate-views`, { path: 'nope.md' })).statusCode).toBe(422);
    });
  });
  it('sends the browser on to the built page only when there is one, and only for somebody signed in', async () => {
    const id = await newIteration();
    expect((await get(`/api/v1/iterations/${id}/preview`)).json()).toEqual({ page: null });
    expect((await get(`/api/v1/iterations/${id}/preview/open`)).statusCode).toBe(409);
    vi.spyOn(engine, 'openPreview').mockResolvedValue('http://preview-0123456789ab.localhost:5000/');
    const opened = await get(`/api/v1/iterations/${id}/preview/open`);
    expect(opened.statusCode).toBe(302);
    expect(opened.headers).toMatchObject({ location: 'http://preview-0123456789ab.localhost:5000/', 'referrer-policy': 'no-referrer' });
    expect((await app.inject({ method: 'GET', url: `/api/v1/iterations/${id}/preview/open`, headers: { host } })).statusCode).toBe(401);
    // The page itself is no address of this service.
    expect((await get('/api/v1/iterations', { host: `preview-0123456789ab.localhost:${PORT}` })).statusCode).toBe(403);
  });
  it('serves the gate policy the UI renders', async () => {
    expect((await get('/api/v1/policy')).json()).toMatchObject({ gates: { G5: { skippable: false }, G1: { skippable: true } } });
  });
  it('previews the projects a workspace would get, marked simulated', async () => {
    expect((await post('/api/v1/workspaces/preview', { name: 'Payments Hub' })).json()).toEqual({ simulated: true, projects: ['agentic-sdlc', 'payments-hub-web', 'payments-hub-api'] });
  });
});

describe('shared connections and packages', () => {
  const put = (url: string, payload: object) => app.inject({ method: 'PUT', url, payload, headers: { host, origin, cookie, 'x-csrf-token': csrf, 'idempotency-key': randomUUID() } });
  const oracle = { oracle_version: '19c', service_name: 'APPDB', environment: 'test' };
  it('an owner sets the database once, and a workspace adds its schema', async () => {
    const ws = (await post('/api/v1/workspaces', { name: 'Payments' })).json<{ id: string }>();
    expect((await put(`/api/v1/workspaces/${ws.id}/database`, { schema_ref: 'PAY', credential_ref: 'vault:pay' })).statusCode).toBe(403);
    expect((await put('/api/v1/connections', { oracle })).json()).toMatchObject({ oracle, gitlab: null });
    const linked = await put(`/api/v1/workspaces/${ws.id}/database`, { schema_ref: 'PAY', credential_ref: 'vault:pay' });
    expect(linked.json()).toMatchObject({ status: 'BLOCKED', profile: { service_name: 'APPDB', schema_ref: 'PAY' } });
    expect(linked.body + (await get('/api/v1/connections')).body).not.toContain('vault:pay');
  });
  it('a viewer reads them but does not change them', async () => {
    ({ cookie, csrf } = await signIn('viewer'));
    expect((await get('/api/v1/connections')).statusCode).toBe(200);
    expect((await put('/api/v1/connections', { oracle })).statusCode).toBe(403);
  });
  it('the GitLab check asks for the settings first', async () => {
    expect((await post('/api/v1/connections/gitlab/check', {})).json<{ error: { message: string } }>().error.message).toMatch(/Save the GitLab address/);
  });
  it('an iteration downloads as a zip with a readable name', async () => {
    const res = await get(`/api/v1/iterations/${await newIteration()}/package`);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toBe('attachment; filename="I-0001-bookmarks.zip"');
    expect(res.rawPayload.subarray(0, 2).toString()).toBe('PK');
    expect((await get('/api/v1/iterations/I-9999/package')).statusCode).toBe(404);
  });
});

describe('logging', () => {
  it('never writes tokens or cookies to the log', async () => {
    let out = '';
    const stream = new Writable({ write(chunk, _enc, done) { out += String(chunk); done(); } });
    const logged = buildServer({ engine, auth, port: () => PORT, logStream: stream });
    const token = auth.issueLaunchToken({ id: 'x', role: 'owner' });
    const bearer = auth.issueBearerToken({ id: 'cli', role: 'owner' });
    const res = await logged.inject({ method: 'POST', url: '/api/v1/session', headers: { host, origin }, payload: { token } });
    await logged.inject({ method: 'GET', url: '/api/v1/iterations', headers: { host, authorization: `Bearer ${bearer}`, cookie } });
    await logged.close();
    expect(out).toContain('/api/v1/iterations');
    for (const secret of [token, bearer, cookie.split('=')[1]!, res.json<{ csrf_token: string }>().csrf_token]) expect(out).not.toContain(secret);
  });
});

describe('event stream', () => {
  async function read(headers: Record<string, string>, query: string, until: number): Promise<number[]> {
    const address = app.server.address() as { port: number };
    const abort = new AbortController();
    const res = await fetch(`http://127.0.0.1:${address.port}/api/v1/events${query}`, { headers: { cookie, ...headers }, signal: abort.signal });
    expect(res.status).toBe(200);
    const ids: number[] = [];
    let buffer = '';
    const decoder = new TextDecoder();
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      ids.splice(0, ids.length, ...[...buffer.matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1])));
      if (ids.length >= until) break;
    }
    abort.abort();
    return ids;
  }
  beforeEach(async () => {
    await app.close();
    let port = 0;
    app = buildServer({ engine, auth, port: () => port });
    await app.listen({ host: '127.0.0.1', port: 0 });
    port = (app.server.address() as { port: number }).port;
    const owner = { id: 'owner', role: 'owner' as const };
    const ws = engine.createWorkspace(owner, { name: 'w' }, { idempotency_key: randomUUID() });
    engine.createIteration(owner, { workspace_id: ws.id, title: 't', flow: 'feature', requirements: 'r' }, { idempotency_key: randomUUID() });
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/session`, { method: 'POST', headers: { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, body: JSON.stringify({ token: auth.issueLaunchToken(owner) }) });
    cookie = res.headers.get('set-cookie')!.split(';')[0]!;
  });
  it('replays persisted events from the start', async () => {
    expect(await read({}, '', 3)).toEqual([1, 2, 3]);
  });
  it('drains more than one page on an idle connection', async () => {
    const owner = { id: 'owner', role: 'owner' as const };
    const ws = engine.listWorkspaces()[0]!;
    for (let i = 0; i < 501; i++) {
      engine.createIteration(owner, { workspace_id: ws.id, title: 'Replay ' + i, flow: 'feature', requirements: 'r' }, { idempotency_key: randomUUID() });
    }
    const ids = engine.events(0, 2000).map((event) => event.id);
    expect(ids.length).toBeGreaterThan(1000);
    expect(await read({}, '', ids.length)).toEqual(ids);
  }, 30_000);
  it('resumes after the cursor in Last-Event-ID, with no gaps or duplicates', async () => {
    expect(await read({ 'last-event-id': '2' }, '', 1)).toEqual([3]);
  });
  it('delivers events committed while connected', async () => {
    const pending = read({}, '?after=3', 1);
    await new Promise((r) => setTimeout(r, 300));
    engine.execute({ id: 'owner', role: 'owner' }, 'I-0001', { type: 'start' }, { idempotency_key: randomUUID(), expected_revision: revision('I-0001') });
    expect(await pending).toEqual([4]);
  });
});

describe('M2 routes', () => {
  const settled = () => engine.runUntilIdle();
  async function atG1(): Promise<string> {
    const id = await newIteration();
    await post(`/api/v1/iterations/${id}/start`, { expected_revision: revision(id) });
    await settled();
    return id;
  }
  it('lists artifact versions and serves their content', async () => {
    const id = await atG1();
    expect((await get(`/api/v1/iterations/${id}/artifacts`)).json()).toEqual([{ phase: 'requirements', generation: 1, path: `artifacts/${id}/requirements.g1.md`, current: true }]);
    expect((await get(`/api/v1/iterations/${id}/artifacts/requirements/1`)).json<{ content: string }>().content).toContain('# Requirements: Bookmarks');
  });
  it.each(['requirements/2', 'requirements/abc', '..%2F..%2Fjournal/1'])('artifact %s is 404', async (path) => {
    const id = await atG1();
    expect((await get(`/api/v1/iterations/${id}/artifacts/${path}`)).statusCode).toBe(404);
  });
  it('fixing by hand: status is readable by anyone signed in, the two actions need a key and the right role', async () => {
    const id = await newIteration();
    expect((await get(`/api/v1/iterations/${id}/manual-fix`)).json()).toEqual([]);
    expect((await post(`/api/v1/iterations/${id}/manual-fix/publish`, {}, { 'idempotency-key': 'not-a-uuid' })).statusCode).toBe(422);
    expect((await post(`/api/v1/iterations/${id}/manual-fix/publish`, {})).statusCode).toBe(422);
    expect((await post(`/api/v1/iterations/${id}/manual-fix/import`, {})).statusCode).toBe(422);
    const viewer = await signIn('viewer');
    const asViewer = { host, origin, cookie: viewer.cookie, 'x-csrf-token': viewer.csrf, 'idempotency-key': randomUUID() };
    expect((await app.inject({ method: 'POST', url: `/api/v1/iterations/${id}/manual-fix/publish`, payload: {}, headers: asViewer })).statusCode).toBe(403);
    expect((await get('/api/v1/iterations/I-9999/manual-fix')).statusCode).toBe(404);
  });
  it('does not start paid work while no agent can run, and a practice run starts anyway', async () => {
    const practice = await newIteration();
    await app.close();
    engine.close();
    engine = openEngine({ dataDir, liveRunner: { run: () => new Promise(() => undefined) } });
    let problem: string | null = 'Claude Code is not signed in.';
    app = buildServer({ engine, auth, port: () => PORT, agentProblem: () => Promise.resolve(problem) });
    ({ cookie, csrf } = await signIn('owner'));
    const ws = engine.listWorkspaces()[0]?.id;
    const live = (await post('/api/v1/iterations', { workspace_id: ws, title: 'Live', flow: 'feature', requirements: 'r', mode: 'live' })).json<{ iteration_id: string }>().iteration_id;
    const start = (id: string) => post(`/api/v1/iterations/${id}/start`, { expected_revision: revision(id) });
    const refused = await start(live);
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ error: { message: 'Claude Code is not signed in.' } });
    expect(engine.getIteration(live).state).toBe('READY');
    expect((await start(practice)).statusCode).toBe(202);
    problem = null;
    expect((await start(live)).statusCode).toBe(202);
  });
  it('gives the files of Spec Kit, and none for an iteration without them', async () => {
    const id = await newIteration();
    expect((await get(`/api/v1/iterations/${id}/spec-kit-files`)).json()).toEqual([]);
    const { workspace_id } = engine.getIteration(id);
    const root = join(dataDir, 'projects', workspace_id);
    mkdirSync(join(root, 'artifacts', 'iterations', id, 'design', 'contracts'), { recursive: true });
    writeFileSync(join(root, 'artifacts', 'iterations', id, 'design', 'contracts', 'api.yaml'), 'openapi: 3.1.0\n');
    const file = `CONTRACT-${id}/api.yaml`;
    const entry = { schema_version: 1, artifact_id: file, kind: 'contract', canonical_path: `artifacts/iterations/${id}/design/contracts/api.yaml`, owner: 'spec-kit', scope: { type: 'iteration', iteration_id: id }, section_ids: [], content_hash: 'a'.repeat(64), base_commit: '0'.repeat(40), approved_revision: null, dependencies: [], status: 'DRAFT', lock: null };
    writeFileSync(join(root, 'artifacts', 'manifest.json'), JSON.stringify({ entries: { [file]: entry }, approvals: {} }));
    expect((await get(`/api/v1/iterations/${id}/spec-kit-files`)).json()).toEqual([{ id: file, kind: 'contract', file: 'design/contracts/api.yaml', path: expect.stringMatching(/^projects\/.+\/design\/contracts\/api\.yaml$/) as string }]);
    expect((await get(`/api/v1/iterations/${id}/spec-kit-files/${encodeURIComponent(file)}`)).json()).toEqual({ content: 'openapi: 3.1.0\n' });
    expect((await get(`/api/v1/iterations/${id}/spec-kit-files/${encodeURIComponent('../../manifest.json')}`)).statusCode).toBe(404);
  });
  it('lists what an iteration changed, from whatever the service can read, and nothing when it cannot', async () => {
    const id = await newIteration();
    expect((await get(`/api/v1/iterations/${id}/changes`)).json()).toEqual([]);
    await app.close();
    engine.close();
    const change = { role: 'frontend' as const, base: 'main', head: 'a'.repeat(40), files: [{ status: 'A', path: 'src/a.ts' }], diff: '+a\n', truncated: false };
    engine = openEngine({ dataDir, liveRunner: { run: () => Promise.reject(new Error('not run here')) }, changes: (workspaceId, iterationId) => Promise.resolve(workspaceId.length > 0 && iterationId === 'I-0002' ? [change] : []) });
    app = buildServer({ engine, auth, port: () => PORT });
    ({ cookie, csrf } = await signIn('owner'));
    const ws = engine.listWorkspaces()[0]?.id;
    await post('/api/v1/iterations', { workspace_id: ws, title: 'Live', flow: 'feature', requirements: 'r', mode: 'live' });
    expect((await get('/api/v1/iterations/I-0002/changes')).json()).toEqual([change]);
    // A simulated iteration has an example of its own, once it has written it.
    expect((await get(`/api/v1/iterations/${id}/changes`)).json()).toEqual([]);
    expect((await get('/api/v1/iterations/I-9999/changes')).statusCode).toBe(404);
  });
  it('reapprove is refused with 409 when nothing is waiting for it', async () => {
    const id = await atG1();
    expect((await post(`/api/v1/iterations/${id}/reapprove`, { expected_revision: revision(id) })).statusCode).toBe(409);
  });
  it('keeps existing source per workspace, and explains a folder it cannot use', async () => {
    const ws = (await post('/api/v1/workspaces', { name: 'Shop' })).json<{ id: string }>().id;
    expect((await get(`/api/v1/workspaces/${ws}/sources`)).json()).toEqual({});
    const refused = await app.inject({ method: 'PUT', url: `/api/v1/workspaces/${ws}/sources`, headers: { host, origin, cookie, 'x-csrf-token': csrf, 'idempotency-key': randomUUID() }, payload: { path: 'shop' } });
    expect(refused.statusCode).toBe(422);
    expect(refused.json()).toMatchObject({ error: { message: expect.stringContaining('full path') } });
  });
  it('lists GitLab groups only for a known address with a stored token', async () => {
    expect((await get('/api/v1/connections/gitlab/groups')).statusCode).toBe(403);
    expect((await get('/api/v1/connections/gitlab/groups?base_url=https%3A%2F%2Fgitlab.example.com')).json()).toMatchObject({ error: { message: expect.stringContaining('No GitLab token is stored') } });
  });
  it('repositories of a new workspace are empty', async () => {
    const ws = (await post('/api/v1/workspaces', { name: 'Payments' })).json<{ id: string }>();
    expect((await get(`/api/v1/workspaces/${ws.id}/repositories`)).json()).toEqual({ base_url: null, group_id: null, group_path: null, projects: [], complete: false });
  });
  it('provisioning preview without a stored token is 403 and says what to do', async () => {
    const ws = (await post('/api/v1/workspaces', { name: 'Payments' })).json<{ id: string }>();
    const res = await post(`/api/v1/workspaces/${ws.id}/gitlab/preview`, { base_url: 'https://gitlab.invalid', parent_group: 'acme', group: 'pay', create_group_if_missing: true, projects: [{ role: 'backend', path: 'api' }] });
    expect(res.statusCode).toBe(403);
    expect(res.json<{ error: { message: string } }>().error.message).toContain('gitlab-token');
  });
  it('provisioning needs the CSRF header', async () => {
    const res = await post('/api/v1/workspaces/x/gitlab/apply', {}, { 'x-csrf-token': 'wrong' });
    expect(res.statusCode).toBe(403);
  });
  it('provisioning needs an idempotency key', async () => {
    const res = await post('/api/v1/workspaces/x/gitlab/apply', {}, { 'idempotency-key': 'nope' });
    expect(res.statusCode).toBe(422);
  });
  it('a viewer cannot preview provisioning', async () => {
    const ws = (await post('/api/v1/workspaces', { name: 'Payments' })).json<{ id: string }>();
    ({ cookie, csrf } = await signIn('viewer'));
    const res = await post(`/api/v1/workspaces/${ws.id}/gitlab/preview`, {});
    expect(res.statusCode).toBe(403);
    expect(res.json<{ error: { code: string } }>().error.code).toBe('forbidden');
  });
});

describe('live mode and manual fixes (M3)', () => {
  async function exhausted(): Promise<string> {
    const ws = (await post('/api/v1/workspaces', { name: 'Payments' })).json<{ id: string }>();
    const id = (await post('/api/v1/iterations', { workspace_id: ws.id, title: 'Bookmarks', flow: 'feature', requirements: 'Save bookmarks.', simulation: { verify_failures: 3 } })).json<{ iteration_id: string }>().iteration_id;
    const owner = { id: 'owner', role: 'owner' as const };
    const run = (command: Parameters<Engine['execute']>[2]) => engine.execute(owner, id, command, { idempotency_key: randomUUID(), expected_revision: revision(id) });
    const approve = (gate: 'G1' | 'G2' | 'G3' | 'G4') => run({ type: 'decide_gate', gate_id: gate, decision: { action: 'APPROVE' } });
    run({ type: 'start' });
    await engine.runUntilIdle();
    approve('G1');
    await engine.runUntilIdle();
    for (const q of engine.getIteration(id).questions?.items ?? []) run({ type: 'answer', question_id: q.id, answer: q.recommended });
    await engine.runUntilIdle();
    approve('G2');
    await engine.runUntilIdle();
    run({ type: 'select_architecture', selection: { backend: { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] }, frontend: { organization: 'feature_based_spa' } } });
    await engine.runUntilIdle();
    approve('G3');
    await engine.runUntilIdle();
    approve('G4');
    await engine.runUntilIdle();
    expect(engine.getIteration(id).state).toBe('MANUAL_FIX_REQUIRED');
    return id;
  }
  it('reports that live mode is off when the service has no live runner', async () => {
    expect((await get('/api/v1/capabilities')).json()).toEqual({ live: false });
  });
  it('reports that live mode is on when it has one', async () => {
    await app.close();
    engine.close();
    engine = openEngine({ dataDir, liveRunner: { run: () => Promise.reject(new Error('unused')) } });
    app = buildServer({ engine, auth, port: () => PORT });
    expect((await get('/api/v1/capabilities')).json()).toEqual({ live: true });
  });
  it('refuses a live iteration when live mode is off', async () => {
    const ws = (await post('/api/v1/workspaces', { name: 'Payments' })).json<{ id: string }>();
    const res = await post('/api/v1/iterations', { workspace_id: ws.id, title: 'x', flow: 'feature', requirements: 'y', mode: 'live' });
    expect(res.statusCode).toBe(422);
  });
  it('a pushed fix is captured and verification runs again', async () => {
    const id = await exhausted();
    const res = await post(`/api/v1/iterations/${id}/manual-fix/capture`, { expected_revision: revision(id) });
    expect(res.statusCode).toBe(202);
    expect(engine.getIteration(id).state).toBe('VERIFYING');
  });
  it('the owner can grant one more pass', async () => {
    const id = await exhausted();
    const res = await post(`/api/v1/iterations/${id}/manual-fix/authorize`, { expected_revision: revision(id) });
    expect(res.statusCode).toBe(202);
    expect(engine.getIteration(id)).toMatchObject({ state: 'RUNNING', passes: { max: 4 } });
  });
  it('a viewer can do neither', async () => {
    const id = await exhausted();
    ({ cookie, csrf } = await signIn('viewer'));
    for (const action of ['capture', 'authorize']) {
      const res = await post(`/api/v1/iterations/${id}/manual-fix/${action}`, { expected_revision: revision(id) });
      expect(res.statusCode).toBe(403);
    }
  });
});

describe('service catalogue', () => {
  /** Everything up to the merge, as in the browser, with the practice run. */
  async function deliver(id: string) {
    const send = (command: Parameters<Engine['execute']>[2]) => engine.execute({ id: 'owner', role: 'owner' }, id, command, { idempotency_key: randomUUID(), expected_revision: revision(id) });
    send({ type: 'start' });
    for (let i = 0; i < 30 && engine.getIteration(id).state !== 'COMPLETED'; i++) {
      await engine.runUntilIdle();
      const doc = engine.getIteration(id);
      if (doc.gate) send({ type: 'decide_gate', gate_id: doc.gate.id, decision: { action: 'APPROVE' } });
      else if (doc.waiting_for === 'questions') for (const q of doc.questions?.items ?? []) send({ type: 'answer', question_id: q.id, answer: q.recommended });
      else if (doc.waiting_for === 'architecture_selection') send({ type: 'select_architecture', selection: { backend: { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] }, frontend: { organization: 'feature_based_spa' } } });
    }
  }
  it('lists services, gives the contract as a file, and takes a decision and corrections', async () => {
    const id = await newIteration();
    await deliver(id);
    expect((await get('/api/v1/services')).json()).toMatchObject([{ id: 'bookmarks', workspace_name: 'Payments', simulated: true }]);
    expect((await get('/api/v1/services/bookmarks')).json()).toMatchObject({ contract: { openapi: '3.1.0' }, versions: [{ version: 1 }] });
    const file = await get('/api/v1/services/bookmarks/openapi?version=1');
    expect(file.headers['content-disposition']).toBe('attachment; filename="bookmarks-openapi.json"');
    expect(file.json()).toMatchObject({ openapi: '3.1.0' });
    expect((await get('/api/v1/services/bookmarks/openapi?version=9')).statusCode).toBe(404);
    expect((await get('/api/v1/services/bookmarks/openapi?version=1x')).statusCode).toBe(422);
    expect((await get('/api/v1/services/nope')).statusCode).toBe(404);

    const put = (payload: object, headers: Record<string, string> = {}) => app.inject({ method: 'PUT', url: '/api/v1/services/bookmarks', payload, headers: { host, origin, cookie, 'x-csrf-token': csrf, 'idempotency-key': randomUUID(), ...headers } });
    const current = engine.service('bookmarks').revision;
    expect((await put({ expected_revision: current, description: 'Keeps bookmarks.' })).json()).toMatchObject({ description: 'Keeps bookmarks.' });
    expect((await put({ expected_revision: current, description: 'Late.' })).statusCode).toBe(409);
    expect((await put({ expected_revision: current }, { 'x-csrf-token': 'no' })).statusCode).toBe(403);
    const viewer = await signIn('viewer');
    expect((await put({ expected_revision: current + 1, description: 'x' }, { cookie: viewer.cookie, 'x-csrf-token': viewer.csrf })).statusCode).toBe(403);

    const next = (await post('/api/v1/iterations', { workspace_id: engine.getIteration(id).workspace_id, title: 'Share bookmarks', flow: 'feature', requirements: 'Share bookmarks.' })).json<{ iteration_id: string }>().iteration_id;
    await post(`/api/v1/iterations/${next}/start`, { expected_revision: revision(next) });
    await engine.runUntilIdle();
    const decide = (body: object) => post(`/api/v1/iterations/${next}/gates/G1/decision`, { expected_revision: revision(next), action: 'APPROVE', service: body });
    expect((await decide({ action: 'none' })).statusCode).toBe(422);
    expect((await decide({ action: 'enhance', service_id: 'bookmarks' })).statusCode).toBe(202);
    expect(engine.getIteration(next).service?.decision).toMatchObject({ action: 'enhance', followed_advice: true });
  });
});
