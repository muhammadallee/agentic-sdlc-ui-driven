/**
 * Mission Control for the M4 browser test: the real engine, API and built UI, against the in-memory
 * GitLab. A second loopback port lets the test do what people and CI would do in GitLab.
 * usage: node e2e-release-service.ts <dataDir>
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEngine, PHASES } from '@agentic-sdlc/engine';
import { openJournal } from '../../../engine/src/journal/db.ts';
import { startFakeGitLab } from '../../../engine/test/fixtures/fake-gitlab.ts';
import { createAuth } from '../../src/auth.ts';
import { buildServer } from '../../src/server.ts';

const [dataDir] = process.argv.slice(2);
if (!dataDir) throw new Error('usage: node e2e-release-service.ts <dataDir>');

const sha = (c: string) => c.repeat(40);
const workspace = '7b0e2f5e-2a39-4d8d-9d55-4f3f4f9f6a01';
const gl = await startFakeGitLab();
const paths = { frontend: 'acme/links-web', orchestration: 'acme/agentic-sdlc' };
const ids = { frontend: gl.addProject(paths.frontend).id, orchestration: gl.addProject(paths.orchestration).id };
for (const [role, anchor] of [['frontend', sha('1')], ['orchestration', sha('3')]] as const) {
  gl.commit(ids[role], anchor, 'empty');
  gl.projects.get(paths[role])?.branches.set('master', anchor);
}
gl.mergeInto(ids.frontend, gl.openMergeRequest(ids.frontend, 'feature-agentic/i-0001', 'main', [sha('a')]), sha('b'), 'web-v1');

const db = openJournal(dataDir);
db.prepare('INSERT INTO workspaces (id, doc) VALUES (?, ?)').run(workspace, JSON.stringify({ id: workspace, name: 'Links', oracle_profile: null, created_at: new Date().toISOString() }));
const at = new Date().toISOString();
db.prepare('INSERT INTO iterations (id, doc) VALUES (?, ?)').run('I-0001', JSON.stringify({
  id: 'I-0001', workspace_id: workspace, title: 'Saved links', flow: 'feature', mode: 'live', requirements: 'Show my saved links.',
  state: 'COMPLETED', previous_state: null, revision: 1, waiting_for: null,
  phases: Object.fromEntries(PHASES.map((p) => [p, { status: 'SUCCEEDED', generation: 1, error_class: null, error: null }])),
  passes: { used: 1, max: 3, current_counted: true }, simulation: { verify_failures: 0 },
  gate: null, gates: {}, questions: null, architecture: null, artifacts: {}, fix: null, blocker: null,
  policy_hash: '', created_at: at, updated_at: at,
}));
const bind = db.prepare('INSERT INTO gitlab_bindings (workspace_id, key, value) VALUES (?, ?, ?)');
bind.run(workspace, 'base_url', gl.url);
for (const [role, id] of Object.entries(ids)) bind.run(workspace, `project:${role}`, String(id));
bind.run(workspace, 'complete', '1');
db.close();

mkdirSync(join(dataDir, 'config', 'releases'), { recursive: true });
writeFileSync(join(dataDir, 'config', 'releases', `${workspace}.json`), JSON.stringify({ jobs: { frontend: ['test'], orchestration: ['integration', 'security'] } }));

let pipelineId = 0;
function pipeline(role: keyof typeof ids, failing: string | null): void {
  const id = ++pipelineId;
  const head = gl.projects.get(paths[role])?.branches.get('main') ?? '';
  gl.pipelines.push({ id, project_id: ids[role], sha: head, status: failing ? 'failed' : 'success', ref: 'main', source: 'push' });
  for (const [n, name] of (role === 'frontend' ? ['test'] : ['integration', 'security']).entries()) {
    gl.jobs.push({ id: id * 10 + n, pipeline_id: id, name, status: name === failing ? 'failed' : 'success', allow_failure: false });
  }
}
const actions: Record<string, () => unknown> = {
  '/merge-documents': () => {
    const mr = gl.mergeRequests.find((m) => m.source_branch === 'feature-agentic/release-1.0.0.0-r-0001');
    if (!mr) throw new Error('no documents merge request');
    mr.commits = [gl.projects.get(paths.orchestration)?.branches.get(mr.source_branch) ?? ''];
    gl.mergeInto(ids.orchestration, mr.iid, sha('7'), 'documents');
  },
  '/security-fails': () => {
    pipeline('frontend', null);
    pipeline('orchestration', 'security');
  },
  '/security-passes': () => pipeline('orchestration', null),
  '/tags': () => [...gl.tags].map(([key, tag]) => {
    const [id, name] = key.split('/');
    const role = Object.entries(ids).find(([, projectId]) => String(projectId) === id)?.[0] ?? id;
    return `${role} ${name} ${tag.sha}`;
  }).sort(),
};
const control = createServer((req, res) => {
  try {
    const result = actions[req.url ?? '']?.() ?? null;
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  } catch (e) {
    res.writeHead(500).end(String(e));
  }
});
await new Promise<void>((resolve) => control.listen(0, '127.0.0.1', resolve));
const controlAddress = control.address();
const controlPort = typeof controlAddress === 'object' && controlAddress ? controlAddress.port : 0;

const engine = openEngine({ dataDir, claimWriter: () => Promise.resolve(), gitlab: { tokenFor: () => Promise.resolve(null), releaseTokenFor: () => Promise.resolve(gl.token) } });
const auth = createAuth();
let port = 0;
const app = buildServer({ engine, auth, port: () => port, uiDir: fileURLToPath(new URL('../../../ui/dist', import.meta.url)) });
await app.listen({ host: '127.0.0.1', port: 0 });
const address = app.server.address();
if (typeof address === 'object' && address) port = address.port;
console.log(JSON.stringify({ url: `http://127.0.0.1:${port}/#token=${auth.issueLaunchToken({ id: 'tester', role: 'owner' })}`, control: `http://127.0.0.1:${controlPort}` }));

for (;;) {
  await engine.releases.tick();
  await new Promise((r) => setTimeout(r, 150));
}
