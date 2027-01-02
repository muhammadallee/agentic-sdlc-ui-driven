/**
 * The M3 vertical slice: one live feature iteration from intake to completed.
 * Real engine, journal, runners, coordinator, Spec Kit adapter, git and GitLab client.
 * The model is scripted and GitLab is the in-memory fake.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openEngine, type Actor, type Command, type Engine } from '../src/index.ts';
import type { Agent, AgentRequest } from '../src/live/runner.ts';
import { createLiveService } from '../src/live/service.ts';
import { startFakeGitLab, type FakeGitLab } from './fixtures/fake-gitlab.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
const guidelinesDir = fileURLToPath(new URL('../../guidelines', import.meta.url));

let tmp: string;
let dataDir: string;
let gl: FakeGitLab;
let engine: Engine;
let remote: string;
let id: string;
let agentCalls: string[];

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' }).trim();
}
function write(dir: string, path: string, content: string) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

/** Plays the model: recognises each prompt and does what a competent agent would. */
function scripted(request: AgentRequest<unknown>): unknown {
  const p = request.prompt;
  const note = (name: string) => agentCalls.push(name);
  const feature = (file: string) => `specs/${id}/${file}`;
  if (p.startsWith('/speckit-specify')) {
    note('specify');
    write(request.cwd, feature('spec.md'), '# Spec\n\nPeople save links.\n');
  } else if (p.startsWith('/speckit-clarify') && p.includes('EXTRACTION')) {
    note('find questions');
    return { questions: [{ id: 'Q1', question: 'Private or shared?', context: 'Not stated.', options: ['Private', 'Shared'], recommended: 'Private' }] };
  } else if (p.startsWith('/speckit-clarify')) {
    note('apply answers');
    appendFileSync(join(request.cwd, feature('spec.md')), '\n## Clarifications\n\n- Private\n');
  } else if (p.startsWith('/speckit-plan')) {
    note('plan');
    write(request.cwd, feature('plan.md'), '# Plan\n\nOne page.\n');
  } else if (p.startsWith('/speckit-checklist')) {
    agentCalls.push('checklist');
    write(request.cwd, feature('checklists/requirements.md'), '# Requirements checklist\n\n- [ ] CHK001 Is the empty state described?\n');
  } else if (p.startsWith('/speckit-tasks')) {
    note('tasks');
    write(request.cwd, feature('tasks.md'), '# Tasks\n\n- [ ] T001 Link list\n');
  } else if (p.startsWith('/speckit-analyze')) {
    note('analyze');
    return { findings: [] };
  } else if (p.startsWith('/speckit-converge')) {
    note('converge');
    return { remaining: [] };
  } else if (p.includes('Turn the intake below into a requirements document')) {
    note('requirements');
    return { document: '# Requirements\n\nREQ-001 A person can see their saved links.', promises: [{ id: 'REQ-001', text: 'A link is saved.', broken_when: 'It is gone.' }], scope: { builds: 'both', reason: 'r', because: { backend: 'REQ-001', frontend: null }, data: { need: 'new', because: 'REQ-001' } } };
  } else if (p.includes('Recommend a backend organisation')) {
    note('assess');
    return {
      backend: { recommended: 'feature_based', rationale: 'Small.', evidence: ['REQ-001'], dependency_rules: [] },
      topology: { recommended: 'modular_monolith', rationale: 'One team.' },
      patterns: { recommended: [] },
      frontend: { recommended: 'feature_based_spa', rationale: 'One screen.', evidence: ['REQ-001'], dependency_rules: [] },
      missing_information: [], decisive_questions: [],
    };
  } else if (p.includes('A person selected this architecture')) {
    note('design');
    return { document: '# Design', adrs: [{ title: 'Feature folders', context: 'c', decision: 'd', alternatives: 'a', consequences: 'q', related_requirements: 'REQ-001' }], services: [{ service_id: null, name: 'Links', description: 'Keeps saved links.', capabilities: [], directory: '', contract_path: 'openapi.json', security: 'None.', openapi: { openapi: '3.1.0', info: { title: 'Links', version: '1' }, paths: { '/links': { get: { summary: 'Saved links' } } } } }] };
  } else if (p.includes('Split the tasks below into work packages')) {
    note('work packages');
    return { work_packages: [{ id: 'WP-001', title: 'Link list', repository: 'frontend', depends_on: [], allowed_paths: ['src/**'], instructions: 'Build the link list.' }] };
  } else if (p.includes('Implement work package WP-001')) {
    note('implement');
    write(request.cwd, 'src/links.js', 'export const links = [];\n');
  } else {
    throw new Error(`unscripted prompt: ${p.slice(0, 300)}`);
  }
  return undefined;
}
const agent: Agent = <T>(request: AgentRequest<T>): Promise<T> => {
  try {
    const value = scripted(request as AgentRequest<unknown>);
    return Promise.resolve((request.schema ? request.schema.parse(value) : value) as T);
  } catch (e) {
    return Promise.reject(e as Error);
  }
};

