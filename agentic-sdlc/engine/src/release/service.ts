/**
 * Coordinated releases (plan section 7).
 *
 * A person authorizes a release once. From then on `tick` moves it forward one step at a time:
 * documents through a merge request, then the pipeline gate, then tags, then publication. Each step
 * re-reads GitLab and persists its outcome before the next one, so a restart carries on where the
 * journal says it was.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { EngineError } from '../engine/errors.ts';
import type { Actor, IterationDoc } from '../engine/types.ts';
import { GitLabError, type GitLabClient } from '../gitlab/client.ts';
import type { ReleaseClient } from '../gitlab/release-client.ts';
import type { Db } from '../journal/db.ts';
import { iterationBranch } from '../live/repositories.ts';
import { resolveTransition, TransitionError } from '../state/machine.ts';
import type { ReleaseState, Role as ActorRole } from '../state/states.ts';
import { releaseTransitions } from '../state/transitions.ts';
import { markdownToDocx } from './docx.ts';
import { releaseDocuments } from './documents.ts';
import { judgePipeline } from './evidence.ts';
import { MANIFEST_FILE, PACKAGE, publishRelease, tagRelease, type PublishedAsset, type ReleaseIntent } from './execute.ts';
import { latestOf, nextVersion, planScope, versionProblem, type ComponentFacts, type Role } from './scope.ts';

/** Which jobs must have passed, per repository. Written by a person. */
export interface ReleaseProfile {
  jobs: Partial<Record<Role, string[]>>;
}

export interface ReleaseConnection {
  projects: Partial<Record<Role, number>>;
  release: ReleaseClient;
  gitlab: GitLabClient;
}

export interface ReleaseComponent {
  role: Role;
  project_id: number;
  baseline: string;
  candidate: string;
  changed: boolean;
  commits: number;
}

type IterationRef = Pick<IterationDoc, 'id' | 'title' | 'flow'> & {
  /** The commit a person reviewed in each repository the iteration changed. Absent for iterations that recorded none. */
  heads?: Partial<Record<Role, string>>;
};

export interface ReleasePreview {
  version: string;
  /** Identifies what was shown. Authorization must quote it back. */
  hash: string;
  iterations: IterationRef[];
  components: ReleaseComponent[];
  unapproved: { role: Role; sha: string }[];
  /** The jobs that will have to pass, or null if the workspace has no release profile. */
  required_jobs: ReleaseProfile['jobs'] | null;
  problems: string[];
}

export interface ReleaseDoc {
  id: string;
  workspace_id: string;
  version: string;
  state: ReleaseState;
  revision: number;
  /** What the release is waiting for or why it stopped, in words for a person. */
  status: string;
  iterations: IterationRef[];
  /** As the approver saw them. */
  authorized: ReleaseComponent[];
  /** As they will be tagged. Differs from `authorized` only by the merged release documents. */
  components: ReleaseComponent[];
  accepted_commits: string[];
  /** Only commits from a checked documentation diff may be reused after cancellation. */
  verified_docs?: { project_id: number; commits: string[] };
  /** The profile as it was when the release was authorized. Later edits do not apply to it. */
  required_jobs: ReleaseProfile['jobs'] | null;
  evidence: Partial<Record<Role, { pipeline_id: number; job_ids: number[] }>>;
  assets: PublishedAsset[];
  intent: ReleaseIntent | null;
  authorized_by: { id: string; role: ActorRole; at: string };
}

const AuthorizeInput = z.strictObject({
  version: z.string(),
  confirm: z.string(),
  accept_commits: z.array(z.string()).default([]),
});
/** The parts of a published manifest that the next release is computed from. */
const PublishedManifest = z.object({
  version: z.string(),
  components: z.partialRecord(z.enum(['frontend', 'backend', 'orchestration']), z.object({ project_id: z.int(), candidate_sha: z.string().regex(/^[0-9a-f]{40,64}$/) })),
});
const ReleaseCommand = z.strictObject({
  type: z.enum(['resume', 'unblock', 'cancel']),
  expected_revision: z.int(),
});

