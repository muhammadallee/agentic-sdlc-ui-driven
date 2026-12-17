/** The HTTP surface for releases. The rules are tested in the engine; this checks routing, identity and request shape. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EngineError, openEngine, type Actor, type Engine, type ReleaseDoc, type ReleaseService } from '@agentic-sdlc/engine';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAuth } from '../src/auth.ts';
import { buildServer } from '../src/server.ts';

const host = '127.0.0.1:4317';
let dataDir: string;
let engine: Engine;
let app: ReturnType<typeof buildServer>;
let token: string;
let calls: unknown[][];

const doc = { id: 'R-0001', state: 'AUTHORIZED', revision: 1 } as ReleaseDoc;
const releases: ReleaseService = {
  preview: (workspaceId, accept) => {
    calls.push(['preview', workspaceId, accept]);
    return Promise.resolve({ version: '1.0.0.0', hash: 'h', iterations: [], components: [], unapproved: [], required_jobs: null, problems: [] });
  },
  authorize: (actor: Actor, workspaceId, input) => {
    calls.push(['authorize', actor, workspaceId, input]);
    return Promise.resolve(doc);
  },
  command: (actor, id, command) => {
    calls.push(['command', actor, id, command]);
    if (id === 'R-0009') throw new EngineError('conflict', 'this release has changed since you loaded it');
    return doc;
  },
  get: (id) => {
    if (id !== 'R-0001') throw new EngineError('not_found', `release ${id} does not exist`);
    return doc;
  },
  list: () => [doc],
  tick: () => Promise.resolve(false),
};

const get = (url: string, headers: Record<string, string> = { authorization: `Bearer ${token}` }) =>
  app.inject({ method: 'GET', url, headers: { host, ...headers } });
const post = (url: string, payload: object, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url, payload, headers: { host, authorization: `Bearer ${token}`, 'idempotency-key': randomUUID(), ...headers } });

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-api-releases-'));
  engine = openEngine({ dataDir });
  const auth = createAuth();
  token = auth.issueBearerToken({ id: 'sam', role: 'approver' });
  calls = [];
  app = buildServer({ engine: { ...engine, releases }, auth, port: () => 4317 });
});
afterEach(async () => {
  await app.close();
  engine.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('release routes', () => {
  it.each(['/api/v1/releases', '/api/v1/releases/R-0001'])('GET %s needs a session', async (url) => {
    expect((await get(url, {})).statusCode).toBe(401);
  });
  it('lists releases and reads one', async () => {
    expect((await get('/api/v1/releases')).json()).toEqual([doc]);
    expect((await get('/api/v1/releases/R-0001')).json()).toEqual(doc);
    expect((await get('/api/v1/releases/R-0002')).statusCode).toBe(404);
  });
  it('previews, with the out-of-band commits the approver is considering', async () => {
    expect((await post('/api/v1/workspaces/ws-1/releases/preview', {})).json()).toMatchObject({ version: '1.0.0.0' });
    await post('/api/v1/workspaces/ws-1/releases/preview', { accept_commits: ['abc'] });
    expect(calls).toEqual([['preview', 'ws-1', []], ['preview', 'ws-1', ['abc']]]);
  });
  it('a malformed list of commits is refused', async () => {
    expect((await post('/api/v1/workspaces/ws-1/releases/preview', { accept_commits: 'abc' })).statusCode).toBe(422);
    expect(calls).toEqual([]);
  });
  it('authorizes as the signed-in person, never as whoever the body says', async () => {
    const res = await post('/api/v1/workspaces/ws-1/releases', { version: '1.0.0.0', confirm: 'h', accept_commits: [] });
    expect(res.statusCode).toBe(201);
    expect(calls).toEqual([['authorize', { id: 'sam', role: 'approver' }, 'ws-1', { version: '1.0.0.0', confirm: 'h', accept_commits: [] }]]);
  });
  it('authorizing needs an idempotency key', async () => {
    expect((await post('/api/v1/workspaces/ws-1/releases', {}, { 'idempotency-key': 'no' })).statusCode).toBe(422);
    expect(calls).toEqual([]);
  });
  it.each(['resume', 'unblock', 'cancel'])('%s is passed on with its expected revision', async (type) => {
    expect((await post(`/api/v1/releases/R-0001/${type}`, { expected_revision: 4 })).statusCode).toBe(202);
    expect(calls).toEqual([['command', { id: 'sam', role: 'approver' }, 'R-0001', { type, expected_revision: 4 }]]);
  });
  it('the body cannot choose a different command than the path', async () => {
    await post('/api/v1/releases/R-0001/resume', { expected_revision: 4, type: 'cancel' });
    expect(calls).toEqual([['command', { id: 'sam', role: 'approver' }, 'R-0001', { type: 'resume', expected_revision: 4 }]]);
  });
  it('a stale revision is a 409', async () => {
    expect((await post('/api/v1/releases/R-0009/cancel', { expected_revision: 1 })).statusCode).toBe(409);
  });
  it('there is no route that creates a tag', async () => {
    expect((await post('/api/v1/releases/R-0001/tag', { expected_revision: 1 })).statusCode).toBe(404);
  });
});
