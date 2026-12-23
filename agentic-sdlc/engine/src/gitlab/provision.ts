/**
 * Provisioning and binding of a product's GitLab projects (plan sections 2.2 and 2.3).
 *
 * `previewProvisioning` only reads. `applyProvisioning` takes the hash of the preview a person
 * confirmed, re-reads GitLab, and refuses to act if the answer is different. Every step looks
 * before it creates, so a run that died anywhere is finished by previewing and applying again.
 */
import { createHash } from 'node:crypto';
import { EngineError } from '../engine/errors.ts';
import { GitLabError, type BranchProtection, type GitLabClient, type GitLabProject } from './client.ts';

export interface ProvisionRequest {
  workspaceId: string;
  /** What the product is called, for the descriptions people read in GitLab. */
  workspaceName: string;
  /** Full path of a group that must already exist. It is never created. */
  parentGroup: string;
  /** Path of the product group inside the parent. */
  group: string;
  createGroupIfMissing: boolean;
  projects: { role: 'orchestration' | 'frontend' | 'backend'; path: string; bindProjectId?: number | undefined }[];
}
export interface PlanItem {
  kind: 'group' | 'project';
  path: string;
  action: 'create' | 'finish' | 'reuse';
  steps: string[];
}
export interface ProvisionPlan {
  items: PlanItem[];
  blockers: string[];
  /** Differences on bound projects that a person may want to change themselves. Never applied. */
  proposals: string[];
  hash: string;
}
/** Where verified remote ids are kept. */
export interface IdStore {
  get(key: string): number | null;
  put(key: string, id: number): void;
  remove(key: string): void;
}

const PROTECT = {
  main: { push: 0, merge: 40 },
  // master is only an initialization anchor: nobody pushes or merges to it.
  master: { push: 0, merge: 0 },
} as const;
/** The description earlier versions wrote. GitLab shows it next to the name, so it is replaced by a readable one. */
const oldMarker = (workspaceId: string) => `agentic-sdlc-workspace:${workspaceId}`;
const PURPOSE = { orchestration: 'Delivery documents', frontend: 'Frontend code', backend: 'Backend code' } as const;
const groupDescription = (request: ProvisionRequest) => `${request.workspaceName}. Set up by Agentic SDLC.`;
const projectDescription = (request: ProvisionRequest, role: keyof typeof PURPOSE) => `${PURPOSE[role]} for ${request.workspaceName}. Set up by Agentic SDLC.`;
const TIDY = 'replace the long id in the description with a readable one';
/** Written just before a project is created, so that one whose reply was lost is recognised as ours. */
const intent = (role: string, path: string) => `creating:${role}:${path}`;

/** Recorded as created by this workspace, marked by an earlier version, or found where a creation was under way. */
function isOurs(project: GitLabProject, request: ProvisionRequest, wanted: ProvisionRequest['projects'][number], path: string, store: IdStore): boolean {
  return store.get(`created:${wanted.role}`) === project.id
    || project.description === oldMarker(request.workspaceId)
    || (store.get(intent(wanted.role, path)) !== null && project.path_with_namespace === path && project.description === projectDescription(request, wanted.role));
}
const matches = (actual: BranchProtection | null, wanted: { push: number; merge: number }) =>
  actual !== null && !actual.allowForcePush && actual.push.join() === String(wanted.push) && actual.merge.join() === String(wanted.merge);

async function remainingSteps(client: GitLabClient, project: GitLabProject): Promise<string[]> {
  const steps: string[] = [];
  const [master, main] = await Promise.all([client.branch(project.id, 'master'), client.branch(project.id, 'main')]);
  if (!master) steps.push('push an empty commit to master');
  if (!main) steps.push('create main from master');
  if (project.default_branch !== 'main') steps.push('make main the default branch');
  for (const branch of ['main', 'master'] as const) {
    if (!matches(await client.protection(project.id, branch), PROTECT[branch])) steps.push(`protect ${branch}`);
  }
  return steps;
}

