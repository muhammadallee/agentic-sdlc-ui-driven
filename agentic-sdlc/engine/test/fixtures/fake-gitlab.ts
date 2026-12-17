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
}

export interface FakeGitLab {
  mergeRequests: FakeMergeRequest[];
  pipelines: { id: number; project_id: number; sha: string; status: string }[];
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

async function bodyOf(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = '';
  for await (const chunk of req) raw += String(chunk);
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

export async function startFakeGitLab(): Promise<FakeGitLab> {
  let nextId = 100;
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

  function route(method: string, url: URL, body: Record<string, unknown>): [number, unknown] {
    const parts = url.pathname.replace(/^\/api\/v4\//, '').split('/').map(decodeURIComponent);
    const [root, ref, a, b, c] = parts;
    if (root === 'personal_access_tokens' && ref === 'self') return [200, { active: true, scopes: fake.scopes }];
    if (root === 'groups') {
      if (method === 'GET' && ref) {
        const group = fake.groups.get(ref);
        return group ? [200, { id: group.id, full_path: ref, description: group.description }] : [404, {}];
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
          project.default_branch = String(body.default_branch);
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
        return [200, fake.pipelines.filter((p) => p.project_id === project.id && p.sha === url.searchParams.get('sha')).reverse()];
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
      res.writeHead(status, { 'content-type': 'application/json', connection: 'close' }).end(json === null ? '' : JSON.stringify(json));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}
