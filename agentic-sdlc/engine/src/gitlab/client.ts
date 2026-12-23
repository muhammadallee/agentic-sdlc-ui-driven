/**
 * The slice of GitLab REST v4 that provisioning needs.
 *
 * Failures are classified, because what is safe to do next depends on why a call failed:
 * only a clean 404 is reported as "not there" (null). Redirects are never followed, so the
 * token is only ever sent to the configured host.
 */
import { z } from 'zod';

export type GitLabErrorKind = 'malformed_url' | 'network' | 'unauthorized' | 'forbidden' | 'conflict' | 'unexpected';

export class GitLabError extends Error {
  readonly kind: GitLabErrorKind;
  constructor(kind: GitLabErrorKind, message: string) {
    super(message);
    this.name = 'GitLabError';
    this.kind = kind;
  }
}

const Project = z.object({
  id: z.int(),
  path_with_namespace: z.string(),
  description: z.string().nullish(),
  default_branch: z.string().nullish(),
  empty_repo: z.boolean().default(false),
  http_url_to_repo: z.string(),
});
const Group = z.object({ id: z.int(), full_path: z.string(), description: z.string().nullish() });
const Branch = z.object({ name: z.string(), commit: z.object({ id: z.string().regex(/^[0-9a-f]{40,64}$/) }) });
const Levels = z.array(z.object({ access_level: z.int().nullable() }));
const Protection = z.object({ push_access_levels: Levels, merge_access_levels: Levels, allow_force_push: z.boolean() });
const Token = z.object({ active: z.boolean(), scopes: z.array(z.string()) });
const MergeRequests = z.array(z.object({ iid: z.int(), state: z.enum(['opened', 'closed', 'locked', 'merged']), web_url: z.string() }));
const MergeRequestCommits = z.array(z.object({ id: z.string() }));
const Pipelines = z.array(z.object({ id: z.int(), status: z.string(), sha: z.string() }));

export type GitLabProject = z.infer<typeof Project>;
export type GitLabGroup = z.infer<typeof Group>;
export interface BranchProtection {
  push: number[];
  merge: number[];
  allowForcePush: boolean;
}

export interface GitLabClient {
  token(): Promise<z.infer<typeof Token>>;
  group(path: string): Promise<GitLabGroup | null>;
  /** The groups the token may work in, by path. */
  groups(): Promise<GitLabGroup[]>;
  createSubgroup(parentId: number, path: string, description: string): Promise<void>;
  project(idOrPath: number | string): Promise<GitLabProject | null>;
  createProject(namespaceId: number, path: string, description: string): Promise<void>;
  setDefaultBranch(projectId: number, branch: string): Promise<void>;
  describeProject(projectId: number, description: string): Promise<void>;
  describeGroup(groupId: number, description: string): Promise<void>;
  branch(projectId: number, name: string): Promise<{ sha: string } | null>;
  createBranch(projectId: number, name: string, ref: string): Promise<void>;
  protection(projectId: number, branch: string): Promise<BranchProtection | null>;
  protect(projectId: number, branch: string, levels: { push: number; merge: number }): Promise<void>;
  unprotect(projectId: number, branch: string): Promise<void>;
  /** Merge requests from `source` into `target` in any state, newest first. */
  mergeRequests(projectId: number, source: string, target: string): Promise<z.infer<typeof MergeRequests>>;
  /** Whether the merge request brings exactly this commit with it. */
  mergeRequestContains(projectId: number, iid: number, sha: string): Promise<boolean>;
  createMergeRequest(projectId: number, request: { source: string; target: string; title: string; description: string }): Promise<void>;
  /** The newest pipeline that ran for exactly this commit, or null. */
  latestPipeline(projectId: number, sha: string): Promise<{ id: number; status: string } | null>;
  /** Given to git for HTTPS pushes. Kept behind a method so it is not an enumerable field. */
  pushToken(): string;
}

export function parseBaseUrl(raw: string): string {
  const bad = (why: string) => new GitLabError('malformed_url', `the GitLab base URL ${why}`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw bad('is not a valid URL');
  }
  if (url.username || url.password) throw bad('must not contain credentials');
  if (url.search || url.hash) throw bad('must not contain a query or fragment');
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw bad('must use https');
  return url.href.replace(/\/+$/, '');
}

