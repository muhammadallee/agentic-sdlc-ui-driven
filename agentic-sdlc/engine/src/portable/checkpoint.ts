/**
 * The portable checkpoint of an iteration (plan sections 8 and 9): enough to know where it stands
 * and whether another machine could pick it up. It holds ids, hashes and counters only.
 */
import type { IterationDoc, PhaseName } from '../engine/types.ts';
import type { PhaseState } from '../state/states.ts';

export interface RepositoryHead {
  role: 'orchestration' | 'frontend' | 'backend';
  project_id: number;
  branch: string;
  commit: string;
}

export interface Checkpoint {
  schema_version: 1;
  iteration_id: string;
  revision: number;
  state: IterationDoc['state'];
  open_gate: string | null;
  phases: Record<PhaseName, PhaseState>;
  gates: IterationDoc['gates'];
  evidence: { phase: string; path: string; sha256: string }[];
  policy_hash: string;
  remaining: { implementation_passes: number };
  repositories: RepositoryHead[];
  portable: boolean;
  not_portable_because: string[];
}

export async function buildCheckpoint(
  doc: IterationDoc,
  repositories: readonly RepositoryHead[],
  isReachable: (repository: RepositoryHead) => Promise<boolean>,
): Promise<Checkpoint> {
  const reasons: string[] = [];
  if (repositories.length === 0) reasons.push('there are no repositories bound to this iteration');
  for (const [phase, record] of Object.entries(doc.phases)) {
    if (record.status === 'RUNNING') reasons.push(`${phase} is still running`);
  }
  for (const repository of repositories) {
    try {
      if (!(await isReachable(repository))) reasons.push(`commit ${repository.commit.slice(0, 8)} on ${repository.branch} (${repository.role}) has not been pushed`);
    } catch {
      reasons.push(`could not check whether commit ${repository.commit.slice(0, 8)} (${repository.role}) has been pushed`);
    }
  }
  return {
    schema_version: 1,
    iteration_id: doc.id,
    revision: doc.revision,
    state: doc.state,
    open_gate: doc.gate?.id ?? null,
    phases: Object.fromEntries(Object.entries(doc.phases).map(([phase, r]) => [phase, r.status])) as Checkpoint['phases'],
    gates: doc.gates,
    evidence: Object.entries(doc.artifacts).map(([phase, a]) => ({ phase, path: a.path, sha256: a.sha256 })),
    policy_hash: doc.policy_hash,
    remaining: { implementation_passes: Math.max(0, doc.passes.max - doc.passes.used) },
    repositories: [...repositories],
    portable: reasons.length === 0,
    not_portable_because: reasons,
  };
}
