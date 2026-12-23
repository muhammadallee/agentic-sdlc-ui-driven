/** The Brownfield flow: read-only discovery and one baseline approval before anything else (plan sections 1.3, 6.3 and 9, AC-10). */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { discoveryRunner } from '../src/live/discovery.ts';
import type { Agent, AgentRequest } from '../src/live/runner.ts';
import { git } from '../src/live/repositories.ts';
import {
  openEngine,
  type Actor, type Command, type Engine, type IterationDoc, type PhaseContext, type PhaseName, type PhaseOutput,
} from '../src/index.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
const key = () => ({ idempotency_key: randomUUID() });
let dataDir: string;

describe('in the engine', () => {
  let engine: Engine;
  let ws: string;
  let id: string;
  let calls: PhaseContext[];
  let database: 'oracle' | 'none' | 'other' | 'unknown';
  const liveRunner = {
    run: (ctx: PhaseContext): Promise<PhaseOutput> => {
      calls.push(ctx);
      const content = `# ${ctx.phase}\n`;
      if (ctx.phase === 'discovery') return Promise.resolve({ content, baseline: { database } });
      return Promise.resolve({ content });
    },
  };
  const create = (flow: 'feature' | 'brownfield') => engine.createIteration(owner, { workspace_id: ws, title: 'Add export', flow, mode: 'live', requirements: 'Export links as CSV.' }, key()).iteration_id;
  const run = (command: Command) => engine.execute(owner, id, command, { ...key(), expected_revision: engine.getIteration(id).revision });
  const idle = () => engine.runUntilIdle();
  const doc = () => engine.getIteration(id);
  async function start() {
    id = create('brownfield');
    run({ type: 'start' });
    await idle();
  }

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'agentic-brownfield-'));
    calls = [];
    database = 'oracle';
    engine = openEngine({ dataDir, liveRunner });
    ws = engine.createWorkspace(owner, { name: 'Links' }, key()).id;
  });
  afterEach(() => {
    engine.close();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('looks at the existing code first and waits for a person before writing any requirements', async () => {
    await start();
    expect(calls.map((c) => c.phase)).toEqual(['discovery']);
    expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G0' }, baseline: { database: 'oracle' } });
  });
  it('after the baseline is approved it continues as a normal iteration, with the baseline as input', async () => {
    await start();
    run({ type: 'decide_gate', gate_id: 'G0', decision: { action: 'APPROVE' } });
    await idle();
    expect(calls.map((c) => c.phase)).toEqual(['discovery', 'requirements']);
    expect(calls[1]?.inputs.discovery).toBe('# discovery\n');
    expect(doc().gate?.id).toBe('G1');
  });
  it('a feature has no discovery phase and no baseline gate', async () => {
    id = create('feature');
    run({ type: 'start' });
    await idle();
    expect(calls.map((c) => c.phase)).toEqual(['requirements']);
    expect(doc().phases.discovery).toBeUndefined();
  });
  it('the baseline approval cannot be skipped', async () => {
    await start();
    expect(() => run({ type: 'decide_gate', gate_id: 'G0', decision: { action: 'SKIP', rationale: 'x', risk: 'x', compensating_control: 'x' } })).toThrow(/baseline/i);
  });
  it('a Fix sends discovery round again', async () => {
    await start();
    run({ type: 'decide_gate', gate_id: 'G0', decision: { action: 'FIX', target_phase: 'discovery', comment: 'You missed the batch jobs.' } });
    await idle();
    expect(calls.map((c) => [c.phase, c.generation])).toEqual([['discovery', 1], ['discovery', 2]]);
    expect(doc().gate?.id).toBe('G0');
  });
  it('an application on another database is not approved without naming the Oracle migration plan', async () => {
    database = 'other';
    await start();
    expect(() => run({ type: 'decide_gate', gate_id: 'G0', decision: { action: 'APPROVE' } })).toThrow(/Oracle migration/);
    expect(doc().state).toBe('WAITING_GATE');
    run({ type: 'decide_gate', gate_id: 'G0', decision: { action: 'APPROVE', comment: 'Migration plan DBA-118, approved by the DBA team.' } });
    expect(doc().gates.G0).toMatchObject({ status: 'APPROVED', comment: expect.stringContaining('DBA-118') });
  });
  it('a simulated brownfield iteration walks through the same gate', async () => {
    id = engine.createIteration(owner, { workspace_id: ws, title: 'x', flow: 'brownfield', requirements: 'x' }, key()).iteration_id;
    run({ type: 'start' });
    await idle();
    expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G0' } });
  });
});