export async function previewProvisioning(client: GitLabClient, request: ProvisionRequest, store: IdStore): Promise<ProvisionPlan> {
  const items: PlanItem[] = [];
  const blockers: string[] = [];
  const proposals: string[] = [];

  const token = await client.token();
  if (!token.active || !token.scopes.includes('api')) blockers.push('The GitLab token needs to be active and have the api scope.');

  const groupPath = `${request.parentGroup}/${request.group}`;
  const existingGroup = await client.group(groupPath);
  if (!(await client.group(request.parentGroup))) {
    blockers.push(`The parent group ${request.parentGroup} was not found, or this token cannot see it. GitLab gives the same answer for both, so nothing will be created.`);
  } else if (existingGroup) {
    const tidy = existingGroup.description === oldMarker(request.workspaceId);
    items.push({ kind: 'group', path: groupPath, action: tidy ? 'finish' : 'reuse', steps: tidy ? [TIDY] : [] });
  } else if (request.createGroupIfMissing) {
    items.push({ kind: 'group', path: groupPath, action: 'create', steps: ['create a private group'] });
  } else {
    blockers.push(`The group ${groupPath} does not exist. Turn on "Create if missing" or choose an existing group.`);
  }

  for (const wanted of request.projects) {
    const path = `${groupPath}/${wanted.path}`;
    const knownId = wanted.bindProjectId ?? store.get(`project:${wanted.role}`);
    const project = await client.project(knownId ?? path);
    if (!project) {
      if (knownId !== null && knownId !== undefined) blockers.push(`Project ${knownId} (${wanted.role}) was not found, or this token cannot see it.`);
      else items.push({ kind: 'project', path, action: 'create', steps: ['create a private project', 'push an empty commit to master', 'create main from master', 'make main the default branch', 'protect main', 'protect master'] });
      continue;
    }
    const ours = isOurs(project, request, wanted, path, store);
    if (wanted.bindProjectId !== undefined && !ours) {
      items.push({ kind: 'project', path: project.path_with_namespace, action: 'reuse', steps: [] });
      const where = project.path_with_namespace;
      if (project.default_branch !== 'main') proposals.push(`${where}: the default branch is ${project.default_branch ?? 'not set'}, and this workflow expects main. Nothing will be changed; decide how to reconcile it in GitLab.`);
      else {
        const current = await client.protection(project.id, 'main');
        if (!current) proposals.push(`${where}: main is not protected. Nothing will be changed; protect it in GitLab before running production work.`);
        else if (current.allowForcePush || current.push.some((level) => level > 0)) proposals.push(`${where}: main allows direct or force pushes. Nothing will be changed; tighten it in GitLab before running production work.`);
      }
      continue;
    }
    if (!ours) {
      blockers.push(`${path} already exists and was not created by this workspace. Bind it explicitly if it is the right project.`);
      continue;
    }
    if (!project.empty_repo && !(await client.branch(project.id, 'master'))) {
      blockers.push(`${path} has history but no master branch. It will not be touched; check what happened to it in GitLab.`);
      continue;
    }
    const steps = await remainingSteps(client, project);
    if (project.description === oldMarker(request.workspaceId)) steps.push(TIDY);
    items.push({ kind: 'project', path, action: steps.length > 0 ? 'finish' : 'reuse', steps });
  }

  const hash = createHash('sha256').update(JSON.stringify({ request, items, blockers, proposals })).digest('hex');
  return { items, blockers, proposals, hash };
}

/** Runs a create call. If the reply was lost, the caller's lookup afterwards decides whether it happened. */
async function createThenVerify<T>(create: () => Promise<void>, find: () => Promise<T | null>, what: string): Promise<T> {
  let failure: unknown = null;
  try {
    await create();
  } catch (e) {
    if (!(e instanceof GitLabError) || (e.kind !== 'network' && e.kind !== 'conflict')) throw e;
    failure = e;
  }
  const found = await find();
  if (found === null) throw failure ?? new GitLabError('unexpected', `${what} was reported as created but cannot be found`);
  return found;
}

