/** Limits and the review rule at two levels: global defaults an owner sets, and a value chosen when an iteration starts. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openEngine, type Actor, type Engine, type PhaseContext, type PhaseOutput } from '../src/index.ts';

const ALL_DEFAULTS = { require_documents_viewed: false, iteration_budget_usd: 10, max_implementation_passes: 3, max_job_attempts: 3, agent_model: 'sonnet', agent_call_budget_usd: 2, agent_call_timeout_minutes: 30, pipeline_wait_minutes: 3 };
const owner: Actor = { id: 'ali', role: 'owner' };
const operator: Actor = { id: 'op', role: 'operator' };
const approver: Actor = { id: 'sam', role: 'approver' };

let dataDir: string;
let engine: Engine;
let ws: string;

const liveRunner = { run: (ctx: PhaseContext): Promise<PhaseOutput> => Promise.resolve({ content: `# ${ctx.phase}, generation ${ctx.generation}\n` }) };
const open = (extra: Record<string, unknown> = {}) => { engine = openEngine({ dataDir, liveRunner, ...extra }); };
const create = (limits?: Record<string, unknown>, actor: Actor = owner) => engine.createIteration(actor, {
  workspace_id: ws, title: 'Bookmarks', flow: 'feature', requirements: 'Save bookmarks.', mode: 'live', ...(limits ? { limits } : {}),
}, { idempotency_key: randomUUID() }).iteration_id;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-levels-'));
  open();
  ws = engine.createWorkspace(owner, { name: 'Payments' }, { idempotency_key: randomUUID() }).id;
});
afterEach(() => {
  engine.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('the global defaults', () => {
  it('start from the service options and the policy', () => {
    expect(engine.preferences()).toEqual(ALL_DEFAULTS);
  });
  it('start from the --iteration-budget the service was started with', () => {
    engine.close();
    open({ iterationBudgetUsd: 4 });
    expect(engine.preferences().iteration_budget_usd).toBe(4);
  });
  it('an owner changes them, they survive a restart, and the event says what changed', () => {
    engine.setPreferences(owner, { iteration_budget_usd: 2.5, max_implementation_passes: 2, max_job_attempts: 5 });
    engine.close();
    open();
    expect(engine.preferences()).toEqual({ ...ALL_DEFAULTS, iteration_budget_usd: 2.5, max_implementation_passes: 2, max_job_attempts: 5 });
    const event = engine.events(0).find((e) => e.type === 'settings.changed');
    expect(event?.data).toEqual({ changes: {
      iteration_budget_usd: { was: 10, now: 2.5 }, max_implementation_passes: { was: 3, now: 2 }, max_job_attempts: { was: 3, now: 5 },
    } });
  });
  it('a stored value wins over the --iteration-budget option', () => {
    engine.setPreferences(owner, { iteration_budget_usd: 7 });
    engine.close();
    open({ iterationBudgetUsd: 4 });
    expect(engine.preferences().iteration_budget_usd).toBe(7);
  });
  it.each([
    [{ max_implementation_passes: 4 }, /max_implementation_passes/],
    [{ max_implementation_passes: 0 }, /max_implementation_passes/],
    [{ max_implementation_passes: 1.5 }, /max_implementation_passes/],
    [{ max_job_attempts: 11 }, /max_job_attempts/],
    [{ iteration_budget_usd: 0 }, /iteration_budget_usd/],
    [{ iteration_budget_usd: 100000 }, /iteration_budget_usd/],
    [{ iteration_budget_usd: Number.NaN }, /iteration_budget_usd/],
    [{ agent_model: 'gpt-4' }, /agent_model/],
    [{ agent_call_budget_usd: 0 }, /agent_call_budget_usd/],
    [{ agent_call_budget_usd: 500 }, /agent_call_budget_usd/],
    [{ agent_call_timeout_minutes: 0 }, /agent_call_timeout_minutes/],
    [{ agent_call_timeout_minutes: 600 }, /agent_call_timeout_minutes/],
    [{ pipeline_wait_minutes: -1 }, /pipeline_wait_minutes/],
    [{ pipeline_wait_minutes: 90 }, /pipeline_wait_minutes/],
  ])('refuses %j: the policy sets the ceilings', (patch, message) => {
    expect(() => engine.setPreferences(owner, patch)).toThrow(message);
    expect(engine.preferences().max_implementation_passes).toBe(3);
  });
  it('cannot go above what policy.yaml allows, whatever is stored', () => {
    engine.close();
    const db = new Database(join(dataDir, 'journal.db'));
    db.prepare("INSERT INTO preferences (key, value) VALUES ('max_implementation_passes', '9'), ('max_job_attempts', '99'), ('iteration_budget_usd', '-3')").run();
    db.close();
    open();
    expect(engine.preferences()).toMatchObject({ max_implementation_passes: 3, max_job_attempts: 3, iteration_budget_usd: 10 });
  });
  it('only an owner changes them', () => {
    for (const actor of [operator, approver]) expect(() => engine.setPreferences(actor, { max_job_attempts: 2 })).toThrow(/may not change settings/);
  });
});

describe('the agent and the wait for CI', () => {
  it('start from how the service was started', () => {
    engine.close();
    open({ agentDefaults: { model: 'opus', call_budget_usd: 1.5, call_timeout_minutes: 12 } });
    expect(engine.preferences()).toMatchObject({ agent_model: 'opus', agent_call_budget_usd: 1.5, agent_call_timeout_minutes: 12, pipeline_wait_minutes: 3 });
  });
  it('can be changed by an owner, and an iteration can choose its own', () => {
    engine.setPreferences(owner, { agent_model: 'haiku', pipeline_wait_minutes: 10 });
    const id = create({ agent_model: 'sonnet', agent_call_budget_usd: 0.5, pipeline_wait_minutes: 0 });
    expect(engine.preferences()).toMatchObject({ agent_model: 'haiku', pipeline_wait_minutes: 10 });
    expect(engine.getIteration(id).settings).toMatchObject({ agent_model: 'sonnet', agent_call_budget_usd: 0.5, pipeline_wait_minutes: 0 });
  });
  it('accepts the model the service was started with, even if it is not a usual one', () => {
    engine.close();
    open({ agentDefaults: { model: 'claude-sonnet-5-5', call_budget_usd: 2, call_timeout_minutes: 30 } });
    expect(() => engine.setPreferences(owner, { agent_model: 'claude-sonnet-5-5' })).not.toThrow();
    expect(() => engine.setPreferences(owner, { agent_model: 'haiku' })).not.toThrow();
  });
});

describe('what an iteration starts with', () => {
  it('copies the global values at that moment', () => {
    engine.setPreferences(owner, { iteration_budget_usd: 2, max_implementation_passes: 2, max_job_attempts: 4, require_documents_viewed: true });
    const id = create();
    expect(engine.getIteration(id).settings).toEqual({ ...ALL_DEFAULTS, require_documents_viewed: true, iteration_budget_usd: 2, max_implementation_passes: 2, max_job_attempts: 4 });
    expect(engine.getIteration(id).passes.max).toBe(2);
    expect(engine.work(id).budget.limit_usd).toBe(2);
  });
  it('a later change of the global values does not reach an iteration that already started', () => {
    const id = create();
    engine.setPreferences(owner, { iteration_budget_usd: 1, max_implementation_passes: 1, require_documents_viewed: true });
    expect(engine.getIteration(id).settings).toMatchObject({ iteration_budget_usd: 10, max_implementation_passes: 3, require_documents_viewed: false });
    expect(engine.getIteration(id).passes.max).toBe(3);
    expect(engine.work(id).budget.limit_usd).toBe(10);
  });
  it('can be chosen differently when the iteration starts, and only what is named differs', () => {
    engine.setPreferences(owner, { iteration_budget_usd: 2 });
    const id = create({ iteration_budget_usd: 6, max_implementation_passes: 1 });
    expect(engine.getIteration(id).settings).toEqual({ ...ALL_DEFAULTS, iteration_budget_usd: 6, max_implementation_passes: 1 });
    expect(engine.getIteration(id).passes.max).toBe(1);
    expect(engine.work(id).budget.limit_usd).toBe(6);
  });
  it('an operator may choose them too, within the same bounds', () => {
    expect(engine.getIteration(create({ max_job_attempts: 1 }, operator)).settings?.max_job_attempts).toBe(1);
    expect(() => create({ max_implementation_passes: 9 }, operator)).toThrow(/max_implementation_passes/);
  });
  it('refuses a value outside the bounds, and creates nothing', () => {
    expect(() => create({ iteration_budget_usd: -1 })).toThrow(/iteration_budget_usd/);
    expect(() => create({ max_job_attempts: 99 })).toThrow(/max_job_attempts/);
    expect(() => create({ something_else: 1 })).toThrow();
    expect(engine.listIterations()).toEqual([]);
  });
  it('the spending limit of the iteration still grows by what people add', () => {
    const id = create({ iteration_budget_usd: 3 });
    engine.execute(owner, id, { type: 'raise_budget', amount_usd: 2 }, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });
    expect(engine.work(id).budget.limit_usd).toBe(5);
  });
  it('is part of the creation record, with what was chosen differently', () => {
    const id = create({ max_job_attempts: 2 });
    const created = engine.events(0).find((e) => e.iteration_id === id);
    expect(created?.data).toMatchObject({ settings: { max_job_attempts: 2 }, overridden: ['max_job_attempts'] });
  });
});

describe('how an iteration uses its own values', () => {
  it('the attempts it allows for a failing phase come from the iteration', async () => {
    let calls = 0;
    engine.close();
    engine = openEngine({ dataDir, liveRunner: { run: () => { calls += 1; return Promise.reject(new Error(`broke ${calls}`)); } } });
    const id = create({ max_job_attempts: 1 });
    engine.execute(owner, id, { type: 'start' }, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });
    await engine.runUntilIdle();
    expect(calls).toBe(1);
    expect(engine.getIteration(id).state).toBe('BLOCKED');
  });
  it('reading before approval follows the iteration, not the global value now', async () => {
    const id = create({ require_documents_viewed: true });
    engine.execute(owner, id, { type: 'start' }, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });
    await engine.runUntilIdle();
    expect(engine.preferences().require_documents_viewed).toBe(false);
    expect(engine.gateViews(id).required).toBe(true);
    expect(() => engine.execute(approver, id, { type: 'decide_gate', gate_id: 'G1', decision: { action: 'APPROVE' } }, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision })).toThrow(/read/i);
  });
  it('an iteration made before iterations carried their own values uses the global ones', () => {
    const id = create();
    engine.close();
    const db = new Database(join(dataDir, 'journal.db'));
    const row = db.prepare('SELECT doc FROM iterations WHERE id = ?').get(id) as { doc: string };
    const legacy = JSON.parse(row.doc) as Record<string, unknown>;
    delete legacy.settings;
    db.prepare('UPDATE iterations SET doc = ? WHERE id = ?').run(JSON.stringify(legacy), id);
    db.close();
    open();
    engine.setPreferences(owner, { iteration_budget_usd: 5 });
    expect(engine.work(id).budget.limit_usd).toBe(5);
  });
});