export interface ReleaseService {
  preview(workspaceId: string, acceptCommits?: readonly string[]): Promise<ReleasePreview>;
  authorize(actor: Actor, workspaceId: string, input: unknown): Promise<ReleaseDoc>;
  command(actor: Actor, releaseId: string, command: unknown): ReleaseDoc;
  get(releaseId: string): ReleaseDoc;
  list(): ReleaseDoc[];
  /** Advances every release by at most one step. Resolves to true if anything changed. */
  tick(): Promise<boolean>;
}

export interface ReleaseServiceOptions {
  db: Db;
  iterations: () => IterationDoc[];
  /** The commit each repository was verified and approved at, read from what the iteration recorded. */
  reviewedHeads?: (iteration: IterationDoc) => Partial<Record<Role, string>>;
  profileFor: (workspaceId: string) => ReleaseProfile | null;
  connect: (workspaceId: string) => Promise<ReleaseConnection>;
  /** Makes this computer the writer of the workspace, or throws an EngineError if it cannot be. */
  claim: (workspaceId: string) => Promise<void>;
  /** Keeps releases and handoffs of one workspace apart. Both throw an EngineError while it is being handed over. */
  guard: {
    assertOpen: (workspaceId: string) => void;
    /** Runs `work`, and lets no handoff of the workspace begin until it is done. */
    during: <T>(workspaceId: string, work: () => Promise<T>) => Promise<T>;
  };
  /** Called inside the transaction that changes the release. */
  emit: (type: string, workspaceId: string, actor: Actor, revision: number, data: Record<string, unknown>) => void;
  /** Called after that transaction has committed. */
  committed?: () => void;
}

const ROLES: readonly Role[] = ['frontend', 'backend', 'orchestration'];
const ENGINE_ACTOR: Actor = { id: 'engine', role: 'engine' };
/** States in which the next step is the engine's to take. The others wait for a person, or are over. */
const ADVANCING: ReadonlySet<ReleaseState> = new Set(['AUTHORIZED', 'WAITING_MERGES', 'PREPARING_DOCS', 'WAITING_PIPELINES', 'READY_TO_TAG', 'TAGGING', 'TAGGED', 'PUBLISHING']);
const FINISHED: ReadonlySet<ReleaseState> = new Set(['PUBLISHED', 'CANCELED']);

const short = (sha: string) => sha.slice(0, 12);
/** One branch per release, not per version: a canceled release leaves its branch behind, and the version is used again. */
const docsBranch = (release: Pick<ReleaseDoc, 'id' | 'version'>) => `feature-agentic/release-${release.version}-${release.id.toLowerCase()}`;
const NOTHING_TO_RELEASE = 'Nothing has changed since the last release, so there is nothing to release.';
const same = (a: Uint8Array | null, b: Uint8Array) => a !== null && Buffer.from(a).equals(Buffer.from(b));

