import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEngine, type Engine } from '@agentic-sdlc/engine';
import { buildServer } from '@agentic-sdlc/api';
import { createAuth } from '@agentic-sdlc/api/auth';
import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const bin = fileURLToPath(new URL('../src/dc.ts', import.meta.url));
let dataDir: string;
let engine: Engine;
let app: ReturnType<typeof buildServer>;
let port = 0;
const auth = createAuth();

function dc(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [bin, ...args, '--data-dir', dataDir], (error, out, err) => {
      resolve({ code: error ? Number(error.code) : 0, out, err });
    });
  });
}
function writeServerFile(role: 'owner' | 'viewer') {
  writeFileSync(join(dataDir, 'server.json'), JSON.stringify({ port, pid: process.pid, token: auth.issueBearerToken({ id: role, role }) }));
}
async function newIteration(): Promise<string> {
  const ws = JSON.parse((await dc('new-workspace', 'Payments', '--json')).out) as { id: string };
  return (JSON.parse((await dc('new-iteration', '--workspace', ws.id, '--title', 'Bookmarks', '--requirements', 'Save bookmarks.', '--json')).out) as { iteration_id: string }).iteration_id;
}

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-cli-'));
  engine = openEngine({ dataDir });
  app = buildServer({ engine, auth, port: () => port });
  await app.listen({ host: '127.0.0.1', port: 0 });
  port = (app.server.address() as { port: number }).port;
  writeServerFile('owner');
});
afterEach(async () => {
  await app.close();
  engine.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('dc', () => {
  it('prints the record of a run, for people and as data', async () => {
    const id = await newIteration();
    expect((await dc('start', id)).code).toBe(0);
    await engine.runUntilIdle();
    const { code, out } = await dc('record', id);
    expect(code).toBe(0);
    expect(out).toContain(`# ${id}: Bookmarks`);
    expect(out).toContain('| Kind | Practice run |');
    expect(out.trimEnd()).toMatch(/What I would do differently:$/);
    expect(JSON.parse((await dc('record', id, '--json')).out)).toMatchObject({ iteration_id: id, cost_usd: { spent: 0 } });
    expect((await dc('record', 'I-9999')).code).not.toBe(0);
  });

  it('shows the advice about the service with the requirements, and can decide otherwise', async () => {
    const run = async (title: string, requirements: string, stop: (d: ReturnType<Engine['getIteration']>) => boolean) => {
      const ws = engine.listWorkspaces()[0]?.id ?? engine.createWorkspace({ id: 'ali', role: 'owner' }, { name: 'Billing' }, { idempotency_key: randomUUID() }).id;
      const id = engine.createIteration({ id: 'ali', role: 'owner' }, { workspace_id: ws, title, flow: 'feature', requirements }, { idempotency_key: randomUUID() }).iteration_id;
      const send = (command: Parameters<Engine['execute']>[2]) => engine.execute({ id: 'ali', role: 'owner' }, id, command, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });
      send({ type: 'start' });
      for (let i = 0; i < 30; i++) {
        await engine.runUntilIdle();
        const doc = engine.getIteration(id);
        if (stop(doc) || doc.state === 'COMPLETED') return id;
        const rec = doc.architecture?.recommendation;
        if (doc.waiting_for === 'questions') for (const q of doc.questions?.items ?? []) send({ type: 'answer', question_id: q.id, answer: q.recommended });
        else if (doc.waiting_for === 'architecture_selection') send({ type: 'select_architecture', selection: { ...(rec?.backend ? { backend: { organization: rec.backend.recommended, topology: rec.topology?.recommended, optional_patterns: [] } } : {}), ...(rec?.frontend ? { frontend: { organization: rec.frontend.recommended } } : {}) } });
        else if (doc.gate) send({ type: 'decide_gate', gate_id: doc.gate.id, decision: { action: 'APPROVE' } });
      }
      throw new Error('it did not get there');
    };
    await run('Invoices', 'Expose a REST API for invoices. Customers can download an invoice as a PDF.', () => false);
    const id = await run('Invoice archive', 'An API to archive an invoice as PDF for customers.', (d) => d.gate?.id === 'G1');
    expect((await dc('read', id)).out).toMatch(/existing service `invoices`/);
    expect((await dc('gate', id, 'G1', 'approve', '--no-service', '--extend', 'invoices')).code).toBe(2);
    expect((await dc('gate', id, 'G1', 'approve', '--new-service', 'Archive')).err).toMatch(/Say why/);
    expect((await dc('gate', id, 'G1', 'approve', '--new-service', 'Archive', '--reason', 'Another team.')).code).toBe(0);
    expect(engine.getIteration(id).service?.decision).toMatchObject({ action: 'new', name: 'Archive', reason: 'Another team.' });
  });
  it('changes what the work needs, and reads and approves existing tables', async () => {
    await app.close();
    engine.close();
    const table = { name: 'ORDERS', columns: [{ name: 'ID', type: 'NUMBER', nullable: false }], primary_key: ['ID'], unique: [], foreign_keys: [] };
    engine = openEngine({
      dataDir,
      liveRunner: { run: (ctx) => Promise.resolve({ content: `# ${ctx.phase}\n`, ...(ctx.phase === 'requirements' ? { scope: { builds: 'both' as const, reason: 'r' } } : ctx.phase === 'specify' ? { questions: [] } : {}) }) },
      readTables: () => Promise.resolve({ schema: 'SHOP', tables: [table] }),
    });
    app = buildServer({ engine, auth, port: () => port });
    await app.listen({ host: '127.0.0.1', port: 0 });
    port = (app.server.address() as { port: number }).port;
    writeServerFile('owner');
    const owner = { id: 'ali', role: 'owner' } as const;
    const key = () => ({ idempotency_key: randomUUID() });
    const ws = engine.createWorkspace(owner, { name: 'Shop' }, key()).id;
    engine.linkOracleProfile(owner, ws, { schema_version: 1, profile_id: 'p', oracle_version: '19c', service_name: 'APPDB', environment: 'test', schema_ref: 'SHOP', credential_ref: 'os-keychain:shop' });
    const id = engine.createIteration(owner, { workspace_id: ws, title: 'Returns', flow: 'feature', requirements: 'Return an order.', mode: 'live' }, key()).iteration_id;
    await dc('start', id);
    await engine.runUntilIdle();
    expect((await dc('gate', id, 'G1', 'fix', '--comment', 'The orders exist.', '--target', 'requirements', '--builds', 'backend', '--data', 'existing')).code).toBe(0);
    await engine.runUntilIdle();
    expect(engine.getIteration(id).scope).toMatchObject({ builds: 'backend', data: { need: 'existing', decided_by: 'person' } });
    await dc('gate', id, 'G1', 'approve');
    await engine.runUntilIdle();
    expect((await dc('status', id)).out).toContain('existing tables');
    expect((await dc('tables', id, 'approve')).err).toMatch(/have not been read/);
    expect((await dc('tables', id, 'read')).code).toBe(2);
    expect((await dc('tables', id, 'read', '--shared', 'no')).out).toMatch(/SHOP: 1 tables, not approved yet\nORDERS: ID NUMBER\n.*unknown/);
    expect((await dc('tables', id, 'approve')).code).toBe(0);
    expect(engine.getIteration(id).tables?.approved).toMatchObject({ names: ['ORDERS'] });
    expect((await dc('tables', id)).code).toBe(0);
  }, 60_000);
  it('read shows the documents of the open gate and counts as reading them, so a service that asks for it lets approval through', async () => {
    engine.setPreferences({ id: 'ali', role: 'owner' }, { require_documents_viewed: true });
    const id = await newIteration();
    await dc('start', id);
    await engine.runUntilIdle();
    const refused = await dc('gate', id, 'G1', 'approve');
    expect(refused.code).toBe(1);
    expect(refused.err).toMatch(/read .*requirements/i);
    const shown = await dc('read', id);
    expect(shown.code).toBe(0);
    expect(shown.out).toMatch(/requirements/i);
    expect((await dc('gate', id, 'G1', 'approve')).code).toBe(0);
    expect(engine.getIteration(id).gates.G1?.status).toBe('APPROVED');
  });
  it('settings shows the defaults, changes them, and refuses what is out of bounds', async () => {
    expect(JSON.parse((await dc('settings', '--json')).out)).toMatchObject({ iteration_budget_usd: 10, max_implementation_passes: 3, max_job_attempts: 3, require_documents_viewed: false });
    const changed = await dc('settings', '--budget', '2.5', '--attempts', '5', '--require-read', 'yes', '--json');
    expect(changed.code).toBe(0);
    expect(JSON.parse(changed.out)).toMatchObject({ iteration_budget_usd: 2.5, max_job_attempts: 5, require_documents_viewed: true });
    expect(engine.preferences().max_job_attempts).toBe(5);
    const refused = await dc('settings', '--passes', '9');
    expect(refused.code).toBe(2);
    expect(refused.err).toMatch(/max_implementation_passes/);
    expect((await dc('settings', '--require-read', 'maybe')).code).toBe(2);
    const agent = await dc('settings', '--model', 'haiku', '--call-budget', '0.5', '--call-timeout', '10', '--pipeline-wait', '6', '--json');
    expect(JSON.parse(agent.out)).toMatchObject({ agent_model: 'haiku', agent_call_budget_usd: 0.5, agent_call_timeout_minutes: 10, pipeline_wait_minutes: 6 });
    expect((await dc('settings', '--model', 'gpt-4')).code).toBe(2);
  });
  it('settings is refused for a viewer', async () => {
    writeServerFile('viewer');
    expect((await dc('settings', '--budget', '2')).code).not.toBe(0);
  });
  it('new-iteration can start with limits of its own, and says so in the record', async () => {
    const ws = JSON.parse((await dc('new-workspace', 'Payments', '--json')).out) as { id: string };
    const made = JSON.parse((await dc('new-iteration', '--workspace', ws.id, '--title', 'T', '--requirements', 'R', '--passes', '1', '--budget', '3', '--json')).out) as { iteration_id: string };
    expect(engine.getIteration(made.iteration_id).settings).toMatchObject({ max_implementation_passes: 1, iteration_budget_usd: 3, max_job_attempts: 3 });
    expect((await dc('new-iteration', '--workspace', ws.id, '--title', 'T', '--requirements', 'R', '--passes', '8')).code).toBe(2);
  });
  it('read with no gate open says so', async () => {
    const id = await newIteration();
    const res = await dc('read', id);
    expect(res.code).not.toBe(0);
    expect(res.err).toMatch(/no gate/i);
  });
  it('--help prints the commands and succeeds, also when nothing is running', async () => {
    const res = await dc('--help', '--data-dir', join(dataDir, 'nothing-here'));
    expect(res.code).toBe(0);
    expect(res.out).toContain('new-iteration --workspace');
  });
  it('exit 0 for an accepted command', async () => {
    const id = await newIteration();
    expect((await dc('start', id)).code).toBe(0);
    expect(engine.getIteration(id).state).toBe('RUNNING');
  });
  it('status exits 10 while a human decision is pending', async () => {
    const id = await newIteration();
    await dc('start', id);
    await engine.runUntilIdle();
    const res = await dc('status', id, '--json');
    expect(res.code).toBe(10);
    expect(JSON.parse(res.out)).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G1' } });
  });
  it('status exits 20 when blocked', async () => {
    const id = await newIteration();
    await dc('start', id);
    await engine.runUntilIdle();
    await dc('gate', id, 'G1', 'approve');
    await engine.runUntilIdle();
    expect((await dc('defer', id, 'Q1', '--reason', 'ask legal')).code).toBe(0);
    expect((await dc('status', id)).code).toBe(20);
  });
  it('unblock --note passes the answer on', async () => {
    const id = await newIteration();
    await dc('start', id);
    await engine.runUntilIdle();
    await dc('gate', id, 'G1', 'approve');
    await engine.runUntilIdle();
    await dc('defer', id, 'Q1', '--reason', 'ask legal');
    const sent: unknown[] = [];
    const execute = engine.execute.bind(engine);
    engine.execute = ((actor, iteration, command, options) => {
      sent.push(command);
      return execute(actor, iteration, command, options);
    }) as typeof engine.execute;
    await dc('unblock', id, '--note', 'Legal says yes.');
    expect(sent).toEqual([{ type: 'unblock', note: 'Legal says yes.' }]);
  });
  it('creates a defect fix with its defect details, and a brownfield iteration', async () => {
    const ws = JSON.parse((await dc('new-workspace', 'Links', '--json')).out) as { id: string };
    const base = ['new-iteration', '--workspace', ws.id, '--title', 'Delete twice', '--requirements', 'Fix it.', '--json'];
    const defect = await dc(...base, '--flow', 'defect_fix', '--defect-id', 'BUG-42', '--reproduction', 'Press Delete twice.', '--expected', 'Nothing happens.');
    expect(defect.code).toBe(0);
    expect(engine.getIteration('I-0001').defect).toEqual({ id: 'BUG-42', reproduction: 'Press Delete twice.', expected: 'Nothing happens.' });
    expect((await dc(...base, '--flow', 'defect_fix')).code).toBe(2);
    expect((await dc(...base, '--flow', 'brownfield')).code).toBe(0);
    expect(engine.getIteration('I-0002').flow).toBe('brownfield');
  });
  it('reapprove goes to the engine, which refuses it when nothing is waiting', async () => {
    const id = await newIteration();
    const res = await dc('reapprove', id);
    expect(res.code).toBe(1);
    expect(res.err).toContain('nothing is waiting for re-approval');
  });
  it('exits 1 for a stale revision', async () => {
    const id = await newIteration();
    const res = await dc('start', id, '--revision', '0');
    expect(res.code).toBe(1);
    expect(res.err).toContain('changed since you loaded it');
  });
  it('exits 2 for invalid input', async () => {
    expect((await dc('gate')).code).toBe(2);
    expect((await dc('frobnicate')).code).toBe(2);
  });
  it('exits 20 when the service is not running', async () => {
    rmSync(join(dataDir, 'server.json'));
    const res = await dc('status');
    expect(res.code).toBe(20);
    expect(res.err).toContain('not running');
  });
  it('never prints its token', async () => {
    const res = await dc('status', '--json');
    expect(res.out + res.err).not.toMatch(/[A-Za-z0-9_-]{43}/);
  });
});

describe('parity with the UI (AC-45)', () => {
  it('is refused a G5 skip by the same policy, with the same message', async () => {
    const id = await newIteration();
    const owner = { id: 'owner', role: 'owner' as const };
    const run = async (command: Parameters<Engine['execute']>[2]) => {
      engine.execute(owner, id, command, { idempotency_key: crypto.randomUUID(), expected_revision: engine.getIteration(id).revision });
      await engine.runUntilIdle();
    };
    const approve = (gate_id: 'G1' | 'G2' | 'G3' | 'G4') => run({ type: 'decide_gate', gate_id, decision: { action: 'APPROVE' } });
    await run({ type: 'start' });
    await approve('G1');
    await run({ type: 'answer', question_id: 'Q1', answer: 'a' });
    await run({ type: 'answer', question_id: 'Q2', answer: 'b' });
    await approve('G2');
    await run({ type: 'select_architecture', selection: { backend: { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] }, frontend: { organization: 'feature_based_spa' } } });
    await approve('G3');
    await approve('G4');
    const res = await dc('gate', id, 'G5', 'skip', '--rationale', 'a', '--risk', 'b', '--control', 'c');
    expect(res.code).toBe(1);
    expect(res.err).toContain(engine.policy.gates.G5.skip_forbidden_reason);
    expect(engine.getIteration(id).gate?.id).toBe('G5');
  }, 60_000);
  it('is refused as a viewer, and leaves no event behind', async () => {
    const id = await newIteration();
    const before = engine.events(0).length;
    writeServerFile('viewer');
    expect((await dc('start', id)).code).toBe(1);
    expect(engine.events(0)).toHaveLength(before);
  });
  it('writes the same audit event as any other client', async () => {
    const id = await newIteration();
    await dc('start', id);
    expect(engine.events(0).at(-1)).toMatchObject({ type: 'iteration.started', actor: { id: 'owner', role: 'owner' }, iteration_id: id });
  });
});
