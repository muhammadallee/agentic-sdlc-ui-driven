/** The service catalogue: what gets into it, what the architect is told, and who decides where work belongs. */
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { onlyFor, simulatedRecommendation } from '../src/architecture/catalogue.ts';
import { draftProblems, parseDrafts, renderDrafts, type ServiceDraft } from '../src/catalogue/drafts.ts';
import { endpointsOf, parseContract, securityOf } from '../src/catalogue/openapi.ts';
import { repositoryKey } from '../src/catalogue/store.ts';
import { openEngine, type Actor, type Command, type Engine, type IterationDoc, type PhaseContext, type PhaseOutput } from '../src/index.ts';
import { readDelivered } from '../src/live/delivered.ts';
import { git, iterationBranch, repositoryPath } from '../src/live/repositories.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
let dir: string;
let engine: Engine;
let script: (ctx: PhaseContext) => PhaseOutput;
let seen: PhaseContext[];
const open = () => openEngine({ dataDir: join(dir, 'data'), liveRunner: { run: (ctx) => { seen.push(ctx); return Promise.resolve(script(ctx)); } } });
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'agentic-services-')); seen = []; engine = open(); });
afterEach(() => { engine.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

const workspace = (name: string) => engine.createWorkspace(owner, { name }, { idempotency_key: randomUUID() }).id;
const create = (ws: string, title: string, requirements: string, more: Record<string, unknown> = {}) =>
  engine.createIteration(owner, { workspace_id: ws, title, flow: 'feature', requirements, ...more }, { idempotency_key: randomUUID() }).iteration_id;
const send = (id: string, command: Command, actor = owner) => engine.execute(actor, id, command, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });
async function until(id: string, done: (doc: IterationDoc) => boolean): Promise<IterationDoc> {
  if (engine.getIteration(id).state === 'READY') send(id, { type: 'start' });
  for (let i = 0; i < 40; i++) {
    await engine.runUntilIdle();
    const doc = engine.getIteration(id);
    if (done(doc) || doc.state === 'COMPLETED' || doc.state === 'BLOCKED') return doc;
    const rec = doc.architecture?.recommendation;
    if (doc.waiting_for === 'service_questions') for (const q of doc.service?.questions ?? []) send(id, { type: 'answer', question_id: q.id, answer: q.recommended });
    else if (doc.waiting_for === 'service_decision') send(id, { type: 'decide_service', decision: { action: doc.service?.recommendation.action, ...(doc.service?.recommendation.service_id ? { service_id: doc.service.recommendation.service_id } : {}) } });
    else if (doc.waiting_for === 'questions') for (const q of doc.questions?.items ?? []) send(id, { type: 'answer', question_id: q.id, answer: q.recommended });
    else if (doc.waiting_for === 'architecture_selection') send(id, { type: 'select_architecture', selection: {
      ...(rec?.backend ? { backend: { organization: rec.backend.recommended, topology: rec.topology?.recommended, optional_patterns: [] } } : {}),
      ...(rec?.frontend ? { frontend: { organization: rec.frontend.recommended } } : {}),
    } });
    else if (doc.gate) send(id, { type: 'decide_gate', gate_id: doc.gate.id, decision: { action: 'APPROVE' } });
    else throw new Error(`nothing to do at ${doc.state} ${doc.waiting_for ?? ''}`);
  }
  throw new Error('the iteration did not get there');
}
const finish = (id: string) => until(id, () => false);
/** The review of the requirements, where it is also decided which service the work belongs in. */
const asked = (id: string) => until(id, (d) => d.gate?.id === 'G1');
const approveG1 = (id: string, service?: unknown, actor = owner) => send(id, { type: 'decide_gate', gate_id: 'G1', decision: { action: 'APPROVE', ...(service ? { service } : {}) } } as Command, actor);
const extendOrders = { action: 'enhance' as const, service_id: 'orders' as string | null, new_name: null, rationale: 'It owns orders.', considered: [], existing_endpoints: [], new_endpoints: [], coverage: [], follow_ups: [], questions: [] };
const INVOICES = 'Expose a REST API for invoices. Customers can download an invoice as a PDF.';

const contract = (paths: Record<string, unknown> = { '/orders': { get: { summary: 'All orders', responses: { 200: { description: 'ok' } } } } }) => ({ openapi: '3.1.0', info: { title: 'Orders', version: '1' }, paths });
const draft = (over: Partial<ServiceDraft> = {}): ServiceDraft => ({ service_id: null, name: 'Orders', description: 'Keeps orders.', capabilities: ['Find an order'], directory: '', contract_path: 'openapi.json', security: 'A bearer token.', openapi: contract(), ...over });

async function clone(name: string, files: Record<string, string>): Promise<string> {
  const origin = join(dir, 'origin', name);
  const at = { gitDir: join(origin, '.git'), workTree: origin };
  mkdirSync(join(origin, 'docs'), { recursive: true });
  for (const [path, content] of Object.entries(files)) writeFileSync(join(origin, path), content);
  await git(['init', '--quiet', '-b', 'main', origin]);
  await git(['add', '.'], at);
  await git(['commit', '--quiet', '-m', 'seed'], at);
  const copy = join(dir, 'clones', name);
  mkdirSync(join(dir, 'clones'), { recursive: true });
  await git(['clone', '--quiet', origin, copy]);
  return copy;
}

describe('contracts', () => {
  it('reads YAML and JSON, and says what is in them', () => {
    const read = parseContract('openapi: 3.0.3\ninfo: { title: Orders, version: 1.0 }\npaths:\n  /orders:\n    get: { summary: All orders }\n    parameters: []\ncomponents:\n  securitySchemes:\n    key: { type: apiKey, in: header, name: X-Key }\n    login: { type: oauth2, flows: { authorizationCode: {} } }\n');
    if (!read.ok) throw new Error(read.message);
    expect(endpointsOf(read.document)).toEqual([{ method: 'GET', path: '/orders', summary: 'All orders' }]);
    expect(securityOf(read.document)).toEqual(['key: API key in the header X-Key', 'login: OAuth 2 (authorizationCode)']);
  });
  it.each([['swagger: "2.0"', /OpenAPI 3/], ['{', /neither valid/], ['', /neither valid|OpenAPI 3/], ['a: &a [*a]', /neither valid|OpenAPI 3/]])('refuses %j', (source, message) => {
    const read = parseContract(source);
    expect(read.ok ? 'accepted' : read.message).toMatch(message);
  });
  it('keeps no credentials', () => {
    const read = parseContract(JSON.stringify({ ...contract(), servers: [{ url: 'https://bob:hunter2@api.example.com/v1' }], 'x-note': `glpat-${'a'.repeat(24)}` }));
    expect(JSON.stringify(read)).not.toMatch(/hunter2|glpat/);
    expect(JSON.stringify(read)).toContain('https://api.example.com/v1');
  });
  it('a design carries them in one block that reads back the same', () => {
    expect(parseDrafts(`# Design\n\n${renderDrafts([draft()])}\n`)).toEqual([draft()]);
    expect(parseDrafts('# Design without one')).toEqual([]);
  });
  it('a design has to describe the service it extends, and no other one', () => {
    expect(draftProblems([draft()], 'orders')).toEqual([expect.stringContaining('do not include orders')]);
    expect(draftProblems([draft({ service_id: 'other' })], null)).toEqual([expect.stringContaining('does not extend')]);
    expect(draftProblems([draft(), draft({ name: 'B' })], null)).toEqual([expect.stringContaining('contract_path')]);
    expect(draftProblems([draft()], null, 'services/orders')).toEqual([expect.stringContaining('services/orders')]);
    expect(draftProblems([draft({ directory: 'services/orders' })], null, 'services/orders')).toEqual([]);
  });
  it.each(['../x.json', '/x.json', 'C:/x.json', 'a/../../x.json', 'x.txt'])('refuses the contract path %s', (path) => {
    expect(() => parseDrafts(renderDrafts([draft({ contract_path: path })]))).toThrow();
  });
  it('knows a repository by any spelling of its address', () => {
    for (const same of ['https://gitlab.com/acme/Shop-API.git', 'git@gitlab.com:acme/shop-api.git', 'ssh://git@gitlab.com:22/acme/shop-api', 'https://gitlab.com/acme/shop-api/']) expect(repositoryKey(same)).toBe('gitlab.com/acme/shop-api');
  });
});

describe('practice runs', () => {
  it('the first service needs no advice, and is in the catalogue once it is merged', async () => {
    const id = create(workspace('Billing'), 'Invoices', INVOICES);
    expect('service_fit' in engine.getIteration(id).phases).toBe(false);
    await until(id, (d) => d.gate?.id === 'G5');
    expect(engine.services()).toEqual([]);
    await finish(id);
    const [service] = engine.services();
    expect(service).toMatchObject({ id: 'invoices', name: 'Invoices', workspace_name: 'Billing', simulated: true, contract_version: 1, security_schemes: ['signedIn: HTTP bearer (JWT)'], history: [{ change: 'created', iteration_id: id }] });
    expect(service?.endpoints.map((e) => `${e.method} ${e.path}`)).toEqual(['GET /items', 'POST /items', 'DELETE /items/{id}']);
    expect(engine.service('invoices').versions).toMatchObject([{ version: 1, source: 'design', iteration_id: id }]);
  });

  it('a request on the same subject is sent to the service that has it, in its own workspace', async () => {
    const billing = workspace('Billing');
    await finish(create(billing, 'Invoices', INVOICES));
    const id = create(workspace('Portal'), 'Invoice reminders', 'An API that reminds customers of an unpaid invoice and attaches the PDF.');
    const doc = await asked(id);
    expect(doc.service?.recommendation).toMatchObject({ action: 'enhance', service_id: 'invoices' });
    expect(doc.service).toMatchObject({ decision: null, recommendation: { coverage: [{ fit: 'adds' }] } });
    expect(engine.readArtifact(id, 'service_fit', 1)).toContain('existing service `invoices`');
    // Approving the requirements follows the advice that is shown with them.
    approveG1(id);
    expect(engine.getIteration(id)).toMatchObject({ workspace_id: billing, service: { decision: { followed_advice: true, actor_id: 'ali', service: { name: 'Invoices' } } } });
    // Where it goes is settled, so the architecture stage does not ask again.
    const choosing = await until(id, (d) => d.waiting_for === 'architecture_selection');
    expect(choosing.architecture?.recommendation.topology?.options.map((o) => o.id)).toEqual(['existing']);
    await finish(id);
    const after = engine.service('invoices');
    expect(engine.services()).toHaveLength(1);
    expect(after.history.map((h) => h.change)).toEqual(['created', 'extended']);
    expect(after.contract_version).toBe(2);
    expect(Object.keys(after.contract?.paths ?? {})).toEqual(expect.arrayContaining(['/items', '/invoice-reminders']));
    expect(Object.keys(engine.serviceContract('invoices', 1).paths)).not.toContain('/invoice-reminders');
  });

  it('a person can decide otherwise, with a reason', async () => {
    const ws = workspace('Billing');
    await finish(create(ws, 'Invoices', INVOICES));
    const id = create(ws, 'Invoice archive', 'An API to archive an invoice as PDF for customers.');
    await asked(id);
    const decide = (decision: unknown, actor = owner) => approveG1(id, decision, actor);
    expect(() => decide({ action: 'new', name: 'Archive' })).toThrow(/Say why/);
    expect(() => decide({ action: 'new', name: 'invoices', reason: 'x' })).toThrow(/already has a service called Invoices/);
    expect(() => decide({ action: 'enhance', service_id: 'nope', reason: 'x' })).toThrow(/one of the services/);
    expect(() => decide({ action: 'enhance', service_id: 'invoices' }, { id: 'v', role: 'viewer' })).toThrow(/may not/);
    expect(engine.getIteration(id)).toMatchObject({ gate: { id: 'G1' }, service: { decision: null } });
    decide({ action: 'new', name: 'Archive', reason: 'Another team releases it.' });
    // A second service of a product shares its repository, in a folder of its own.
    expect(engine.getIteration(id).service?.decision).toMatchObject({ action: 'new', name: 'Archive', directory: 'services/archive', reason: 'Another team releases it.', followed_advice: false });
    await finish(id);
    expect(engine.services().map((s) => [s.name, s.directory])).toEqual([['Invoices', ''], ['Archive', 'services/archive']]);
  });

  it('work on pages only changes nothing in the catalogue', async () => {
    const ws = workspace('Billing');
    await finish(create(ws, 'Invoices', INVOICES));
    expect('service_fit' in engine.getIteration(create(ws, 'Theme', 'A dark theme.', { builds: 'frontend' })).phases).toBe(false);
    const id = create(ws, 'Opening hours', 'A static page that lists the opening hours.');
    const doc = await asked(id);
    expect(doc).toMatchObject({ phases: { service_check: { status: 'SKIPPED' } }, service: { decision: { action: 'none', actor_id: 'engine' } } });
    expect(() => approveG1(id, { action: 'new', name: 'Hours', reason: 'x' })).toThrow(/no service to decide/);
    approveG1(id);
    await finish(id);
    expect(engine.service('invoices').history).toHaveLength(1);
  });

  it('survives a restart, before and after the decision', async () => {
    const ws = workspace('Billing');
    await finish(create(ws, 'Invoices', INVOICES));
    const id = create(ws, 'Invoice PDF', 'An API to send an invoice PDF.');
    await asked(id);
    engine.close();
    engine = open();
    expect(engine.getIteration(id)).toMatchObject({ gate: { id: 'G1' }, service: { decision: null, recommendation: { service_id: 'invoices' } } });
    approveG1(id);
    engine.close();
    engine = open();
    expect(engine.getIteration(id).service?.decision?.service?.id).toBe('invoices');
    expect(engine.services()).toHaveLength(1);
  });

  it('skipping the review follows the advice too', async () => {
    const ws = workspace('Billing');
    await finish(create(ws, 'Invoices', INVOICES));
    const id = create(ws, 'Invoice PDF', 'An API to send an invoice PDF.');
    await asked(id);
    send(id, { type: 'decide_gate', gate_id: 'G1', decision: { action: 'SKIP', rationale: 'x', risk: 'x', compensating_control: 'x' } });
    expect(engine.getIteration(id).service?.decision).toMatchObject({ followed_advice: true, service: { id: 'invoices' } });
  });

  it('an iteration that was already asked before the requirements still gets its answer', async () => {
    const ws = workspace('Billing');
    await finish(create(ws, 'Invoices', INVOICES));
    const id = create(ws, 'Invoice PDF', 'An API to send an invoice PDF.');
    await asked(id);
    engine.close();
    const db = new DatabaseSync(join(dir, 'data', 'journal.db'));
    const doc = JSON.parse((db.prepare('SELECT doc FROM iterations WHERE id = ?').get(id) as { doc: string }).doc) as IterationDoc;
    for (const phase of ['requirements', 'service_check'] as const) doc.phases[phase] = { status: 'PENDING', generation: 1, error: null, error_class: null };
    Object.assign(doc, { state: 'WAITING_CLARIFICATION', waiting_for: 'service_decision', gate: null });
    delete doc.artifacts.requirements;
    delete doc.artifacts.service_check;
    db.prepare('UPDATE iterations SET doc = ? WHERE id = ?').run(JSON.stringify(doc), id);
    db.close();
    engine = open();
    send(id, { type: 'decide_service', decision: { action: 'enhance', service_id: 'invoices' } });
    const g1 = await asked(id);
    expect(g1.service?.decision?.service?.id).toBe('invoices');
    approveG1(id);
    expect((await until(id, (d) => d.gate?.id === 'G2')).service?.decision?.service?.id).toBe('invoices');
  });
});

describe('two looks, one decision', () => {
  const VAGUE = 'An API that sends a message to customers.';
  it('asks what it needs to know first, and is decided with the requirements', async () => {
    const ws = workspace('Billing');
    await finish(create(ws, 'Invoices', INVOICES));
    const id = create(ws, 'Messages', VAGUE);
    const first = await until(id, (d) => d.waiting_for === 'service_questions');
    expect(first.service).toMatchObject({ decision: null, recommendation: { action: 'unsure' }, questions: [{ id: 'S1', answer: null }] });
    expect(() => send(id, { type: 'decide_service', decision: { action: 'new', name: 'X' } })).toThrow(/not waiting/);
    engine.close();
    engine = open();
    send(id, { type: 'answer', question_id: 'S1', answer: 'Something no service keeps yet' });
    const g1 = await asked(id);
    expect(engine.readArtifact(id, 'requirements', 1)).toContain('Something no service keeps yet');
    expect(g1.service).toMatchObject({ decision: null, recommendation: { action: 'new', coverage: [{ fit: 'adds' }] } });
    approveG1(id, { action: 'new', name: 'Messages' });
    expect(engine.getIteration(id)).toMatchObject({ gates: { G1: { status: 'APPROVED' } }, service: { decision: { name: 'Messages' } } });
    await finish(id);
    expect(engine.services().map((s) => s.name)).toEqual(['Invoices', 'Messages']);
  });

  it('the answer can also lead to the service that exists', async () => {
    const ws = workspace('Billing');
    await finish(create(ws, 'Invoices', INVOICES));
    const id = create(ws, 'Messages', VAGUE);
    expect((await asked(id)).service?.recommendation).toMatchObject({ action: 'enhance', service_id: 'invoices', existing_endpoints: ['GET /items', 'POST /items', 'DELETE /items/{id}'] });
  });

  it('a service named at the start is what gets recommended, and for a defect it is settled', async () => {
    const billing = workspace('Billing');
    await finish(create(billing, 'Invoices', INVOICES));
    const other = workspace('Portal');
    const id = create(other, 'Opening hours', 'An API for the opening hours of a shop.', { service_id: 'invoices' });
    expect((await asked(id)).service?.recommendation).toMatchObject({ action: 'enhance', service_id: 'invoices' });
    const fix = engine.getIteration(create(other, 'Twice', 'Deleting twice fails.', { flow: 'defect_fix', service_id: 'invoices', defect: { id: 'B-1', reproduction: 'Delete twice.', expected: 'Nothing.' } }));
    expect(fix).toMatchObject({ workspace_id: billing, service: { decision: { action: 'enhance', actor_id: 'ali', service: { id: 'invoices' } } } });
    expect(Object.keys(fix.phases)).not.toContain('service_fit');
    expect(Object.keys(fix.phases)).not.toContain('service_check');
    await finish(fix.id);
    expect(engine.service('invoices').history).toHaveLength(2);
    expect(() => create(other, 'x', 'y', { service_id: 'nope' })).toThrow(/not in the catalogue/);
    expect(() => create(other, 'x', 'y', { service_id: 'invoices', builds: 'frontend' })).toThrow(/changes no service/);
  });

  it('requirements without a backend settle it without asking', async () => {
    const ws = workspace('Billing');
    await finish(create(ws, 'Invoices', INVOICES, { mode: 'simulated' }));
    script = (ctx) => ({ content: `# ${ctx.phase}\n`, ...(ctx.phase === 'service_fit' ? { service_fit: { ...extendOrders, action: 'unsure', service_id: null } } : {}), ...(ctx.phase === 'requirements' ? { scope: { builds: 'frontend', reason: 'A page.' } } : {}), ...(ctx.phase === 'specify' ? { questions: [] } : {}) });
    await engine.linkSource(owner, ws, { path: await clone('orders', { 'pom.xml': '<project/>' }) });
    const id = create(ws, 'Page', 'Something.', { mode: 'live' });
    const doc = await until(id, (d) => d.gate?.id === 'G2');
    expect(doc).toMatchObject({ phases: { service_check: { status: 'SKIPPED' } }, service: { decision: { action: 'none', actor_id: 'engine' } } });
    expect(seen.some((c) => c.phase === 'service_check')).toBe(false);
  });
});

describe('the check after the requirements', () => {
  /** Two real services, each with code from before, in workspaces of their own. */
  async function shop(): Promise<{ orders: string; billing: string }> {
    const [orders, billing] = [workspace('Shop'), workspace('Finance')];
    await engine.linkSource(owner, orders, { path: await clone('orders', { 'pom.xml': '<project/>' }) });
    await engine.linkSource(owner, billing, { path: await clone('billing', { 'pom.xml': '<project/>' }) });
    return { orders, billing };
  }
  const unsure = { ...extendOrders, action: 'unsure' as const, service_id: null };
  const extendBilling = { ...extendOrders, service_id: 'billing' };
  function plays(first: object, check: object, affected = false): void {
    script = (ctx) => ({
      content: `# ${ctx.phase} ${ctx.generation}\n`,
      ...(ctx.phase === 'service_fit' ? { service_fit: first } : ctx.phase === 'service_check' ? { service_fit: check } : {}),
      ...(ctx.phase === 'requirements' ? { scope: { builds: 'backend', reason: 'An API.' } } : {}),
      ...(ctx.phase === 'discovery' ? { baseline: { database: 'oracle', ...(ctx.inputs.requirements ? { requirements: { affected, rationale: 'It exports already.' } } : {}) } } : {}),
      ...(ctx.phase === 'specify' ? { questions: [] } : {}),
      ...(ctx.phase === 'architecture_assess' ? { recommendation: { ...onlyFor(simulatedRecommendation('r'), ['backend']), simulated: false } } : {}),
    } as PhaseOutput);
  }
  const approve = (id: string, gate: 'G0' | 'G1') => send(id, { type: 'decide_gate', gate_id: gate, decision: { action: 'APPROVE' } });
  const gate = (id: string, g: string) => until(id, (d) => d.gate?.id === g);

  it('reads the code of its own product before the requirements when the first look points there', async () => {
    const { orders } = await shop();
    plays(extendOrders, extendOrders);
    const id = create(orders, 'Export', 'Export orders.', { mode: 'live' });
    expect(await gate(id, 'G0')).toMatchObject({ flow: 'brownfield', service: { decision: null, adds_baseline: true } });
    approve(id, 'G0');
    await gate(id, 'G1');
    approve(id, 'G1');
    expect((await gate(id, 'G2')).service).toMatchObject({ decision: { service: { id: 'orders' }, followed_advice: true } });
    expect(seen.map((c) => c.phase)).toEqual(['service_fit', 'discovery', 'requirements', 'service_check', 'specify', 'clarify_apply']);
  });

  it.each([[false, ['service_fit', 'requirements', 'service_check', 'discovery']], [true, ['service_fit', 'requirements', 'service_check', 'discovery', 'requirements', 'service_check']]])('the code of another product is read once it is confirmed, and the requirements are approved again only if it changes them (%s)', async (affected, order) => {
    const { orders, billing } = await shop();
    plays(unsure, extendBilling, affected);
    const id = create(orders, 'Export', 'Export something.', { mode: 'live' });
    await gate(id, 'G1');
    expect(engine.getIteration(id).workspace_id).toBe(orders);
    approve(id, 'G1');
    expect(engine.getIteration(id)).toMatchObject({ workspace_id: billing, flow: 'brownfield', gates: { G1: { status: 'APPROVED' } } });
    await gate(id, 'G0');
    approve(id, 'G0');
    if (affected) {
      expect((await gate(id, 'G1')).gates.G1).toBeUndefined();
      approve(id, 'G1');
    }
    const doc = await gate(id, 'G2');
    expect(doc.gates.G1?.status).toBe('APPROVED');
    expect(doc.service?.decision?.service?.id).toBe('billing');
    expect(seen.map((c) => c.phase)).toEqual([...order, 'specify', 'clarify_apply']);
  });

  it('reads the other code when the requirements point elsewhere', async () => {
    const { orders, billing } = await shop();
    plays(extendOrders, extendBilling);
    const id = create(orders, 'Export', 'Export orders.', { mode: 'live' });
    await gate(id, 'G0');
    approve(id, 'G0');
    expect((await gate(id, 'G1')).service).toMatchObject({ decision: null, first: { service_id: 'orders' }, recommendation: { service_id: 'billing' } });
    expect(() => approveG1(id, { action: 'enhance', service_id: 'orders' })).toThrow(/Say why/);
    approve(id, 'G1');
    expect(await gate(id, 'G0')).toMatchObject({ workspace_id: billing, phases: { discovery: { generation: 2 } } });
  });

  it('looks again after a fix of the requirements, and keeps what was decided while it holds', async () => {
    const { orders } = await shop();
    plays(unsure, extendBilling, true);
    const id = create(orders, 'Export', 'Export orders.', { mode: 'live' });
    await gate(id, 'G1');
    send(id, { type: 'decide_gate', gate_id: 'G1', decision: { action: 'FIX', target_phase: 'requirements', comment: 'Also returns.' } });
    expect((await gate(id, 'G1')).phases.service_check).toMatchObject({ status: 'SUCCEEDED', generation: 2 });
    approveG1(id, { action: 'new', name: 'Exports', reason: 'Another team releases it.' });
    const doc = await gate(id, 'G2');
    expect(doc.service?.decision).toMatchObject({ action: 'new', reason: 'Another team releases it.' });
    expect(doc.workspace_id).toBe(orders);
  });
});

describe('live runs', () => {
  const plain = (ctx: PhaseContext): PhaseOutput => {
    const content = `# ${ctx.phase}\n`;
    if (ctx.phase === 'requirements') return { content, scope: { builds: 'backend', reason: 'An API.' } };
    if (ctx.phase === 'specify') return { content, questions: [] };
    if (ctx.phase === 'architecture_assess') { return { content, recommendation: { ...onlyFor(simulatedRecommendation('r'), ['backend']), simulated: false } }; }
    if (ctx.phase === 'verification') return { content, verification: { passed: true, findings: '' } };
    if (ctx.phase === 'architecture_design') return { content: `# Design\n\n${renderDrafts([draft()])}\n` };
    return { content };
  };
  it('never hears of a service from a practice run', async () => {
    const ws = workspace('Billing');
    await finish(create(ws, 'Invoices', INVOICES));
    expect('service_fit' in engine.getIteration(create(ws, 'Invoices', INVOICES, { mode: 'live' })).phases).toBe(false);
    expect('service_fit' in engine.getIteration(create(ws, 'Invoices', INVOICES)).phases).toBe(true);
  });
  it('takes the contract from the merged code, and from the design when the code has none', async () => {
    const ws = workspace('Shop');
    script = (ctx) => (ctx.phase === 'merge' ? { content: '# Merge\n', delivered: { backend: true, contracts: [{ path: 'openapi.json', text: JSON.stringify(contract({ '/built': { get: { summary: 'As built' } } })) }] } } : plain(ctx));
    await finish(create(ws, 'Orders', 'An API for orders.', { mode: 'live' }));
    expect(engine.service('orders')).toMatchObject({ simulated: false, endpoints: [{ path: '/built' }], versions: [{ source: 'code' }] });
  });
  it('adds nothing when the backend was not changed', async () => {
    script = (ctx) => (ctx.phase === 'merge' ? { content: '# Merge\n', delivered: { backend: false, contracts: [] } } : plain(ctx));
    await finish(create(workspace('Shop'), 'Orders', 'An API for orders.', { mode: 'live' }));
    expect(engine.services()).toEqual([]);
  });
  it('gives the architect the catalogue and what is being built, and the other stages the decision only', async () => {
    const ws = workspace('Shop');
    script = plain;
    await finish(create(ws, 'Orders', 'An API for orders.', { mode: 'live' }));
    const other = create(ws, 'Returns', 'An API for returns.', { mode: 'live' });
    const id = create(ws, 'Order export', 'Export orders.', { mode: 'live' });
    seen = [];
    script = (ctx) => (ctx.phase === 'service_fit' ? { content: '# Advice\n', service_fit: extendOrders }
      : ctx.phase === 'service_check' ? { content: '# Check\n', service_fit: extendOrders }
      : ctx.phase === 'architecture_design' ? { content: renderDrafts([draft({ service_id: 'orders', description: 'Keeps and exports orders.' })]) } : plain(ctx));
    await asked(id);
    expect(seen[0]?.catalogue).toMatchObject({ services: [{ id: 'orders' }], in_progress: [{ iteration_id: other, title: 'Returns' }] });
    await finish(id);
    expect(seen.find((c) => c.phase === 'planning')?.catalogue).toBeUndefined();
    expect(seen.find((c) => c.phase === 'architecture_design')?.catalogue?.contract?.info.title).toBe('Orders');
    expect(engine.service('orders')).toMatchObject({ description: 'Keeps and exports orders.', contract_version: 1 });
  });
  it('reads the contracts of the merged commit, and leaves out what is not one', async () => {
    const copy = await clone('api', { 'a.txt': 'a' });
    const branch = iterationBranch('I-0001');
    const gitDir = repositoryPath(dir, 'ws', 'I-0001', 'backend');
    writeFileSync(join(copy, 'openapi.json'), JSON.stringify(contract()));
    writeFileSync(join(copy, 'bad.json'), '{}');
    await git(['checkout', '--quiet', '-b', branch], { gitDir: join(copy, '.git'), workTree: copy });
    await git(['add', '.'], { gitDir: join(copy, '.git'), workTree: copy });
    await git(['commit', '--quiet', '-m', 'built'], { gitDir: join(copy, '.git'), workTree: copy });
    mkdirSync(join(gitDir, '..'), { recursive: true });
    await git(['clone', '--quiet', '--mirror', copy, gitDir]);
    const design = renderDrafts([draft(), draft({ name: 'B', contract_path: 'bad.json' }), draft({ name: 'C', contract_path: 'none.json' })]);
    const ctx = { doc: { id: 'I-0001', workspace_id: 'ws' }, inputs: { architecture_design: design } } as unknown as PhaseContext;
    const configFor = () => ({ repositories: { backend: { remote: copy, base: 'main', checks: [] } } });
    expect(await readDelivered({ dataDir: dir, ctx, configFor })).toEqual({ backend: true, contracts: [{ path: 'openapi.json', text: JSON.stringify(contract()) }] });
    expect(await readDelivered({ dataDir: dir, ctx, configFor: () => ({ repositories: {} }) })).toEqual({ backend: false, contracts: [] });
  });
});

describe('existing source', () => {
  it('is in the catalogue at once, with the contract it holds', async () => {
    const ws = workspace('Shop');
    await engine.linkSource(owner, ws, { path: await clone('shop-api', { 'pom.xml': '<project/>', 'docs/openapi.yaml': 'openapi: 3.0.1\ninfo: { title: Shop, version: "2" }\npaths: { /shop: { get: { summary: Everything } } }\n' }) });
    expect(engine.services()).toMatchObject([{ id: 'shop-api', simulated: false, contract_path: 'docs/openapi.yaml', endpoints: [{ path: '/shop' }], history: [{ change: 'linked' }] }]);
    const id = create(ws, 'Discounts', 'Add discounts.', { flow: 'brownfield' });
    expect((await asked(id)).service?.recommendation).toMatchObject({ action: 'enhance', service_id: 'shop-api' });
    // A practice run says nothing about the real service.
    await finish(id);
    expect(engine.service('shop-api').history).toHaveLength(1);
  });
  it('belongs to one workspace', async () => {
    const path = await clone('shop-api', { 'pom.xml': '<project/>' });
    const ws = workspace('Shop');
    await engine.linkSource(owner, ws, { path });
    await expect(engine.linkSource(owner, workspace('Other'), { path })).rejects.toThrow(/belongs to the workspace Shop/);
    await engine.linkSource(owner, ws, { path });
    expect(engine.services()).toHaveLength(1);
  });
  it('another choice replaces the first one while nothing was built on it', async () => {
    const ws = workspace('Shop');
    await engine.linkSource(owner, ws, { path: await clone('wrong', { 'openapi.json': JSON.stringify(contract()) }) });
    await engine.linkSource(owner, ws, { path: await clone('right', { 'pom.xml': '<project/>' }) });
    expect(engine.services().map((s) => [s.name, s.contract_version])).toEqual([['right', null]]);
  });
});

describe('corrections by people', () => {
  it('addresses, words and the contract can be set, on the version that was seen', async () => {
    await finish(create(workspace('Billing'), 'Invoices', INVOICES));
    const { revision } = engine.service('invoices');
    const edit = (input: object, actor = owner) => engine.editService(actor, 'invoices', { expected_revision: engine.service('invoices').revision, ...input });
    expect(edit({ urls: [{ name: 'Test', url: 'https://test.example.com/invoices' }], gitlab_project_url: 'https://gitlab.com/acme/invoices', repository_url: 'git@gitlab.com:acme/invoices.git' })).toMatchObject({ gitlab_project_url: 'https://gitlab.com/acme/invoices', urls: [{ name: 'Test' }] });
    expect(() => engine.editService(owner, 'invoices', { expected_revision: revision, description: 'x' })).toThrow(/has changed/);
    expect(() => edit({ urls: [{ name: 'Test', url: 'https://bob:pw@x.com' }] })).toThrow(/without a user name/);
    expect(() => edit({ urls: [{ name: 'Test', url: 'javascript:alert(1)' }] })).toThrow(/web address/);
    expect(() => edit({ repository_url: 'https://oauth2:t@gitlab.com/a/b.git' })).toThrow(/without a password/);
    expect(() => edit({ contract: 'swagger: "2.0"' })).toThrow(/OpenAPI 3/);
    expect(() => edit({ description: 'x' }, { id: 'v', role: 'viewer' })).toThrow(/may not change/);
    expect(edit({ contract: JSON.stringify(contract()) })).toMatchObject({ contract_version: 2, versions: [{ source: 'person' }, { source: 'design' }] });
  });
});
