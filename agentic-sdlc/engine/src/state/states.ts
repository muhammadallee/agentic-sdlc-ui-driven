export const ROLES = ['owner', 'approver', 'operator', 'viewer', 'engine', 'worker'] as const;
export type Role = (typeof ROLES)[number];

/** Plan section 1.6. */
export const ITERATION_STATES = [
  'DRAFT', 'PROVISIONING', 'READY', 'RUNNING', 'WAITING_CLARIFICATION', 'WAITING_GATE',
  'FIX_REQUESTED', 'REAPPROVAL_REQUIRED', 'PAUSED', 'BLOCKED', 'MANUAL_FIX_REQUIRED',
  'VERIFYING', 'MR_OPEN', 'MERGING', 'MERGED', 'COMPLETED', 'CANCELED',
] as const;
export type IterationState = (typeof ITERATION_STATES)[number];

/** Plan section 1.6. */
export const PHASE_STATES = ['PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'BLOCKED', 'SKIPPED', 'STALE'] as const;
export type PhaseState = (typeof PHASE_STATES)[number];

export const WORK_PACKAGE_STATES = [...PHASE_STATES, 'READY', 'RETRY_WAIT', 'CANCELED'] as const;
export type WorkPackageState = (typeof WORK_PACKAGE_STATES)[number];

/** Plan section 7.4. */
export const RELEASE_STATES = [
  'DRAFT', 'AUTHORIZED', 'WAITING_MERGES', 'PREPARING_DOCS', 'WAITING_PIPELINES', 'READY_TO_TAG',
  'TAGGING', 'TAGGED', 'PUBLISHING', 'PUBLISHED', 'BLOCKED', 'PARTIAL_TAG', 'PARTIAL_PUBLISH', 'CANCELED',
] as const;
export type ReleaseState = (typeof RELEASE_STATES)[number];
