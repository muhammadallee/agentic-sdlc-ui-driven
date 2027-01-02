import type { PreviewPage, Actor, ArtifactVersion, SpecKitFile, Builds, ChecksInput, ChecksView, Connections, GateDecision, GitLabCheck, GateViews, Iteration, IterationWork, ManualFixImport, ManualFixRepository, OracleReadiness, Policy, Preferences, ProvisionInput, ProvisionPlan, Release, ReleasePreview, RepositoryChange, Repositories, SelectionInput, Service, ServiceDecisionInput, ServiceDetail, ServiceEdit, Settings, SetupRow, SharedGitLab, SharedOracle, SourceReport, Sources, Workspace, SharedUse, TablesView, RequirementResults, ResultValue } from './types.ts';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

let csrfToken = '';

/** One wizard owns these keys until it closes, including retries after a lost reply. */
export function createSubmissionKeys() {
  const actions = new Map<string, string>();
  return (body: unknown) => {
    const fingerprint = JSON.stringify(body);
    const existing = actions.get(fingerprint);
    if (existing) return existing;
    const key = crypto.randomUUID();
    actions.set(fingerprint, key);
    return key;
  };
}

async function request<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, actionKey?: string): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== 'GET') {
    headers['content-type'] = 'application/json';
    headers['x-csrf-token'] = csrfToken;
    headers['idempotency-key'] = actionKey ?? crypto.randomUUID();
  }
  const res = await fetch(`/api/v1${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const json: unknown = await res.json();
  if (!res.ok) throw new ApiError(res.status, (json as { error?: { message?: string } }).error?.message ?? res.statusText);
  return json as T;
}

/** Signs in from a launch link if there is one, otherwise resumes the cookie session. Null means signed out. */
export async function connectSession(): Promise<Actor | null> {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  if (token) window.history.replaceState(null, '', window.location.pathname);
  try {
    const session = token
      ? await request<{ actor: Actor; csrf_token: string }>('POST', '/session', { token })
      : await request<{ actor: Actor; csrf_token: string }>('GET', '/session');
    csrfToken = session.csrf_token;
    return session.actor;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
}

type Accepted = { job_id: string; iteration_id: string; revision: number };
const iterationPath = (id: string) => `/iterations/${encodeURIComponent(id)}`;
const workspacePath = (id: string) => `/workspaces/${encodeURIComponent(id)}`;

/** The artifacts and code of an iteration as one zip, with the name the service gives it. */
async function downloadPackage(id: string): Promise<{ name: string; content: Blob }> {
  const res = await fetch(`/api/v1${iterationPath(id)}/package`);
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new ApiError(res.status, json.error?.message ?? res.statusText);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? `${id}.zip`;
  return { name, content: await res.blob() };
}

async function importPackage(file: Blob): Promise<{ iteration_id: string }> {
  const res = await fetch('/api/v1/packages', { method: 'POST', headers: { 'content-type': 'application/zip', 'x-csrf-token': csrfToken, 'idempotency-key': crypto.randomUUID() }, body: file });
  const json = (await res.json()) as { iteration_id: string; error?: { message?: string } };
  if (!res.ok) throw new ApiError(res.status, json.error?.message ?? res.statusText);
  return json;
}

export const api = {
  downloadPackage,
  importPackage,
  iteration: (id: string) => request<Iteration>('GET', iterationPath(id)),
  iterations: () => request<Iteration[]>('GET', '/iterations'),
  workspaces: () => request<Workspace[]>('GET', '/workspaces'),
  policy: () => request<Policy>('GET', '/policy'),
  settings: () => request<Settings>('GET', '/settings'),
  preferences: () => request<Preferences>('GET', '/preferences'),
  setPreferences: (patch: Partial<Preferences>) => request<Preferences>('PUT', '/preferences', patch),
  results: (id: string) => request<RequirementResults>('GET', `${iterationPath(id)}/results`),
  setResult: (id: string, result: { requirement_id: string; value: ResultValue; note: string }, revision: number) =>
    request<Accepted>('POST', `${iterationPath(id)}/results`, { ...result, expected_revision: revision }),
  preview: (id: string) => request<{ page: PreviewPage | null }>('GET', `${iterationPath(id)}/preview`),
  /** Opened in a tab of its own. The service sends the browser on to the page. */
  previewUrl: (id: string) => `/api/v1${iterationPath(id)}/preview/open`,
  gateViews: (id: string) => request<GateViews>('GET', `${iterationPath(id)}/gate-views`),
  tables: (id: string) => request<{ tables: TablesView | null }>('GET', `${iterationPath(id)}/tables`),
  readTables: (id: string, shared: SharedUse) => request<{ tables: TablesView | null }>('POST', `${iterationPath(id)}/tables/read`, { shared }),
  approveTables: (id: string, fingerprint: string, redesign: boolean, revision: number) => request<Accepted>('POST', `${iterationPath(id)}/tables/approval`, { fingerprint, ...(redesign ? { redesign } : {}), expected_revision: revision }),
  recordGateView: (id: string, path: string) => request<GateViews>('POST', `${iterationPath(id)}/gate-views`, { path }),
  capabilities: () => request<{ live: boolean }>('GET', '/capabilities'),
  manualFix: (id: string, action: 'capture' | 'authorize', revision: number) =>
    request<Accepted>('POST', `${iterationPath(id)}/manual-fix/${action}`, { expected_revision: revision }),
  readiness: (workspaceId: string) => request<OracleReadiness>('GET', `/workspaces/${encodeURIComponent(workspaceId)}/database/readiness`),
  linkDatabase: (workspaceId: string, database: { schema_ref: string; login_user?: string; credential_ref?: string }) => request<OracleReadiness>('PUT', `${workspacePath(workspaceId)}/database`, database),
  connections: () => request<Connections>('GET', '/connections'),
  setConnections: (patch: { gitlab?: SharedGitLab; oracle?: SharedOracle }) => request<Connections>('PUT', '/connections', patch),
  gitlabGroups: (baseUrl: string) => request<string[]>('GET', `/connections/gitlab/groups?base_url=${encodeURIComponent(baseUrl)}`),
  services: () => request<Service[]>('GET', '/services'),
  service: (id: string) => request<ServiceDetail>('GET', `/services/${encodeURIComponent(id)}`),
  editService: (id: string, edit: ServiceEdit) => request<ServiceDetail>('PUT', `/services/${encodeURIComponent(id)}`, edit),
  /** The contract as a file. The browser saves it. */
  contractUrl: (id: string, version: number) => `/api/v1/services/${encodeURIComponent(id)}/openapi?version=${version}`,
  decideService: (id: string, decision: ServiceDecisionInput, revision: number) => request<Accepted>('POST', `${iterationPath(id)}/service/decision`, { ...decision, expected_revision: revision }),
  setup: (id: string) => request<SetupRow[]>('GET', `${iterationPath(id)}/setup`),
  startBuild: (id: string, revision: number) => request<Accepted>('POST', `${iterationPath(id)}/start-build`, { expected_revision: revision }),
  checks: (workspaceId: string) => request<ChecksView[]>('GET', `${workspacePath(workspaceId)}/checks`),
  setChecks: (workspaceId: string, role: 'backend' | 'frontend', input: ChecksInput) => request<ChecksView[]>('PUT', `${workspacePath(workspaceId)}/checks/${role}`, input),
  sources: (workspaceId: string) => request<Sources>('GET', `${workspacePath(workspaceId)}/sources`),
  linkSource: (workspaceId: string, input: { path: string; role?: 'backend' | 'frontend'; base?: string }) => request<SourceReport>('PUT', `${workspacePath(workspaceId)}/sources`, input),
  checkGitLab: () => request<GitLabCheck>('POST', '/connections/gitlab/check', {}),
  runOracleCheck: (workspaceId: string) => request<OracleReadiness>('POST', `/workspaces/${encodeURIComponent(workspaceId)}/database/check`, {}),
  createWorkspace: (name: string, key?: string) => request<Workspace>('POST', '/workspaces', { name }, key),
  createIteration: (input: { workspace_id: string; title: string; flow: string; requirements: string; mode?: 'simulated' | 'live'; limits?: Partial<Preferences>; builds?: Builds; defect?: { id: string; reproduction: string; expected: string } }, key?: string) => request<Accepted>('POST', '/iterations', input, key),
  manualFixStatus: (id: string) => request<ManualFixRepository[]>('GET', `${iterationPath(id)}/manual-fix`),
  publishManualFix: (id: string) => request<ManualFixRepository[]>('POST', `${iterationPath(id)}/manual-fix/publish`, {}),
  importManualFix: (id: string) => request<ManualFixImport[]>('POST', `${iterationPath(id)}/manual-fix/import`, {}),
  changes: (id: string) => request<RepositoryChange[]>('GET', `${iterationPath(id)}/changes`),
  specKitFiles: (id: string) => request<SpecKitFile[]>('GET', `${iterationPath(id)}/spec-kit-files`),
  specKitFile: (id: string, file: string) => request<{ content: string }>('GET', `${iterationPath(id)}/spec-kit-files/${encodeURIComponent(file)}`),
  artifacts: (id: string) => request<ArtifactVersion[]>('GET', `${iterationPath(id)}/artifacts`),
  artifact: (id: string, phase: string, generation: number) => request<{ content: string }>('GET', `${iterationPath(id)}/artifacts/${encodeURIComponent(phase)}/${generation}`),
  repositories: (workspaceId: string) => request<Repositories>('GET', `${workspacePath(workspaceId)}/repositories`),
  gitlabPreview: (workspaceId: string, input: ProvisionInput) => request<ProvisionPlan>('POST', `${workspacePath(workspaceId)}/gitlab/preview`, input),
  gitlabApply: (workspaceId: string, input: ProvisionInput & { confirm: string }) => request<Repositories>('POST', `${workspacePath(workspaceId)}/gitlab/apply`, input),
  releases: () => request<Release[]>('GET', '/releases'),
  releasePreview: (workspaceId: string, acceptCommits: string[]) => request<ReleasePreview>('POST', `${workspacePath(workspaceId)}/releases/preview`, { accept_commits: acceptCommits }),
  authorizeRelease: (workspaceId: string, input: { version: string; confirm: string; accept_commits: string[] }) => request<Release>('POST', `${workspacePath(workspaceId)}/releases`, input),
  releaseCommand: (id: string, type: 'resume' | 'unblock' | 'cancel', revision: number) => request<Release>('POST', `/releases/${encodeURIComponent(id)}/${type}`, { expected_revision: revision }),
  control: (id: string, action: 'start' | 'pause' | 'resume' | 'cancel' | 'unblock' | 'reapprove', revision: number, note?: string) =>
    request<Accepted>('POST', `${iterationPath(id)}/${action}`, { expected_revision: revision, ...(note ? { note } : {}) }),
  work: (id: string) => request<IterationWork>('GET', `${iterationPath(id)}/work`),
  raiseBudget: (id: string, amount: number, revision: number) =>
    request<Accepted>('POST', `${iterationPath(id)}/budget`, { amount_usd: amount, expected_revision: revision }),
  exportHandoff: (id: string) => request<unknown>('POST', `${iterationPath(id)}/handoff`, {}),
  importHandoff: (bundle: unknown) => request<{ iteration_id: string }>('POST', '/handoffs', bundle),
  answer: (id: string, questionId: string, answer: string, revision: number) =>
    request<Accepted>('POST', `${iterationPath(id)}/clarifications/${encodeURIComponent(questionId)}/answer`, { answer, expected_revision: revision }),
  defer: (id: string, questionId: string, reason: string, revision: number) =>
    request<Accepted>('POST', `${iterationPath(id)}/clarifications/${encodeURIComponent(questionId)}/defer`, { reason, expected_revision: revision }),
  select: (id: string, selection: SelectionInput, revision: number) =>
    request<Accepted>('POST', `${iterationPath(id)}/architecture/selection`, { ...selection, expected_revision: revision }),
  decide: (id: string, gateId: string, decision: GateDecision, revision: number) =>
    request<Accepted>('POST', `${iterationPath(id)}/gates/${gateId}/decision`, { ...decision, expected_revision: revision }),
};
