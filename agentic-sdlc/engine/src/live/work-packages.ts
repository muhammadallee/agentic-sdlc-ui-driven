/**
 * Work packages as proposed by the planning phase (plan section 4.3).
 *
 * They live in one fenced block inside the planning document, so what a person approves at G4 is
 * exactly what implementation later executes. A package says where an agent may write. It never
 * says what to execute: verification commands come from configuration a person wrote.
 */
import { z } from 'zod';

const text = z.string().trim().min(1);
const PackageId = z.string().regex(/^WP-[A-Z0-9][A-Z0-9-]*$/);

export const NpmName = z.string().regex(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/);
// One exact version. A range, a tag, a URL or a git reference would let the installer choose what the plan did not name.
export const ExactVersion = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);

/**
 * A package the engine makes itself from a reviewed template, instead of an agent: a new project needs a
 * lockfile, and only an installer can write one. What a person approves at G4 names the template, the
 * project and every added dependency with its exact version.
 */
export const Scaffold = z.strictObject({
  template: z.string().regex(/^[a-z][a-z0-9-]*$/),
  name: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  /** Libraries the requirements need beyond what the template has. */
  dependencies: z.array(z.strictObject({ name: NpmName, version: ExactVersion, dev: z.boolean() })),
});
export type Scaffold = z.output<typeof Scaffold>;

export const PlannedPackage = z.strictObject({
  id: PackageId,
  title: text,
  repository: z.enum(['backend', 'frontend']),
  depends_on: z.array(PackageId),
  allowed_paths: z.array(text).min(1),
  instructions: text,
  /** Set only on the package that starts a repository that has no project yet. */
  scaffold: Scaffold.optional(),
});
export type PlannedPackage = z.output<typeof PlannedPackage>;

// Files that control git, the agent or the pipeline that judges the agent's work.
const PROTECTED_SEGMENTS = new Set(['.git', '.claude', '.mcp.json', '.gitlab-ci.yml', '.gitattributes', '.gitmodules', '.gitignore',
  // They steer an installation, which may use the network.
  '.npmrc', '.yarnrc', '.yarnrc.yml', '.pnpmfile.cjs']);

/** True for a path that no work package may touch, whatever it was allowed. */
export function isProtectedPath(path: string): boolean {
  return path.split('/').some((segment) => PROTECTED_SEGMENTS.has(segment.toLowerCase()));
}

/** Whether a repository-relative file path is covered by one of the allowed patterns. */
export function matchesAllowed(path: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => {
    let source = '';
    for (let i = 0; i < pattern.length; i++) {
      if (pattern.startsWith('**/', i)) {
        source += '(?:.*/)?';
        i += 2;
      } else if (pattern.startsWith('**', i)) {
        source += '.*';
        i += 1;
      } else if (pattern[i] === '*') source += '[^/]*';
      else source += (pattern[i] ?? '').replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp('^' + source + '$').test(path);
  });
}

/** The leading path segments of a pattern that contain no wildcard. */
function fixedSegments(pattern: string): string[] {
  const segments = pattern.toLowerCase().split('/');
  const wild = segments.findIndex((s) => s.includes('*'));
  return wild < 0 ? segments : segments.slice(0, wild);
}

/**
 * Whether two packages could ever write the same file. It errs towards yes: a false yes costs
 * some waiting, a false no would let two agents work on one file.
 */
export function mayOverlap(a: PlannedPackage, b: PlannedPackage): boolean {
  if (a.repository !== b.repository) return false;
  // A scaffold writes the root of the project.
  if (a.scaffold || b.scaffold) return true;
  return a.allowed_paths.some((left) => b.allowed_paths.some((right) => {
    const [x, y] = [fixedSegments(left), fixedSegments(right)];
    return x.slice(0, y.length).every((segment, i) => segment === y[i]);
  }));
}

/** The rule of isSafePattern in words, for the agent that writes the paths. */
export const PATH_RULES = `The engine refuses a plan with any other kind of path. A path uses forward slashes and has no wildcard in its first part: write src/** or tsconfig.json, never ** or tsconfig*.json. Name each file at the top of the repository in full. No package may be given ${[...PROTECTED_SEGMENTS].join(', ')}, not even to create it. Where the plan or the tasks mention one of these, leave it out: the engine or a person looks after it.`;

function isSafePattern(path: string): boolean {
  if (/[\\\0:]/.test(path) || path.startsWith('/')) return false;
  const segments = path.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..' || PROTECTED_SEGMENTS.has(s.toLowerCase()))) return false;
  // A wildcard in the first segment would grant the whole repository.
  return !segments[0]?.includes('*');
}

function cyclic(packages: readonly PlannedPackage[]): string[] {
  const remaining = new Map(packages.map((p) => [p.id, p]));
  for (let removed = true; removed; ) {
    removed = false;
    for (const [id, p] of remaining) {
      if (p.depends_on.some((dep) => remaining.has(dep))) continue;
      remaining.delete(id);
      removed = true;
    }
  }
  return [...remaining.keys()].sort();
}

export function planProblems(packages: readonly PlannedPackage[]): string[] {
  if (packages.length === 0) return ['the plan has no work packages'];
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const p of packages) {
    if (ids.has(p.id)) problems.push(`${p.id} appears more than once`);
    ids.add(p.id);
  }
  for (const p of packages) {
    for (const dep of p.depends_on) if (!ids.has(dep)) problems.push(`${p.id} depends on ${dep}, which is not in the plan`);
    for (const path of p.allowed_paths) if (!isSafePattern(path)) problems.push(`${p.id} may not be given the path ${path}`);
  }
  if (problems.length > 0) return problems;
  const cycle = cyclic(packages);
  return cycle.length > 0 ? [`these packages depend on each other in a cycle: ${cycle.join(', ')}`] : [];
}

/** Dependency order. Among packages that are ready at the same time, the lowest id goes first. */
export function executionOrder(packages: readonly PlannedPackage[]): PlannedPackage[] {
  const ordered: PlannedPackage[] = [];
  const done = new Set<string>();
  const waiting = [...packages].sort((a, b) => (a.id < b.id ? -1 : 1));
  while (waiting.length > 0) {
    const index = waiting.findIndex((p) => p.depends_on.every((dep) => done.has(dep)));
    const [next] = index < 0 ? [] : waiting.splice(index, 1);
    if (!next) throw new Error('the work packages cannot be ordered');
    ordered.push(next);
    done.add(next.id);
  }
  return ordered;
}

const BLOCK = /^```json work-packages\n([\s\S]*?)\n```$/gm;

export function renderPlanBlock(packages: readonly PlannedPackage[]): string {
  return '```json work-packages\n' + JSON.stringify(packages, null, 2) + '\n```\n';
}

export function parsePlanBlock(document: string): PlannedPackage[] {
  const blocks = [...document.matchAll(BLOCK)];
  const body = blocks[0]?.[1];
  if (body === undefined) throw new Error('the planning document has no work-packages block');
  if (blocks.length > 1) throw new Error('the planning document has more than one work-packages block');
  const packages = z.array(PlannedPackage).parse(JSON.parse(body));
  const problems = planProblems(packages);
  if (problems.length > 0) throw new Error(problems.join('; '));
  return packages;
}