describe('what discovery does', () => {
  let remote: string;
  let requests: AgentRequest<unknown>[];
  let files: string[][];
  const finding = (lane: string) => ({
    verified: [{ claim: `${lane} was looked at`, evidence: 'frontend/package.json' }],
    inferred: [{ claim: `${lane} guess`, basis: 'naming' }],
    unknown: [`${lane} open point`],
  });
  const agent: Agent = <T>(request: AgentRequest<T>): Promise<T> => {
    requests.push(request as AgentRequest<unknown>);
    if (request.prompt.includes('A person approved the requirements below')) return Promise.resolve(request.schema?.parse({ affected: true, rationale: 'CSV export is there already.' }) as T);
    files.push(readdirSync(join(request.cwd, 'frontend')).sort());
    const lane = /Your lane: ([^.]+)\./.exec(request.prompt)?.[1] ?? 'none';
    const answer = lane.startsWith('database') ? { ...finding(lane), database: 'oracle' } : finding(lane);
    return Promise.resolve((request.schema ? request.schema.parse(answer) : answer) as T);
  };
  const ctx = (): PhaseContext => ({
    doc: { id: 'I-0001', workspace_id: 'ws-1', title: 't', flow: 'brownfield', mode: 'live', requirements: 'Export links.' } as unknown as IterationDoc,
    phase: 'discovery' as PhaseName, generation: 1, inputs: {}, findings: null, signal: new AbortController().signal,
  });
  const runner = (configured = true) => discoveryRunner({
    dataDir: join(dataDir, 'data'), agent, guidelinesDir: fileURLToPath(new URL('../../guidelines', import.meta.url)),
    configFor: () => ({ repositories: configured ? { frontend: { remote, base: 'main', checks: [] } } : {} }),
  });

  beforeEach(async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'agentic-discovery-'));
    requests = [];
    files = [];
    remote = join(dataDir, 'source');
    mkdirSync(remote);
    writeFileSync(join(remote, 'package.json'), '{ "name": "links" }\n');
    await git(['init', '--quiet', '-b', 'main', remote]);
    const at = { gitDir: join(remote, '.git'), workTree: remote };
    await git(['add', '.'], at);
    await git(['commit', '--quiet', '-m', 'existing work'], at);
  });
  afterEach(() => rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  it('runs four independent lanes over the committed files, read-only', async () => {
    await runner().run(ctx());
    expect(requests).toHaveLength(4);
    expect(requests.every((r) => r.access === 'read')).toBe(true);
    expect(files).toEqual(Array.from({ length: 4 }, () => ['package.json']));
  });
  it('the baseline names the exact commit and keeps verified, inferred and unknown apart', async () => {
    const commit = (await git(['rev-parse', 'main'], { gitDir: join(remote, '.git') })).trim();
    const { content } = await runner().run(ctx());
    expect(content).toContain(`frontend: \`${commit}\``);
    expect(content).toMatch(/### Verified[\s\S]*was looked at \(frontend\/package.json\)/);
    expect(content).toMatch(/### Inferred, not verified[\s\S]*guess \(naming\)/);
    expect(content).toMatch(/### Unknown[\s\S]*open point/);
  });
  it('reports which database the application uses', async () => {
    expect((await runner().run(ctx())).baseline).toEqual({ database: 'oracle' });
  });
  it('says what it means for requirements that were approved before anyone read the code', async () => {
    const output = await runner().run({ ...ctx(), inputs: { requirements: '# REQ-001 Export links as CSV' } });
    expect(output.baseline).toEqual({ database: 'oracle', requirements: { affected: true, rationale: 'CSV export is there already.' } });
    expect(output.content).toContain('They have to change.');
    expect(requests).toHaveLength(5);
    expect(requests[4]?.prompt).toContain('REQ-001 Export links as CSV');
    expect(existsSync(requests[4]?.cwd ?? '')).toBe(false);
  });
  it('changes nothing in the existing repository and leaves no checkout behind', async () => {
    const at = { gitDir: join(remote, '.git') };
    const before = await git(['for-each-ref'], at);
    await runner().run(ctx());
    expect(await git(['for-each-ref'], at)).toBe(before);
    expect(readFileSync(join(remote, 'package.json'), 'utf8')).toBe('{ "name": "links" }\n');
    expect(requests.map((r) => existsSync(r.cwd))).toEqual([false, false, false, false]);
  });
  it('reads a remote that needs credentials with the ones the service holds for it', async () => {
    // The URL below resolves to the repository only when the environment from envFor is applied to git.
    const envFor = (url: string) => Promise.resolve(url === 'https://git.example.invalid/links.git'
      ? { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${remote.replaceAll('\\', '/')}.insteadOf`, GIT_CONFIG_VALUE_0: url }
      : {});
    await discoveryRunner({
      dataDir: join(dataDir, 'data'), agent, guidelinesDir: fileURLToPath(new URL('../../guidelines', import.meta.url)),
      configFor: () => ({ repositories: { frontend: { remote: 'https://git.example.invalid/links.git', base: 'main', checks: [] } } }),
      envFor,
    }).run(ctx());
    expect(requests).toHaveLength(4);
  });
  it('blocks when there is no existing repository to look at', async () => {
    await expect(runner(false).run(ctx())).rejects.toThrow(/existing repositories/);
  });
});
