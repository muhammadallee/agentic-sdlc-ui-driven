/**
 * The slice of GitLab REST v4 that a coordinated release needs. Failures are classified the same
 * way as in client.ts: only a clean 404 on a GET means "not there".
 */
import { z } from 'zod';
import type { JobFact, PipelineFact } from '../release/evidence.ts';
import { GitLabError, parseBaseUrl } from './client.ts';

const sha = z.string().regex(/^[0-9a-f]{40,64}$/);
const Commits = z.array(z.object({ id: sha }));
const FileChange = z.object({ old_path: z.string().min(1), new_path: z.string().min(1) });
const Comparison = z.object({ commits: Commits, diffs: z.array(FileChange), compare_timeout: z.boolean().default(false) });
const Pipelines = z.array(z.object({ id: z.int(), sha, ref: z.string(), source: z.string(), status: z.string() }));
const Jobs = z.array(z.object({ id: z.int(), name: z.string(), status: z.string(), allow_failure: z.boolean() }));
const TagProtection = z.object({ create_access_levels: z.array(z.object({
  access_level: z.int().nullish(),
  // Set when the grant is for one user, group, key or custom role. GitLab may report a level next to it that means nothing.
  user_id: z.int().nullish(), group_id: z.int().nullish(), deploy_key_id: z.int().nullish(), member_role_id: z.int().nullish(),
})) });
const Tag = z.object({ message: z.string().nullish(), commit: z.object({ id: sha }) });
const Release = z.object({ description: z.string().nullish(), assets: z.object({ links: z.array(z.object({ name: z.string(), url: z.string() })) }) });
const Releases = z.array(z.object({ tag_name: z.string() }));
const MergeRequests = z.array(z.object({ iid: z.int(), state: z.string(), merge_commit_sha: sha.nullish(), squash_commit_sha: sha.nullish() }));

export interface ReleaseLink {
  name: string;
  url: string;
}

export interface ReleaseClient {
  /** What `candidate` adds on top of `baseline`, and whether the files differ between the two. */
  compare(projectId: number, baseline: string, candidate: string): Promise<{ treeChanged: boolean; commits: string[]; paths: string[] }>;
  pipelines(projectId: number, commit: string): Promise<PipelineFact[]>;
  jobs(projectId: number, pipelineId: number): Promise<JobFact[]>;
  /** The commits a merged request from `source` brought into `target`, or null if none was merged. */
  mergedCommits(projectId: number, source: string, target: string): Promise<string[] | null>;
  tag(projectId: number, name: string): Promise<{ sha: string; message: string } | null>;
  createTag(projectId: number, name: string, commit: string, message: string): Promise<void>;
  /** Who may create tags that match `pattern` (-1 for a grant that is not a plain access level), or null if the pattern is not protected. */
  tagProtection(projectId: number, pattern: string): Promise<{ create: number[] } | null>;
  protectTags(projectId: number, pattern: string, createLevel: number): Promise<void>;
  release(projectId: number, tag: string): Promise<{ description: string; links: ReleaseLink[] } | null>;
  /** The tag names of every GitLab release in the project. */
  releaseTags(projectId: number): Promise<string[]>;
  createRelease(projectId: number, release: { tag: string; name: string; description: string; links: ReleaseLink[] }): Promise<void>;
  packageFile(projectId: number, name: string, version: string, file: string): Promise<Uint8Array | null>;
  putPackageFile(projectId: number, name: string, version: string, file: string, content: Uint8Array): Promise<void>;
  packageFileUrl(projectId: number, name: string, version: string, file: string): string;
  file(projectId: number, path: string, ref: string): Promise<Uint8Array | null>;
  commitFiles(projectId: number, commit: { branch: string; startSha: string; message: string; files: { path: string; content: Uint8Array }[] }): Promise<void>;
}