export async function applyProvisioning(
  client: GitLabClient,
  request: ProvisionRequest,
  confirmedHash: string,
  store: IdStore,
  pushMaster: (remote: string) => Promise<void>,
): Promise<void> {
  const plan = await previewProvisioning(client, request, store);
  if (plan.blockers.length > 0) throw new EngineError('policy', plan.blockers.join(' '));
  if (plan.hash !== confirmedHash) throw new EngineError('conflict', 'GitLab has changed since you reviewed this plan. Review the new preview and confirm again.');

  const groupPath = `${request.parentGroup}/${request.group}`;
  let group = await client.group(groupPath);
  if (!group) {
    const parent = await client.group(request.parentGroup);
    if (!parent) throw new EngineError('conflict', `${request.parentGroup} is no longer visible`);
    group = await createThenVerify(() => client.createSubgroup(parent.id, request.group, groupDescription(request)), () => client.group(groupPath), groupPath);
  }
  store.put('group', group.id);
  if (group.description === oldMarker(request.workspaceId)) await client.describeGroup(group.id, groupDescription(request));
  const namespaceId = group.id;

  for (const wanted of request.projects) {
    const key = `project:${wanted.role}`;
    const path = `${groupPath}/${wanted.path}`;
    const knownId = wanted.bindProjectId ?? store.get(key);
    let project = await client.project(knownId ?? path);
    if (!project) {
      // It was there when the plan was checked. Making a new one in its place is not what the person confirmed.
      if (knownId !== null && knownId !== undefined) throw new EngineError('conflict', `Project ${knownId} (${wanted.role}) is no longer visible. Nothing was created in its place. Check it in GitLab and review a new preview.`);
      store.put(intent(wanted.role, path), 1);
      project = await createThenVerify(() => client.createProject(namespaceId, wanted.path, projectDescription(request, wanted.role)), () => client.project(path), path);
    }
    store.put(key, project.id);
    const createdKey = `created:${wanted.role}`;
    // Bound projects belong to someone already: they are recorded and otherwise left alone.
    if (!isOurs(project, request, wanted, path, store)) {
      if (wanted.bindProjectId === undefined) throw new EngineError('conflict', `${path} was not created by this workspace`);
      continue;
    }
    store.put(createdKey, project.id);
    store.remove(intent(wanted.role, path));

    const id = project.id;
    if (project.description === oldMarker(request.workspaceId)) await client.describeProject(id, projectDescription(request, wanted.role));
    if (!(await client.branch(id, 'master'))) await pushMaster(project.http_url_to_repo);
    if (!(await client.branch(id, 'main'))) await createThenVerify(() => client.createBranch(id, 'main', 'master'), () => client.branch(id, 'main'), `${path} main`);
    if ((await client.project(id))?.default_branch !== 'main') await client.setDefaultBranch(id, 'main');
    for (const branch of ['main', 'master'] as const) {
      const current = await client.protection(id, branch);
      if (matches(current, PROTECT[branch])) continue;
      if (current) await client.unprotect(id, branch);
      await client.protect(id, branch, PROTECT[branch]);
    }
  }
}

/**
 * Makes sure the iteration branch exists. `recordedBase` is the base commit saved by an earlier
 * run, or null if none was saved.
 */
export async function ensureIterationBranch(client: GitLabClient, projectId: number, iterationId: string, recordedBase: string | null): Promise<{ branch: string; base_commit: string }> {
  if (!/^I-\d{4,}$/.test(iterationId)) throw new EngineError('invalid', `${JSON.stringify(iterationId)} is not an iteration id`);
  const branch = `feature-agentic/${iterationId}`;
  const existing = await client.branch(projectId, branch);
  if (existing && recordedBase) return { branch, base_commit: recordedBase };
  const main = await client.branch(projectId, 'main');
  if (!main) throw new EngineError('conflict', `project ${projectId} has no main branch to start from`);
  if (existing) {
    if (existing.sha !== main.sha) throw new EngineError('conflict', `${branch} already exists in project ${projectId} and was not created from the current main. Rename or remove it first.`);
    return { branch, base_commit: main.sha };
  }
  const base = recordedBase ?? main.sha;
  const created = await createThenVerify(() => client.createBranch(projectId, branch, base), () => client.branch(projectId, branch), branch);
  if (created.sha !== base) throw new EngineError('conflict', `${branch} is at ${created.sha}, expected ${base}`);
  return { branch, base_commit: base };
}
