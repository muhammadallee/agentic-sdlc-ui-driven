/**
 * Mission Control for the M3 browser test: the real engine, API and built UI, with a scripted phase
 * runner. Verification fails until a manual fix is captured, and the first merge check is still waiting.
 * usage: node e2e-live-service.ts <dataDir>
 */
import { fileURLToPath } from 'node:url';
import { openEngine, PhaseBlockedError, type PhaseContext, type PhaseOutput, type PhaseRunner } from '@agentic-sdlc/engine';
import { createAuth } from '../../src/auth.ts';
import { buildServer } from '../../src/server.ts';

const [dataDir] = process.argv.slice(2);
if (!dataDir) throw new Error('usage: node e2e-live-service.ts <dataDir>');

const options = (ids: string[]) => ids.map((id) => ({ id, label: id, fits: 'Scripted option', tradeoff: 'Scripted' }));
function output(ctx: PhaseContext): PhaseOutput {
  const content = `# ${ctx.phase}\n\nScripted output for the browser test.\n`;
  switch (ctx.phase) {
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
        : { content, verification: { passed: true, findings: '' } };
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
const engine = openEngine({
  dataDir, liveRunner,
  manualFix: { status: () => Promise.resolve([repository]), publish: () => Promise.resolve([repository]), importRemote: () => Promise.resolve([]) },
  changes: () => Promise.resolve([{
    role: 'frontend', base: 'main', head: 'c0ffee'.repeat(7).slice(0, 40),
    files: [{ status: 'A', path: 'src/LinkList.tsx' }, { status: 'M', path: 'README.md' }],
    diff: 'diff --git a/src/LinkList.tsx b/src/LinkList.tsx\n+++ b/src/LinkList.tsx\n@@ -0,0 +1 @@\n+export const LinkList = () => null;\n', truncated: false,
  }]),
});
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