export function createReleaseClient(options: { baseUrl: string; token: string; timeoutMs?: number }): ReleaseClient {
  const base = `${parseBaseUrl(options.baseUrl)}/api/v4`;
  const enc = encodeURIComponent;

  async function request(method: string, path: string, body?: { json: unknown } | { bytes: Uint8Array }): Promise<Uint8Array | null> {
    let response: Response;
    let received: Uint8Array;
    try {
      response = await fetch(base + path, {
        method, redirect: 'manual', signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
        headers: { 'private-token': options.token, ...(body && 'json' in body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: 'json' in body ? JSON.stringify(body.json) : Buffer.from(body.bytes) } : {}),
      });
      received = new Uint8Array(await response.arrayBuffer());
    } catch {
      // The underlying error is dropped on purpose: it can carry request details.
      throw new GitLabError('network', `could not get an answer from GitLab (${method} ${path})`);
    }
    const what = `GitLab answered ${response.status} to ${method} ${path}`;
    if (response.status === 404 && method === 'GET') return null;
    if (response.status === 401) throw new GitLabError('unauthorized', `${what}: the token was not accepted`);
    if (response.status === 403) throw new GitLabError('forbidden', `${what}: the token is not allowed to do this`);
    if (response.status === 409) throw new GitLabError('conflict', what);
    if (response.status < 200 || response.status >= 300) throw new GitLabError('unexpected', what);
    return received;
  }
  async function get<T>(schema: z.ZodType<T>, path: string): Promise<T | null> {
    const received = await request('GET', path);
    if (received === null) return null;
    try {
      return schema.parse(JSON.parse(new TextDecoder().decode(received)));
    } catch {
      throw new GitLabError('unexpected', `GitLab's answer to GET ${path} was not in the expected format`);
    }
  }
  /** Every page of a list endpoint. */
  async function all<T>(schema: z.ZodType<T[]>, path: string): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; page <= 100; page++) {
      const found = (await get(schema, `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`)) ?? [];
      items.push(...found);
      if (found.length < 100) return items;
    }
    throw new GitLabError('unexpected', `GitLab returned more than 10000 items for ${path}`);
  }
  const packagePath = (projectId: number, name: string, version: string, file: string) => `/projects/${projectId}/packages/generic/${enc(name)}/${enc(version)}/${enc(file)}`;

  return {
    async compare(projectId, baseline, candidate) {
      // Two questions: `straight` compares the two trees; the default walks from the merge base and lists commits.
      const query = (straight: boolean) => `/projects/${projectId}/repository/compare?${new URLSearchParams({ from: baseline, to: candidate, straight: String(straight) }).toString()}`;
      const [trees, history] = [await get(Comparison, query(true)), await get(Comparison, query(false))];
      if (!trees || !history) throw new GitLabError('unexpected', `GitLab could not compare ${baseline.slice(0, 12)} with ${candidate.slice(0, 12)} in project ${projectId}`);
      if (trees.compare_timeout || history.compare_timeout) throw new GitLabError('unexpected', `GitLab timed out comparing ${baseline.slice(0, 12)} with ${candidate.slice(0, 12)}, so the difference is unknown`);
      // Both sides of a rename must be in scope.
      const paths = [...new Set(trees.diffs.flatMap((diff) => [diff.old_path, diff.new_path]))];
      return { treeChanged: paths.length > 0, commits: history.commits.map((c) => c.id), paths };
    },
    pipelines: (projectId, commit) => all(Pipelines, `/projects/${projectId}/pipelines?sha=${enc(commit)}`),
    jobs: (projectId, pipelineId) => all(Jobs, `/projects/${projectId}/pipelines/${pipelineId}/jobs?include_retried=true`),
    async mergedCommits(projectId, source, target) {
      const query = new URLSearchParams({ source_branch: source, target_branch: target, state: 'all' });
      const merged = (await all(MergeRequests, `/projects/${projectId}/merge_requests?${query.toString()}`)).filter((mr) => mr.state === 'merged');
      if (merged.length === 0) return null;
      const commits = new Set<string>();
      for (const mr of merged) {
        for (const commit of await all(Commits, `/projects/${projectId}/merge_requests/${mr.iid}/commits`)) commits.add(commit.id);
        for (const extra of [mr.merge_commit_sha, mr.squash_commit_sha]) if (extra) commits.add(extra);
      }
      return [...commits];
    },
    async tag(projectId, name) {
      const found = await get(Tag, `/projects/${projectId}/repository/tags/${enc(name)}`);
      return found ? { sha: found.commit.id, message: found.message ?? '' } : null;
    },
    async createTag(projectId, name, commit, message) {
      await request('POST', `/projects/${projectId}/repository/tags`, { json: { tag_name: name, ref: commit, message } });
    },
    async tagProtection(projectId, pattern) {
      const found = await get(TagProtection, `/projects/${projectId}/protected_tags/${enc(pattern)}`);
      return found ? { create: found.create_access_levels.map((l) => (l.user_id ?? l.group_id ?? l.deploy_key_id ?? l.member_role_id) == null ? l.access_level ?? -1 : -1) } : null;
    },
    async protectTags(projectId, pattern, createLevel) {
      await request('POST', `/projects/${projectId}/protected_tags`, { json: { name: pattern, create_access_level: createLevel } });
    },
    async release(projectId, tag) {
      const found = await get(Release, `/projects/${projectId}/releases/${enc(tag)}`);
      return found ? { description: found.description ?? '', links: found.assets.links.map(({ name, url }) => ({ name, url })) } : null;
    },
    releaseTags: async (projectId) => (await all(Releases, `/projects/${projectId}/releases`)).map((r) => r.tag_name),
    async createRelease(projectId, { tag, name, description, links }) {
      await request('POST', `/projects/${projectId}/releases`, { json: { tag_name: tag, name, description, assets: { links } } });
    },
    packageFile: (projectId, name, version, file) => request('GET', packagePath(projectId, name, version, file)),
    async putPackageFile(projectId, name, version, file, content) {
      await request('PUT', packagePath(projectId, name, version, file), { bytes: content });
    },
    packageFileUrl: (projectId, name, version, file) => base + packagePath(projectId, name, version, file),
    file: (projectId, path, ref) => request('GET', `/projects/${projectId}/repository/files/${enc(path)}/raw?ref=${enc(ref)}`),
    async commitFiles(projectId, { branch, startSha, message, files }) {
      // GitLab wants to be told whether each path is new.
      const actions = [];
      for (const f of files) {
        const exists = (await request('GET', `/projects/${projectId}/repository/files/${enc(f.path)}/raw?ref=${enc(startSha)}`)) !== null;
        actions.push({ action: exists ? 'update' : 'create', file_path: f.path, encoding: 'base64', content: Buffer.from(f.content).toString('base64') });
      }
      await request('POST', `/projects/${projectId}/repository/commits`, {
        json: { branch, start_sha: startSha, commit_message: message, actions },
      });
    },
  };
}