function run(command: Command) {
  return engine.execute(owner, id, command, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });
}
const approve = (gate: 'G1' | 'G2' | 'G3' | 'G4' | 'G5') => run({ type: 'decide_gate', gate_id: gate, decision: { action: 'APPROVE' } });
const idle = () => engine.runUntilIdle();
const doc = () => engine.getIteration(id);

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'agentic-slice-'));
  dataDir = join(tmp, 'data');
  gl = await startFakeGitLab();
  agentCalls = [];
  const seed = join(tmp, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q', '-b', 'main');
  write(seed, 'README.md', 'frontend\n');
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'seed');
  remote = join(tmp, 'frontend.git');
  git(tmp, 'clone', '-q', '--bare', seed, remote);

  gl.addGroup('acme');
  const service = createLiveService({
    dataDir, guidelinesDir, agent,
    tokenFor: () => Promise.resolve(gl.token),
    specKitInit: (dir) => {
      mkdirSync(join(dir, '.specify'), { recursive: true });
      return Promise.resolve();
    },
  });
  engine = openEngine({
    dataDir, guidelinesDir, liveRunner: service.runner,
    gitlab: {
      tokenFor: () => Promise.resolve(gl.token),
      pushMaster: (url) => {
        gl.projects.get(new URL(url).pathname.slice(1).replace(/\.git$/, ''))?.branches.set('master', '1'.repeat(40));
        return Promise.resolve();
      },
    },
  });
  service.attach(engine);

  const ws = engine.createWorkspace(owner, { name: 'Links' }, { idempotency_key: randomUUID() });
  const input = { base_url: gl.url, parent_group: 'acme', group: 'links', create_group_if_missing: true, projects: [{ role: 'orchestration', path: 'agentic-sdlc' }, { role: 'frontend', path: 'links-web' }] };
  const plan = await engine.gitlab.preview(owner, ws.id, input);
  await engine.gitlab.apply(owner, ws.id, { ...input, confirm: plan.hash });
  write(dataDir, `config/workspaces/${ws.id}.json`, JSON.stringify({
    repositories: { frontend: { remote, base: 'main', checks: [[process.execPath, '-e', "process.exit(require('fs').existsSync('src/links.js') ? 0 : 1)"]] } },
  }));
  id = engine.createIteration(owner, { workspace_id: ws.id, title: 'Saved links', flow: 'feature', mode: 'live', requirements: 'Show my saved links.' }, { idempotency_key: randomUUID() }).iteration_id;
});
afterEach(async () => {
  engine.close();
  await gl.close();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

it('after three failed passes, only what a person really pushed gets verified and published', async () => {
  const ws = doc().workspace_id;
  write(dataDir, `config/workspaces/${ws}.json`, JSON.stringify({
    repositories: { frontend: { remote, base: 'main', checks: [[process.execPath, '-e', "process.exit(require('fs').readFileSync('src/links.js', 'utf8').includes('docs') ? 0 : 1)"]] } },
  }));
  run({ type: 'start' });
  await idle();
  approve('G1');
  await idle();
  run({ type: 'answer', question_id: 'Q1', answer: 'Private' });
  await idle();
  approve('G2');
  await idle();
  run({ type: 'select_architecture', selection: { backend: { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] }, frontend: { organization: 'feature_based_spa' } } });
  await idle();
  approve('G3');
  await idle();
  approve('G4');
  await idle();
  // The second pass failed exactly as the first did, so the third is only paid for once a person says so.
  expect(doc()).toMatchObject({ state: 'BLOCKED', passes: { used: 2, max: 3 }, blocker: expect.stringContaining('Pass 2 failed in the same way as pass 1') });
  run({ type: 'unblock', note: 'Try once more.' });
  await idle();
  expect(doc()).toMatchObject({ state: 'MANUAL_FIX_REQUIRED', passes: { used: 3, max: 3 } });
  expect(agentCalls.filter((c) => c === 'implement')).toHaveLength(3);
  expect(agentCalls).not.toContain('converge');

  // Saying a fix was pushed does not make it so.
  run({ type: 'capture_fix' });
  await idle();
  expect(doc()).toMatchObject({ state: 'MANUAL_FIX_REQUIRED', passes: { used: 3 } });
  expect(agentCalls.filter((c) => c === 'implement')).toHaveLength(3);

  // A person clones the iteration's repository, fixes the code and pushes it back.
  const work = join(tmp, 'person');
  git(tmp, 'clone', '-q', '--branch', 'feature-agentic/i-0001', join(dataDir, 'repositories', ws, id, 'frontend.git'), work);
  write(work, 'src/links.js', "export const links = ['docs'];\n");
  git(work, 'commit', '-q', '-am', 'fix: show the docs link');
  git(work, 'push', '-q', 'origin', 'feature-agentic/i-0001');
  const fix = git(work, 'rev-parse', 'HEAD');

  run({ type: 'capture_fix' });
  await idle();
  expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G5' }, passes: { used: 3 } });
  expect(agentCalls.filter((c) => c === 'implement')).toHaveLength(3);

  approve('G5');
  await idle();
  expect(doc()).toMatchObject({ state: 'BLOCKED', blocker: expect.stringContaining('to be merged') });
  expect(git(remote, 'rev-parse', 'feature-agentic/i-0001')).toBe(fix);
}, 180_000);

it('a feature goes from intake to a merged, pipeline-verified branch', async () => {
  run({ type: 'start' });
  await idle();
  expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G1' } });

  approve('G1');
  await idle();
  expect(doc()).toMatchObject({ state: 'WAITING_CLARIFICATION', waiting_for: 'questions' });

  run({ type: 'answer', question_id: 'Q1', answer: 'Private' });
  await idle();
  expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G2' } });

  approve('G2');
  await idle();
  expect(doc()).toMatchObject({ waiting_for: 'architecture_selection' });

  run({ type: 'select_architecture', selection: { backend: { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] }, frontend: { organization: 'feature_based_spa' } } });
  await idle();
  expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G3' } });

  approve('G3');
  await idle();
  expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G4' } });
  expect(agentCalls).not.toContain('implement');

  approve('G4');
  await idle();
  expect(doc()).toMatchObject({ state: 'WAITING_GATE', gate: { id: 'G5' }, passes: { used: 1 } });
  // Nothing has left the machine before the final gate.
  expect(() => git(remote, 'rev-parse', '--verify', 'feature-agentic/i-0001')).toThrow();
  expect(gl.mergeRequests).toEqual([]);

  approve('G5');
  await idle();
  expect(doc()).toMatchObject({ state: 'BLOCKED', blocker: expect.stringContaining('to be merged') });
  expect(git(remote, 'show', 'feature-agentic/i-0001:src/links.js')).toBe('export const links = [];');
  // The repository had neither file, so both are in what the person reviews (AC-04).
  for (const file of ['CLAUDE.md', 'AGENTS.md']) expect(git(remote, 'show', `feature-agentic/i-0001:${file}`)).toContain('`acme/links/agentic-sdlc`');
  expect(gl.mergeRequests).toMatchObject([{ source_branch: 'feature-agentic/i-0001', target_branch: 'main', state: 'opened' }]);

  // A person merges in GitLab, and its pipeline goes green.
  const mr = gl.mergeRequests[0];
  if (mr) Object.assign(mr, { state: 'merged', commits: [git(remote, 'rev-parse', 'feature-agentic/i-0001')] });
  gl.pipelines.push({ id: 1, project_id: mr?.project_id ?? 0, sha: git(remote, 'rev-parse', 'feature-agentic/i-0001'), status: 'success' });
  run({ type: 'unblock' });
  await idle();
  expect(doc().state).toBe('COMPLETED');

  expect(agentCalls).toEqual(['requirements', 'specify', 'find questions', 'apply answers', 'assess', 'design', 'plan', 'checklist', 'tasks', 'analyze', 'work packages', 'implement', 'converge']);
  expect(engine.events(0).filter((e) => e.iteration_id === id && e.simulated)).toEqual([]);
}, 180_000);
