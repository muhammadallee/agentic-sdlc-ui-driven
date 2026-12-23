/** What a simulated iteration produces: readable artifacts, code that works and a pipeline that would pass. */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { openEngine, type Actor, type Command, type Engine, type IterationDoc } from '../src/index.ts';
import { scopeFromText } from '../src/engine/scope.ts';
import { simulatedChanges, simulatedFiles } from '../src/engine/simulation.ts';
import { unzip } from '../src/platform/zip.ts';

const owner: Actor = { id: 'ali', role: 'owner' };
let dir: string;
let engine: Engine;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'agentic-simulation-')); engine = openEngine({ dataDir: dir }); });
afterEach(() => { engine.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

function create(requirements: string, more: Record<string, unknown> = {}): string {
  const ws = engine.createWorkspace(owner, { name: 'Links' }, { idempotency_key: randomUUID() }).id;
  return engine.createIteration(owner, { workspace_id: ws, title: 'Save links', flow: 'feature', requirements, ...more }, { idempotency_key: randomUUID() }).iteration_id;
}
const send = (id: string, command: Command) => engine.execute(owner, id, command, { idempotency_key: randomUUID(), expected_revision: engine.getIteration(id).revision });
/** Takes an iteration to the state, answering everything on the way. */
async function until(id: string, done: (doc: IterationDoc) => boolean): Promise<IterationDoc> {
  if (engine.getIteration(id).state === 'READY') send(id, { type: 'start' });
  for (let i = 0; i < 40; i++) {
    await engine.runUntilIdle();
    const doc = engine.getIteration(id);
    if (done(doc) || doc.state === 'COMPLETED') return doc;
    if (doc.waiting_for === 'questions') for (const q of doc.questions?.items ?? []) send(id, { type: 'answer', question_id: q.id, answer: q.recommended });
    else if (doc.waiting_for === 'architecture_selection') {
      const rec = doc.architecture?.recommendation;
      send(id, { type: 'select_architecture', selection: {
        ...(rec?.backend ? { backend: { organization: rec.backend.recommended, topology: rec.topology?.recommended, optional_patterns: [] } } : {}),
        ...(rec?.frontend ? { frontend: { organization: rec.frontend.recommended } } : {}),
      } });
    } else if (doc.gate) send(id, { type: 'decide_gate', gate_id: doc.gate.id, decision: { action: 'APPROVE' } });
  }
  throw new Error('the iteration did not get there');
}

describe('the scope read from requirements', () => {
  it.each([
    ['Staff can save links and delete them.', 'both'],
    ['A page where staff save links, and an API behind it.', 'both'],
    ['Expose a REST API with an endpoint to save links.', 'backend'],
    ['Staff save links. No UI is needed.', 'backend'],
    ['Add an endpoint to the existing API.', 'backend'],
    ['API only: save links.', 'backend'],
    ['A static page that lists the opening hours.', 'frontend'],
    ['Show the links on a page. It uses the existing API.', 'frontend'],
    ['Frontend only: a dark theme.', 'frontend'],
    ['An API with no database.', 'backend'],
    ['Show the links on a page. Do not create a backend.', 'frontend'],
    ['A page with a form, consuming our existing API.', 'frontend'],
    ['A dashboard that calls the existing API endpoints.', 'frontend'],
    ["Save links over REST. We don't need a user interface.", 'backend'],
    ['An endpoint to save links. Do not change the frontend.', 'backend'],
    // Work on the other part is asked for too, so nothing is left out.
    ['Build a frontend consuming the existing API and add a new endpoint.', 'both'],
    ['Build a frontend consuming our existing REST API. Add a webhook.', 'both'],
    ['Build a frontend consuming our existing REST API. Create a PL/SQL package for reconciliation.', 'both'],
    ['Build a frontend consuming our existing REST API. Implement a backend for billing.', 'both'],
    ['Do not build a new frontend. Update the existing dashboard and the API.', 'both'],
    ['Build a frontend using our existing REST API. Display scheduled appointments.', 'frontend'],
    ['Do not add a new API; extend the existing endpoint and show the total on the page.', 'both'],
    ['Do not add a new page. Show the total on the existing one, from a new endpoint.', 'both'],
  ])('%s -> %s', (text, builds) => expect(scopeFromText(text).builds).toBe(builds));
});

describe('an iteration that builds one part', () => {
  it('asks only about the backend and writes only a backend when there is no user interface', async () => {
    const id = create('Expose a REST API to save links. No UI is needed.');
    const asked = await until(id, (d) => d.waiting_for === 'architecture_selection');
    expect(asked.scope).toMatchObject({ builds: 'backend', decided_by: 'requirements' });
    expect(asked.architecture?.recommendation).toHaveProperty('backend');
    expect(asked.architecture?.recommendation).not.toHaveProperty('frontend');
    const backend = { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] };
    expect(() => send(id, { type: 'select_architecture', selection: { backend, frontend: { organization: 'clean' } } })).toThrow(/builds no frontend/);
    expect(() => send(id, { type: 'select_architecture', selection: {} })).toThrow(/choose an architecture for the backend/);
    await until(id, (d) => d.state === 'COMPLETED');
    expect((await engine.changes(id)).map((c) => c.role)).toEqual(['backend']);
    for (const phase of ['requirements', 'architecture_design', 'planning', 'implementation']) expect(engine.readArtifact(id, phase, 1)).not.toMatch(/WP-002|\| frontend \||feature based spa/);
  });
  it('asks only about the frontend when there is no API', async () => {
    const asked = await until(create('A static page that lists the opening hours.'), (d) => d.waiting_for === 'architecture_selection');
    expect(asked.architecture?.recommendation).not.toHaveProperty('backend');
    expect(asked.architecture?.recommendation).not.toHaveProperty('topology');
    expect(JSON.stringify(asked.questions)).not.toMatch(/delete|who can see/i);
  });
  it('does what a person chose, whatever the text says', async () => {
    const asked = await until(create('Expose a REST API to save links.', { builds: 'both' }), (d) => d.waiting_for === 'architecture_selection');
    expect(asked.scope).toMatchObject({ builds: 'both', decided_by: 'person' });
    expect(asked.architecture?.recommendation).toHaveProperty('frontend');
  });
  it('reads the scope again after a correction at G1', async () => {
    const id = create('Staff can save links.');
    await until(id, (d) => d.gate?.id === 'G1');
    expect(engine.getIteration(id).scope?.builds).toBe('both');
    send(id, { type: 'decide_gate', gate_id: 'G1', decision: { action: 'FIX', target_phase: 'requirements', comment: 'There is no user interface.' } });
    await engine.runUntilIdle();
    expect(engine.getIteration(id).scope?.builds).toBe('backend');
    expect(engine.readArtifact(id, 'requirements', 2)).toContain('Written again because of this comment');
  });
});

describe('the code', () => {
  const doc = { title: 'Save <links> & "notes"' };
  it('passes its own tests in both repositories', () => {
    for (const file of simulatedFiles(doc)) {
      const path = join(dir, 'code', file.role, file.path);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, file.content);
    }
    for (const role of ['backend', 'frontend']) {
      const env = { ...process.env, NODE_TEST_CONTEXT: undefined };
      const out = execFileSync(process.execPath, ['--test'], { cwd: join(dir, 'code', role), encoding: 'utf8', env });
      expect(out).toMatch(/fail 0/);
      expect(out).not.toMatch(/tests 0\b/);
    }
  }, 30_000);
  it('works on its own when there is only a page', () => {
    const files = simulatedFiles({ ...doc, scope: { builds: 'frontend', decided_by: 'person', reason: 'r' } });
    expect(new Set(files.map((f) => f.role))).toEqual(new Set(['frontend']));
    expect(files.map((f) => f.content).join()).not.toMatch(/fetch\(|as the backend/);
    for (const file of files) {
      const path = join(dir, 'alone', file.path);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, file.content);
    }
    const out = execFileSync(process.execPath, ['--test'], { cwd: join(dir, 'alone'), encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
    expect(out).toMatch(/pass 4/);
    execFileSync(process.execPath, ['--check', 'src/main.js'], { cwd: join(dir, 'alone') });
  }, 30_000);
  it('has a pipeline that runs those tests and installs nothing', () => {
    for (const file of simulatedFiles(doc).filter((f) => f.path === '.gitlab-ci.yml')) {
      expect(parse(file.content)).toEqual({ image: 'node:22', stages: ['test'], test: { stage: 'test', script: ['node --test'] } });
    }
  });
  it('writes a title into the page as text', () => {
    expect(simulatedFiles(doc).find((f) => f.path === 'index.html')?.content).toContain('<h1>Save &#60;links&#62; &#38; &#34;notes&#34;</h1>');
  });
  it('is shown only once the implementation has run, and always the same', async () => {
    const id = create('Staff can save links.');
    await until(id, (d) => d.gate?.id === 'G4');
    expect(await engine.changes(id)).toEqual([]);
    const at = await until(id, (d) => d.gate?.id === 'G5');
    expect(await engine.changes(id)).toEqual(simulatedChanges(at));
    expect((await engine.changes(id))[0]).toMatchObject({ role: 'backend', base: 'main', truncated: false, head: expect.stringMatching(/^[0-9a-f]{40}$/) });
  });
  it('travels in the package, which can still be imported', async () => {
    const id = create('Staff can save links.');
    await until(id, (d) => d.gate?.id === 'G5');
    const { bytes } = await engine.exportPackage(owner, id);
    const paths = [...unzip(bytes, () => true, 10_000_000).keys()];
    expect(paths).toEqual(expect.arrayContaining(['code/backend/.gitlab-ci.yml', 'code/frontend/index.html', 'artifacts/01-requirements.md']));
    send(id, { type: 'cancel' });
    await expect(engine.importPackage(owner, bytes)).resolves.toEqual({ iteration_id: id });
  });
});

describe('the artifacts', () => {
  it('are written for a reader: from the request, without phase ids or talk of milestones', async () => {
    const id = create('Staff can save links.\nStaff can delete links.');
    await until(id, (d) => d.state === 'COMPLETED');
    for (const { phase, generation } of engine.artifacts(id)) {
      const text = engine.readArtifact(id, phase, generation);
      expect(text).not.toMatch(/\bM\d\b|Mission Control|placeholder|undefined/);
      expect(text).toContain('This is a practice run.');
    }
    expect(engine.readArtifact(id, 'requirements', 1)).toContain('| REQ-002 | Staff can delete links. |');
  });
});
