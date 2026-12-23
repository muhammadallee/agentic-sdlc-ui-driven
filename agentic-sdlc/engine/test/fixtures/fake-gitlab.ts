/** An in-memory stand-in for the parts of GitLab REST v4 that provisioning uses. Test code only. */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

interface FakeProject {
  id: number;
  path_with_namespace: string;
  description: string;
  default_branch: string | null;
  branches: Map<string, string>;
  protections: Map<string, { push: number; merge: number; force: boolean }>;
}

interface FakeMergeRequest {
  iid: number;
  project_id: number;
  source_branch: string;
  target_branch: string;
  title: string;
  state: 'opened' | 'closed' | 'locked' | 'merged';
  commits?: string[];
  merge_commit_sha?: string | null;
}
interface FakeTag {
  sha: string;
  message: string;
}

export interface FakeGitLab {
  mergeRequests: FakeMergeRequest[];
  pipelines: { id: number; project_id: number; sha: string; status: string; ref?: string; source?: string }[];
  jobs: { id: number; pipeline_id: number; name: string; status: string; allow_failure: boolean }[];
  /** Keyed by "<project id>/<tag name>". */
  tags: Map<string, FakeTag>;
  /** The access level allowed to create tags that match a pattern. Keyed by "<project id>/<pattern>". */
  /** A level, or the raw list of grants that GitLab would answer with. */
  tagProtections: Map<string, number | object[]>;
  /** Keyed by "<project id>/<tag name>". */
  releases: Map<string, { name: string; description: string; links: { name: string; url: string }[] }>;
  /** Keyed by "<project id>/<package>/<version>/<file>". */
  packages: Map<string, Uint8Array>;
  /** Keyed by "<project id>/<branch>/<path>". */
  files: Map<string, Uint8Array>;
  /** Appends a commit to the project's main branch. Two commits with the same tree have the same files. */
  commit(projectId: number, sha: string, tree: string): void;
  openMergeRequest(projectId: number, source: string, target: string, commits: string[]): number;
  /** Merges a merge request with the given merge commit, which becomes the head of main. */
  mergeInto(projectId: number, iid: number, sha: string, tree: string): void;
  url: string;
  token: string;
  scopes: string[];
  groups: Map<string, { id: number; description: string }>;
  projects: Map<string, FakeProject>;
  /** Every request that was not a GET, as "METHOD /path". */
  mutations: string[];
  addGroup(path: string, description?: string): number;
  addProject(path: string, init?: { description?: string; default_branch?: string; branches?: Record<string, string> }): FakeProject;
  /** The next matching request is carried out, and then the connection is dropped before the reply. */
  dropReplyTo(method: string, path: RegExp): void;
  /** The next matching request is refused with a 500 and has no effect. */
  failOn(method: string, path: RegExp): void;
  close(): Promise<void>;
}

