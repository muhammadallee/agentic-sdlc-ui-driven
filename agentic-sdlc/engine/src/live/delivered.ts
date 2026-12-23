/** What a merged iteration delivered to the backend, and the API contracts its code holds. Only reads the engine's own copy. */
import { existsSync } from 'node:fs';
import { parseDrafts } from '../catalogue/drafts.ts';
import { MAX_CONTRACT_CHARS, parseContract } from '../catalogue/openapi.ts';
import type { PhaseContext, PhaseOutput } from '../engine/phase-runner.ts';
import { git, iterationBranch, repositoryPath, type WorkspaceLiveConfig } from './repositories.ts';

export async function readDelivered(options: { dataDir: string; ctx: PhaseContext; configFor: (workspaceId: string) => WorkspaceLiveConfig }): Promise<NonNullable<PhaseOutput['delivered']>> {
  const { doc, inputs } = options.ctx;
  const repository = options.configFor(doc.workspace_id).repositories.backend;
  const gitDir = repositoryPath(options.dataDir, doc.workspace_id, doc.id, 'backend');
  if (!repository || !existsSync(gitDir)) return { backend: false, contracts: [] };
  const head = (await git(['rev-parse', `refs/heads/${iterationBranch(doc.id)}`], { gitDir })).trim();
  const changed = (await git(['diff', '--name-only', `refs/heads/${repository.base}...${head}`], { gitDir })).trim() !== '';
  if (!changed) return { backend: false, contracts: [] };
  const chosen = doc.service?.decision?.service?.contract_path;
  let designed: string[] = [];
  try {
    designed = parseDrafts(inputs.architecture_design ?? '').map((d) => d.contract_path);
  } catch { /* The design is from before there was a catalogue. */ }
  const contracts: { path: string; text: string }[] = [];
  for (const path of new Set([...designed, ...(chosen ? [chosen] : [])])) {
    const at = `${head}:${path}`;
    const text = await git(['cat-file', '-s', at], { gitDir }).then((size) => (Number(size) <= MAX_CONTRACT_CHARS ? git(['cat-file', 'blob', at], { gitDir }) : null)).catch(() => null);
    // One that is not a contract is left out: the approved design stands in for it.
    if (text !== null && parseContract(text).ok) contracts.push({ path, text });
  }
  return { backend: true, contracts };
}
