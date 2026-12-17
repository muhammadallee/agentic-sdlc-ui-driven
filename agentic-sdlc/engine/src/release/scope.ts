/**
 * Version and participation rules for a coordinated release (plan sections 7.1 and 7.3).
 * Pure: the caller gathers the facts from GitLab, these functions decide what they mean.
 */
import { ReleaseVersion } from '../contracts/index.ts';

export type Role = 'frontend' | 'backend' | 'orchestration';

export interface ComponentFacts {
  role: Role;
  baseline: string;
  candidate: string;
  /** Whether the tracked files differ between baseline and candidate. */
  treeChanged: boolean;
  /** Every commit reachable from the candidate and not from the baseline. */
  commits: string[];
}

export interface ScopePlan {
  changed: Role[];
  unchanged: Role[];
  unapproved: { role: Role; sha: string }[];
  problems: string[];
}

function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < 4; i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export const latestOf = (published: readonly string[]): string | undefined => [...published].sort(compareVersions).at(-1);

export function nextVersion(published: readonly string[]): string {
  const latest = latestOf(published);
  if (!latest) return '1.0.0.0';
  const parts = latest.split('.');
  return [...parts.slice(0, 3), String(Number(parts[3]) + 1)].join('.');
}

/** Why this version cannot be used, or null if it can. */
export function versionProblem(version: string, published: readonly string[]): string | null {
  if (!ReleaseVersion.safeParse(version).success) return `"${version}" is not a version. Use four numbers as major.minor.hotfix.build, for example 1.0.0.0.`;
  if (published.includes(version)) return `Version ${version} has already been used.`;
  const latest = latestOf(published);
  if (latest && compareVersions(version, latest) < 0) return `Version ${version} must be newer than ${latest}, the last release.`;
  return null;
}

/**
 * @param approved commits that belong to the selected iterations
 * @param accepted commits outside them that the approver has taken into scope by sha
 */
export function planScope(components: readonly ComponentFacts[], approved: ReadonlySet<string>, accepted: ReadonlySet<string>): ScopePlan {
  const plan: ScopePlan = { changed: [], unchanged: [], unapproved: [], problems: [] };
  for (const component of components) {
    (component.treeChanged ? plan.changed : plan.unchanged).push(component.role);
    for (const sha of component.commits) {
      if (approved.has(sha) || accepted.has(sha)) continue;
      plan.unapproved.push({ role: component.role, sha });
      plan.problems.push(`${component.role} contains commit ${sha.slice(0, 12)}, which is not part of any selected iteration.`);
    }
  }
  if (plan.changed.length === 0 && plan.problems.length === 0) plan.problems.push('Nothing has changed since the last release, so there is nothing to release.');
  return plan;
}
