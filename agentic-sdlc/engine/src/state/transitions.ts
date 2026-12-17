/**
 * State machines as data (plan sections 1.6 and 7.4).
 *
 * The M1 engine executes these tables; it does not hard-code transitions elsewhere.
 * `@previous` means "return to the state recorded in previous_state".
 * `preconditions` and `effects` are named checks and actions that the engine implements.
 * No table grants anything to `worker` or `viewer`: agents cannot move state.
 */
import type { IterationState, PhaseState, ReleaseState, Role, WorkPackageState } from './states.ts';

export interface Transition<S extends string> {
  id: string;
  command: string;
  from: readonly S[];
  to: S | '@previous';
  roles: readonly Role[];
  preconditions: readonly string[];
  effects: readonly string[];
  event: string;
}

const ENGINE: readonly Role[] = ['engine'];
const DECIDERS: readonly Role[] = ['owner', 'approver'];
const RUNNERS: readonly Role[] = ['owner', 'operator'];

function t<S extends string>(
  command: string,
  from: readonly S[],
  to: S | '@previous',
  roles: readonly Role[],
  event: string,
  preconditions: readonly string[] = [],
  effects: readonly string[] = [],
): Transition<S> {
  return { id: `${command}:${from.join('|')}->${to}`, command, from, to, roles, preconditions, effects, event };
}

export const iterationTransitions: readonly Transition<IterationState>[] = [
  t('provision', ['DRAFT'], 'PROVISIONING', RUNNERS, 'iteration.provisioning'),
  t('provisioned', ['PROVISIONING'], 'READY', ENGINE, 'iteration.ready', ['resources_verified']),
  t('start', ['READY'], 'RUNNING', RUNNERS, 'iteration.started', [], ['schedule_next_phase']),

  t('ask_clarification', ['RUNNING'], 'WAITING_CLARIFICATION', ENGINE, 'clarification.requested'),
  t('clarifications_answered', ['WAITING_CLARIFICATION'], 'RUNNING', ['owner', 'approver', 'operator'], 'clarification.completed', ['no_open_questions'], ['schedule_next_phase']),
  t('defer_clarification', ['WAITING_CLARIFICATION'], 'BLOCKED', ['owner', 'approver', 'operator'], 'clarification.deferred', [], ['record_previous_state', 'record_blocker']),

  t('open_gate', ['RUNNING', 'VERIFYING'], 'WAITING_GATE', ENGINE, 'gate.opened', [], ['snapshot_gate_inputs']),
  t('gate_approve', ['WAITING_GATE'], 'RUNNING', DECIDERS, 'gate.approved', ['gate_revision_matches', 'gate_inputs_unchanged'], ['schedule_next_phase']),
  t('gate_fix', ['WAITING_GATE', 'REAPPROVAL_REQUIRED'], 'FIX_REQUESTED', DECIDERS, 'gate.fix_requested', ['gate_revision_matches', 'comment_present', 'target_phase_valid']),
  t('gate_skip', ['WAITING_GATE'], 'RUNNING', DECIDERS, 'gate.skipped', ['gate_revision_matches', 'gate_is_skippable', 'skip_record_complete'], ['schedule_next_phase']),
  t('fix_dispatch', ['FIX_REQUESTED'], 'RUNNING', ENGINE, 'iteration.fix_started', [], ['invalidate_downstream_phases', 'schedule_next_phase']),

  t('invalidate_approval', ['RUNNING', 'VERIFYING', 'WAITING_GATE', 'MR_OPEN'], 'REAPPROVAL_REQUIRED', ENGINE, 'gate.invalidated', ['approved_inputs_changed'], ['build_reapproval_packet']),
  t('reapprove', ['REAPPROVAL_REQUIRED'], 'RUNNING', DECIDERS, 'gate.reapproved', ['gate_revision_matches'], ['schedule_next_phase']),

  t('begin_verification', ['RUNNING'], 'VERIFYING', ENGINE, 'verification.started', ['implementation_pass_finished']),
  t('verification_retry', ['VERIFYING'], 'RUNNING', ENGINE, 'verification.retrying', ['verification_failed', 'pass_budget_remaining'], ['schedule_next_phase']),
  t('verification_exhausted', ['VERIFYING'], 'MANUAL_FIX_REQUIRED', ENGINE, 'verification.exhausted', ['verification_failed', 'pass_budget_exhausted'], ['write_manual_fix_report']),
  t('capture_fix', ['MANUAL_FIX_REQUIRED'], 'VERIFYING', RUNNERS, 'manual_fix.captured', ['diff_captured'], ['invalidate_affected_approvals']),
  t('authorize_new_run', ['MANUAL_FIX_REQUIRED'], 'RUNNING', DECIDERS, 'manual_fix.new_run_authorized', ['bounded_budget_given'], ['audit_budget_grant', 'schedule_next_phase']),

  t('pause', ['RUNNING', 'WAITING_CLARIFICATION', 'WAITING_GATE', 'VERIFYING'], 'PAUSED', RUNNERS, 'iteration.paused', [], ['record_previous_state', 'stop_scheduling', 'request_graceful_shutdown']),
  t('resume', ['PAUSED'], '@previous', RUNNERS, 'iteration.resumed', ['previous_state_recorded'], ['reconcile_in_flight']),
  t('block', ['PROVISIONING', 'RUNNING', 'VERIFYING', 'MR_OPEN', 'MERGING'], 'BLOCKED', ENGINE, 'iteration.blocked', [], ['record_previous_state', 'record_blocker']),
  t('unblock', ['BLOCKED'], '@previous', RUNNERS, 'iteration.unblocked', ['blocker_resolved', 'previous_state_recorded'], ['reconcile_in_flight']),

  t('open_merge_requests', ['RUNNING'], 'MR_OPEN', ENGINE, 'merge_requests.opened', ['final_gate_approved', 'approvals_valid'], ['open_mrs_for_changed_repositories']),
  t('merge_started', ['MR_OPEN'], 'MERGING', ENGINE, 'merge_requests.merging', ['merge_authorized', 'required_pipelines_succeeded']),
  t('all_merged', ['MERGING'], 'MERGED', ENGINE, 'merge_requests.merged', ['all_participating_mrs_merged'], ['record_merged_commits']),
  t('complete', ['MERGED'], 'COMPLETED', ENGINE, 'iteration.completed'),

  t('cancel',
    ['DRAFT', 'PROVISIONING', 'READY', 'RUNNING', 'WAITING_CLARIFICATION', 'WAITING_GATE', 'FIX_REQUESTED', 'REAPPROVAL_REQUIRED', 'PAUSED', 'BLOCKED', 'MANUAL_FIX_REQUIRED', 'VERIFYING', 'MR_OPEN'],
    'CANCELED', RUNNERS, 'iteration.canceled', [], ['stop_scheduling', 'request_graceful_shutdown', 'reconcile_in_flight']),
];