export function releaseService(options: ReleaseServiceOptions): ReleaseService {
  const { db } = options;
  const sql = {
    all: db.prepare<[], { doc: string }>('SELECT doc FROM releases ORDER BY id'),
    get: db.prepare<[string], { doc: string }>('SELECT doc FROM releases WHERE id = ?'),
    put: db.prepare<[string, string]>('INSERT INTO releases (id, doc) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc'),
  };
  let ticking = false;

  const list = (): ReleaseDoc[] => sql.all.all().map((row) => JSON.parse(row.doc) as ReleaseDoc);
  function get(id: string): ReleaseDoc {
    const row = sql.get.get(id);
    if (!row) throw new EngineError('not_found', `release ${id} does not exist`);
    return JSON.parse(row.doc) as ReleaseDoc;
  }

  function move(doc: ReleaseDoc, command: string, actor: Actor, satisfied: readonly string[], status: string): void {
    let result;
    try {
      result = resolveTransition(releaseTransitions, { command, state: doc.state, previous: null, role: actor.role, satisfied: new Set(satisfied) });
    } catch (e) {
      if (e instanceof TransitionError) throw new EngineError(e.code === 'forbidden_role' ? 'forbidden' : 'conflict', e.message);
      throw e;
    }
    doc.state = result.to;
    doc.status = status;
    doc.revision += 1;
    options.emit(result.event, doc.workspace_id, actor, doc.revision, { release_id: doc.id, version: doc.version, status });
  }

  /** Persists the result of one step, unless a person changed the release while the step was talking to GitLab. */
  function commitStep(before: ReleaseDoc, change: (doc: ReleaseDoc) => void): boolean {
    const changed = db.transaction(() => {
      const doc = get(before.id);
      if (doc.revision !== before.revision || doc.state !== before.state) return false;
      change(doc);
      const text = JSON.stringify(doc);
      if (text === JSON.stringify(before)) return false;
      sql.put.run(doc.id, text);
      return true;
    }).immediate();
    if (changed) options.committed?.();
    return changed;
  }
  const step = (doc: ReleaseDoc, command: string, satisfied: readonly string[], status: string, also?: (doc: ReleaseDoc) => void) =>
    commitStep(doc, (d) => {
      also?.(d);
      move(d, command, ENGINE_ACTOR, satisfied, status);
    });
  const note = (doc: ReleaseDoc, status: string) => commitStep(doc, (d) => void (d.status = status));
  const block = (doc: ReleaseDoc, reason: string) => step(doc, 'block', ['no_tag_created'], reason);

  async function headOf(connection: ReleaseConnection, projectId: number, branch: string): Promise<string | null> {
    return (await connection.gitlab.branch(projectId, branch))?.sha ?? null;
  }

  /**
   * What has been released so far. This computer's journal knows its own releases; GitLab knows everyone's,
   * so a newer release made from another computer is read from the manifest it published.
   */
  async function historyOf(connection: ReleaseConnection, releases: readonly ReleaseDoc[]) {
    const local = releases.filter((r) => r.state === 'PUBLISHED');
    const unfinished = new Set(releases.filter((r) => !FINISHED.has(r.state)).map((r) => r.version));
    const host = connection.projects.orchestration;
    const remote = host === undefined ? [] : (await connection.release.releaseTags(host)).flatMap((tag) => {
      const version = /^v(\d+\.\d+\.\d+\.\d+)$/.exec(tag)?.[1];
      return version && !unfinished.has(version) ? [version] : [];
    });
    const versions = [...new Set([...local.map((r) => r.version), ...remote])];
    const latest = latestOf(versions);
    const own = local.find((r) => r.version === latest);
    const baselines = new Map<Role, string>();
    if (own || !latest || host === undefined) {
      for (const c of own?.components ?? []) baselines.set(c.role, c.candidate);
      return { versions, baselines, elsewhere: false, problem: null };
    }
    const file = await connection.release.packageFile(host, PACKAGE, latest, MANIFEST_FILE);
    let manifest = null;
    try {
      manifest = file ? PublishedManifest.safeParse(JSON.parse(new TextDecoder().decode(file))).data ?? null : null;
    } catch {
      // Not JSON: handled like a missing file.
    }
    const usable = manifest?.version === latest && ROLES.every((role) => {
      const described = manifest.components[role];
      // A repository the last release did not know yet (added to the workspace since) starts from its master branch. One it did know has to be the same project.
      return described === undefined ? role !== 'orchestration' : connection.projects[role] === undefined || connection.projects[role] === described.project_id;
    });
    if (!manifest || !usable) return { versions, baselines, elsewhere: true, problem: `${latest} was published from another computer, but its ${MANIFEST_FILE} is missing from GitLab or does not describe this workspace's repositories. Without it there is no safe starting point for the next release.` };
    for (const role of ROLES) {
      const sha = manifest.components[role]?.candidate_sha;
      if (sha) baselines.set(role, sha);
    }
    return { versions, baselines, elsewhere: true, problem: null };
  }

  /**
   * Which repositories of an iteration are still unmerged, and which were merged from other commits than the reviewed ones.
   * An iteration that recorded no reviewed commits counts as merged as soon as any repository is.
   */
  async function mergeFindings(connection: ReleaseConnection, iteration: IterationRef, components: readonly { role: Role; project_id: number }[]): Promise<{ waiting: Role[]; wrong: { role: Role; head: string }[]; unmerged: boolean }> {
    const branch = iterationBranch(iteration.id);
    const heads = Object.entries(iteration.heads ?? {}) as [Role, string][];
    if (heads.length === 0) {
      for (const component of components) if (await connection.release.mergedCommits(component.project_id, branch, 'main')) return { waiting: [], wrong: [], unmerged: false };
      return { waiting: [], wrong: [], unmerged: true };
    }
    const waiting: Role[] = [];
    const wrong: { role: Role; head: string }[] = [];
    for (const [role, head] of heads) {
      const component = components.find((c) => c.role === role);
      const merged = component ? await connection.release.mergedCommits(component.project_id, branch, 'main') : null;
      if (!merged) waiting.push(role);
      else if (!merged.includes(head)) wrong.push({ role, head });
    }
    return { waiting, wrong, unmerged: waiting.length > 0 };
  }
  const wrongMerge = (iteration: IterationRef, wrong: { role: Role; head: string }[]) =>
    wrong.map(({ role, head }) => `${iteration.id}: the ${role} merge request holds other commits than the reviewed commit ${short(head)}. Check what was merged from ${iterationBranch(iteration.id)} in GitLab.`);

  async function preview(workspaceId: string, acceptCommits: readonly string[] = []): Promise<ReleasePreview> {
    return (await look(workspaceId, acceptCommits)).seen;
  }

  async function look(workspaceId: string, acceptCommits: readonly string[]): Promise<{ seen: ReleasePreview; versions: string[] }> {
    const connection = await options.connect(workspaceId);
    const releases = list().filter((r) => r.workspace_id === workspaceId);
    const history = await historyOf(connection, releases);
    const taken = new Set(releases.filter((r) => r.state !== 'CANCELED').flatMap((r) => r.iterations.map((i) => i.id)));
    let iterations = options.iterations()
      .filter((i) => i.workspace_id === workspaceId && i.mode === 'live' && i.state === 'COMPLETED' && !taken.has(i.id))
      .map((doc): IterationRef => {
        const heads = options.reviewedHeads?.(doc) ?? {};
        return { id: doc.id, title: doc.title, flow: doc.flow, ...(Object.keys(heads).length > 0 ? { heads } : {}) };
      });

    const components: ReleaseComponent[] = [];
    const facts: ComponentFacts[] = [];
    const approved = new Set<string>();
    /** Commits that only carry the documents of releases that were canceled. Ours, but not delivery. */
    const leftovers = new Set<string>();
    const orchestrationId = connection.projects.orchestration;
    if (orchestrationId !== undefined) {
      for (const canceled of releases.filter((r) => r.state === 'CANCELED')) {
        if (canceled.verified_docs?.project_id !== orchestrationId) continue;
        for (const commit of canceled.verified_docs.commits) {
          leftovers.add(commit);
          approved.add(commit);
        }
      }
    }
    const problems: string[] = history.problem ? [history.problem] : [];
    if (connection.projects.orchestration === undefined) problems.push('No orchestration project is bound to this workspace. Release documents are kept there, so a release needs one.');
    for (const role of history.problem ? [] : ROLES) {
      const projectId = connection.projects[role];
      if (projectId === undefined) continue;
      const baseline = history.baselines.get(role) ?? await headOf(connection, projectId, 'master');
      const candidate = await headOf(connection, projectId, 'main');
      if (!baseline || !candidate) {
        problems.push(`${role}: the ${baseline ? 'main' : 'master'} branch was not found, so there is nothing to compare.`);
        continue;
      }
      const diff = baseline === candidate ? { treeChanged: false, commits: [] } : await connection.release.compare(projectId, baseline, candidate);
      components.push({ role, project_id: projectId, baseline, candidate, changed: diff.treeChanged, commits: diff.commits.length });
      facts.push({ role, baseline, candidate, ...diff });
    }
    const unreleased = new Set(facts.flatMap((f) => f.commits));
    const alreadyOut = new Set<string>();
    for (const iteration of iterations) {
      const merged: string[] = [];
      for (const { project_id } of components) merged.push(...(await connection.release.mergedCommits(project_id, iterationBranch(iteration.id), 'main')) ?? []);
      // An iteration that arrived by handoff can have been released already, by the computer it came from.
      if (history.elsewhere && merged.length > 0 && !merged.some((commit) => unreleased.has(commit))) alreadyOut.add(iteration.id);
      for (const commit of merged) approved.add(commit);
    }
    iterations = iterations.filter((i) => !alreadyOut.has(i.id));
    for (const iteration of iterations) problems.push(...wrongMerge(iteration, (await mergeFindings(connection, iteration, components)).wrong));
    const scope = planScope(facts, approved, new Set(acceptCommits));
    if (!history.problem && (problems.length === 0 || scope.unapproved.length > 0)) problems.push(...scope.problems);
    const ops = facts.find((f) => f.role === 'orchestration');
    if (problems.length === 0 && ops && scope.changed.length === 1 && scope.changed[0] === 'orchestration' && ops.commits.every((c) => leftovers.has(c))) problems.push(NOTHING_TO_RELEASE);
    const requiredJobs = options.profileFor(workspaceId)?.jobs ?? null;
    const version = nextVersion(history.versions);
    // A tag of this name that is already there will not be moved, so find out now instead of after the documents are merged.
    if (!history.problem) {
      for (const component of components.filter((c) => c.changed || c.role === 'orchestration')) {
        const found = await connection.release.tag(component.project_id, `v${version}`);
        if (found) problems.push(`${component.role}: tag v${version} already exists at ${found.sha.slice(0, 12)}. It will not be moved, so a person has to look at it before this version can be released.`);
      }
    }

    const seen = {
      version,
      hash: createHash('sha256').update(JSON.stringify({ iterations, components, required_jobs: requiredJobs })).digest('hex'),
      iterations, components, unapproved: scope.unapproved, required_jobs: requiredJobs, problems,
    };
    return { seen, versions: history.versions };
  }

  function documentFiles(doc: ReleaseDoc) {
    const documents = releaseDocuments({
      version: doc.version, release_id: doc.id, iterations: doc.iterations,
      components: doc.authorized.map(({ role, baseline, candidate, changed, commits }) => ({ role, baseline, candidate, commits, changed: changed || role === 'orchestration' })),
    });
    return documents.map((d) => ({ name: d.name, markdown: d.markdown, docx: markdownToDocx(d.markdown) }));
  }
  /** What was released, for whoever has to verify it later. Holds nothing that differs between retries. */
  function manifestFile(doc: ReleaseDoc, documents: { name: string; docx: Uint8Array }[]) {
    const components = Object.fromEntries(doc.components.map((c) => [c.role, {
      project_id: c.project_id, baseline_sha: c.baseline, candidate_sha: c.candidate, changed: c.changed,
      tag: c.changed ? `v${doc.version}` : null,
      pipeline_id: doc.evidence[c.role]?.pipeline_id ?? null, job_ids: doc.evidence[c.role]?.job_ids ?? [],
    }]));
    const manifest = {
      release_id: doc.id, version: doc.version, iterations: doc.iterations.map((i) => i.id), components,
      required_jobs: doc.required_jobs, accepted_commits: doc.accepted_commits,
      assets: documents.map((d) => ({ name: `${d.name}.docx`, sha256: createHash('sha256').update(d.docx).digest('hex') })),
    };
    return { name: MANIFEST_FILE, content: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`) };
  }
  const repositoryFiles = (doc: ReleaseDoc) => documentFiles(doc).flatMap((d) => [
    { path: `artifacts/releases/${doc.version}/${d.name}.md`, content: new TextEncoder().encode(d.markdown) },
    { path: `artifacts/releases/${doc.version}/${d.name}.docx`, content: d.docx },
  ]);

  /** Why the candidates can no longer be released as they are, or null. */
  async function drift(connection: ReleaseConnection, components: readonly ReleaseComponent[]): Promise<string | null> {
    for (const component of components) {
      const head = await headOf(connection, component.project_id, 'main');
      if (head !== component.candidate) return `${component.role}: main is at ${head ? short(head) : 'nothing'}, but this release was prepared for ${short(component.candidate)}. Reconcile the changed main branch before continuing.`;
    }
    return null;
  }

  async function judge(connection: ReleaseConnection, doc: ReleaseDoc) {
    const required = doc.required_jobs;
    if (!required) return { failed: ['This workspace had no release profile when the release was authorized, so there is no definition of which pipeline jobs must pass. Add one, cancel this release and authorize it again.'], waiting: [], evidence: {} };
    const failed: string[] = [];
    const waiting: string[] = [];
    const evidence: ReleaseDoc['evidence'] = {};
    for (const component of doc.components.filter((c) => c.changed)) {
      const result = await judgePipeline(
        { role: component.role, sha: component.candidate, ref: 'main', source: 'push', jobs: required[component.role] ?? [] },
        await connection.release.pipelines(component.project_id, component.candidate),
        (pipelineId) => connection.release.jobs(component.project_id, pipelineId),
      );
      if (result.status === 'failed') failed.push(result.reason);
      else if (result.status === 'waiting') waiting.push(result.reason);
      else evidence[component.role] = { pipeline_id: result.pipeline_id, job_ids: result.job_ids };
    }
    return { failed, waiting, evidence };
  }

  async function advance(doc: ReleaseDoc): Promise<boolean> {
    if (doc.state === 'AUTHORIZED') return step(doc, 'await_merges', [], 'Checking that every selected iteration is merged.');
    if (doc.state === 'TAGGED') return step(doc, 'begin_publishing', [], 'Publishing.');

    // Every step from here on acts on GitLab, and another computer may have taken the workspace since the last one.
    await options.claim(doc.workspace_id);
    const connection = await options.connect(doc.workspace_id);
    const orchestration = doc.authorized.find((c) => c.role === 'orchestration');
    if (!orchestration) return block(doc, 'No orchestration project is part of this release.');
    const branch = docsBranch(doc);

    switch (doc.state) {
      case 'WAITING_MERGES': {
        for (const iteration of doc.iterations) {
          const found = await mergeFindings(connection, iteration, doc.authorized);
          if (found.wrong.length > 0) return block(doc, wrongMerge(iteration, found.wrong).join('\n'));
          if (found.unmerged) return note(doc, found.waiting.length > 0 ? `Waiting for ${iteration.id} to be merged in the ${found.waiting.join(' and ')}.` : `Waiting for ${iteration.id} to be merged.`);
        }
        const moved = await drift(connection, doc.authorized.filter((c) => c.role !== 'orchestration'));
        if (moved) return block(doc, moved);
        return step(doc, 'prepare_docs', ['all_selected_iterations_merged', 'no_partial_merges'], 'Preparing the release documents.');
      }

      case 'PREPARING_DOCS': {
        const project = orchestration.project_id;
        const merged = await connection.release.mergedCommits(project, branch, 'main');
        if (!merged) {
          if (!(await connection.gitlab.branch(project, branch))) {
            await connection.release.commitFiles(project, { branch, startSha: orchestration.candidate, message: `docs: release documents for ${doc.version}`, files: repositoryFiles(doc) });
          }
          let request = (await connection.gitlab.mergeRequests(project, branch, 'main')).find((mr) => mr.state === 'opened');
          if (!request) {
            await connection.gitlab.createMergeRequest(project, { source: branch, target: 'main', title: `Release documents ${doc.version}`, description: `Release notes and transition plan for ${doc.version} (${doc.id}).` });
            request = (await connection.gitlab.mergeRequests(project, branch, 'main')).find((mr) => mr.state === 'opened');
          }
          return note(doc, `Waiting for ${request?.web_url ?? 'the release documents merge request'} to be merged.`);
        }
        const head = await headOf(connection, project, 'main');
        if (!head) return block(doc, 'orchestration: the main branch was not found.');
        const added = await connection.release.compare(project, orchestration.candidate, head);
        const stranger = added.commits.find((commit) => !merged.includes(commit));
        if (stranger) return block(doc, `orchestration: main contains commit ${short(stranger)}, which did not come with the release documents. Cancel this release and authorize a new one that takes it into account.`);
        const documents = repositoryFiles(doc);
        const allowed = new Set(documents.map((file) => file.path));
        if (!added.paths.length || !added.commits.length) return block(doc, 'orchestration: the release documents merge has no verifiable changes.');
        const unexpected = added.paths.find((path) => !allowed.has(path));
        if (unexpected) return block(doc, `orchestration: the release documents merge also changed ${unexpected}. Review this change separately before authorizing a new release.`);
        for (const file of documents) {
          if (!same(await connection.release.file(project, file.path, head), file.content)) return block(doc, `orchestration: ${file.path} on main is not the document that was generated for this release.`);
        }
        const moved = await drift(connection, doc.authorized.filter((c) => c.role !== 'orchestration'));
        if (moved) return block(doc, moved);
        const components = doc.authorized.map((c) => (c.role === 'orchestration' ? { ...c, candidate: head, changed: true, commits: c.commits + added.commits.length } : c));
        return step(doc, 'await_pipelines', ['docs_merged_via_mr'], 'Waiting for the required pipelines.', (d) => {
          d.components = components;
          d.verified_docs = { project_id: project, commits: added.commits };
        });
      }

      case 'WAITING_PIPELINES': {
        const moved = await drift(connection, doc.components);
        if (moved) return block(doc, moved);
        const { failed, waiting, evidence } = await judge(connection, doc);
        if (failed.length > 0) return block(doc, failed.join('\n'));
        if (waiting.length > 0) return note(doc, waiting.join('\n'));
        return step(doc, 'pipelines_succeeded', ['all_required_pipelines_succeeded', 'integration_checks_succeeded'], 'Every required pipeline has passed.', (d) => void (d.evidence = evidence));
      }

      case 'READY_TO_TAG': {
        // Looked at again, immediately before the first tag.
        const moved = await drift(connection, doc.components);
        if (moved) return block(doc, moved);
        const { failed, waiting, evidence } = await judge(connection, doc);
        if (failed.length > 0) return block(doc, failed.join('\n'));
        if (waiting.length > 0) return step(doc, 'invalidate_readiness', ['candidate_or_evidence_changed'], waiting.join('\n'));
        const intent: ReleaseIntent = {
          release_id: doc.id, version: doc.version,
          components: doc.components.filter((c) => c.changed).map(({ role, project_id, candidate }) => ({ role, project_id, sha: candidate })),
        };
        return step(doc, 'begin_tagging', ['all_required_pipelines_succeeded', 'candidate_heads_unchanged', 'approvals_valid', 'no_conflicting_tags', 'release_intent_persisted', 'release_lease_held'], 'Creating tags.', (d) => {
          d.intent = intent;
          d.evidence = evidence;
        });
      }

      case 'TAGGING': {
        if (!doc.intent) return false;
        const intent = doc.intent;
        // Whether a stop is a clean one depends on whether an earlier run already tagged something.
        const stop = async (reason: string) => {
          let existing = 0;
          for (const component of intent.components) {
            const tag = await connection.release.tag(component.project_id, `v${doc.version}`);
            if (tag?.sha === component.sha && tag.message.includes(doc.id)) existing += 1;
          }
          return existing > 0 ? step(doc, 'partial_tag', ['some_but_not_all_tags_created'], reason) : block(doc, reason);
        };
        // A resume can come long after the evidence was gathered, and a required pipeline can have been re-run since.
        let evidence = doc.evidence;
        const revalidate = async () => {
          await options.claim(doc.workspace_id);
          const checks = await judge(connection, doc);
          const reasons = [...checks.failed, ...checks.waiting];
          if (reasons.length) return reasons.join('\n');
          const moved = await drift(connection, doc.components);
          if (moved) return moved;
          evidence = checks.evidence;
          return null;
        };
        const reason = await revalidate();
        if (reason) return stop(reason);
        const result = await tagRelease(connection.release, intent, revalidate);
        if (result.status === 'tagged') return step(doc, 'tags_verified', ['all_intended_tags_verified_remotely'], 'All tags are in place.', (d) => void (d.evidence = evidence));
        if (result.status === 'partial') return step(doc, 'partial_tag', ['some_but_not_all_tags_created'], `${result.missing.length > 0 ? `Created for ${result.done.join(', ')}; not yet for ${result.missing.join(', ')}.` : 'Every tag was created.'} ${result.reason}`);
        return stop(result.reason);
      }

      case 'PUBLISHING': {
        if (!doc.intent) return false;
        const documents = documentFiles(doc);
        const result = await publishRelease(connection.release, doc.intent, {
          hostProjectId: orchestration.project_id,
          description: documents.find((d) => d.name === 'release-notes')?.markdown ?? '',
          assets: [...documents.map((d) => ({ name: `${d.name}.docx`, content: d.docx })), manifestFile(doc, documents)],
        });
        if (result.status === 'published') return step(doc, 'published', ['all_tags_releases_and_assets_verified'], 'Published.', (d) => void (d.assets = result.assets));
        return step(doc, 'partial_publish', ['some_publish_operations_failed'], result.reason);
      }

      default:
        return false;
    }
  }

  return {
    preview,
    get,
    list,

    async authorize(actor, workspaceId, raw) {
      if (!releaseTransitions.some((t) => t.command === 'authorize' && t.roles.includes(actor.role))) throw new EngineError('forbidden', `role ${actor.role} may not authorize a release`);
      const parsed = AuthorizeInput.safeParse(raw);
      if (!parsed.success) throw new EngineError('invalid', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
      const { version, confirm, accept_commits } = parsed.data;
      return options.guard.during(workspaceId, async () => {
        const assertNoneActive = () => {
          const active = list().find((r) => r.workspace_id === workspaceId && !FINISHED.has(r.state));
          if (active) throw new EngineError('conflict', `${active.id} is still ${active.state}. Finish or cancel it before authorizing another release.`);
        };
        assertNoneActive();

        const { seen, versions } = await look(workspaceId, accept_commits);
        if (seen.hash !== confirm) throw new EngineError('conflict', 'The repositories have changed since you looked at this release. Review it again.');
        const problem = versionProblem(version, versions);
        if (problem) throw new EngineError('invalid', problem);
        if (seen.problems.length > 0) throw new EngineError('policy', seen.problems.join(' '));
        // Last, so that a refused authorization does not take the workspace from another computer.
        await options.claim(workspaceId);

        const doc = db.transaction(() => {
          assertNoneActive();
          const created: ReleaseDoc = {
            id: `R-${String(list().length + 1).padStart(4, '0')}`,
            workspace_id: workspaceId, version, state: 'DRAFT', revision: 0, status: '',
            iterations: seen.iterations, authorized: seen.components, components: seen.components,
            accepted_commits: accept_commits, required_jobs: seen.required_jobs, evidence: {}, assets: [], intent: null,
            authorized_by: { id: actor.id, role: actor.role, at: new Date().toISOString() },
          };
          move(created, 'authorize', actor, ['version_valid_and_unused', 'scope_approved'], 'Authorized.');
          sql.put.run(created.id, JSON.stringify(created));
          return created;
        }).immediate();
        options.committed?.();
        return doc;
      });
    },

    command(actor, releaseId, raw) {
      const parsed = ReleaseCommand.safeParse(raw);
      if (!parsed.success) throw new EngineError('invalid', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
      const doc = db.transaction(() => {
        const current = get(releaseId);
        options.guard.assertOpen(current.workspace_id);
        if (current.revision !== parsed.data.expected_revision) throw new EngineError('conflict', `this release has changed since you loaded it (expected revision ${parsed.data.expected_revision}, now ${current.revision})`);
        switch (parsed.data.type) {
          case 'cancel':
            move(current, 'cancel', actor, ['no_tag_created'], `Canceled by ${actor.id}.`);
            break;
          case 'unblock':
            move(current, 'unblock', actor, ['blocker_resolved', 'no_tag_created'], 'Checking everything again.');
            current.components = current.authorized;
            current.evidence = {};
            current.intent = null;
            break;
          case 'resume':
            if (current.state === 'PARTIAL_PUBLISH') move(current, 'resume_publishing', actor, ['frozen_intent_verified'], 'Publishing.');
            else move(current, 'resume_tagging', actor, ['frozen_intent_verified', 'existing_tags_match_intent', 'all_required_pipelines_succeeded'], 'Creating the remaining tags.');
            break;
        }
        sql.put.run(current.id, JSON.stringify(current));
        return current;
      }).immediate();
      options.committed?.();
      return doc;
    },

    async tick() {
      if (ticking) return false;
      ticking = true;
      try {
        let changed = false;
        for (const doc of list()) {
          if (!ADVANCING.has(doc.state)) continue;
          try {
            options.guard.assertOpen(doc.workspace_id);
          } catch {
            continue; // Not even a note: nothing in the workspace changes while it is handed over.
          }
          try {
            if (await options.guard.during(doc.workspace_id, () => advance(doc))) changed = true;
          } catch (e) {
            // GitLab being unreachable is not a verdict about the release. Say so and try again later.
            if (!(e instanceof GitLabError) && !(e instanceof EngineError)) throw e;
            note(doc, `Could not continue yet: ${e.message}`);
          }
        }
        return changed;
      } finally {
        ticking = false;
      }
    },
  };
}
