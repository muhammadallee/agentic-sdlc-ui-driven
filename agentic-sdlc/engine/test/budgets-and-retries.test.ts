/** Spending limits and bounded retries for live iterations (plan section 4.3, AC-44). */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openEngine, type Engine } from '../src/engine/engine.ts';
import type { PhaseContext, PhaseRunner } from '../src/engine/phase-runner.ts';
import type { Actor, Command } from '../src/engine/types.ts';
import { agentFor, type Agent } from '../src/live/runner.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
const key = () => ({ idempotency_key: randomUUID() });
let dataDir: string;
let engine: Engine;
let work: (ctx: PhaseContext, agent: Agent) => Promise<void>;
let calls: number;

const costing = (usd: number): Agent => (request) => {
  request.onCost?.(usd);
  return Promise.resolve(undefined as never);
};
let price: number;
const runner: PhaseRunner = {
  async run(ctx) {
    calls += 1;
    await work(ctx, agentFor(costing(price), ctx, 'writer'));
    return { content: `# ${ctx.phase}\n` };
  },
};
const call = (agent: Agent) => agent({ cwd: '.', prompt: 'p', access: 'read', signal: new AbortController().signal });
function open() {
  engine = openEngine({ dataDir, liveRunner: runner, iterationBudgetUsd: 1 });
}
function start(): string {
  const ws = engine.createWorkspace(owner, { name: 'Links' }, key()).id;
  const { iteration_id, revision } = engine.createIteration(owner, { workspace_id: ws, title: 'T', flow: 'feature', requirements: 'x', mode: 'live' }, key());
  engine.execute(owner, iteration_id, { type: 'start' }, { ...key(), expected_revision: revision });
  return iteration_id;
}
const command = (id: string, c: Command, actor = owner) => engine.execute(actor, id, c, { ...key(), expected_revision: engine.getIteration(id).revision });

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-budget-'));
  calls = 0;
  price = 0.25;
  work = async (_, agent) => void (await call(agent));
  open();
});
afterEach(() => {
  engine.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('what agents did is recorded', () => {
  it('each run with its label, phase, outcome and cost', async () => {
    const id = start();
    await engine.step();
    expect(engine.work(id).runs).toEqual([expect.objectContaining({ phase: 'requirements', label: 'writer', status: 'succeeded', cost_usd: 0.25, error: null })]);
    expect(engine.work(id).budget).toEqual({ limit_usd: 1, spent_usd: 0.25 });
  });
  it('a run that failed keeps its error and what it cost', async () => {
    work = async (ctx) => {
      const failing: Agent = (request) => {
        request.onCost?.(0.1);
        return Promise.reject(new Error('model unavailable'));
      };
      await call(agentFor(failing, ctx, 'writer'));
    };
    const id = start();
    await engine.step();
    expect(engine.work(id).runs).toEqual([expect.objectContaining({ status: 'failed', cost_usd: 0.1, error: 'model unavailable' })]);
  });
  it('a run that was going when the service died is shown as interrupted', async () => {
    work = (_, agent) => new Promise<void>(() => void agent);
    let begun = false;
    work = (ctx) => {
      void call(agentFor(() => { begun = true; return new Promise<never>(() => undefined); }, ctx, 'writer'));
      return new Promise<void>(() => undefined);
    };
    const id = start();
    void engine.step();
    for (let i = 0; i < 100 && !begun; i++) await new Promise((r) => setTimeout(r, 10));
    engine.close();
    open();
    expect(engine.work(id).runs).toEqual([expect.objectContaining({ status: 'interrupted' })]);
    expect(engine.work(id).budget).toMatchObject({ spent_usd: 0, reserved_usd: 1 });
  });
});

describe('the spending limit', () => {
  it('reserves concurrent calls and limits a call to the remaining funds', async () => {
    const caps: number[] = [];
    work = async (ctx) => {
      const agent = agentFor((request) => {
        caps.push(request.budgetUsd!);
        request.onCost?.(0.6);
        return Promise.resolve(undefined as never);
      }, ctx, 'concurrent');
      await Promise.all([call(agent), call(agent), call(agent)]);
    };
    const id = start();
    await engine.runUntilIdle();
    expect(caps).toEqual([1]);
    expect(engine.work(id).budget.spent_usd).toBe(0.6);
    expect(engine.getIteration(id).state).toBe('BLOCKED');
  });
  it('stops the next agent from starting once it is reached, and asks a person', async () => {
    price = 0.6;
    work = async (_, agent) => {
      await call(agent);
      await call(agent);
      await call(agent);
    };
    const id = start();
    await engine.runUntilIdle();
    const doc = engine.getIteration(id);
    expect(doc.state).toBe('BLOCKED');
    expect(doc.blocker).toMatch(/spending limit of \$1\.00/);
    expect(engine.work(id).runs).toHaveLength(2);
    expect(calls).toBe(1);
  });
  it('a restart does not reset what has been spent', async () => {
    price = 0.6;
    const id = start();
    await engine.step();
    engine.close();
    open();
    expect(engine.work(id).budget.spent_usd).toBe(0.6);
  });
  it('an approver can raise it, and the work continues', async () => {
    price = 1.5;
    work = async (ctx, agent) => {
      await call(agent);
      if (ctx.phase === 'requirements') await call(agent);
    };
    const id = start();
    await engine.runUntilIdle();
    expect(engine.getIteration(id).state).toBe('BLOCKED');
    command(id, { type: 'raise_budget', amount_usd: 10 }, { id: 'sam', role: 'approver' });
    expect(engine.work(id).budget.limit_usd).toBe(11);
    command(id, { type: 'unblock' });
    await engine.runUntilIdle();
    expect(engine.getIteration(id).phases.requirements.status).toBe('SUCCEEDED');
  });
  it.each(['operator', 'viewer'] as const)('%s cannot raise it', (role) => {
    const id = start();
    expect(() => command(id, { type: 'raise_budget', amount_usd: 10 }, { id: 'x', role })).toThrow(/may not/);
  });
  it('it cannot be lowered or raised by nothing', () => {
    const id = start();
    expect(() => command(id, { type: 'raise_budget', amount_usd: -5 })).toThrow();
    expect(() => command(id, { type: 'raise_budget', amount_usd: 0 })).toThrow();
  });
});

describe('retries', () => {
  it('the same failure twice in a row stops at once, without spending the third attempt', async () => {
    work = () => Promise.reject(new Error('npm registry answered 500'));
    const id = start();
    await engine.runUntilIdle();
    expect(calls).toBe(2);
    expect(engine.getIteration(id)).toMatchObject({ state: 'BLOCKED', blocker: expect.stringContaining('twice in the same way') });
  });
  it('different failures use all three attempts', async () => {
    work = () => Promise.reject(new Error(`failure number ${calls}`));
    const id = start();
    await engine.runUntilIdle();
    expect(calls).toBe(3);
    expect(engine.getIteration(id).state).toBe('BLOCKED');
  });
  it('infrastructure retries do not consume implementation passes', async () => {
    work = (ctx) => (ctx.phase === 'requirements' && calls === 1 ? Promise.reject(new Error('blip')) : Promise.resolve());
    const id = start();
    await engine.step();
    await engine.step();
    expect(engine.getIteration(id).passes.used).toBe(0);
  });
});
