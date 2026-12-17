// The implementation phase of one iteration with two independent work packages. Shared by a test and the process it kills.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PhaseContext } from '../../src/engine/phase-runner.ts';
import type { IterationDoc } from '../../src/engine/types.ts';
import { implementationRunner } from '../../src/live/implementation.ts';
import type { Agent } from '../../src/live/runner.ts';
import { renderPlanBlock, type PlannedPackage } from '../../src/live/work-packages.ts';

const pkg = (id: string): PlannedPackage => ({ id, title: id, repository: 'frontend', depends_on: [], allowed_paths: [`src/${id.toLowerCase()}/**`], instructions: 'Build it.' });
export const plan = [pkg('WP-001'), pkg('WP-002')];

export function runImplementation(tmp: string, remote: string, packages: PlannedPackage[], agent: Agent) {
  const runner = implementationRunner({
    dataDir: join(tmp, 'data'), agent,
    guidelinesDir: fileURLToPath(new URL('../../../guidelines', import.meta.url)),
    configFor: () => ({ repositories: { frontend: { remote, base: 'main', checks: [] } } }),
  });
  const doc = { id: 'I-0001', workspace_id: 'ws-1', title: 't', flow: 'feature', mode: 'live', requirements: 'r', passes: { used: 1, max: 3, current_counted: true } } as unknown as IterationDoc;
  const ctx: PhaseContext = { doc, phase: 'implementation', generation: 1, inputs: { planning: renderPlanBlock(packages) }, findings: null, signal: new AbortController().signal };
  return runner.run(ctx);
}
