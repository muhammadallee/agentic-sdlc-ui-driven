/** Where an artifact stands with the person who has to approve it. The Overview and the Artifacts page say the same. */
import type { ArtifactVersion, GateId, Iteration } from './types.ts';

const DECIDED = { APPROVED: 'Approved', SKIPPED: 'Skipped', NOT_APPLICABLE: 'Not needed' };

/** Whether an approval was given for something that has changed since. */
export const mustApproveAgain = (iteration: Pick<Iteration, 'reapproval'>, gate: string | undefined): boolean =>
  (iteration.reapproval?.gates ?? []).some((g) => g.id === gate);

/** A later gate also covers what an earlier one approved. Only what still needs a decision is waiting. */
export const waitsFor = (iteration: Iteration, version: ArtifactVersion, gate: GateId | undefined): boolean =>
  Boolean(iteration.gate && version.path in iteration.gate.artifact_hashes && (iteration.gate.id === gate || !gate || !iteration.gates[gate]));

/** The review that approved exactly this version before the one that is open now, or null. */
export function approvedAt(iteration: Pick<Iteration, 'gates' | 'gate' | 'reapproval'>, path: string, gate: GateId | undefined): GateId | null {
  const decision = gate && gate !== iteration.gate?.id ? iteration.gates[gate] : undefined;
  if (!gate || decision?.status !== 'APPROVED' || mustApproveAgain(iteration, gate)) return null;
  // Older iterations did not keep the versions. An approval is taken back when what it covers is written again.
  return !decision.artifact_hashes || decision.artifact_hashes[path] === iteration.gate?.artifact_hashes[path] ? gate : null;
}

export function standing(iteration: Iteration, version: ArtifactVersion, gate: GateId | undefined): { text: string; icon: string; tone: string } {
  if (waitsFor(iteration, version, gate)) return { text: `Waiting at ${iteration.gate?.id ?? ''}`, icon: 'pending_actions', tone: 'text-on-accent-muted' };
  if (gate && mustApproveAgain(iteration, gate)) return { text: `Needs approval again at ${gate}`, icon: 'pending_actions', tone: 'text-on-accent-muted' };
  const decision = gate && iteration.gates[gate];
  if (decision) return { text: `${DECIDED[decision.status]} at ${gate}`, icon: 'verified', tone: 'text-on-success-muted' };
  return { text: gate ? `Awaiting review at ${gate}` : 'Not part of a review', icon: 'draft', tone: 'text-foreground-muted' };
}
