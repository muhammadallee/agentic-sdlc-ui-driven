/** The Defect Fix flow: stages are left out only on a recorded assessment that a person confirms (plan sections 1.3 and 9, AC-10, AC-55). */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { simulatedRecommendation } from '../src/architecture/catalogue.ts';
import {
  openEngine,
  type Actor, type Command, type Engine, type PhaseContext, type PhaseName, type PhaseOutput,
} from '../src/index.ts';
import { createLiveRunner, type Agent, type AgentRequest } from '../src/live/runner.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
const key = () => ({ idempotency_key: randomUUID() });
const defect = { id: 'BUG-42', reproduction: 'Open the list and press Delete twice.', expected: 'The second press does nothing.' };
const unaffected = {
  specification: { affected: false, rationale: 'The specified behaviour is right; the code does not follow it.' },
  architecture: { affected: false, rationale: 'The fix stays inside one component.' },
};

let dataDir: string;
let engine: Engine;
let ws: string;
let id: string;
let calls: PhaseName[];
let impact: typeof unaffected;

const liveRunner = {
  run: (ctx: PhaseContext): Promise<PhaseOutput> => {
    calls.push(ctx.phase);
    const content = `# ${ctx.phase}\n`;
    if (ctx.phase === 'requirements') return Promise.resolve(ctx.doc.flow === 'defect_fix' ? { content, impact } : { content });
    if (ctx.phase === 'specify') return Promise.resolve({ content, questions: [] });
    if (ctx.phase === 'architecture_assess') return Promise.resolve({ content, recommendation: { ...simulatedRecommendation('rev'), simulated: false } });
    if (ctx.phase === 'verification') return Promise.resolve({ content, verification: { passed: true, findings: '' } });
    return Promise.resolve({ content });
  },
};