async function bodyOf(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

export async function startFakeGitLab(): Promise<FakeGitLab> {
  let nextId = 100;
  const history = new Map<number, { sha: string; tree: string }[]>();
  const drops: { method: string; path: RegExp }[] = [];
  const failures: { method: string; path: RegExp }[] = [];
  const take = (list: typeof drops, method: string, path: string): boolean => {
    const i = list.findIndex((f) => f.method === method && f.path.test(path));
    if (i < 0) return false;
    list.splice(i, 1);
    return true;
  };

  const fake: FakeGitLab = {
    mergeRequests: [],
    pipelines: [],
    jobs: [],
    tags: new Map(),
    tagProtections: new Map(),
    releases: new Map(),
    packages: new Map(),
    files: new Map(),
    commit(projectId, sha, tree) {
      const commits = history.get(projectId) ?? [];
      history.set(projectId, [...commits, { sha, tree }]);
      findProject(String(projectId))?.branches.set('main', sha);
    },
    openMergeRequest(projectId, source, target, commits) {
      const iid = fake.mergeRequests.filter((m) => m.project_id === projectId).length + 1;
      fake.mergeRequests.push({ iid, project_id: projectId, source_branch: source, target_branch: target, title: source, state: 'opened', commits });
      return iid;
    },
    mergeInto(projectId, iid, sha, tree) {
      const mr = fake.mergeRequests.find((m) => m.project_id === projectId && m.iid === iid);
      if (!mr) throw new Error(`no merge request ${iid} in project ${projectId}`);
      mr.state = 'merged';
      mr.merge_commit_sha = sha;
      for (const c of mr.commits ?? []) fake.commit(projectId, c, tree);
      fake.commit(projectId, sha, tree);
      const prefix = `${projectId}/${mr.source_branch}/`;
      for (const [key, content] of [...fake.files]) {
        if (!key.startsWith(prefix)) continue;
        for (const ref of [sha, mr.target_branch]) fake.files.set(`${projectId}/${ref}/${key.slice(prefix.length)}`, content);
      }
    },
    url: '',
    token: 'glpat-fake-token-for-tests',
    scopes: ['api'],
    groups: new Map(),
    projects: new Map(),
    mutations: [],
    addGroup(path, description = '') {
      const id = nextId++;
      fake.groups.set(path, { id, description });
      return id;
    },
    addProject(path, init = {}) {
      const project: FakeProject = {
        id: nextId++, path_with_namespace: path, description: init.description ?? '',
        default_branch: init.default_branch ?? null, branches: new Map(Object.entries(init.branches ?? {})), protections: new Map(),
      };
      fake.projects.set(path, project);
      return project;
    },
    dropReplyTo: (method, path) => void drops.push({ method, path }),
    failOn: (method, path) => void failures.push({ method, path }),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };

  const findProject = (ref: string): FakeProject | undefined =>
    /^\d+$/.test(ref) ? [...fake.projects.values()].find((p) => p.id === Number(ref)) : fake.projects.get(ref);
  const projectJson = (p: FakeProject) => ({
    id: p.id, path_with_namespace: p.path_with_namespace, description: p.description, default_branch: p.default_branch,
    empty_repo: p.branches.size === 0, http_url_to_repo: `${fake.url}/${p.path_with_namespace}.git`,
  });

  function route(method: string, url: URL, raw: Buffer): [number, unknown] {
    const isPackage = /\/packages\/generic\//.test(url.pathname);
    const body = raw.length > 0 && !isPackage ? (JSON.parse(raw.toString('utf8')) as Record<string, unknown>) : {};
    const parts = url.pathname.replace(/^\/api\/v4\//, '').split('/').map(decodeURIComponent);
    const [root, ref, a, b, c] = parts;
    if (root === 'personal_access_tokens' && ref === 'self') return [200, { active: true, scopes: fake.scopes }];
    if (root === 'groups') {
      if (method === 'GET' && !ref) {
        const page = Number(url.searchParams.get('page') ?? 1);
        return [200, [...fake.groups].slice((page - 1) * 100, page * 100).map(([path, g]) => ({ id: g.id, full_path: path, description: g.description }))];
      }
      if (method === 'GET' && ref) {
        const [path, group] = [...fake.groups].find(([name, g]) => name === ref || String(g.id) === ref) ?? [];
        return group ? [200, { id: group.id, full_path: path, description: group.description }] : [404, {}];
      }
      if (method === 'PUT') {
        const group = [...fake.groups.values()].find((g) => g.id === Number(ref));
        if (!group) return [404, {}];
        group.description = String(body.description ?? '');
        return [200, {}];
      }
      if (method === 'POST') {
        const parent = [...fake.groups].find(([, g]) => g.id === body.parent_id);
        if (!parent) return [404, {}];
        const path = `${parent[0]}/${String(body.path)}`;
        if (fake.groups.has(path)) return [409, {}];
        const id = fake.addGroup(path, String(body.description ?? ''));
        return [201, { id, full_path: path, description: body.description }];
      }
    }
    if (root === 'projects') {
      if (method === 'POST' && !ref) {
        const parent = [...fake.groups].find(([, g]) => g.id === body.namespace_id);
        if (!parent) return [404, {}];
        const path = `${parent[0]}/${String(body.path)}`;
        if (fake.projects.has(path)) return [400, { message: 'has already been taken' }];
        return [201, projectJson(fake.addProject(path, { description: String(body.description ?? '') }))];
      }
      const project = ref ? findProject(ref) : undefined;
      if (!project) return [404, {}];
      if (!a) {
        if (method === 'GET') return [200, projectJson(project)];
        if (method === 'PUT') {
          if (body.default_branch !== undefined) project.default_branch = String(body.default_branch);
          if (body.description !== undefined) project.description = String(body.description);
          return [200, projectJson(project)];
        }
      }
      if (a === 'repository' && b === 'branches') {
        if (method === 'GET' && c) {
          const sha = project.branches.get(c);
          return sha ? [200, { name: c, commit: { id: sha } }] : [404, {}];
        }
        if (method === 'POST') {
          const name = String(body.branch);
          const from = project.branches.get(String(body.ref)) ?? ([...project.branches.values()].includes(String(body.ref)) ? String(body.ref) : null);
          if (!from) return [400, {}];
          if (project.branches.has(name)) return [400, { message: 'Branch already exists' }];
          project.branches.set(name, from);
          return [201, { name, commit: { id: from } }];
        }
      }
      if (a === 'repository' && b === 'compare' && method === 'GET') {
        const commits = history.get(project.id) ?? [];
        const from = commits.findIndex((x) => x.sha === url.searchParams.get('from'));
        const to = commits.findIndex((x) => x.sha === url.searchParams.get('to'));
        if (from < 0 || to < 0) return [404, {}];
        const changed = commits[from]?.tree !== commits[to]?.tree;
        const prefix = `${project.id}/${url.searchParams.get('to')}/`;
        const paths = [...fake.files.keys()].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
        const diffs = (paths.length ? paths : ['changed']).map((path) => ({ old_path: path, new_path: path }));
        return [200, { commits: commits.slice(from + 1, to + 1).map((x) => ({ id: x.sha })), diffs: changed ? diffs : [], compare_timeout: false }];
      }
      if (a === 'repository' && b === 'commits' && method === 'POST') {
        const branch = String(body.branch);
        if (project.branches.has(branch)) return [400, { message: 'A branch with that name already exists' }];
        const actions = body.actions as { action: string; file_path: string; content: string }[];
        for (const action of actions) {
          const exists = fake.files.has(`${project.id}/${String(body.start_sha)}/${action.file_path}`);
          if (action.action === 'create' && exists) return [400, { message: 'A file with this name already exists' }];
          if (action.action === 'update' && !exists) return [400, { message: "A file with this name doesn't exist" }];
        }
        const sha = String(nextId++).padStart(40, '0');
        project.branches.set(branch, sha);
        for (const action of actions) fake.files.set(`${project.id}/${branch}/${action.file_path}`, new Uint8Array(Buffer.from(action.content, 'base64')));
        return [201, { id: sha }];
      }
      if (a === 'repository' && b === 'files' && c && parts[5] === 'raw' && method === 'GET') {
        const found = fake.files.get(`${project.id}/${url.searchParams.get('ref') ?? ''}/${c}`);
        return found ? [200, found] : [404, {}];
      }
      if (a === 'repository' && b === 'tags') {
        if (method === 'GET' && c) {
          const tag = fake.tags.get(`${project.id}/${c}`);
          return tag ? [200, { name: c, message: tag.message, commit: { id: tag.sha } }] : [404, {}];
        }
        if (method === 'POST') {
          const key = `${project.id}/${String(body.tag_name)}`;
          if (fake.tags.has(key)) return [400, { message: 'Tag already exists' }];
          fake.tags.set(key, { sha: String(body.ref), message: String(body.message ?? '') });
          return [201, {}];
        }
      }
      if (a === 'protected_tags') {
        if (method === 'GET' && b) {
          const level = fake.tagProtections.get(`${project.id}/${b}`);
          return level === undefined ? [404, {}] : [200, { name: b, create_access_levels: typeof level === 'number' ? [{ access_level: level }] : level }];
        }
        if (method === 'POST') {
          const key = `${project.id}/${String(body.name)}`;
          if (fake.tagProtections.has(key)) return [409, {}];
          fake.tagProtections.set(key, Number(body.create_access_level));
          return [201, {}];
        }
        if (method === 'DELETE' && b) return fake.tagProtections.delete(`${project.id}/${b}`) ? [204, null] : [404, {}];
      }
      if (a === 'releases') {
        if (method === 'GET' && !b) {
          const prefix = `${project.id}/`;
          return [200, [...fake.releases.keys()].filter((k) => k.startsWith(prefix)).map((k) => ({ tag_name: k.slice(prefix.length) }))];
        }
        if (method === 'GET' && b) {
          const release = fake.releases.get(`${project.id}/${b}`);
          return release ? [200, { description: release.description, assets: { links: release.links } }] : [404, {}];
        }
        if (method === 'POST') {
          const key = `${project.id}/${String(body.tag_name)}`;
          if (fake.releases.has(key)) return [409, {}];
          fake.releases.set(key, { name: String(body.name), description: String(body.description), links: (body.assets as { links: { name: string; url: string }[] }).links });
          return [201, {}];
        }
      }
      if (a === 'packages' && b === 'generic') {
        const key = `${project.id}/${parts.slice(4).join('/')}`;
        if (method === 'GET') {
          const found = fake.packages.get(key);
          return found ? [200, found] : [404, {}];
        }
        if (method === 'PUT') {
          fake.packages.set(key, new Uint8Array(raw));
          return [201, {}];
        }
      }
      if (a === 'merge_requests' && b && c === 'commits' && method === 'GET') {
        const mr = fake.mergeRequests.find((m) => m.project_id === project.id && m.iid === Number(b));
        return mr ? [200, (mr.commits ?? []).map((id) => ({ id }))] : [404, {}];
      }
      if (a === 'pipelines' && b && c === 'jobs' && method === 'GET') {
        return [200, fake.jobs.filter((j) => j.pipeline_id === Number(b)).map(({ id, name, status, allow_failure }) => ({ id, name, status, allow_failure }))];
      }
      if (a === 'merge_requests') {
        if (method === 'GET') {
          const found = fake.mergeRequests.filter((mr) => mr.project_id === project.id && mr.source_branch === url.searchParams.get('source_branch') && mr.target_branch === url.searchParams.get('target_branch'));
          return [200, found.map((mr) => ({ ...mr, web_url: `${fake.url}/${project.path_with_namespace}/-/merge_requests/${mr.iid}` })).reverse()];
        }
        if (method === 'POST') {
          const mr: FakeMergeRequest = { iid: fake.mergeRequests.filter((m) => m.project_id === project.id).length + 1, project_id: project.id, source_branch: String(body.source_branch), target_branch: String(body.target_branch), title: String(body.title), state: 'opened' };
          fake.mergeRequests.push(mr);
          return [201, mr];
        }
      }
      if (a === 'pipelines' && method === 'GET') {
        return [200, fake.pipelines.filter((p) => p.project_id === project.id && p.sha === url.searchParams.get('sha')).map((p) => ({ ref: 'main', source: 'push', ...p })).reverse()];
      }
      if (a === 'protected_branches') {
        if (method === 'GET' && b) {
          const p = project.protections.get(b);
          return p ? [200, { name: b, push_access_levels: [{ access_level: p.push }], merge_access_levels: [{ access_level: p.merge }], allow_force_push: p.force }] : [404, {}];
        }
        if (method === 'POST') {
          const name = String(body.name);
          if (project.protections.has(name)) return [409, {}];
          project.protections.set(name, { push: Number(body.push_access_level), merge: Number(body.merge_access_level), force: Boolean(body.allow_force_push) });
          return [201, {}];
        }
        if (method === 'DELETE' && b) return project.protections.delete(b) ? [204, null] : [404, {}];
      }
    }
    return [404, {}];
  }

  const server: Server = createServer((req, res) => {
    void (async () => {
      const method = req.method ?? 'GET';
      const url = new URL(req.url ?? '/', 'http://fake');
      const body = await bodyOf(req);
      if (req.headers['private-token'] !== fake.token) {
        res.writeHead(401, { 'content-type': 'application/json' }).end('{}');
        return;
      }
      if (take(failures, method, url.pathname)) {
        res.writeHead(500, { 'content-type': 'application/json' }).end('{}');
        return;
      }
      if (method !== 'GET') fake.mutations.push(`${method} ${url.pathname}`);
      const [status, json] = route(method, url, body);
      if (take(drops, method, url.pathname)) {
        req.socket.destroy();
        return;
      }
      if (json instanceof Uint8Array) {
        res.writeHead(status, { 'content-type': 'application/octet-stream', connection: 'close' }).end(Buffer.from(json));
        return;
      }
      res.writeHead(status, { 'content-type': 'application/json', connection: 'close' }).end(json === null ? '' : JSON.stringify(json));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}