export function createGitLabClient(options: { baseUrl: string; token: string; timeoutMs?: number }): GitLabClient {
  const base = `${parseBaseUrl(options.baseUrl)}/api/v4`;
  const enc = encodeURIComponent;

  async function request(method: string, path: string, body?: unknown): Promise<{ found: boolean; text: string }> {
    let response: Response;
    let text: string;
    try {
      response = await fetch(base + path, {
        method, redirect: 'manual', signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
        headers: { 'private-token': options.token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      text = await response.text();
    } catch {
      // The underlying error is dropped on purpose: it can carry request details.
      throw new GitLabError('network', `could not get an answer from GitLab (${method} ${path})`);
    }
    const what = `GitLab answered ${response.status} to ${method} ${path}`;
    if (response.status === 404 && method === 'GET') return { found: false, text };
    if (response.status === 401) throw new GitLabError('unauthorized', `${what}: the token was not accepted`);
    if (response.status === 403) throw new GitLabError('forbidden', `${what}: the token is not allowed to do this`);
    if (response.status === 409) throw new GitLabError('conflict', what);
    if (response.status < 200 || response.status >= 300) throw new GitLabError('unexpected', what);
    return { found: true, text };
  }
  async function get<T>(schema: z.ZodType<T>, path: string): Promise<T | null> {
    const { found, text } = await request('GET', path);
    if (!found) return null;
    try {
      return schema.parse(JSON.parse(text));
    } catch {
      throw new GitLabError('unexpected', `GitLab's answer to GET ${path} was not in the expected format`);
    }
  }
  const levels = (items: z.infer<typeof Levels>) => items.map((l) => l.access_level ?? -1).sort((a, b) => a - b);

  return {
    async token() {
      const found = await get(Token, '/personal_access_tokens/self');
      if (!found) throw new GitLabError('unexpected', 'GitLab could not describe the token in use');
      return found;
    },
    group: (path) => get(Group, `/groups/${enc(path)}`),
    async groups() {
      const found: GitLabGroup[] = [];
      // 30 is Developer. Below that, nothing can be created in a group.
      for (let page = 1; ; page++) {
        const some = (await get(z.array(Group), `/groups?min_access_level=30&order_by=path&sort=asc&per_page=100&page=${page}`));
        // Part of the list must not look like all of it.
        if (!some) throw new GitLabError('unexpected', 'GitLab did not return all groups. Try again, or type the group path instead.');
        if (page > 100 && some.length > 0) throw new GitLabError('unexpected', 'This token can see more than 10,000 groups, which is too many to list. Type the group path instead.');
        found.push(...some);
        if (some.length < 100) break;
      }
      return found;
    },
    async createSubgroup(parentId, path, description) {
      await request('POST', '/groups', { parent_id: parentId, path, name: path, description, visibility: 'private' });
    },
    project: (ref) => get(Project, `/projects/${enc(String(ref))}`),
    async createProject(namespaceId, path, description) {
      await request('POST', '/projects', { namespace_id: namespaceId, path, name: path, description, visibility: 'private', initialize_with_readme: false });
    },
    async setDefaultBranch(projectId, branch) {
      await request('PUT', `/projects/${projectId}`, { default_branch: branch });
    },
    async describeProject(projectId, description) {
      await request('PUT', `/projects/${projectId}`, { description });
    },
    async describeGroup(groupId, description) {
      await request('PUT', `/groups/${groupId}`, { description });
    },
    async branch(projectId, name) {
      const found = await get(Branch, `/projects/${projectId}/repository/branches/${enc(name)}`);
      return found ? { sha: found.commit.id } : null;
    },
    async createBranch(projectId, name, ref) {
      await request('POST', `/projects/${projectId}/repository/branches`, { branch: name, ref });
    },
    async protection(projectId, branch) {
      const found = await get(Protection, `/projects/${projectId}/protected_branches/${enc(branch)}`);
      return found ? { push: levels(found.push_access_levels), merge: levels(found.merge_access_levels), allowForcePush: found.allow_force_push } : null;
    },
    async protect(projectId, branch, { push, merge }) {
      await request('POST', `/projects/${projectId}/protected_branches`, { name: branch, push_access_level: push, merge_access_level: merge, allow_force_push: false });
    },
    async unprotect(projectId, branch) {
      await request('DELETE', `/projects/${projectId}/protected_branches/${enc(branch)}`);
    },
    async mergeRequests(projectId, source, target) {
      const query = new URLSearchParams({ source_branch: source, target_branch: target, state: 'all', order_by: 'created_at', sort: 'desc' });
      return (await get(MergeRequests, `/projects/${projectId}/merge_requests?${query.toString()}`)) ?? [];
    },
    async mergeRequestContains(projectId, iid, sha) {
      for (let page = 1; page <= 100; page++) {
        const found = (await get(MergeRequestCommits, `/projects/${projectId}/merge_requests/${iid}/commits?per_page=100&page=${page}`)) ?? [];
        if (found.some((commit) => commit.id === sha)) return true;
        if (found.length < 100) return false;
      }
      return false;
    },
    async createMergeRequest(projectId, { source, target, title, description }) {
      await request('POST', `/projects/${projectId}/merge_requests`, { source_branch: source, target_branch: target, title, description });
    },
    async latestPipeline(projectId, sha) {
      const query = new URLSearchParams({ sha, order_by: 'id', sort: 'desc' });
      const found = (await get(Pipelines, `/projects/${projectId}/pipelines?${query.toString()}`)) ?? [];
      // The filter is applied by the server. Check it anyway: a green pipeline for another commit proves nothing.
      const match = found.find((p) => p.sha === sha);
      return match ? { id: match.id, status: match.status } : null;
    },
    pushToken: () => options.token,
  };
}