function create(flow: 'feature' | 'defect_fix'): string {
  return engine.createIteration(owner, { workspace_id: ws, title: 'Delete twice', flow, mode: 'live', requirements: 'Deleting twice shows an error.', ...(flow === 'defect_fix' ? { defect } : {}) }, key()).iteration_id;
}
const run = (command: Command) => engine.execute(owner, id, command, { ...key(), expected_revision: engine.getIteration(id).revision });
const approve = (gate: 'G1' | 'G2' | 'G3' | 'G4' | 'G5', omit?: ('specification' | 'architecture')[]) => run({ type: 'decide_gate', gate_id: gate, decision: { action: 'APPROVE', ...(omit ? { omit } : {}) } });
const idle = () => engine.runUntilIdle();
const doc = () => engine.getIteration(id);
const select = () => run({ type: 'select_architecture', selection: { backend: { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] }, frontend: { organization: 'feature_based_spa' } } });
async function toG1(flow: 'feature' | 'defect_fix' = 'defect_fix') {
  id = create(flow);
  run({ type: 'start' });
  await idle();
}
/** A finished feature, so the workspace has an approved architecture. */
async function deliveredFeature(): Promise<string> {
  await toG1('feature');
  approve('G1'); await idle();
  approve('G2'); await idle();
  select(); await idle();
  approve('G3'); await idle();
  approve('G4'); await idle();
  approve('G5'); await idle();
  expect(doc().state).toBe('COMPLETED');
  calls = [];
  return id;
}

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-defect-'));
  calls = [];
  impact = structuredClone(unaffected);
  engine = openEngine({ dataDir, liveRunner });
  ws = engine.createWorkspace(owner, { name: 'Links' }, key()).id;
});
afterEach(() => {
  engine.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('intake', () => {
  it('a defect needs its id, how to reproduce it and what should happen instead', () => {
    expect(() => engine.createIteration(owner, { workspace_id: ws, title: 'x', flow: 'defect_fix', requirements: 'x' }, key())).toThrow(/defect/);
    expect(() => engine.createIteration(owner, { workspace_id: ws, title: 'x', flow: 'defect_fix', requirements: 'x', defect: { ...defect, reproduction: ' ' } }, key())).toThrow(/reproduction/);
  });
  it('a feature does not take defect details', () => {
    expect(() => engine.createIteration(owner, { workspace_id: ws, title: 'x', flow: 'feature', requirements: 'x', defect }, key())).toThrow(/defect/);
  });
  it('the impact assessment is on record when G1 opens', async () => {
    await toG1();
    expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G1' }, impact: unaffected });
  });
});

describe('confirming a shorter flow', () => {
  it('approving G1 without saying anything runs every stage', async () => {
    await toG1();
    approve('G1'); await idle();
    expect(calls).toContain('specify');
    expect(doc().gate?.id).toBe('G2');
  });
  it('leaving out the specification goes straight to the architecture, and records who decided and why', async () => {
    await toG1();
    approve('G1', ['specification']); await idle();
    expect(calls).not.toContain('specify');
    expect(calls).not.toContain('clarify_apply');
    expect(doc().phases.specify.status).toBe('SKIPPED');
    expect(doc().gates.G2).toMatchObject({ status: 'NOT_APPLICABLE', actor_id: 'ali', rationale: unaffected.specification.rationale });
    expect(doc().waiting_for).toBe('architecture_selection');
  });
  it('leaving out both goes straight to planning, keeping the architecture of the last delivered iteration (AC-55)', async () => {
    const feature = await deliveredFeature();
    await toG1();
    approve('G1', ['specification', 'architecture']); await idle();
    expect(calls).toEqual(['requirements', 'planning']);
    expect(doc().gate?.id).toBe('G4');
    expect(doc().gates.G3).toMatchObject({ status: 'NOT_APPLICABLE', rationale: unaffected.architecture.rationale });
    expect(doc().inherited_architecture).toMatchObject({ iteration_id: feature, backend: { organization: 'feature_based' } });
  });
  it('the final gate is still required', async () => {
    await deliveredFeature();
    await toG1();
    approve('G1', ['specification', 'architecture']); await idle();
    approve('G4'); await idle();
    expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G5' } });
  });
});

describe('what cannot be left out', () => {
  it('a stage the assessment says is affected', async () => {
    impact.specification.affected = true;
    await toG1();
    expect(() => approve('G1', ['specification'])).toThrow(/assessment says the specification is affected/);
    expect(doc().state).toBe('WAITING_GATE');
    expect(doc().gates.G1).toBeUndefined();
  });
  it('the architecture, when this workspace has no approved one to keep', async () => {
    await toG1();
    expect(() => approve('G1', ['architecture'])).toThrow(/no approved architecture/);
  });
  it('anything, on a feature', async () => {
    await toG1('feature');
    expect(() => approve('G1', ['specification'])).toThrow(/only a defect fix/);
  });
  it('anything, at a gate other than G1', async () => {
    await toG1();
    approve('G1'); await idle();
    expect(() => approve('G2', ['architecture'])).toThrow(/only be decided at G1/);
  });
  it('anything, by someone who cannot approve a gate', async () => {
    await toG1();
    expect(() => engine.execute({ id: 'op', role: 'operator' }, id, { type: 'decide_gate', gate_id: 'G1', decision: { action: 'APPROVE', omit: ['specification'] } }, { ...key(), expected_revision: doc().revision })).toThrow(/may not|not allowed/);
  });
});

describe('changing your mind', () => {
  it('a Fix back to the requirements brings the left-out stages back', async () => {
    await deliveredFeature();
    await toG1();
    approve('G1', ['specification', 'architecture']); await idle();
    run({ type: 'decide_gate', gate_id: 'G4', decision: { action: 'FIX', target_phase: 'requirements', comment: 'This changes what Delete means.' } });
    await idle();
    expect(doc().gate?.id).toBe('G1');
    expect(doc().gates.G2).toBeUndefined();
    expect(doc().gates.G3).toBeUndefined();
    expect(doc().inherited_architecture ?? null).toBeNull();
    approve('G1'); await idle();
    expect(calls).toContain('specify');
    expect(doc().gate?.id).toBe('G2');
  });
});

describe('what the agents are told', () => {
  const requests: AgentRequest<unknown>[] = [];
  const replies: ((request: AgentRequest<unknown>) => unknown)[] = [];
  const agent: Agent = <T>(request: AgentRequest<T>): Promise<T> => {
    requests.push(request);
    const reply = replies.shift();
    if (!reply) return Promise.reject(new Error('unexpected agent call'));
    const value = reply(request);
    return Promise.resolve((request.schema ? request.schema.parse(value) : value) as T);
  };
  const runner = () => createLiveRunner({
    dataDir, agent, guidelinesDir: fileURLToPath(new URL('../../guidelines', import.meta.url)),
    specKitInit: async (dir) => {
      const { mkdirSync } = await import('node:fs');
      mkdirSync(join(dir, '.specify'), { recursive: true });
    },
  });
  const ctx = (phase: PhaseName, inputs: PhaseContext['inputs'] = {}): PhaseContext => ({ doc: doc(), phase, generation: 1, inputs, findings: null, signal: new AbortController().signal });
  beforeEach(async () => {
    requests.length = 0;
    replies.length = 0;
    await toG1();
  });

  it('the requirements agent gets the defect and is asked for the assessment', async () => {
    replies.push(() => ({ document: '# Requirements\n\nREQ-001', promises: [{ id: 'REQ-001', text: 'A link is saved.', broken_when: 'It is gone.' }], impact: unaffected, scope: { builds: 'both', reason: 'r', because: { backend: 'REQ-001', frontend: null }, data: { need: 'new', because: 'REQ-001' } } }));
    const output = await runner().run(ctx('requirements'));
    expect(output.impact).toEqual(unaffected);
    expect(requests[0]?.prompt).toContain('BUG-42');
    expect(requests[0]?.prompt).toContain('press Delete twice');
  });
  it('a feature is not asked for one', async () => {
    id = create('feature');
    replies.push(() => ({ document: '# Requirements\n\nREQ-001', promises: [{ id: 'REQ-001', text: 'A link is saved.', broken_when: 'It is gone.' }], scope: { builds: 'both', reason: 'r', because: { backend: 'REQ-001', frontend: null }, data: { need: 'new', because: 'REQ-001' } } }));
    expect((await runner().run(ctx('requirements'))).impact).toBeUndefined();
  });
  it('planning works without a specification phase, from the approved requirements, and asks for a regression test first', async () => {
    const { mkdirSync, writeFileSync, readFileSync } = await import('node:fs');
    const writes = (file: string) => (request: AgentRequest<unknown>) => {
      const feature = /SPECIFY_FEATURE_DIRECTORY=(\S+)/.exec(request.prompt)?.[1] ?? '';
      const target = join(request.cwd, feature, file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, `# ${file}\n`);
    };
    replies.push(writes('plan.md'), writes('checklists/requirements.md'), writes('tasks.md'), () => ({ findings: [] }), () => ({ work_packages: [{ id: 'WP-001', title: 'Guard delete', repository: 'frontend', depends_on: [], allowed_paths: ['src/**'], instructions: 'Add the test, then the guard.' }] }));
    await runner().run(ctx('planning', { requirements: '# Requirements\n\nREQ-001 A second Delete does nothing.\n' }));
    expect(readFileSync(join(dataDir, 'projects', ws, 'artifacts/iterations', id, 'spec.md'), 'utf8')).toContain('REQ-001 A second Delete does nothing.');
    expect(requests.at(-1)?.prompt).toContain('regression test that fails');
  });
});