export const phaseTransitions: readonly Transition<PhaseState>[] = [
  t('start', ['PENDING'], 'RUNNING', ENGINE, 'phase.started'),
  t('succeed', ['RUNNING'], 'SUCCEEDED', ENGINE, 'phase.succeeded', ['outputs_validated']),
  t('fail', ['RUNNING'], 'FAILED', ENGINE, 'phase.failed', [], ['record_error_class']),
  t('block', ['RUNNING'], 'BLOCKED', ENGINE, 'phase.blocked', [], ['record_blocker']),
  t('unblock', ['BLOCKED'], 'RUNNING', ENGINE, 'phase.unblocked', ['blocker_resolved']),
  t('skip', ['PENDING', 'STALE'], 'SKIPPED', ENGINE, 'phase.skipped', ['human_skip_or_non_applicability_recorded']),
  t('invalidate', ['SUCCEEDED', 'SKIPPED'], 'STALE', ENGINE, 'phase.invalidated', ['upstream_changed']),
  t('rerun', ['FAILED', 'STALE'], 'RUNNING', ENGINE, 'phase.restarted', ['attempt_budget_remaining']),
];

export const workPackageTransitions: readonly Transition<WorkPackageState>[] = [
  t('make_ready', ['PENDING', 'STALE'], 'READY', ENGINE, 'work_package.ready', ['dependencies_succeeded']),
  t('start', ['READY', 'RETRY_WAIT'], 'RUNNING', ENGINE, 'work_package.started', ['resource_locks_acquired', 'attempt_budget_remaining']),
  t('succeed', ['RUNNING'], 'SUCCEEDED', ENGINE, 'work_package.succeeded', ['diff_within_allowed_paths', 'verification_passed']),
  t('retry', ['RUNNING'], 'RETRY_WAIT', ENGINE, 'work_package.retry_scheduled', ['attempt_budget_remaining', 'failure_is_retryable'], ['schedule_backoff']),
  t('fail', ['RUNNING', 'RETRY_WAIT'], 'FAILED', ENGINE, 'work_package.failed', [], ['record_error_class']),
  t('block', ['PENDING', 'READY', 'RUNNING'], 'BLOCKED', ENGINE, 'work_package.blocked', [], ['record_blocker']),
  t('unblock', ['BLOCKED'], 'PENDING', ENGINE, 'work_package.unblocked', ['blocker_resolved']),
  t('skip', ['PENDING'], 'SKIPPED', ENGINE, 'work_package.skipped', ['non_applicability_recorded']),
  t('invalidate', ['SUCCEEDED', 'SKIPPED', 'FAILED'], 'STALE', ENGINE, 'work_package.invalidated', ['upstream_changed']),
  t('cancel', ['PENDING', 'READY', 'RUNNING', 'RETRY_WAIT', 'BLOCKED', 'STALE'], 'CANCELED', ['owner', 'operator', 'engine'], 'work_package.canceled', [], ['kill_worker_tree']),
];

