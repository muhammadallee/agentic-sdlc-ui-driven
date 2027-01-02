/**
 * The service for the M3 browser test: the real engine, API and built UI, with a scripted phase
 * runner. Verification fails until a manual fix is captured, and the first merge check is still waiting.
 * usage: node e2e-live-service.ts <dataDir>
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEngine, PhaseBlockedError, resultsOf, type Engine, type PhaseContext, type PhaseOutput, type PhaseRunner } from '@agentic-sdlc/engine';
import { createAuth } from '../../src/auth.ts';
import { buildServer } from '../../src/server.ts';

const [dataDir] = process.argv.slice(2);
if (!dataDir) throw new Error('usage: node e2e-live-service.ts <dataDir>');

const options = (ids: string[]) => ids.map((id) => ({ id, label: id, fits: 'Scripted option', tradeoff: 'Scripted' }));
const promises = [
  { id: 'REQ-001', text: 'The page lists every saved link.', broken_when: 'A saved link is missing from the list.' },
  { id: 'REQ-002', text: 'A link opens in a new tab.', broken_when: 'The page with the list is replaced.' },
  { id: 'REQ-003', text: 'The newest link comes first.', broken_when: 'A link that was just saved is at the end.' },
  { id: 'REQ-004', text: 'An empty list says so.', broken_when: 'The page stays blank.' },
  { id: 'REQ-005', text: 'The list works with a keyboard.', broken_when: 'A link cannot be reached with the Tab key.' },
];
/** Three are shown, the third failed and nothing tests the fifth. */
function results(): NonNullable<PhaseOutput['results']> {
  const about = { checks_sha: 'scripted', code: 'scripted' };
  const tests = promises.slice(0, 4).map((p) => ({ name: `${p.id} works`, place: 'src/LinkList.test.tsx', outcome: p.id === 'REQ-003' ? 'failed' as const : 'passed' as const, requirements: [p.id] }));
  return { ...about, requirements: resultsOf(promises, { ...about, approved: true, at: new Date().toISOString(), reports: [{ repository: 'frontend', tests }], broken: new Map(promises.map((p) => [p.id, new Set([`${p.id} works`])])) }) };
}
/** A built page that keeps a link in the browser, and tries what a page must not be able to do. */
function builtPage(ctx: PhaseContext): NonNullable<PhaseOutput['page']> {
  const commit = 'c0ffee'.repeat(7).slice(0, 40);
  const folder = join(dataDir as string, 'previews', ctx.doc.id, commit);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'index.html'), '<!doctype html><html lang="en"><title>Links</title><h1>Links</h1><label>Link <input id="l"></label><button id="s">Save</button><ul id="u"></ul><script src="/app.js"></script>');
  writeFileSync(join(folder, 'app.js'), 'const u=document.getElementById("u");const show=()=>{u.innerHTML="";for(const l of JSON.parse(localStorage.links||"[]")){const i=document.createElement("li");i.textContent=l;u.append(i)}};document.getElementById("s").onclick=()=>{localStorage.links=JSON.stringify([...JSON.parse(localStorage.links||"[]"),document.getElementById("l").value]);show()};show();');
  return { commit, problem: null };
}
function output(ctx: PhaseContext): PhaseOutput {
  const content = `# ${ctx.phase}\n\nScripted output for the browser test.\n`;
  // A request that speaks of orders is about data that exists already.
  const existing = ctx.doc.requirements.includes('orders');
  switch (ctx.phase) {
    case 'requirements':
      return existing ? { content, scope: { builds: 'both', reason: 'People return an order on a page.', because: { backend: 'REQ-001: A return is saved.', frontend: 'REQ-001: People see a page.' }, data: { need: 'existing', because: 'REQ-001: The orders exist already.' } } } : { content, promises };
    case 'architecture_design':
      return existing ? { content, table_changes: [{ table: 'ORDERS', change: 'Add a column RETURNED_AT.', why: 'REQ-001: A return has a date.' }, { table: 'RETURNS', change: 'New table.', why: 'REQ-001' }] } : { content };
    case 'specify':
      return { content, questions: [] };
    case 'architecture_assess':
      return {
        content,
        recommendation: {
          simulated: false, requirements_revision: 'r1', missing_information: [],
          backend: { recommended: 'feature_based', rationale: 'Scripted.', evidence: ['REQ-001'], dependency_rules: [], options: options(['feature_based', 'layered']) },
          topology: { recommended: 'modular_monolith', rationale: 'Scripted.', options: options(['modular_monolith']) },
          patterns: { recommended: [], options: [] },
          frontend: { recommended: 'feature_based_spa', rationale: 'Scripted.', evidence: ['REQ-001'], dependency_rules: [], options: options(['feature_based_spa', 'feature_sliced']) },
        },
      };
    case 'verification':
      // Generations 1 to 3 are the three unattended passes. Generation 4 verifies the pushed fix.
      return ctx.generation <= 3
        ? { content, verification: { passed: false, findings: 'frontend: `npm test` exited with code 1\nLinkList shows 2 links, expected 3' } }
        : { content, verification: { passed: true, findings: '' }, ...(existing ? {} : { page: builtPage(ctx), results: results() }) };
    case 'merge':
      if (ctx.generation === 1) throw new PhaseBlockedError('frontend: waiting for https://gitlab.example.com/acme/links-web/-/merge_requests/7 to be merged\nUnblock the iteration to check again.');
      return { content };
    default:
      return { content };
  }
}
const liveRunner: PhaseRunner = {
  run: async (ctx) => {
    await new Promise((r) => setTimeout(r, 40));
    return output(ctx);
  },
};

