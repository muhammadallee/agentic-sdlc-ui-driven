/** How the engine drives a live iteration. The phase runner is scripted here; the real one has its own tests. */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { simulatedRecommendation } from '../src/architecture/catalogue.ts';
import { openCoordinator } from '../src/artifacts/coordinator.ts';
import { resultsOf } from '../src/results/results.ts';
import {
  openEngine, PhaseBlockedError,
  type Actor, type Command, type Engine, type EngineOptions, type PhaseContext, type PhaseName, type PhaseOutput,
} from '../src/index.ts';

const owner: Actor = { id: 'ali', role: 'owner' };

let dataDir: string;
let engine: Engine;
let id: string;
let calls: PhaseContext[];
let script: Partial<Record<PhaseName, (ctx: PhaseContext) => PhaseOutput | Promise<PhaseOutput>>>;

function defaultOutput(ctx: PhaseContext): PhaseOutput {
  const content = `# ${ctx.phase} by the runner, generation ${ctx.generation}\n`;
  if (ctx.phase === 'specify') return { content, questions: [] };
  if (ctx.phase === 'architecture_assess') return { content, recommendation: { ...simulatedRecommendation('rev'), simulated: false } };
  if (ctx.phase === 'verification') return { content, verification: { passed: true, findings: '' } };
  return { content };
}
const liveRunner = {
  run: async (ctx: PhaseContext): Promise<PhaseOutput> => {
    calls.push(ctx);
    return (script[ctx.phase] ?? defaultOutput)(ctx);
  },
};

function open(options: Partial<EngineOptions> = {}): void {
  engine = openEngine({ dataDir, liveRunner, ...options });
}
function create(mode?: 'live' | 'simulated'): string {
  const ws = engine.createWorkspace(owner, { name: 'Payments' }, { idempotency_key: randomUUID() });
  return engine.createIteration(owner, { workspace_id: ws.id, title: 'Bookmarks', flow: 'feature', requirements: 'Save and list bookmarks.', ...(mode ? { mode } : {}) }, { idempotency_key: randomUUID() }).iteration_id;
}
function run(command: Command) {
  return engine.execute(owner, id, command, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });
}
const approve = (gate: 'G1' | 'G2' | 'G3' | 'G4' | 'G5') => run({ type: 'decide_gate', gate_id: gate, decision: { action: 'APPROVE' } });
const idle = () => engine.runUntilIdle();
const doc = () => engine.getIteration(id);
const called = (phase: PhaseName) => calls.filter((c) => c.phase === phase);
const select = () => run({ type: 'select_architecture', selection: { backend: { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] }, frontend: { organization: 'feature_based_spa' } } });