export const releaseTransitions: readonly Transition<ReleaseState>[] = [
  t('authorize', ['DRAFT'], 'AUTHORIZED', DECIDERS, 'release.authorized', ['version_valid_and_unused', 'scope_approved']),
  t('await_merges', ['AUTHORIZED'], 'WAITING_MERGES', ENGINE, 'release.waiting_merges'),
  t('prepare_docs', ['WAITING_MERGES'], 'PREPARING_DOCS', ENGINE, 'release.preparing_docs', ['all_selected_iterations_merged', 'no_partial_merges']),
  t('await_pipelines', ['PREPARING_DOCS'], 'WAITING_PIPELINES', ENGINE, 'release.waiting_pipelines', ['docs_merged_via_mr'], ['freeze_candidate_shas']),
  t('pipelines_succeeded', ['WAITING_PIPELINES'], 'READY_TO_TAG', ENGINE, 'release.ready_to_tag', ['all_required_pipelines_succeeded', 'integration_checks_succeeded']),
  t('invalidate_readiness', ['READY_TO_TAG'], 'WAITING_PIPELINES', ENGINE, 'release.readiness_invalidated', ['candidate_or_evidence_changed']),
  t('begin_tagging', ['READY_TO_TAG'], 'TAGGING', ENGINE, 'release.tagging', ['all_required_pipelines_succeeded', 'candidate_heads_unchanged', 'approvals_valid', 'no_conflicting_tags', 'release_intent_persisted', 'release_lease_held']),
  t('tags_verified', ['TAGGING'], 'TAGGED', ENGINE, 'release.tagged', ['all_intended_tags_verified_remotely']),
  t('partial_tag', ['TAGGING'], 'PARTIAL_TAG', ENGINE, 'release.partial_tag', ['some_but_not_all_tags_created']),
  t('resume_tagging', ['PARTIAL_TAG'], 'TAGGING', ['owner', 'approver', 'engine'], 'release.tagging_resumed', ['frozen_intent_verified', 'existing_tags_match_intent', 'all_required_pipelines_succeeded']),
  t('begin_publishing', ['TAGGED'], 'PUBLISHING', ENGINE, 'release.publishing'),
  t('partial_publish', ['PUBLISHING'], 'PARTIAL_PUBLISH', ENGINE, 'release.partial_publish', ['some_publish_operations_failed']),
  t('resume_publishing', ['PARTIAL_PUBLISH'], 'PUBLISHING', ['owner', 'approver', 'engine'], 'release.publishing_resumed', ['frozen_intent_verified']),
  t('published', ['PUBLISHING'], 'PUBLISHED', ENGINE, 'release.published', ['all_tags_releases_and_assets_verified']),

  t('block', ['AUTHORIZED', 'WAITING_MERGES', 'PREPARING_DOCS', 'WAITING_PIPELINES', 'READY_TO_TAG', 'TAGGING'], 'BLOCKED', ENGINE, 'release.blocked', ['no_tag_created'], ['record_blocker']),
  // Unblocking re-walks merges, docs and pipelines. It never resumes mid-way on old evidence.
  t('unblock', ['BLOCKED'], 'AUTHORIZED', DECIDERS, 'release.unblocked', ['blocker_resolved', 'no_tag_created']),
  t('cancel', ['DRAFT', 'AUTHORIZED', 'WAITING_MERGES', 'PREPARING_DOCS', 'WAITING_PIPELINES', 'READY_TO_TAG', 'BLOCKED'], 'CANCELED', DECIDERS, 'release.canceled', ['no_tag_created']),
];