const repository = {
  role: 'frontend' as const, branch: 'feature-agentic/i-0001', local_head: 'c0ffee'.repeat(7).slice(0, 40), remote_head: 'c0ffee'.repeat(7).slice(0, 40), state: 'in_sync' as const,
  web: {
    project: 'https://gitlab.example.invalid/acme/links', branch: 'https://gitlab.example.invalid/acme/links/-/tree/feature-agentic/i-0001',
    edit: 'https://gitlab.example.invalid/acme/links/-/edit/feature-agentic/i-0001/', ide: 'https://gitlab.example.invalid/-/ide/project/acme/links/edit/feature-agentic/i-0001/-/',
  },
};
const number = (name: string) => ({ name, type: 'NUMBER(19)', nullable: false });
let readings = 0;
const engine: Engine = openEngine({
  dataDir, liveRunner,
  oracleCheck: () => Promise.resolve({ passed: true, detail: 'Signed in as SHOP_READ. Oracle 19 answered a test query.' }),
  // The second reading, before the build, finds that somebody added a column.
  readTables: () => Promise.resolve({ schema: 'SHOP', tables: [
    { name: 'ORDERS', columns: [number('ID'), number('CUSTOMER_ID'), ...((readings += 1) > 1 ? [number('TOTAL')] : [])], primary_key: ['ID'], unique: [], foreign_keys: [{ name: 'FK_CUSTOMER', columns: ['CUSTOMER_ID'], references: 'CUSTOMERS' }] },
    { name: 'CUSTOMERS', columns: [number('ID'), { name: 'NAME', type: 'VARCHAR2(200 CHAR)', nullable: true }], primary_key: ['ID'], unique: [], foreign_keys: [] },
  ] }),
  // The checks are the real setting. The projects count as made, so that nothing here needs GitLab.
  buildSetup: async (workspaceId) => {
    const answered = (await engine.checks(workspaceId)).find((c) => c.role === 'frontend')?.answer;
    return [
      { id: 'gitlab', group: 'projects', fix: 'gitlab', ok: true, label: 'GitLab projects', detail: '' },
      { id: 'token', group: 'projects', fix: 'look', ok: true, label: 'GitLab token', detail: '' },
      { id: 'checks:frontend', group: 'checks', fix: 'checks', role: 'frontend', ok: Boolean(answered), label: 'Checks of the frontend', detail: answered ? '' : 'Say how the frontend is installed and tested, and where that runs.' },
    ];
  },
  manualFix: { status: () => Promise.resolve([repository]), publish: () => Promise.resolve([repository]), importRemote: () => Promise.resolve([]) },
  changes: () => Promise.resolve([{
    role: 'frontend', base: 'main', head: 'c0ffee'.repeat(7).slice(0, 40),
    files: [{ status: 'A', path: 'src/LinkList.tsx' }, { status: 'M', path: 'README.md' }],
    diff: 'diff --git a/src/LinkList.tsx b/src/LinkList.tsx\n+++ b/src/LinkList.tsx\n@@ -0,0 +1 @@\n+export const LinkList = () => null;\n', truncated: false,
  }]),
});
engine.setConnections({ id: 'tester', role: 'owner' }, { oracle: { url: '//db.example.invalid:1521/APPDB', oracle_version: '19c', service_name: 'APPDB', environment: 'test' } });
const auth = createAuth();
let port = 0;
const app = buildServer({ engine, auth, port: () => port, uiDir: fileURLToPath(new URL('../../../ui/dist', import.meta.url)) });
await app.listen({ host: '127.0.0.1', port: 0 });
const address = app.server.address();
if (typeof address === 'object' && address) port = address.port;
console.log(JSON.stringify({ url: `http://127.0.0.1:${port}/#token=${auth.issueLaunchToken({ id: 'tester', role: 'owner' })}` }));

for (;;) {
  if (!(await engine.step())) await new Promise((r) => setTimeout(r, 100));
}
