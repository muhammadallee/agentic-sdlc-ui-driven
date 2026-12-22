/** Agent work, spending limit and handoff over HTTP. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openEngine, type Engine, type EngineOptions, type PhaseRunner } from '@agentic-sdlc/engine';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAuth } from '../src/auth.ts';
import { buildServer } from '../src/server.ts';

const host = '127.0.0.1:4317';
let dataDir: string;
let engine: Engine;
let app: ReturnType<typeof buildServer>;
let tokens: Record<'owner' | 'operator' | 'viewer', string>;
let imported: unknown[];

const runner: PhaseRunner = {
  async run(ctx) {
    await ctx.agents?.track('writer', (onCost) => {
      onCost(0.5);
      return Promise.resolve();
    });
    return { content: `# ${ctx.phase}\n` };
  },
};
const portable = {
  claim: () => Promise.resolve(),
  pack: (doc: { id: string }) => Promise.resolve({ schema_version: 1, iteration: { id: doc.id } }),
  read: (value: unknown) => {
    imported.push(value);
    const bundle = value as { iteration: { id: string } };
    return { ...bundle, workspace: { id: randomUUID(), name: 'Arrived' }, jobs: [], agent_runs: [], iteration: { ...engine.getIteration('I-0001'), id: bundle.iteration.id } };
  },
  unpack: () => Promise.resolve(),
} as unknown as NonNullable<EngineOptions['portable']>;

const get = (url: string, who: keyof typeof tokens = 'owner') => app.inject({ method: 'GET', url, headers: { host, authorization: `Bearer ${tokens[who]}` } });
const post = (url: string, payload: object, who: keyof typeof tokens = 'owner') => app.inject({ method: 'POST', url, payload, headers: { host, authorization: `Bearer ${tokens[who]}`, 'idempotency-key': randomUUID() } });
const revision = () => engine.getIteration('I-0001').revision;

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-api-work-'));
  imported = [];
  engine = openEngine({ dataDir, liveRunner: runner, portable, iterationBudgetUsd: 3 });
  const auth = createAuth();
  app = buildServer({ engine, auth, port: () => 4317 });
  tokens = { owner: auth.issueBearerToken({ id: 'o', role: 'owner' }), operator: auth.issueBearerToken({ id: 'p', role: 'operator' }), viewer: auth.issueBearerToken({ id: 'v', role: 'viewer' }) };
  const ws = (await post('/api/v1/workspaces', { name: 'Links' })).json<{ id: string }>();
  await post('/api/v1/iterations', { workspace_id: ws.id, title: 'Saved links', flow: 'feature', requirements: 'x', mode: 'live' });
  await post('/api/v1/iterations/I-0001/start', { expected_revision: revision() });
  await engine.step();
});
afterEach(async () => {
  await app.close();
  engine.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('agent work', () => {
  it('shows the spending, each agent run and each attempt at a phase', async () => {
    const res = await get('/api/v1/iterations/I-0001/work', 'viewer');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      budget: { limit_usd: 3, spent_usd: 0.5 },
      runs: [{ phase: 'requirements', label: 'writer', status: 'succeeded', cost_usd: 0.5 }],
      attempts: [{ phase: 'requirements', status: 'succeeded', error: null }],
    });
  });
  it('the owner raises the spending limit', async () => {
    expect((await post('/api/v1/iterations/I-0001/budget', { amount_usd: 4, expected_revision: revision() })).statusCode).toBe(202);
    expect((await get('/api/v1/iterations/I-0001/work')).json()).toMatchObject({ budget: { limit_usd: 7 } });
  });
  it('an operator does not', async () => {
    expect((await post('/api/v1/iterations/I-0001/budget', { amount_usd: 4, expected_revision: revision() }, 'operator')).statusCode).toBe(403);
  });
  it('the body cannot smuggle in another command', async () => {
    await post('/api/v1/iterations/I-0001/budget', { type: 'cancel', amount_usd: 4, expected_revision: revision() });
    expect(engine.getIteration('I-0001').state).not.toBe('CANCELED');
  });
});

describe('settings', () => {
  it('reports the spending limit and the guidelines in force, with their hashes', async () => {
    const res = await get('/api/v1/settings', 'viewer');
    expect(res.statusCode).toBe(200);
    const body = res.json<{ iteration_budget_usd: number; live: boolean; guidelines: { path: string; sha256: string }[] }>();
    expect(body).toMatchObject({ iteration_budget_usd: 3, live: true, toolchain: {} });
    expect(body.guidelines.map((g) => g.path)).toEqual(expect.arrayContaining(['brownfield/brownfield.md']));
    expect(body.guidelines.every((g) => /^[0-9a-f]{64}$/.test(g.sha256))).toBe(true);
    expect(JSON.stringify(body.guidelines)).not.toContain('content');
  });
  it('needs a session', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/settings', headers: { host } })).statusCode).toBe(401);
  });
});

describe('handoff', () => {
  const pause = () => post('/api/v1/iterations/I-0001/pause', { expected_revision: revision() });
  it('a paused iteration exports', async () => {
    await pause();
    const res = await post('/api/v1/iterations/I-0001/handoff', {});
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ iteration: { id: 'I-0001' } });
    expect((await get('/api/v1/iterations/I-0001')).json<{ handed_off_at: string }>().handed_off_at).toBeTruthy();
  });
  it('one that is not paused does not', async () => {
    expect((await post('/api/v1/iterations/I-0001/handoff', {})).statusCode).toBe(409);
  });
  it('a viewer cannot export', async () => {
    await pause();
    expect((await post('/api/v1/iterations/I-0001/handoff', {}, 'viewer')).statusCode).toBe(403);
  });
  it('the owner imports', async () => {
    const res = await post('/api/v1/handoffs', { iteration: { id: 'I-0007' } });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ iteration_id: 'I-0007' });
  });
  it('an operator cannot import, and the file is not even read', async () => {
    expect((await post('/api/v1/handoffs', { iteration: { id: 'I-0007' } }, 'operator')).statusCode).toBe(403);
    expect(imported).toEqual([]);
  });
  it('a handoff file larger than the ordinary request limit is accepted', async () => {
    expect((await post('/api/v1/handoffs', { iteration: { id: 'I-0008' }, padding: 'x'.repeat(3 * 1024 * 1024) })).statusCode).toBe(201);
  });
  it('a package goes in as a zip, for the owner only, and one that cannot be read says so', async () => {
    const send = (who: keyof typeof tokens, type = 'application/zip') => app.inject({ method: 'POST', url: '/api/v1/packages', payload: Buffer.from('not a zip'), headers: { host, authorization: `Bearer ${tokens[who]}`, 'idempotency-key': randomUUID(), 'content-type': type } });
    expect((await send('operator')).statusCode).toBe(403);
    const refused = await send('owner');
    expect(refused.statusCode).toBe(422);
    expect(refused.json<{ error: { message: string } }>().error.message).toContain('cannot be read');
    expect((await app.inject({ method: 'POST', url: '/api/v1/packages', headers: { host, 'content-type': 'application/zip' }, payload: 'x' })).statusCode).toBe(401);
  });
  it('needs authentication', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/v1/handoffs', headers: { host }, payload: {} })).statusCode).toBe(401);
  });
});