async function toG1() {
  run({ type: 'start' });
  await idle();
}
async function toG4() {
  await toG1();
  approve('G1'); await idle();
  approve('G2'); await idle();
  select(); await idle();
  approve('G3'); await idle();
}

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'agentic-live-'));
  calls = [];
  script = {};
  open();
  id = create('live');
});
afterEach(() => {
  engine.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('the built page at the last review', () => {
  const commit = 'd'.repeat(40);
  const keep = () => {
    mkdirSync(join(dataDir, 'previews', id, commit), { recursive: true });
    writeFileSync(join(dataDir, 'previews', id, commit, 'index.html'), 'page');
  };
  async function toG5() {
    await toG4();
    approve('G4');
    await idle();
    expect(doc().gate?.id).toBe('G5');
  }

  it('can be opened while G5 waits, and not before or after', async () => {
    script.verification = (ctx) => { keep(); return { ...defaultOutput(ctx), page: { commit, problem: null } }; };
    await toG4();
    await expect(engine.openPreview(id)).rejects.toThrow('G5');
    approve('G4'); await idle();
    expect(engine.preview(id)).toEqual({ commit, problem: null });
    expect(await engine.openPreview(id)).toMatch(/^http:\/\/preview-/);
    run({ type: 'decide_gate', gate_id: 'G5', decision: { action: 'FIX', comment: 'Another colour.', target_phase: 'implementation' } });
    expect(engine.preview(id)).toBeNull();
    await expect(engine.openPreview(id)).rejects.toThrow();
  });
  it('says why it cannot be opened', async () => {
    script.verification = (ctx) => ({ ...defaultOutput(ctx), page: { commit, problem: 'The checks do not build it.' } });
    await toG5();
    expect(engine.preview(id)?.problem).toBe('The checks do not build it.');
    await expect(engine.openPreview(id)).rejects.toThrow('The checks do not build it.');
  });
  it('is described but not there on a computer that did not build it', async () => {
    script.verification = (ctx) => ({ ...defaultOutput(ctx), page: { commit, problem: null } });
    await toG5();
    expect(engine.preview(id)?.problem).toContain('not on this computer');
  });
  it('is still there after a restart, and gone once the iteration is over', async () => {
    script.verification = (ctx) => { keep(); return { ...defaultOutput(ctx), page: { commit, problem: null } }; };
    await toG5();
    engine.close(); open();
    expect(engine.preview(id)).toEqual({ commit, problem: null });
    approve('G5'); await idle();
    expect(doc().state).toBe('COMPLETED');
    engine.close(); open();
    expect(existsSync(join(dataDir, 'previews', id))).toBe(false);
  });
});

describe('what the approval of the plan covers', () => {
  const root = () => join(dataDir, 'projects', doc().workspace_id);
  const path = (file: string) => `projects/${doc().workspace_id}/artifacts/iterations/${id}/${file}`;
  const covered = () => Object.keys(doc().gate?.artifact_hashes ?? {}).filter((p) => p.startsWith('projects/')).sort();
  beforeEach(() => {
    script.planning = async (ctx) => {
      mkdirSync(root(), { recursive: true });
      const c = openCoordinator(root());
      for (const [name, kind, file] of [['SPEC', 'spec', 'spec.md'], ['RESEARCH', 'research', 'design/research.md'], ['DATAMODEL', 'data-model', 'design/data-model.md'], ['QUICKSTART', 'quickstart', 'design/quickstart.md'], ['CONTRACT', 'contract', 'design/contracts/api.yaml']] as const) {
        const artifact_id = `${name}-${id}`;
        const before = c.list().find((e) => e.artifact_id === artifact_id);
        const content = `${file}, generation ${ctx.generation}\n`;
        if (before) await c.replace(artifact_id, before.content_hash, content);
        else await c.register({ artifact_id, kind, canonical_path: `artifacts/iterations/${id}/${file}`, owner: 'spec-kit', scope: { type: 'iteration', iteration_id: id }, base_commit: '0'.repeat(40) }, content);
      }
      return defaultOutput(ctx);
    };
  });

  it('includes the research, data model, quickstart and contracts that Spec Kit wrote, at G4 only', async () => {
    await toG1();
    expect(covered()).toEqual([]);
    approve('G1'); await idle();
    approve('G2'); await idle();
    select(); await idle();
    approve('G3'); await idle();
    const files = ['design/contracts/api.yaml', 'design/data-model.md', 'design/quickstart.md', 'design/research.md'].map(path);
    expect(covered()).toEqual(files);
    expect(engine.specKitFiles(id).map((f) => f.path)).toEqual(expect.arrayContaining(files));
    expect(engine.gateViews(id).documents.map((d) => d.path)).toEqual(expect.arrayContaining(files));
    approve('G4');
    expect(Object.keys(doc().gates.G4?.artifact_hashes ?? {})).toEqual(expect.arrayContaining(files));
  });
  it('refuses the approval when one of them changed after the review opened', async () => {
    await toG4();
    writeFileSync(join(dataDir, path('design/data-model.md')), 'something else\n');
    expect(() => approve('G4')).toThrow();
    expect(doc().gates.G4).toBeUndefined();
  });
  it('waits for them to be read where artifacts have to be read first', async () => {
    engine.setPreferences(owner, { require_documents_viewed: true });
    id = engine.createIteration(owner, { workspace_id: doc().workspace_id, title: 'Read first', flow: 'feature', requirements: 'Save bookmarks.', mode: 'live' }, { idempotency_key: randomUUID() }).iteration_id;
    const read = (only: (p: string) => boolean) => { for (const d of engine.gateViews(id).documents) if (only(d.path)) engine.recordGateView(owner, id, d.path); };
    const all = () => true;
    await toG1(); read(all); approve('G1'); await idle();
    read(all); approve('G2'); await idle();
    select(); await idle(); read(all); approve('G3'); await idle();
    read((p) => !p.endsWith('research.md'));
    expect(() => approve('G4')).toThrow(/Read \S*design\/research\.md first/);
    read(all);
    expect(approve('G4')).toBeTruthy();
  });
  it('covers the new versions after a fix', async () => {
    await toG4();
    const before = doc().gate?.artifact_hashes[path('design/research.md')];
    run({ type: 'decide_gate', gate_id: 'G4', decision: { action: 'FIX', target_phase: 'planning', comment: 'again' } });
    await idle();
    const after = doc().gate?.artifact_hashes[path('design/research.md')];
    expect(after).toMatch(/^[0-9a-f]{64}$/);
    expect(after).not.toBe(before);
  });
});

describe('choosing the runner', () => {
  it('an iteration is simulated unless live is asked for, and a simulated one never calls the runner', async () => {
    id = create();
    expect(doc().mode).toBe('simulated');
    await toG1();
    expect(calls).toEqual([]);
  });
  it('a live iteration cannot be created when no runner is configured', () => {
    engine.close();
    engine = openEngine({ dataDir });
    expect(() => create('live')).toThrow(/live mode is not available/);
  });
  it('a live iteration found by an engine without a runner is blocked rather than simulated', async () => {
    run({ type: 'start' });
    engine.close();
    engine = openEngine({ dataDir });
    await idle();
    expect(doc()).toMatchObject({ state: 'BLOCKED', blocker: expect.stringContaining('live mode is not available') });
    expect(doc().artifacts).toEqual({});
  });
});

describe('what the runner is given and what is kept', () => {
  it("the runner's document is the artifact the gate is opened on", async () => {
    await toG1();
    const artifact = doc().artifacts.requirements;
    expect(readFileSync(join(dataDir, artifact?.path ?? ''), 'utf8')).toBe('# requirements by the runner, generation 1\n');
    expect(doc().gate?.artifact_hashes[artifact?.path ?? '']).toBe(artifact?.sha256);
  });
  it.each(['requirements', 'planning', 'verification'] as const)('blocks changed %s after approval before dispatch, even after restart', async (phase) => {
    if (phase === 'requirements') {
      await toG1();
      approve('G1');
    } else {
      await toG4();
      approve('G4');
      if (phase === 'verification') {
        await idle();
        approve('G5');
      }
    }
    const path = join(dataDir, doc().artifacts[phase]!.path);
    const original = readFileSync(path);
    const before = calls.length;
    engine.close();
    writeFileSync(path, 'edited after approval');
    open();
    await idle();
    expect(calls).toHaveLength(before);
    expect(doc()).toMatchObject({ state: 'BLOCKED', blocker: expect.stringContaining(phase) });
    writeFileSync(path, original);
    run({ type: 'unblock' });
    await idle();
    expect(calls.length).toBeGreaterThan(before);
  });
  it('later phases receive the current upstream documents', async () => {
    await toG1();
    approve('G1'); await idle();
    expect(called('specify')[0]?.inputs.requirements).toBe('# requirements by the runner, generation 1\n');
  });
  it('a Fix instruction reaches the phase that has to carry it out', async () => {
    await toG1();
    run({ type: 'decide_gate', gate_id: 'G1', decision: { action: 'FIX', target_phase: 'requirements', comment: 'Bookmarks must be private.' } });
    await idle();
    const second = called('requirements')[1];
    expect(second?.generation).toBe(2);
    expect(second?.doc.overrides?.at(-1)?.comment).toBe('Bookmarks must be private.');
  });
  it('events from a live iteration are not marked as simulated', async () => {
    await toG1();
    const events = engine.events(0).filter((e) => e.iteration_id === id);
    expect(events.length).toBeGreaterThan(3);
    expect(events.filter((e) => e.simulated)).toEqual([]);
  });
});

describe('questions and recommendations', () => {
  it('the person is asked the questions the specify phase raised', async () => {
    script.specify = () => ({ content: 'spec', questions: [{ id: 'Q1', question: 'Private or shared?', context: 'Not stated.', options: ['Private', 'Shared'], recommended: 'Private' }] });
    await toG1();
    approve('G1'); await idle();
    expect(doc()).toMatchObject({ state: 'WAITING_CLARIFICATION', waiting_for: 'questions' });
    expect(doc().questions?.items).toEqual([{ id: 'Q1', question: 'Private or shared?', context: 'Not stated.', options: ['Private', 'Shared'], recommended: 'Private', answer: null }]);
    run({ type: 'answer', question_id: 'Q1', answer: 'Shared' });
    await idle();
    expect(called('clarify_apply')[0]?.doc.questions?.items[0]?.answer?.text).toBe('Shared');
  });
  it('no questions means nobody is asked anything', async () => {
    await toG1();
    approve('G1'); await idle();
    expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G2' } });
  });
  it('the architecture choice offered is the one the runner recommended', async () => {
    script.architecture_assess = () => {
      const rec = simulatedRecommendation('rev');
      return { content: 'assessment', recommendation: { ...rec, simulated: false, backend: { ...rec.backend, rationale: 'Few workflows, one team.' } } };
    };
    await toG1();
    approve('G1'); await idle();
    approve('G2'); await idle();
    expect(doc()).toMatchObject({ waiting_for: 'architecture_selection', architecture: { recommendation: { simulated: false, backend: { rationale: 'Few workflows, one team.' } } } });
  });
  it('an assessment without a recommendation is a failed attempt, never a made-up recommendation', async () => {
    script.architecture_assess = () => ({ content: 'assessment' });
    await toG1();
    approve('G1'); await idle();
    approve('G2'); await idle();
    expect(doc().state).toBe('BLOCKED');
    expect(doc().architecture).toBeNull();
  });
});

describe('verification', () => {
  it('a failed verification starts another counted pass, and that pass is told what failed', async () => {
    script.verification = (ctx) => ctx.generation === 1
      ? { content: 'report 1', verification: { passed: false, findings: 'BookmarkServiceTest.savesDuplicate fails' } }
      : { content: 'report 2', verification: { passed: true, findings: '' } };
    await toG4();
    approve('G4'); await idle();
    expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G5' }, passes: { used: 2 } });
    expect(called('implementation').map((c) => c.findings)).toEqual([null, 'BookmarkServiceTest.savesDuplicate fails']);
  });
  it('a verification phase that reports no verdict is a failed attempt, not a pass', async () => {
    script.verification = () => ({ content: 'looks fine to me' });
    await toG4();
    approve('G4'); await idle();
    expect(doc().state).toBe('BLOCKED');
    expect(doc().gate).toBeNull();
  });
});

describe('failures', () => {
  it('a problem only a person can solve blocks at once, without retrying', async () => {
    script.requirements = () => {
      throw new PhaseBlockedError('The agent reached its spending limit of $2.');
    };
    await toG1();
    expect(doc()).toMatchObject({ state: 'BLOCKED', blocker: expect.stringContaining('spending limit') });
    expect(called('requirements')).toHaveLength(1);
  });
  it('after a person unblocks it, the phase runs again', async () => {
    script.requirements = () => {
      throw new PhaseBlockedError('The agent reached its spending limit of $2.');
    };
    await toG1();
    script = {};
    run({ type: 'unblock' });
    await idle();
    expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G1' } });
  });
  it('an ordinary error is retried only up to the attempt limit', async () => {
    let attempt = 0;
    script.requirements = () => {
      // Different each time: the same failure twice in a row stops earlier than the limit.
      throw new Error(`connection reset after ${++attempt}s`);
    };
    await toG1();
    expect(doc().state).toBe('BLOCKED');
    expect(called('requirements')).toHaveLength(engine.policy.limits.max_job_attempts);
  });
  it('output that was saved before the engine failed is reused, so the model is not paid twice', async () => {
    engine.close();
    let failures = 0;
    open({ hooks: { afterSideEffect: () => {
      if (failures++ === 0) throw new Error('died before the commit');
    } } });
    await toG1();
    expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G1' } });
    expect(called('requirements')).toHaveLength(1);
  });
});

describe('stopping', () => {
  it('canceling the iteration aborts the run in progress', async () => {
    let aborted = false;
    script.requirements = (ctx) => new Promise((_, reject) => {
      ctx.signal.addEventListener('abort', () => {
        aborted = true;
        reject(new Error('aborted'));
      });
    });
    run({ type: 'start' });
    const running = idle();
    await new Promise((r) => setTimeout(r, 100));
    run({ type: 'cancel' });
    await running;
    expect(aborted).toBe(true);
    expect(doc().state).toBe('CANCELED');
  });
  it('pausing lets the run in progress finish and keeps its output', async () => {
    let release: () => void = () => undefined;
    script.requirements = (ctx) => new Promise((resolve) => {
      release = () => resolve(defaultOutput(ctx));
    });
    run({ type: 'start' });
    const running = idle();
    await new Promise((r) => setTimeout(r, 100));
    run({ type: 'pause' });
    release();
    await running;
    expect(doc()).toMatchObject({ state: 'PAUSED', phases: { requirements: { status: 'SUCCEEDED' } } });
  });
});

describe('after the last unattended pass (AC-13)', () => {
  const failing = () => ({ content: 'report', verification: { passed: false, findings: 'deleteBookmark is not implemented' } });
  async function exhausted() {
    script.verification = failing;
    await toG4();
    approve('G4');
    await idle();
  }
  it('three failed passes stop the iteration for a person, and no fourth pass starts', async () => {
    await exhausted();
    expect(doc()).toMatchObject({ state: 'MANUAL_FIX_REQUIRED', passes: { used: 3, max: 3 }, findings: 'deleteBookmark is not implemented' });
    expect(called('implementation')).toHaveLength(3);
  });
  it('capturing a manual fix verifies again without running implementation', async () => {
    await exhausted();
    script = {};
    run({ type: 'capture_fix' });
    await idle();
    expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G5' }, passes: { used: 3 } });
    expect(called('implementation')).toHaveLength(3);
    expect(called('verification')).toHaveLength(4);
  });
  it('a manual fix that does not fix it comes back to the person', async () => {
    await exhausted();
    run({ type: 'capture_fix' });
    await idle();
    expect(doc().state).toBe('MANUAL_FIX_REQUIRED');
    expect(called('implementation')).toHaveLength(3);
  });
  it('one more unattended pass happens only when a person grants it, and it is counted', async () => {
    await exhausted();
    run({ type: 'authorize_new_run' });
    await idle();
    expect(doc()).toMatchObject({ state: 'MANUAL_FIX_REQUIRED', passes: { used: 4, max: 4 } });
    expect(called('implementation')).toHaveLength(4);
    const granted = engine.events(0).filter((e) => e.type === 'manual_fix.new_run_authorized');
    expect(granted.map((e) => e.actor.id)).toEqual(['ali']);
  });
  it.each(['operator', 'viewer', 'worker'] as const)('a %s cannot grant another pass', async (role) => {
    await exhausted();
    expect(() => engine.execute({ id: 'x', role }, id, { type: 'authorize_new_run' }, { idempotency_key: randomUUID(), expected_revision: doc().revision })).toThrow(/may not/);
  });
  it.each(['capture_fix', 'authorize_new_run'] as const)('%s is refused when the iteration is not waiting for a manual fix', async (type) => {
    await toG1();
    expect(() => run({ type })).toThrow();
    expect(doc().state).toBe('WAITING_GATE');
  });
});

describe('fixing by hand in GitLab', () => {
  const failing = () => ({ content: 'report', verification: { passed: false, findings: 'deleteBookmark is not implemented' } });
  const repository = { role: 'frontend' as const, branch: 'feature-agentic/i-0001', local_head: 'a'.repeat(40), remote_head: 'a'.repeat(40), state: 'in_sync' as const, web: null };
  let seen: string[];
  const service = {
    status: () => Promise.resolve([repository]),
    publish: () => { seen.push('publish'); return Promise.resolve([repository]); },
    importRemote: () => { seen.push('import'); return Promise.resolve([{ role: 'frontend' as const, from: 'a'.repeat(40), to: 'b'.repeat(40), commits: [{ sha: 'b'.repeat(40), author: 'Pat', title: 'Fix it' }] }]); },
  };
  async function stopped() {
    engine.close();
    open({ manualFix: service });
    seen = [];
    id = create('live');
    script.verification = failing;
    await toG4();
    approve('G4');
    await idle();
    expect(doc().state).toBe('MANUAL_FIX_REQUIRED');
  }
  const asOperator = { id: 'sam', role: 'operator' as const };
  const eventsOf = (type: string) => engine.events(0, 500).filter((e) => e.type === type);

  it('reports where the branches stand, and nothing on a service that cannot', async () => {
    await stopped();
    expect(await engine.manualFixStatus(id)).toEqual([repository]);
    engine.close();
    open();
    expect(await engine.manualFixStatus(id)).toEqual([]);
  });
  it('publishing and importing are recorded with who did them and what came in', async () => {
    await stopped();
    await engine.publishManualFix(asOperator, id);
    const imported = await engine.importManualFix(asOperator, id);
    expect(imported[0]?.commits).toHaveLength(1);
    expect(seen).toEqual(['publish', 'import']);
    expect(eventsOf('manual_fix.published')[0]).toMatchObject({ actor: asOperator, iteration_id: id });
    expect(eventsOf('manual_fix.imported')[0]?.data).toMatchObject({ repositories: [{ role: 'frontend', commits: [{ author: 'Pat', title: 'Fix it' }] }] });
  });
  it('only an owner or an operator may do either', async () => {
    await stopped();
    await expect(engine.publishManualFix({ id: 'vic', role: 'viewer' }, id)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(engine.importManualFix({ id: 'ann', role: 'approver' }, id)).rejects.toMatchObject({ code: 'forbidden' });
    expect(seen).toEqual([]);
  });
  it('only while the iteration is waiting for a manual fix', async () => {
    engine.close();
    open({ manualFix: service });
    seen = [];
    id = create('live');
    await toG1();
    await expect(engine.publishManualFix(owner, id)).rejects.toMatchObject({ code: 'conflict' });
    await expect(engine.importManualFix(owner, id)).rejects.toMatchObject({ code: 'conflict' });
    expect(seen).toEqual([]);
  });
});

describe('facts that would change the architecture', () => {
  const question = (id: string) => ({ id, question: `${id}?`, context: '', options: ['a', 'b'], recommended: 'a' });
  const toArchitecture = async () => {
    await toG1();
    approve('G1'); await idle();
    approve('G2'); await idle();
  };
  const assessed = (questions: ReturnType<typeof question>[], topology: string): PhaseOutput => {
    const rec = simulatedRecommendation('rev');
    return { content: `# ${topology}\n`, recommendation: { ...rec, simulated: false, topology: { ...rec.topology, recommended: topology } }, questions };
  };
  it('are asked before the choice, and the answers reach one more assessment, which cannot ask again', async () => {
    id = create('live');
    script.architecture_assess = (ctx) => (ctx.doc.architecture_questions ? assessed([question('A9')], 'microservices') : assessed([question('A1'), question('A2')], 'modular_monolith'));
    await toArchitecture();
    expect(doc()).toMatchObject({ state: 'WAITING_CLARIFICATION', waiting_for: 'architecture_questions' });
    expect(() => select()).toThrow(/not waiting for an architecture selection/);
    run({ type: 'answer', question_id: 'A1', answer: 'b' }); await idle();
    expect(called('architecture_assess')).toHaveLength(1);
    // The questions are still there after the service was stopped.
    engine.close(); open();
    run({ type: 'answer', question_id: 'A2', answer: 'a' }); await idle();
    expect(called('architecture_assess')).toHaveLength(2);
    expect(called('architecture_assess').at(-1)?.doc.architecture_questions?.map((q) => q.answer?.text)).toEqual(['b', 'a']);
    expect(doc()).toMatchObject({ waiting_for: 'architecture_selection', architecture: { recommendation: { topology: { recommended: 'microservices' } } } });
    expect(doc().phases.architecture_assess.generation).toBe(2);
  });
  it('are not asked when nothing would change', async () => {
    id = create('live');
    script.architecture_assess = () => assessed([], 'modular_monolith');
    await toArchitecture();
    expect(doc().waiting_for).toBe('architecture_selection');
    select(); await idle();
    expect(doc().gate?.id).toBe('G3');
  });
  it('are not asked again when only the design is corrected', async () => {
    id = create('live');
    script.architecture_assess = (ctx) => assessed(ctx.doc.architecture_questions ? [] : [question('A1')], 'modular_monolith');
    await toArchitecture();
    run({ type: 'answer', question_id: 'A1', answer: 'a' }); await idle();
    select(); await idle();
    run({ type: 'decide_gate', gate_id: 'G3', decision: { action: 'FIX', comment: 'Other design', target_phase: 'architecture_design' } }); await idle();
    expect(called('architecture_assess')).toHaveLength(2);
    expect(doc().gate?.id).toBe('G3');
  });
});

describe('a result for every requirement', () => {
  const promises = [{ id: 'REQ-001', text: 'A bookmark is kept.', broken_when: 'It is gone.' }, { id: 'REQ-002', text: 'Tags are shown.', broken_when: 'None appear.' }];
  const about = { checks_sha: 'checks', code: 'frontend:tree' };
  beforeEach(() => {
    script.requirements = (ctx) => ({ ...defaultOutput(ctx), promises });
    script.verification = (ctx) => ({
      ...defaultOutput(ctx),
      results: { ...about, requirements: resultsOf(promises, { ...about, approved: true, at: '2027-01-02T10:00:00.000Z', reports: [{ repository: 'frontend', tests: [{ name: 'REQ-001 kept', place: 'a', outcome: 'passed', requirements: ['REQ-001'] }] }] }) },
    });
  });
  const toG5 = async () => { await toG4(); approve('G4'); await idle(); expect(doc().gate?.id).toBe('G5'); };
  const values = () => engine.results(id).current.map((r) => [r.requirement_id, r.value]);
  const judge = (value: 'shown' | 'failed' | 'unknown', requirement_id = 'REQ-002') => run({ type: 'set_result', requirement_id, value, note: 'I looked at it myself.' });

  it('is not known before the code was checked, and is there at the last review', async () => {
    await toG1();
    expect(engine.results(id)).toMatchObject({ recorded: true, current: [{ text: 'A bookmark is kept.', reason: 'The finished code was not checked yet.' }, {}], history: [] });
    approve('G1'); await idle(); approve('G2'); await idle(); select(); await idle(); approve('G3'); await idle(); approve('G4'); await idle();
    expect(engine.results(id).current.map((r) => r.reason)).toEqual(['Its test passed, but nobody tried whether it notices when the requirement is broken.', 'No test names it.']);
    expect(engine.runRecord(id).unknown_requirements).toBe(2);
  });
  it('can be set by a person at the last review only, with a note, and stays readable as theirs', async () => {
    await toG4();
    expect(() => judge('shown')).toThrow(/last review/);
    approve('G4'); await idle();
    judge('shown');
    expect(values()).toEqual([['REQ-001', 'unknown'], ['REQ-002', 'shown']]);
    expect(engine.results(id).current[1]?.set_by).toEqual({ actor_id: 'ali', note: 'I looked at it myself.' });
    expect(engine.results(id).history).toHaveLength(1);
    expect(() => judge('shown', 'REQ-009')).toThrow(/REQ-009/);
  });
  it.each(['operator', 'viewer', 'worker', 'engine'] as const)('cannot be set by the role %s', async (role) => {
    await toG5();
    expect(() => engine.execute({ id: 'x', role }, id, { type: 'set_result', requirement_id: 'REQ-002', value: 'shown', note: 'n' }, { idempotency_key: randomUUID(), expected_revision: doc().revision })).toThrow();
    expect(values()[1]).toEqual(['REQ-002', 'unknown']);
  });
  it('becomes history when the work is sent back', async () => {
    await toG5();
    judge('shown');
    script.verification = (ctx) => ({ ...defaultOutput(ctx), results: { ...about, code: 'frontend:other', requirements: resultsOf(promises, { ...about, code: 'frontend:other', approved: true, at: 'later', reports: [{ repository: 'frontend', tests: [] }] }) } });
    run({ type: 'decide_gate', gate_id: 'G5', decision: { action: 'FIX', target_phase: 'implementation', comment: 'again' } });
    await idle();
    expect(values()).toEqual([['REQ-001', 'unknown'], ['REQ-002', 'unknown']]);
    expect(engine.results(id).history).toHaveLength(3);
  });
  it('travels with the iteration in a package', async () => {
    await toG5();
    judge('failed');
    run({ type: 'pause' });
    const before = engine.results(id);
    const { bytes } = await engine.exportPackage(owner, id);
    const other = mkdtempSync(join(tmpdir(), 'agentic-live-other-'));
    const target = openEngine({ dataDir: other, liveRunner });
    try {
      await target.importPackage(owner, bytes);
      expect(target.results(id)).toEqual(before);
    } finally {
      target.close();
      rmSync(other, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
  it('is not recorded for an iteration without promises', async () => {
    delete script.requirements;
    await toG1();
    expect(engine.results(id)).toEqual({ recorded: false, current: [], history: [] });
    expect(engine.runRecord(id).unknown_requirements).toBeNull();
  });
});
