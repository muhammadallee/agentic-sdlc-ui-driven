/** Where an artifact stands with the person who has to approve it. The Overview and the Artifacts page say the same. */
import type { ArtifactVersion, GateId, Iteration } from './types.ts';

const DECIDED = { APPROVED: 'Approved', SKIPPED: 'Skipped', NOT_APPLICABLE: 'Not needed' };

/** Whether an approval was given for something that has changed since. */
export const mustApproveAgain = (iteration: Pick<Iteration, 'reapproval'>, gate: string | undefined): boolean =>
  (iteration.reapproval?.gates ?? []).some((g) => g.id === gate);

/** A later gate also covers what an earlier one approved. Only what still needs a decision is waiting. */
export const waitsFor = (iteration: Iteration, version: ArtifactVersion, gate: GateId | undefined): boolean =>
  Boolean(iteration.gate && version.path in iteration.gate.artifact_hashes && (iteration.gate.id === gate || !gate || !iteration.gates[gate]));

export function standing(iteration: Iteration, version: ArtifactVersion, gate: GateId | undefined): { text: string; icon: string; tone: string } {
  if (waitsFor(iteration, version, gate)) return { text: `Waiting at ${iteration.gate?.id ?? ''}`, icon: 'pending_actions', tone: 'text-on-accent-muted' };
  if (gate && mustApproveAgain(iteration, gate)) return { text: `Needs approval again at ${gate}`, icon: 'pending_actions', tone: 'text-on-accent-muted' };
  const decision = gate && iteration.gates[gate];
  if (decision) return { text: `${DECIDED[decision.status]} at ${gate}`, icon: 'verified', tone: 'text-on-success-muted' };
  return { text: gate ? `Awaiting review at ${gate}` : 'Not reviewed at a gate', icon: 'draft', tone: 'text-foreground-muted' };
}
