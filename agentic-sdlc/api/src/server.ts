/** Loopback control API. Handlers authenticate, shape the request and call the engine; rules live in the engine. */
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { EngineError, renderRunRecord, type Actor, type Command, type Engine, type EngineErrorCode, type SharedUse } from '@agentic-sdlc/engine';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import type { ServerResponse } from 'node:http';
import type { Writable } from 'node:stream';
import type { Auth } from './auth.ts';

export interface ServerOptions {
  engine: Engine;
  auth: Auth;
  /** The port the server answers on. A function, because it is unknown until `listen` with port 0. */
  port: () => number;
  /** Directory of the built UI. Omitted in API-only tests. */
  uiDir?: string;
  /** Pinned tool versions, shown on the settings screen. */
  toolchain?: Record<string, string>;
  /** Why no agent could run, asked before paid work starts. Null when one can. */
  agentProblem?: () => Promise<string | null>;
  logStream?: Writable;
}

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor | null;
  }
}

const COOKIE = 'mc_session';
const STATUS: Record<EngineErrorCode, number> = { not_found: 404, invalid: 422, forbidden: 403, policy: 403, conflict: 409, locked: 423 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function fail(reply: FastifyReply, status: number, code: string, message: string): FastifyReply {
  return reply.code(status).send({ error: { code, message } });
}

export function buildServer(options: ServerOptions) {
  const { engine, auth } = options;
  const app = Fastify({
    logger: options.logStream
      ? { stream: options.logStream, redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-csrf-token"]'] }
      : false,
    bodyLimit: 1024 * 1024,
  });
  const streams = new Set<ServerResponse>();

  void app.register(fastifyCookie);
  if (options.uiDir) void app.register(fastifyStatic, { root: options.uiDir });
  app.decorateRequest('actor', null);

  const allowedHosts = () => [`127.0.0.1:${options.port()}`, `localhost:${options.port()}`];

  app.addHook('onRequest', async (req, reply) => {
    const hosts = allowedHosts();
    if (!hosts.includes(req.headers.host ?? '')) return fail(reply, 403, 'bad_host', 'this service only answers on its loopback address');
    const origin = req.headers.origin;
    // Some extensions (Page Assist, for one) rewrite Origin on 127.0.0.1. Sec-Fetch-Site is set by the browser itself
    // and no page can forge it, so it decides when it is there; Host was checked above.
    const site = req.headers['sec-fetch-site'];
    const ours = site === undefined ? hosts.some((h) => origin === `http://${h}`) : site === 'same-origin';
    if (origin !== undefined && !ours) return fail(reply, 403, 'bad_origin', 'cross-origin requests are not allowed');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('content-security-policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'");
  });

  app.addHook('preHandler', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;
    if (req.method === 'POST' && req.routeOptions.url === '/api/v1/session') return;
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) {
      req.actor = auth.bearer(header.slice(7));
      if (!req.actor) return fail(reply, 401, 'unauthenticated', 'invalid token');
      return;
    }
    const session = req.cookies[COOKIE] ? auth.session(req.cookies[COOKIE]) : null;
    if (!session) return fail(reply, 401, 'unauthenticated', 'open Agentic SDLC from its launch link to sign in');
    if (!SAFE_METHODS.has(req.method) && req.headers['x-csrf-token'] !== session.csrfToken) return fail(reply, 403, 'bad_csrf', 'missing or wrong CSRF token');
    req.actor = session.actor;
  });

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof EngineError) return fail(reply, STATUS[error.code], error.code, error.message);
    const status = (error as { statusCode?: number }).statusCode;
    if (status !== undefined && status < 500) return fail(reply, status, 'invalid', (error as Error).message);
    req.log.error(error);
    return fail(reply, 500, 'internal', 'the request failed; see the service log');
  });

  const actorOf = (req: FastifyRequest): Actor => {
    if (!req.actor) throw new Error('route reached without an authenticated actor');
    return req.actor;
  };
  const keyOf = (req: FastifyRequest): string => {
    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || !UUID.test(key)) throw new EngineError('invalid', 'the Idempotency-Key header must be a UUID');
    return key;
  };
  const bodyOf = (req: FastifyRequest): Record<string, unknown> => {
    if (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body)) throw new EngineError('invalid', 'the request body must be a JSON object');
    return req.body as Record<string, unknown>;
  };
  type Params = { id: string; questionId?: string; gateId?: string };
  function command(path: string, build: (rest: Record<string, unknown>, params: Params) => unknown, before?: (id: string) => Promise<void>): void {
    app.post<{ Params: Params }>(`/api/v1/iterations/:id/${path}`, async (req, reply) => {
      await before?.(req.params.id);
      const { expected_revision, ...rest } = bodyOf(req);
      const accepted = engine.execute(actorOf(req), req.params.id, build(rest, req.params) as Command, {
        idempotency_key: keyOf(req),
        expected_revision: expected_revision as number,
      });
      return reply.code(202).send(accepted);
    });
  }

  app.post('/api/v1/session', (req, reply) => {
    const token = bodyOf(req).token;
    const result = typeof token === 'string' ? auth.exchange(token) : null;
    if (!result) return fail(reply, 401, 'unauthenticated', 'this launch link has already been used or is not valid');
    reply.setCookie(COOKIE, result.sessionId, { httpOnly: true, sameSite: 'strict', path: '/' });
    return { actor: result.session.actor, csrf_token: result.session.csrfToken };
  });
  app.get('/api/v1/session', (req) => {
    const session = auth.session(req.cookies[COOKIE] ?? '');
    return { actor: actorOf(req), csrf_token: session?.csrfToken ?? null };
  });

  app.get('/api/v1/policy', () => engine.policy);
  app.get('/api/v1/capabilities', () => ({ live: engine.live }));
  app.get('/api/v1/settings', () => ({ ...engine.settings(), live: engine.live, toolchain: options.toolchain ?? {} }));

  // What every workspace shares. Tokens and passwords are never part of it.
  app.get('/api/v1/connections', () => engine.connections());
  app.put('/api/v1/connections', (req) => {
    keyOf(req);
    return engine.setConnections(actorOf(req), bodyOf(req));
  });
  app.post('/api/v1/connections/gitlab/check', (req) => {
    keyOf(req);
    const shared = engine.connections().gitlab;
    if (!shared) throw new EngineError('policy', 'Save the GitLab address and the parent group first.');
    return engine.gitlab.check(actorOf(req), shared);
  });

  app.get<{ Querystring: { base_url?: string } }>('/api/v1/connections/gitlab/groups', (req) => {
    const address = req.query.base_url ?? engine.connections().gitlab?.base_url;
    if (!address) throw new EngineError('policy', 'Enter the GitLab address first.');
    return engine.gitlab.groups(actorOf(req), address);
  });

  app.get('/api/v1/workspaces', () =>
    engine.listWorkspaces().map(({ id, name, created_at }) => ({ id, name, created_at })));
  app.post('/api/v1/workspaces', (req, reply) => {
    const { id, name, created_at } = engine.createWorkspace(actorOf(req), bodyOf(req), { idempotency_key: keyOf(req) });
    return reply.code(201).send({ id, name, created_at });
  });
  app.post('/api/v1/workspaces/preview', (req) => {
    const name = bodyOf(req).name;
    const slug = typeof name === 'string' ? name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') : '';
    if (!slug) throw new EngineError('invalid', 'name must contain letters or numbers');
    return { simulated: true, projects: ['agentic-sdlc', `${slug}-web`, `${slug}-api`] };
  });
  app.get<{ Params: { id: string } }>('/api/v1/workspaces/:id/database/readiness', (req) => engine.readiness(req.params.id));
  app.put<{ Params: { id: string } }>('/api/v1/workspaces/:id/database/profile', (req) => {
    keyOf(req);
    return engine.linkOracleProfile(actorOf(req), req.params.id, bodyOf(req));
  });
  // The usual way: only what is the workspace's own. The database itself is shared.
  app.put<{ Params: { id: string } }>('/api/v1/workspaces/:id/database', (req) => {
    keyOf(req);
    return engine.linkWorkspaceDatabase(actorOf(req), req.params.id, bodyOf(req));
  });
  app.post<{ Params: { id: string } }>('/api/v1/workspaces/:id/database/check', (req) => {
    keyOf(req);
    return engine.runOracleCheck(actorOf(req), req.params.id);
  });

  // The service catalogue, over all workspaces, with the API contract of each service.
  app.get('/api/v1/services', () => engine.services());
  app.get<{ Params: { id: string } }>('/api/v1/services/:id', (req) => engine.service(req.params.id));
  app.put<{ Params: { id: string } }>('/api/v1/services/:id', { bodyLimit: 4 * 1024 * 1024 }, (req) => {
    keyOf(req);
    return engine.editService(actorOf(req), req.params.id, bodyOf(req));
  });
  app.get<{ Params: { id: string }; Querystring: { version?: string } }>('/api/v1/services/:id/openapi', (req, reply) => {
    const { version } = req.query;
    if (version !== undefined && !/^[1-9]\d{0,8}$/.test(version)) throw new EngineError('invalid', 'version must be a whole number');
    const contract = engine.serviceContract(req.params.id, version === undefined ? undefined : Number(version));
    // The id is a slug the engine made, so it is safe in a file name.
    return reply.header('content-type', 'application/json; charset=utf-8').header('content-disposition', `attachment; filename="${engine.service(req.params.id).id}-openapi.json"`).send(JSON.stringify(contract, null, 2));
  });

  app.get('/api/v1/iterations', () => engine.listIterations());
  app.get<{ Params: { id: string } }>('/api/v1/iterations/:id', (req) => engine.getIteration(req.params.id));
  app.get<{ Params: { id: string } }>('/api/v1/iterations/:id/architecture/recommendations', (req) => {
    const architecture = engine.getIteration(req.params.id).architecture;
    if (!architecture) throw new EngineError('not_found', 'no architecture recommendation has been produced yet');
    return architecture.recommendation;
  });
  app.post('/api/v1/iterations', (req, reply) =>
    reply.code(202).send(engine.createIteration(actorOf(req), bodyOf(req), { idempotency_key: keyOf(req) })));

  command('start', (rest) => ({ ...rest, type: 'start' }), async (id) => {
    const { mode, state } = engine.getIteration(id);
    const problem = mode === 'live' && state === 'READY' ? await options.agentProblem?.() : null;
    if (problem) throw new EngineError('policy', problem);
  });
  for (const type of ['pause', 'resume', 'cancel', 'unblock', 'reapprove']) command(type, (rest) => ({ ...rest, type }));

  app.get<{ Params: { id: string } }>('/api/v1/iterations/:id/artifacts', (req) => engine.artifacts(req.params.id));
  app.get<{ Params: { id: string; phase: string; generation: string } }>('/api/v1/iterations/:id/artifacts/:phase/:generation', (req) => ({
    content: engine.readArtifact(req.params.id, req.params.phase, Number(req.params.generation)),
  }));

  app.get<{ Params: { id: string } }>('/api/v1/iterations/:id/spec-kit-files', (req) => engine.specKitFiles(req.params.id));
  app.get<{ Params: { id: string; file: string } }>('/api/v1/iterations/:id/spec-kit-files/:file', (req) => ({ content: engine.readSpecKitFile(req.params.id, req.params.file) }));

  app.get<{ Params: { id: string } }>('/api/v1/workspaces/:id/repositories', (req) => engine.gitlab.describe(req.params.id));
  // Existing source: a folder on this computer with a clone from GitLab.
  app.get<{ Params: { id: string } }>('/api/v1/workspaces/:id/sources', (req) => engine.sources(req.params.id));
  app.put<{ Params: { id: string } }>('/api/v1/workspaces/:id/sources', (req) => {
    keyOf(req);
    return engine.linkSource(actorOf(req), req.params.id, bodyOf(req));
  });
  app.get<{ Params: { id: string } }>('/api/v1/workspaces/:id/checks', (req) => engine.checks(req.params.id));
  app.put<{ Params: { id: string; role: string } }>('/api/v1/workspaces/:id/checks/:role', (req) => {
    keyOf(req);
    return engine.setChecks(actorOf(req), req.params.id, req.params.role, bodyOf(req));
  });
  app.post<{ Params: { id: string } }>('/api/v1/workspaces/:id/gitlab/preview', (req) => engine.gitlab.preview(actorOf(req), req.params.id, bodyOf(req)));
  // Safe to repeat: the confirmation hash pins what will happen, and every step looks before it creates.
  app.post<{ Params: { id: string } }>('/api/v1/workspaces/:id/gitlab/apply', (req) => {
    keyOf(req);
    return engine.gitlab.apply(actorOf(req), req.params.id, bodyOf(req));
  });
  app.get('/api/v1/releases', () => engine.releases.list());
  app.get<{ Params: { id: string } }>('/api/v1/releases/:id', (req) => engine.releases.get(req.params.id));
  app.post<{ Params: { id: string } }>('/api/v1/workspaces/:id/releases/preview', (req) => {
    const accept = bodyOf(req).accept_commits ?? [];
    if (!Array.isArray(accept) || !accept.every((sha): sha is string => typeof sha === 'string')) throw new EngineError('invalid', 'accept_commits must be a list of commit ids');
    return engine.releases.preview(req.params.id, accept);
  });
  app.post<{ Params: { id: string } }>('/api/v1/workspaces/:id/releases', async (req, reply) => {
    keyOf(req);
    return reply.code(201).send(await engine.releases.authorize(actorOf(req), req.params.id, bodyOf(req)));
  });
  // There is no route that tags: tagging follows from an authorization and green pipelines.
  for (const type of ['resume', 'unblock', 'cancel']) {
    app.post<{ Params: { id: string } }>(`/api/v1/releases/:id/${type}`, (req, reply) => {
      keyOf(req);
      return reply.code(202).send(engine.releases.command(actorOf(req), req.params.id, { ...bodyOf(req), type }));
    });
  }

  app.get('/api/v1/preferences', () => engine.preferences());
  app.put('/api/v1/preferences', (req) => {
    keyOf(req);
    return engine.setPreferences(actorOf(req), bodyOf(req));
  });
  app.get<{ Params: { id: string } }>('/api/v1/iterations/:id/gate-views', (req) => engine.gateViews(req.params.id));
  app.post<{ Params: { id: string } }>('/api/v1/iterations/:id/gate-views', (req) => {
    keyOf(req);
    const { path } = bodyOf(req);
    if (typeof path !== 'string' || path === '') throw new EngineError('invalid', 'path must name a document of the open gate');
    engine.recordGateView(actorOf(req), req.params.id, path);
    return engine.gateViews(req.params.id);
  });
  app.get<{ Params: { id: string } }>('/api/v1/iterations/:id/record', (req) => {
    const record = engine.runRecord(req.params.id);
    return { record, markdown: renderRunRecord(record) };
  });
  app.get<{ Params: { id: string } }>('/api/v1/iterations/:id/work', (req) => engine.work(req.params.id));
  app.get<{ Params: { id: string } }>('/api/v1/iterations/:id/package', async (req, reply) => {
    const { name, bytes } = await engine.exportPackage(actorOf(req), req.params.id);
    return reply.header('content-type', 'application/zip').header('content-disposition', `attachment; filename="${name}"`).send(Buffer.from(bytes));
  });
  app.get<{ Params: { id: string } }>('/api/v1/iterations/:id/changes', (req) => engine.changes(req.params.id));
  app.get<{ Params: { id: string } }>('/api/v1/iterations/:id/manual-fix', (req) => engine.manualFixStatus(req.params.id));
  app.post<{ Params: { id: string } }>('/api/v1/iterations/:id/manual-fix/publish', (req) => {
    keyOf(req);
    return engine.publishManualFix(actorOf(req), req.params.id);
  });
  app.post<{ Params: { id: string } }>('/api/v1/iterations/:id/manual-fix/import', (req) => {
    keyOf(req);
    return engine.importManualFix(actorOf(req), req.params.id);
  });
  app.get<{ Params: { id: string } }>('/api/v1/iterations/:id/results', (req) => engine.results(req.params.id));
  app.get<{ Params: { id: string } }>('/api/v1/iterations/:id/preview', (req) => ({ page: engine.preview(req.params.id) }));
  // A link and not a command, so that the browser opens it in a tab of its own. It only starts showing files.
  app.get<{ Params: { id: string } }>('/api/v1/iterations/:id/preview/open', async (req, reply) => {
    const address = await engine.openPreview(req.params.id);
    return reply.header('referrer-policy', 'no-referrer').header('cache-control', 'no-store').redirect(address);
  });
  command('results', (rest) => ({ ...rest, type: 'set_result' }));
  command('budget', (rest) => ({ ...rest, type: 'raise_budget' }));
  app.post<{ Params: { id: string } }>('/api/v1/iterations/:id/handoff', (req) => {
    keyOf(req);
    return engine.exportHandoff(actorOf(req), req.params.id);
  });
  // The same zip that the package download gives. It holds the code too, so it may be large.
  app.addContentTypeParser('application/zip', { parseAs: 'buffer', bodyLimit: 512 * 1024 * 1024 }, (_req, body, done) => done(null, body));
  app.post('/api/v1/packages', { bodyLimit: 512 * 1024 * 1024 }, async (req, reply) => {
    keyOf(req);
    if (!Buffer.isBuffer(req.body)) throw new EngineError('invalid', 'send the package as application/zip');
    return reply.code(201).send(await engine.importPackage(actorOf(req), req.body));
  });
  // A handoff file carries an iteration's documents, so it is allowed to be much larger than a command.
  app.post('/api/v1/handoffs', { bodyLimit: 50 * 1024 * 1024 }, async (req, reply) => {
    keyOf(req);
    return reply.code(201).send(await engine.importHandoff(actorOf(req), bodyOf(req)));
  });

  command('clarifications/:questionId/answer', (rest, p) => ({ ...rest, type: 'answer', question_id: p.questionId }));
  command('clarifications/:questionId/defer', (rest, p) => ({ ...rest, type: 'defer', question_id: p.questionId }));
  command('manual-fix/capture', () => ({ type: 'capture_fix' }));
  command('manual-fix/authorize', () => ({ type: 'authorize_new_run' }));
  command('architecture/selection', (selection) => ({ type: 'select_architecture', selection }));
  // Looked up each time it is asked for, because a person changes these things outside this tool too.
  app.get<{ Params: { id: string } }>('/api/v1/iterations/:id/setup', (req) => engine.buildSetup(req.params.id));
  // The tables of an existing schema: what was read last, reading them again, and approving what was read.
  app.get<{ Params: { id: string } }>('/api/v1/iterations/:id/tables', (req) => ({ tables: engine.existingTables(req.params.id) }));
  app.post<{ Params: { id: string } }>('/api/v1/iterations/:id/tables/read', async (req) => {
    keyOf(req);
    return { tables: await engine.readTables(actorOf(req), req.params.id, bodyOf(req) as { shared: SharedUse }) };
  });
  command('tables/approval', (rest) => ({ ...rest, type: 'approve_tables' }));
  command('start-build', () => ({ type: 'start_build' }));
  command('service/decision', (decision) => ({ type: 'decide_service', decision }));
  command('gates/:gateId/decision', (decision, p) => ({ type: 'decide_gate', gate_id: p.gateId, decision }));

  app.get<{ Querystring: { after?: string } }>('/api/v1/events', (req, reply) => {
    const header = req.headers['last-event-id'];
    const raw = Number(typeof header === 'string' ? header : (req.query.after ?? 0));
    let cursor = Number.isSafeInteger(raw) && raw > 0 ? raw : 0;
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(': connected\n\n');
    // Always read from the journal, so replay and live delivery are the same code path.
    let paused = false;
    const pump = () => {
      if (paused || res.destroyed) return;
      const page = engine.events(cursor, 1000);
      for (const event of page) {
        cursor = event.id;
        if (!res.write(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`)) {
          paused = true;
          res.once('drain', () => {
            paused = false;
            pump();
          });
          return;
        }
      }
      // Yield between pages even if there are no further live notifications.
      if (page.length === 1000) setImmediate(pump);
    };
    const off = engine.onEvent(pump);
    const heartbeat = setInterval(() => !paused && res.write(': keep-alive\n\n'), 15_000);
    streams.add(res);
    res.on('close', () => {
      off();
      clearInterval(heartbeat);
      streams.delete(res);
    });
    pump();
  });
  app.addHook('preClose', async () => {
    for (const res of streams) res.destroy();
  });

  return app;
}
