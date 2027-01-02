/**
 * A result for every requirement: shown, failed, or not known. Only the engine works one out, and only a person can
 * set one by hand. An agent has no way to say that a requirement is met.
 */
import { z } from 'zod';
import type { RepositoryRole } from '../live/repositories.ts';
import type { ReportedTest } from './junit.ts';
import { requirementSha, type RequirementPromise } from './promises.ts';

const ResultValue = z.enum(['shown', 'failed', 'unknown']);
export type ResultValue = z.output<typeof ResultValue>;

/** What a result is about. When one of them changes, the result is history. */
export interface ResultSubject { requirement_sha: string; checks_sha: string; code: string }

const ResultCheck = z.strictObject({
  repository: z.enum(['backend', 'frontend']), name: z.string(), place: z.string(), passed: z.boolean(),
  /** Null while it was not tried. */
  failed_on_broken_code: z.boolean().nullable(),
});
export type ResultCheck = z.output<typeof ResultCheck>;

export const RequirementResult = z.strictObject({
  requirement_id: z.string(), value: ResultValue, reason: z.string(),
  about: z.strictObject({ requirement_sha: z.string(), checks_sha: z.string(), code: z.string() }),
  checks: z.array(ResultCheck),
  set_by: z.union([z.literal('engine'), z.strictObject({ actor_id: z.string(), note: z.string() })]),
  at: z.string(),
});
export type RequirementResult = z.output<typeof RequirementResult>;

/** What the review shows: one result for each promise, and the ones that no longer apply. */
export interface RequirementResults {
  /** False for an iteration from before requirements had promises, and for practice runs. */
  recorded: boolean;
  current: (RequirementResult & { text: string; broken_when: string })[];
  history: RequirementResult[];
}

/** What the tests of one repository reported. Null when there was no report that could be read. */
export interface RepositoryReport { repository: RepositoryRole; tests: readonly ReportedTest[] | null; problem?: string }

export interface Evidence {
  reports: readonly RepositoryReport[];
  /** Whether a person approved the requirements. */
  approved: boolean;
  /** Identifies the checks that ran, and the code they ran on. */
  checks_sha: string;
  code: string;
  /** For each requirement, the names of the tests that failed once it was broken on purpose. Absent when it was not tried. */
  broken?: ReadonlyMap<string, ReadonlySet<string>>;
  at: string;
}

const tests = (n: number) => (n === 1 ? 'test' : 'tests');

export function resultOf(promise: RequirementPromise, evidence: Evidence): RequirementResult {
  const about = { requirement_sha: requirementSha(promise), checks_sha: evidence.checks_sha, code: evidence.code };
  const noticed = evidence.broken?.get(promise.id);
  const named = evidence.reports.flatMap((r) => (r.tests ?? []).filter((t) => t.requirements.includes(promise.id)).map((t) => ({ ...t, repository: r.repository })));
  const checks = named.filter((t) => t.outcome !== 'skipped').map((t): ResultCheck => ({
    repository: t.repository, name: t.name, place: t.place, passed: t.outcome === 'passed',
    failed_on_broken_code: noticed ? noticed.has(t.name) : null,
  }));
  const result = (value: ResultValue, reason: string): RequirementResult => ({ requirement_id: promise.id, value, reason, about, checks, set_by: 'engine', at: evidence.at });

  const failed = checks.filter((c) => !c.passed);
  if (failed.length > 0) return result('failed', checks.length === 1 ? 'Its test failed.' : `${failed.length} of its ${checks.length} tests failed.`);
  const unreadable = evidence.reports.find((r) => r.tests === null);
  if (checks.length === 0) {
    if (unreadable) return result('unknown', unreadable.problem ?? `The ${unreadable.repository} has no test report.`);
    return result('unknown', named.length > 0 ? 'Its tests were skipped.' : 'No test names it.');
  }
  // A report that is missing may hold a failed test.
  if (unreadable) return result('unknown', `Its ${tests(checks.length)} passed, but ${(unreadable.problem ?? `the ${unreadable.repository} has no test report.`).replace(/^The /, 'the ')}`);
  if (!evidence.approved) return result('unknown', `Its ${tests(checks.length)} passed, but nobody approved the requirement.`);
  if (!noticed) return result('unknown', `Its ${tests(checks.length)} passed, but nobody tried whether ${checks.length === 1 ? 'it notices' : 'they notice'} when the requirement is broken.`);
  const proving = checks.filter((c) => c.failed_on_broken_code);
  if (proving.length === 0) return result('unknown', `Its ${tests(checks.length)} passed, and still passed when it was broken on purpose.`);
  return result('shown', `${checks.length} ${tests(checks.length)} passed, and ${proving.length} noticed when it was broken on purpose.`);
}

export function resultsOf(promises: readonly RequirementPromise[], evidence: Evidence): RequirementResult[] {
  return promises.map((p) => resultOf(p, evidence));
}

/** Whether a result still says something about what is there now. */
export function isCurrent(result: RequirementResult, now: ResultSubject): boolean {
  return result.about.requirement_sha === now.requirement_sha && result.about.checks_sha === now.checks_sha && result.about.code === now.code;
}

/** `all` is in the order in which the results were made. The latest one that still applies counts. */
export function resultsView(promises: readonly RequirementPromise[] | undefined, verified: { checks_sha: string; code: string } | undefined, all: readonly RequirementResult[], now: string): RequirementResults {
  const counted = new Set<RequirementResult>();
  const current = (promises ?? []).map((promise) => {
    const about = { requirement_sha: requirementSha(promise), checks_sha: verified?.checks_sha ?? '', code: verified?.code ?? '' };
    const latest = verified && all.filter((r) => r.requirement_id === promise.id && isCurrent(r, about)).at(-1);
    if (latest) counted.add(latest);
    const result: RequirementResult = latest ?? { requirement_id: promise.id, value: 'unknown', reason: 'The finished code was not checked yet.', about, checks: [], set_by: 'engine', at: now };
    return { ...result, text: promise.text, broken_when: promise.broken_when };
  });
  return { recorded: promises !== undefined, current, history: all.filter((r) => !counted.has(r)) };
}
