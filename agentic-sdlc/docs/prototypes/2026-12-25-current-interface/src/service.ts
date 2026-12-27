/// <reference path="./env.d.ts" />
import type { Iteration, Workspace, Preferences, Connections, Repositories, ServiceDetail, ProvisionInput, PhaseName, GateId, Sources } from '../../../../ui/src/types';
import lock from '../../../../toolchain.lock.json';
declare const __GUIDES__: unknown[];
import { Command, phasesOf, stagesOf, GATE_AFTER, CreateIterationInput, CreateWorkspaceInput } from '../../../../engine/src/engine/types';
import { rolesOf, scopeFromText } from '../../../../engine/src/engine/scope';
import { ConnectionsPatch, WorkspaceDatabase } from '../../../../engine/src/engine/connections';
import { valuesSchema } from '../../../../engine/src/engine/preferences';
import { oracleReadiness } from '../../../../engine/src/oracle/readiness';
import { simulatedArtifact, simulatedChanges, simulatedServices, statements, PRACTICE_NOTE } from '../../../../engine/src/engine/simulation';
import { onlyFor, simulatedRecommendation, validateSelection, forExistingSystem } from '../../../../engine/src/architecture/catalogue';
import { simulatedFit, decideService, stillStands } from '../../../../engine/src/catalogue/fit';
import { parseContract, endpointsOf, securityOf } from '../../../../engine/src/catalogue/openapi';
import { nextVersion, versionProblem } from '../../../../engine/src/release/scope';
import { renderDrafts } from '../../../../engine/src/catalogue/drafts';
import { parseBaseUrl } from '../../../../engine/src/gitlab/client';
import { previewProvisioning } from '../../../../engine/src/gitlab/provision';
import { iterationTransitions } from '../../../../engine/src/state/transitions';
import { parse } from '../../../../engine/node_modules/yaml/browser/index.js';
import rules from '../../../../policy.yaml?raw';
import { simulatedQuestions, Input } from 'virtual:data';
const policy = parse(rules), win = window as any, scene = win.scenario, now = () => new Date().toISOString();
const actor = { id: 'owner', role: 'owner' }, sha = 'abc12345'.repeat(5);
const prefs: Preferences = { require_documents_viewed: false, iteration_budget_usd: 10, max_implementation_passes: 3, max_job_attempts: 3, agent_model: 'sonnet', agent_call_budget_usd: 2, agent_call_timeout_minutes: 30, pipeline_wait_minutes: 3 };
const range = (min: number, max: number) => ({ min, max });
const bounds = { iteration_budget_usd: range(.5, 1000), max_implementation_passes: range(1, 3), max_job_attempts: range(1, 10), agent_models: ['haiku', 'sonnet', 'opus'], agent_call_budget_usd: range(.1, 50), agent_call_timeout_minutes: range(1, 120), pipeline_wait_minutes: range(0, 30) };
type Space = Workspace & {
    repos: Repositories;
    sources: Sources;
    profile?: any;
    check?: any;
    remote?: string[];
    checks?: boolean;
    releaseProfile?: boolean;
    ref?: string;
    when: Record<string, string>;
};
type Run = Iteration & {
    versions: any[];
    seen: string[];
    overrides: any[];
    timer?: number;
    settings: Preferences;
};
const spaces: Space[] = [], runs: Run[] = [], services: ServiceDetail[] = [], releases: any[] = [], log: string[] = [];
const shared: Connections = { gitlab: null, oracle: null, suggested: { gitlab_url: null, oracle: null }, workspaces_with_database: 0 };
// All state below belongs to one frame. Replacing the frame resets even pending timers.
let live = !!scene, token = live, password = live, stream: any, serial = 0, current: Space, focus: Run | undefined;
function fail(message: string): never { throw Error(message); }
function valid(schema: any, b: any) { let p = schema.safeParse(b); if (!p.success)
    fail(p.error.issues.map((i: any) => i.path.join('.') + ': ' + i.message).join('; ')); return p.data; }
function event(message: string, d?: Run, type = 'workspace.changed', data = {}) {
    log.unshift(message);
    if (d) {
        d.updated_at = now();
        d.revision++;
    }
    stream?.onmessage?.({ data: JSON.stringify({ id: ++serial, type, iteration_id: d?.id ?? null, occurred_at: now(), actor, data }) });
}
function workspace(name: string) {
    const w: Space = { name, id: crypto.randomUUID(), created_at: now(), repos: { base_url: null, group_id: null, projects: [], complete: false }, sources: {}, when: {} };
    spaces.push(w);
    current = w;
    focus = undefined;
    event('Created workspace ' + name, undefined, 'workspace.created', { name });
    return w;
}
const home = (d: Run) => spaces.find(w => w.id === d.workspace_id)!;
const offered = (d: any) => services.filter(s => d.mode !== 'live' || !s.simulated);
function catalogue(w: Space, name: string, d?: Run, draft?: any) {
    const old = services.find(s => s.id === draft?.service_id);
    const s: any = old ?? { id: 'S-' + (services.length + 1), revision: 0, versions: [], history: [], urls: [], contract: null, contract_version: null, capabilities: [], security: '', directory: '', contract_path: '', description: '', servers: [], workspace_id: w.id, workspace_name: w.name, simulated: d?.mode === 'simulated', repository_url: w.sources.backend?.remote ?? null, gitlab_project_url: null };
    Object.assign(s, draft, { name, updated_at: now() });
    s.revision++;
    s.history.unshift({ change: old ? 'extended' : d ? 'created' : 'linked', at: now(), iteration_id: d?.id ?? null, title: d?.title ?? name });
    contract(s, draft?.openapi ?? s.contract, d);
    if (!old)
        services.push(s);
    event('Recorded ' + name + ' in Services', undefined, 'catalogue.service_added');
}
function contract(s: any, c: any, d?: Run) {
    s.contract = c;
    s.endpoints = endpointsOf(c);
    s.security_schemes = securityOf(c);
    if (c)
        s.versions.push({ version: s.contract_version = s.versions.length + 1, source: d ? 'design' : 'person', iteration_id: d?.id ?? null, created_at: now() });
}
function source(w: Space, b: any) {
    if (!/^(?:[a-z]:[\\/]|[\\/])/i.test(b.path))
        fail('Enter the full path of the folder, such as D:\\work\\shop-api.');
    if (b.base && !/^(?!-)[\w./-]+$/.test(b.base))
        fail('base: enter a branch name');
    const role: 'backend' | 'frontend' = b.role ?? (/web|front/i.test(b.path) ? 'frontend' : 'backend');
    const name = b.path.split(/[\\/]/).filter(Boolean).pop()?.replace(/[^\w.-]/g, '-') || role;
    const remote = (shared.gitlab?.base_url ?? 'https://gitlab.example.test') + '/team/' + name + '.git';
    const other = spaces.find(x => x !== w && Object.values(x.sources).some(s => s.remote === remote));
    if (other)
        fail('This project belongs to the workspace ' + other.name + '. A repository belongs to one workspace, so start the work there.');
    const before = w.sources[role], open = runs.find(d => home(d) === w && !['COMPLETED', 'CANCELED'].includes(d.state));
    if (open && before && (before.remote !== remote || before.base !== (b.base || 'main')))
        fail(open.id + ' is still working on ' + before.remote + '. Finish or cancel it before you choose another source.');
    const report = { role, path: b.path, remote, base: b.base || 'main', commit: sha, files: 48, languages: [role === 'backend' ? 'Java' : 'TypeScript'], build: [role === 'backend' ? 'pom.xml' : 'package.json'], warnings: [] };
    w.sources[role] = report;
    w.when[role] = 'linked · Existing source';
    if (role === 'backend' && !services.some(s => s.repository_url === remote))
        catalogue(w, name);
    event('Linked existing ' + role + ' source ' + remote);
    return report;
}
// Use the real read-only planner against fictional project and branch records.
async function provision(w: Space, b: ProvisionInput & {
    confirm?: string;
}) {
    const { confirm, ...input } = b;
    valid(Input, input);
    let origin = new URL(parseBaseUrl(b.base_url)).origin;
    if (w.repos.base_url && w.repos.base_url !== b.base_url)
        fail('this workspace is bound to ' + w.repos.base_url);
    if (!token)
        fail('no GitLab token is stored for ' + origin + '. Add one with: node scripts/gitlab-token.mjs ' + origin);
    const group = b.parent_group + '/' + b.group, old = w.repos.projects;
    const projects = b.projects.map((p, i) => ({ role: p.role, path: p.path, bindProjectId: p.bind_path ? i + 100 : undefined }));
    const client: any = { token: () => ({ active: true, scopes: ['api'] }), group: (path: string) => path === b.parent_group || spaces.some(x => x.repos.group_path === path) ? {} : null,
        project: (id: any) => {
            let p = spaces.flatMap(x => x.repos.projects).find(p => p.path === id || p.project_id === id);
            let path = p?.path ?? b.projects[id - 100]?.bind_path;
            return path ? { id: p?.project_id ?? id, path_with_namespace: path, default_branch: 'main' } : null;
        },
        branch: () => ({}), protection: (_: any, k: string) => ({ push: [0], merge: [k === 'main' ? 40 : 0] }) };
    const plan = await previewProvisioning(client, { workspaceId: w.id, workspaceName: w.name, parentGroup: b.parent_group, group: b.group, createGroupIfMissing: b.create_group_if_missing, projects }, { get: (k: string) => old.find(p => p.role === k.split(':')[1])?.project_id ?? null } as any);
    if (!confirm) {
        event('Previewed ' + group + ' without creating anything');
        return plan;
    }
    if (plan.blockers.length)
        fail(plan.blockers.join(' '));
    if (confirm !== plan.hash)
        fail('GitLab has changed since you reviewed this plan. Review the new preview and confirm again.');
    w.repos = { base_url: b.base_url, group_path: group, group_id: 1, complete: true, projects: b.projects.map((p, i) => {
            const path = p.bind_path ?? group + '/' + p.path;
            const known = old.find(x => x.role === p.role);
            if (known)
                return known;
            w.when[p.role] = (p.bind_path ? 'linked' : 'created') + (old.length ? ' · Confirm and finish' : ' · Confirm and create');
            event((p.bind_path ? 'Linked' : 'Created') + ' the project ' + path + ' in GitLab');
            return { role: p.role, path, project_id: 1000 + spaces.indexOf(w) * 10 + i, web_url: b.base_url + '/' + path };
        }) };
    return w.repos;
}
const fresh = () => ({ status: 'PENDING' as const, generation: 1, error: null });
function create(b: any, compare?: boolean) {
    const x = valid(CreateIterationInput, b);
    if (x.mode === 'live' && !live)
        fail('live mode is not available on this service');
    if (x.limits)
        valid(valuesSchema({ max_implementation_passes: 3, max_job_attempts: 10 }), x.limits);
    const settings = { ...prefs, ...x.limits }, compares = compare ?? (x.builds !== 'frontend' && offered(x).length > 0 && !(x.service_id && x.flow === 'defect_fix'));
    const d: Run = { ...x, id: 'I-' + String(runs.length + 1).padStart(4, '0'), settings, first_service: x.builds !== 'frontend' && !offered(x).length,
        scope: x.builds ? { builds: x.builds, decided_by: 'person', reason: 'Chosen when the iteration was created.' } : undefined,
        phases: Object.fromEntries(phasesOf(x.flow, compares).map(p => [p, fresh()])), passes: { used: 0, max: settings.max_implementation_passes }, state: 'READY', previous_state: null, revision: 1, waiting_for: null, gate: null, gates: {}, questions: null, architecture: null, blocker: null, updated_at: now(), versions: [], seen: [], overrides: [] };
    if (x.service_id && x.flow === 'defect_fix') {
        const service = services.find(s => s.id === x.service_id)!;
        d.service = { recommendation: { action: 'enhance', service_id: service.id, new_name: null, rationale: 'It was named as the service with the defect when the iteration was created.', considered: [] }, decision: { action: 'enhance', service, actor_id: 'owner', timestamp: now(), reason: null, followed_advice: true } };
    }
    runs.push(d);
    focus = d;
    current = home(d);
    event('Created ' + d.id + ' · ' + d.title, d, 'iteration.ready');
    return d;
}
function block(d: Run, msg: string) { d.previous_state = d.state; d.state = 'BLOCKED'; d.blocker = msg; event(msg, d, 'iteration.blocked'); }
function produce(d: any, p: PhaseName) {
    const w = home(d), r = d.phases[p], corrections = d.overrides.filter((x: any) => x.target_phase === 'requirements').map((x: any) => x.comment).join('\n');
    const scope = d.scope ?? (corrections && scopeFromText(corrections).builds !== 'both' ? scopeFromText(corrections) : scopeFromText(d.title + '\n' + d.requirements + '\n' + corrections));
    if (p === 'requirements') {
        d.scope = scope;
        if (d.defect)
            d.impact = { architecture: { affected: false, rationale: 'No structure changes: the fix stays inside one component.' }, specification: { affected: false, rationale: 'The specified behaviour is unchanged.' } };
    }
    if (p === 'discovery') {
        const s = w.sources.backend ?? w.sources.frontend;
        if (s)
            d.source = { ...s, name: s.remote.split('/').pop() };
        d.baseline = { database: d.mode === 'live' && w.profile ? 'oracle' : 'unknown' };
    }
    if (p === 'service_fit' || p === 'service_check') {
        const check = p === 'service_check';
        const fit = simulatedFit({ ...d, preferred: d.service_id, frontend_only: scope.builds === 'frontend' }, offered(d) as any, check ? { requirements: statements(d.requirements), answers: d.service?.questions?.map((q: any) => q.answer?.text) ?? [] } : undefined);
        const before = d.service, choice = before?.decision;
        d.service = { ...before, recommendation: fit, decision: choice ?? null };
        if (!check) {
            d.service.first = fit;
            d.service.questions = fit.questions.map((q: any, i: number) => ({ ...q, answer: null }));
        }
        else if (choice && !stillStands(choice, before.recommendation, fit)) {
            d.service.earlier = choice;
            d.service.decision = null;
        }
    }
    if (p === 'specify')
        d.questions = { items: simulatedQuestions(d) };
    if (p === 'architecture_assess') {
        const rec = simulatedRecommendation(sha), act = d.service?.decision?.action;
        d.architecture = { selection: null, recommendation: onlyFor(act === 'enhance' || d.flow === 'brownfield' ? forExistingSystem(rec, act === 'enhance' ? 'existing' : undefined) : rec, rolesOf(d)) };
    }
    if (p === 'implementation')
        d.passes.used++;
    let content = simulatedArtifact({ ...d, scope }, p, r.generation);
    if (d.mode === 'live')
        content = content.replace(PRACTICE_NOTE, '').replace('Not checked in a practice run', 'Source observations').replace(/Not run in a practice run[^|]+/, 'Passed ').replace(/A practice run opens[^\n]+/, rolesOf(d).map(role => '- ' + role + ' · ' + d.id + ' merged into main. Pipeline passed.').join('\n'));
    if (p === 'architecture_design' && scope.builds !== 'frontend' && d.service?.decision?.action !== 'none') {
        const old = services.find(x => x.id === d.service?.decision?.service?.id);
        d.drafts = simulatedServices(d, old as any ?? null, old?.contract as any ?? null);
        if (d.drafts.length)
            content += '\n' + renderDrafts(d.drafts) + '\n';
    }
    r.status = 'SUCCEEDED';
    d.versions.push({ phase: p, generation: r.generation, current: true, path: 'artifacts/' + d.id + '/' + p + '.g' + r.generation + '.md', content });
}
// Walk the engine phase order until the next human decision. Seeding runs synchronously.
function advance(d: any, seed = '') {
    clearTimeout(d.timer);
    d.waiting_for = null;
    d.gate = null;
    d.blocker = null;
    d.state = 'RUNNING';
    for (const p of stagesOf(d)) {
        const r = d.phases[p], w = home(d), gate = GATE_AFTER[p];
        if (r.status === 'SKIPPED')
            continue;
        if (r.status !== 'SUCCEEDED') {
            if (p === 'service_check' && d.scope?.builds === 'frontend') {
                r.status = 'SKIPPED';
                continue;
            }
            if (p === 'verification')
                d.state = 'VERIFYING';
            if (seed)
                produce(d, p);
            else {
                r.status = 'RUNNING';
                event(d.id + ' started ' + p.replaceAll('_', ' '), d, 'phase.started', { phase: p });
                d.timer = setTimeout(() => {
                    const missing = rolesOf(d).find(role => !w.sources[role] && !w.remote?.includes(role));
                    let reason = '';
                    if (d.mode === 'live') {
                        if (p === 'discovery' && !Object.keys(w.sources).length && !w.remote?.length)
                            reason = 'A brownfield iteration starts by reading the existing repositories, and none are configured for this workspace. Choose the existing source of the workspace on the Workspaces page, then unblock.';
                        if (p === 'discovery' && !reason && missing && d.scope?.decided_by === 'person' && d.scope.builds !== 'both')
                            reason = 'This iteration changes the ' + missing + ' only, and the workspace has no existing source for the ' + missing + '. Choose it on the Workspaces page, then unblock.';
                        if (p === 'implementation' && missing)
                            reason = "The plan changes the " + missing + ", but no " + missing + " repository is configured for this workspace. Add it to the workspace's live configuration and unblock the iteration.";
                        const db = oracleReadiness(w.profile, w.check);
                        if (p === 'verification' && !w.checks) {
                            const role = rolesOf(d)[0];
                            reason = 'This iteration changed the ' + role + ', but no checks are configured for the ' + role + '. Add the commands that build and test it to the workspace\'s live configuration, then unblock.';
                        }
                        else if (p === 'verification' && rolesOf(d).includes('backend') && db.status !== 'READY')
                            reason = 'Backend work cannot be verified without Oracle: ' + db.reasons.join(' ');
                        if (p === 'merge' && !w.repos.complete)
                            reason = 'GitLab is not set up for this workspace, or no token is stored for it. Set it up, then unblock.';
                    }
                    if (p === 'merge' && d.mode === 'live' && !reason) {
                        const role = rolesOf(d).find(role => !w.repos.projects.some(p => p.role === role));
                        if (role)
                            reason = 'no GitLab project is bound for the ' + role + '. Bind it, then unblock.';
                    }
                    if (reason) {
                        r.status = 'FAILED';
                        r.error = reason;
                        return block(d, reason);
                    }
                    try {
                        produce(d, p);
                        event(d.id + ' finished ' + p.replaceAll('_', ' '), d, 'phase.succeeded', { phase: p });
                        advance(d);
                    }
                    catch (e) {
                        block(d, String(e));
                    }
                }, 800);
                return;
            }
        }
        let waiting = '';
        if (p === 'service_fit' || p === 'service_check') {
            if (d.service.questions?.some((q: any) => !q.answer))
                waiting = 'service_questions';
            else if (!d.service.decision && d.service.recommendation.action !== 'unsure')
                waiting = 'service_decision';
        }
        if (p === 'specify' && d.questions.items.some((q: any) => !q.answer))
            waiting = 'questions';
        if (p === 'architecture_assess' && !d.architecture.selection)
            waiting = 'architecture_selection';
        if (waiting) {
            if (!seed || seed === waiting) {
                d.state = 'WAITING_CLARIFICATION';
                d.waiting_for = waiting;
                event(d.id + ' needs ' + waiting.replaceAll('_', ' '), d, 'clarification.requested', { kind: waiting });
                return;
            }
            if (waiting === 'questions')
                for (const q of d.questions.items)
                    q.answer = { text: q.recommended, actor_id: 'owner', timestamp: now() };
            if (waiting === 'architecture_selection') {
                const a = d.architecture.recommendation;
                d.architecture.selection = { backend: a.backend && { organization: a.backend.recommended, topology: a.topology.recommended, optional_patterns: [] }, frontend: a.frontend && { organization: a.frontend.recommended } };
            }
        }
        if (gate && !d.gates[gate]) {
            if (seed && seed !== gate) {
                d.gates[gate] = approval({});
                continue;
            }
            d.state = 'WAITING_GATE';
            d.gate = { id: gate, opened_at: now(), artifact_hashes: Object.fromEntries(d.versions.filter((v: any) => v.current && !v.phase.startsWith('service')).map((v: any) => [v.path, sha])) };
            event(d.id + ' opened ' + gate + ' · ' + policy.gates[gate].title, d, 'gate.opened', { gate_id: gate });
            return;
        }
    }
    d.state = 'COMPLETED';
    if (!seed)
        for (const type of ['merge_requests.opened', 'merge_requests.merging', 'merge_requests.merged'])
            event(d.id + ' · ' + type.split('.')[1] + ' merge requests', d, type);
    if (!seed)
        for (const draft of d.drafts ?? [])
            catalogue(home(d), draft.name, d, draft);
    event('Completed ' + d.id, d, 'iteration.completed');
}
function approval(b: any) { return { status: b.action === 'SKIP' ? 'SKIPPED' : 'APPROVED', actor_id: 'owner', timestamp: now(), comment: b.comment ?? null, rationale: b.rationale }; }
function act(d: any, a: string, k: string, end: string, b: any, post: boolean) {
    const { expected_revision, ...input } = b;
    const docs = Object.keys(d.gate?.artifact_hashes ?? {}).map(path => ({ path, viewed: d.seen.includes(path) }));
    if (a === 'gate-views') {
        if (post) {
            d.seen.push(b.path);
            for (const x of docs)
                if (x.path === b.path)
                    x.viewed = true;
        }
        return { required: d.settings.require_documents_viewed, documents: docs, gate: d.gate?.id ?? null };
    }
    if (a === 'artifacts')
        return k ? { content: d.versions.find((v: any) => v.phase === k && v.generation === +end)?.content ?? 'Example' } : d.versions;
    if (a === 'work')
        return { budget: { limit_usd: d.settings.iteration_budget_usd, spent_usd: d.mode === 'live' ? d.versions.length * .12 : 0 }, runs: d.mode === 'live' ? d.versions.map((v: any) => ({ id: v.path, phase: v.phase, label: v.phase.replaceAll('_', ' '), status: 'succeeded', cost_usd: .12, error: null, started_at: d.updated_at, ended_at: d.updated_at })) : [], attempts: d.versions.map((v: any) => ({ id: v.path, phase: v.phase, status: 'succeeded', started_at: d.updated_at, ended_at: d.updated_at, error: null })), packages: [] };
    if (a === 'changes')
        return d.versions.some((v: any) => v.current && v.phase === 'implementation') ? simulatedChanges({ ...d, mode: 'simulated', artifacts: { implementation: {} } }) : [];
    if (a === 'package')
        return new Response('Example package for ' + d.id, { headers: { 'content-disposition': 'attachment; filename="example.txt"' } });
    if (a === 'handoff') {
        if (!live)
            fail('handoffs need live mode on this service');
        if (!['PAUSED', 'BLOCKED'].includes(d.state))
            fail(d.id + ' is not at a safe point to hand off. Pause it first, and wait for any running agent to finish.');
        d.handed_off_at = now();
        event('Handed off ' + d.id, d);
        return { iteration_id: d.id };
    }
    if (a === 'manual-fix' && !['capture', 'authorize'].includes(k)) {
        if (k === 'publish')
            d.published = true;
        const branch = 'feature-agentic/' + d.id.toLowerCase();
        const web = (role: string) => { const project = home(d).repos.projects.find(x => x.role === role)?.web_url; return project ? { project, branch: project + '/-/tree/' + branch, edit: project + '/-/edit/' + branch + '/', ide: project + '/-/ide/' } : null; };
        return rolesOf(d).map(role => k === 'import' ? { role, from: sha, to: sha, commits: [] } : { role, branch, local_head: sha, remote_head: d.published ? sha : null, state: d.published ? 'in_sync' : 'unpublished', web: web(role) });
    }
    if (!a)
        return d;
    if (d.revision !== expected_revision)
        fail('this iteration has changed since you loaded it (expected revision ' + expected_revision + ', now ' + d.revision + ')');
    const command = a === 'gates' ? { type: 'decide_gate', gate_id: k, decision: input } : a === 'architecture' ? { type: 'select_architecture', selection: input } : a === 'service' ? { type: 'decide_service', decision: input } : a === 'clarifications' ? { type: end, question_id: k, ...input } : a === 'manual-fix' ? { type: k === 'capture' ? 'capture_fix' : 'authorize_new_run' } : { type: a === 'budget' ? 'raise_budget' : a, ...input };
    valid(Command, command);
    const result = () => ({ iteration_id: d.id, revision: d.revision, job_id: crypto.randomUUID() });
    if (a === 'gates') {
        const rule = policy.gates[k];
        if (b.action === 'SKIP' && !rule.skippable)
            fail(rule.skip_forbidden_reason);
        if (b.action === 'APPROVE' && d.settings.require_documents_viewed && docs.some(x => !x.viewed))
            fail('This service is set to require that the documents of a gate are read before it is approved. Read ' + docs.filter(x => !x.viewed).map(x => x.path).join(', ') + ' first.');
        if (b.action === 'FIX') {
            if (d.phases.implementation.status === 'SUCCEEDED' && d.passes.used >= d.passes.max)
                fail('All ' + d.passes.max + ' implementation passes have been used, and this Fix would need another. Approve what is here or cancel the iteration.');
            d.reapproval = null;
            d.overrides.push(input);
            if (b.target_phase === 'requirements' && d.scope?.decided_by === 'requirements')
                delete d.scope;
            for (const p of stagesOf(d).slice(stagesOf(d).indexOf(b.target_phase))) {
                const r = d.phases[p];
                if (r.status !== 'PENDING')
                    r.generation++;
                r.status = 'PENDING';
                delete d.gates[GATE_AFTER[p] ?? ''];
                for (const v of d.versions)
                    if (v.phase === p)
                        v.current = false;
            }
        }
        else {
            if (b.omit?.includes('architecture') && !runs.some(x => x.workspace_id === d.workspace_id && x.gates.G3))
                fail('this workspace has no approved architecture for the fix to keep, so the architecture stage cannot be left out');
            for (const stage of b.omit ?? []) {
                const spec = stage === 'specification';
                for (const p of spec ? ['specify', 'clarify_apply'] : ['architecture_assess', 'architecture_design'])
                    d.phases[p].status = 'SKIPPED';
                d.gates[spec ? 'G2' : 'G3'] = { ...approval(b), status: 'NOT_APPLICABLE' };
            }
            d.gates[k] = approval(b);
        }
        event(b.action + ' ' + k + ' for ' + d.id, d, 'gate.' + (b.action === 'FIX' ? 'fix_requested' : b.action === 'SKIP' ? 'skipped' : 'approved'), { gate_id: k });
    }
    else if (a === 'architecture') {
        const choice = validateSelection(input, d.architecture.recommendation);
        if (!choice.ok)
            fail(choice.message);
        d.architecture.selection = choice.selection;
        event('Confirmed architecture for ' + d.id, d, 'clarification.completed');
    }
    else if (a === 'service') {
        const choice = decideService(input, d.service.recommendation, offered(d) as any, d.workspace_id);
        if (!choice.ok)
            fail(choice.message);
        d.service.decision = { ...choice.choice, actor_id: 'owner', timestamp: now() };
        if (choice.choice.service) {
            d.workspace_id = choice.choice.service.workspace_id;
            current = home(d);
            if (!d.phases.discovery && d.flow !== 'defect_fix' && services.find(s => s.id === choice.choice.service?.id)?.history[0]?.change === 'linked') {
                d.flow = 'brownfield';
                d.phases.discovery = fresh();
                d.service.adds_baseline = true;
            }
        }
        event('Decided where ' + d.id + ' belongs · ' + home(d).name, d, 'clarification.completed');
    }
    else if (a === 'clarifications') {
        if (end === 'defer') {
            block(d, b.reason);
            return result();
        }
        const qs = d.waiting_for === 'service_questions' ? d.service.questions : d.questions.items;
        qs.find((q: any) => q.id === k).answer = { text: b.answer, actor_id: 'owner', timestamp: now() };
        event('Answered ' + k, d, 'clarification.answered', { question_id: k });
    }
    else if (a === 'manual-fix') {
        if (k === 'capture') {
            d.phases.verification = fresh();
            d.phases.verification.generation++;
        }
        else {
            d.passes.max++;
            d.phases.implementation = fresh();
            d.phases.verification = fresh();
        }
    }
    else if (a === 'budget') {
        d.settings.iteration_budget_usd += b.amount_usd;
        event('Raised the budget', d);
        return result();
    }
    else if (a === 'reapprove')
        d.reapproval = null;
    else {
        const t = iterationTransitions.find(t => t.command === a && t.from.includes(d.state));
        if (!t)
            fail(d.id + ' is ' + d.state);
        clearTimeout(d.timer);
        const prev = d.state;
        d.state = t.to === '@previous' ? d.previous_state : t.to;
        d.previous_state = d.state === 'PAUSED' ? prev : null;
        if (a === 'unblock')
            for (const p of stagesOf(d)) {
                let r = d.phases[p];
                if (r.status === 'FAILED') {
                    r.generation++;
                    r.error = null;
                }
            }
        d.blocker = null;
        event(d.id + ' · ' + a, d, t.event);
        if (!['RUNNING', 'VERIFYING'].includes(d.state))
            return result();
    }
    advance(d);
    return result();
}
function release(r: any) {
    const steps = ['AUTHORIZED', 'WAITING_MERGES', 'PREPARING_DOCS', 'WAITING_PIPELINES', 'READY_TO_TAG', 'TAGGING', 'TAGGED', 'PUBLISHING', 'PUBLISHED'];
    const i = steps.indexOf(r.state);
    if (i < 0 || i === steps.length - 1)
        return;
    setTimeout(() => {
        if (r.state !== steps[i])
            return;
        if (!r.required_jobs && r.state === 'WAITING_PIPELINES') {
            r.state = 'BLOCKED';
            r.status = 'This workspace had no release profile when the release was authorized, so there is no definition of which pipeline jobs must pass. Add one, cancel this release and authorize it again.';
            r.revision++;
            event(r.status);
            return;
        }
        r.state = steps[i + 1];
        r.status = r.state.replaceAll('_', ' ');
        r.revision++;
        event('Release ' + r.version + ' · ' + r.status, undefined, 'release.changed');
        release(r);
    }, 800);
}
// Only the in-memory API handles UI requests. There is no fallback to the network.
function route(url: string, b: any, post: boolean) {
    const [area, id, a, k, end] = url.split('?')[0].slice(8).split('/').map(decodeURIComponent);
    switch (area) {
        case 'session': return { actor, csrf_token: 'demo' };
        case 'capabilities': return { live };
        case 'policy': return policy;
        case 'settings': return { live, bounds, iteration_budget_usd: prefs.iteration_budget_usd, toolchain: lock.verified_in_m0, guidelines: __GUIDES__ };
        case 'preferences':
            if (post) {
                Object.assign(prefs, valid(valuesSchema({ max_implementation_passes: 3, max_job_attempts: 10 }), b));
                event('Saved iteration defaults');
            }
            return prefs;
        case 'connections': {
            if (id === 'gitlab') {
                const raw = new URL(url, 'https://demo.invalid').searchParams.get('base_url') ?? shared.gitlab?.base_url;
                if (!raw)
                    fail('Save the GitLab address and the parent group first.');
                const origin = new URL(parseBaseUrl(raw)).origin;
                if (a === 'groups') {
                    if (!token)
                        fail('No GitLab token is stored for ' + origin + '. Add one with: node scripts/gitlab-token.mjs ' + origin);
                    return ['team', 'team/products'];
                }
                event('Checked GitLab · ' + (token ? 'connected' : 'token missing'));
                return { ok: token, steps: [{ name: 'Working token', ok: token, detail: token ? 'Stored on this computer.' : 'Not stored yet. Run: node scripts/gitlab-token.mjs ' + origin }, ...(token ? [{ name: 'Connection', ok: true, detail: 'GitLab accepts the token.' }, { name: 'Parent group', ok: true, detail: shared.gitlab?.parent_group + ' was found.' }] : []), { name: 'Release token', ok: true, detail: token ? 'Stored on this computer.' : 'Not stored. Needed before the first release: node scripts/gitlab-token.mjs ' + origin + ' --release' }] };
            }
            if (post) {
                const x = valid(ConnectionsPatch, b);
                if (x.gitlab)
                    x.gitlab.base_url = parseBaseUrl(x.gitlab.base_url);
                if (x.oracle)
                    for (const w of spaces)
                        if (w.profile && Object.keys(x.oracle).some(key => w.profile[key] !== x.oracle[key])) {
                            w.profile = { ...x.oracle, schema_ref: w.profile.schema_ref, profile_id: w.profile.profile_id };
                            w.check = null;
                        }
                Object.assign(shared, x);
                event('Saved shared ' + Object.keys(x).join(' and ') + ' settings', undefined, 'connections.' + Object.keys(x)[0] + '_changed');
            }
            return { ...shared, workspaces_with_database: spaces.filter(w => w.profile).length };
        }
        case 'services': {
            if (!id)
                return services;
            const s = services.find(x => x.id === id)!;
            if (post) {
                const { expected_revision, contract: raw, ...patch } = b;
                if (raw) {
                    const parsed = parseContract(raw);
                    if (!parsed.ok)
                        fail(parsed.message);
                    contract(s, parsed.document);
                }
                Object.assign(s, patch);
                s.revision++;
                event('Edited ' + s.name, undefined, 'catalogue.service_edited');
            }
            return a ? s.contract : s;
        }
        case 'workspaces': {
            if (!id)
                return post ? workspace(valid(CreateWorkspaceInput, b).name) : spaces;
            const w = current = spaces.find(x => x.id === id)!;
            if (a === 'repositories')
                return w.repos;
            if (a === 'gitlab')
                return provision(w, b);
            if (a === 'sources')
                return post ? source(w, b) : w.sources;
            if (a === 'database') {
                if (k === 'check') {
                    if (!w.profile)
                        fail('This workspace has no Oracle database linked, so there is nothing to test.');
                    const name = w.ref?.slice(12);
                    const failure = !w.profile.url ? 'The address of the database is missing. An owner adds the URL in Settings, under Oracle database.' : !w.ref?.startsWith('os-keychain:') ? 'This test can only read a password from the credential store of this computer. Use a pointer that starts with os-keychain: or name your own command as oracle_check.' : !password ? 'No password is stored on this computer under ' + name + '. Store it with: node scripts/oracle-password.mjs ' + name : '';
                    w.check = { profile_id: w.profile.profile_id, passed: !failure, checked_at: now(), detail: failure || 'Signed in as ' + w.profile.schema_ref + '. Oracle 19.0.0.0.0 answered a test query.' };
                    event('Checked Oracle · ' + w.check.detail);
                }
                else if (post) {
                    valid(WorkspaceDatabase, b);
                    if (!shared.oracle)
                        fail('No Oracle database is shared yet. An owner adds it once in Settings.');
                    if (!w.profile && !b.credential_ref)
                        fail('credential_ref: say where the password is kept');
                    w.ref = b.credential_ref ?? w.ref;
                    w.check = null;
                    w.profile = { ...shared.oracle, schema_ref: b.schema_ref, profile_id: (w.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'workspace') + '-' + shared.oracle.environment };
                    w.when.schema = 'linked · Save database';
                    event('Linked existing Oracle schema ' + b.schema_ref + ' to ' + w.name + '. No schema was created.');
                }
                return oracleReadiness(w.profile, w.check);
            }
            if (a === 'releases') {
                if (!w.repos.complete)
                    fail('This workspace has no fully bound GitLab repositories yet. Set them up in the GitLab panel first.');
                const published = releases.filter(r => r.workspace_id === w.id && r.state === 'PUBLISHED').map(r => r.version);
                const iterations = runs.filter(d => home(d) === w && d.state === 'COMPLETED' && d.mode === 'live' && !releases.some(r => r.state !== 'CANCELED' && r.iterations.some((x: any) => x.id === d.id))).map(({ id, title }) => ({ id, title }));
                const components = w.repos.projects.map(p => {
                    const changed = iterations.some(x => rolesOf(runs.find(y => y.id === x.id) as any).some(role => role === p.role));
                    return { role: p.role, baseline: sha, candidate: changed ? 'f'.repeat(40) : sha, changed, commits: changed ? iterations.length : 0 };
                });
                const preview = { version: nextVersion(published), hash: sha, iterations, components, unapproved: [], required_jobs: w.releaseProfile ? Object.fromEntries(components.map(c => [c.role, ['build', 'test']])) : null, problems: iterations.length ? [] : ['Nothing has changed since the last release, so there is nothing to release.'] };
                if (k)
                    return preview;
                const problem = versionProblem(b.version, published);
                if (problem)
                    fail(problem);
                if (preview.problems.length)
                    fail(preview.problems[0]);
                preview.version = b.version;
                const r = { ...preview, id: 'R-' + (releases.length + 1), workspace_id: id, state: 'AUTHORIZED', status: 'Authorized', revision: 1, evidence: {}, assets: [], authorized_by: actor };
                releases.push(r);
                release(r);
                event('Authorized release ' + r.version, undefined, 'release.authorized');
                return r;
            }
            break;
        }
        case 'iterations': {
            if (!id) {
                if (!post)
                    return runs;
                const d = create(b);
                return { iteration_id: d.id, revision: d.revision, job_id: crypto.randomUUID() };
            }
            const d = runs.find(x => x.id === id)!;
            focus = d;
            current = home(d);
            return act(d, a, k, end, b, post);
        }
        case 'releases':
            if (!id)
                return releases;
            const r = releases.find(x => x.id === id);
            r.state = a === 'cancel' ? 'CANCELED' : 'AUTHORIZED';
            r.revision++;
            release(r);
            return r;
        case 'handoffs':
        case 'packages': fail('This offline copy does not import files. Choose a starting point in the guide.');
    }
    fail('This action is unavailable in the offline copy.');
}
function seed() {
    if (!scene)
        return;
    shared.gitlab = { base_url: 'https://gitlab.example.test', parent_group: 'team' };
    shared.oracle = { oracle_version: '19c', service_name: 'SHOPPDB', environment: 'dev', url: 'oracle.example.test:1521/SHOPPDB' };
    const w = workspace('Shop');
    if (scene === 1)
        return;
    const builds = scene === 3 ? 'frontend' : scene === 4 ? 'backend' : 'both';
    if (scene === 2) {
        for (const role of ['backend', 'frontend'])
            source(w, { role, path: 'C:/Projects/shop-' + role });
    }
    w.remote = builds === 'both' ? ['backend', 'frontend'] : [builds];
    w.checks = true;
    w.releaseProfile = scene === 5;
    w.ref = 'os-keychain:shop-db';
    if (scene !== 3) {
        w.profile = { ...shared.oracle, profile_id: 'demo', schema_ref: 'SHOP' };
        w.check = { profile_id: 'demo', passed: true, detail: 'Connected as SHOP.', checked_at: now() };
        w.when.schema = 'linked · existing schema at start';
    }
    const group = scene === 2 ? 'team/existing' : 'team/shop';
    w.repos = { complete: true, base_url: shared.gitlab.base_url, group_id: 1, group_path: group, projects: ['orchestration', 'backend', 'frontend'].filter(r => r === 'orchestration' || builds === 'both' || r === builds).map((role, i) => {
            const path = w.sources[role as keyof Sources]?.remote.split('.test/')[1].slice(0, -4) ?? group + '/' + (role === 'orchestration' ? 'agentic-sdlc' : 'shop-' + role);
            w.when[role] = 'linked · starting point';
            return { role, path, web_url: shared.gitlab!.base_url + '/' + path, project_id: i + 1 };
        }) };
    const sample = { workspace_id: w.id, mode: 'live', flow: 'feature', builds, requirements: 'Save a product and list saved products.' };
    if (scene === 3 || scene === 4)
        create({ ...sample, title: 'Product search' });
    if (scene === 5) {
        catalogue(w, 'Products');
        for (const state of ['Completed', 'READY', 'PAUSED', 'BLOCKED', 'MANUAL_FIX_REQUIRED', 'REAPPROVAL_REQUIRED', 'G5', 'G4', 'G3', 'G2', 'G1', 'architecture_selection', 'service_decision', 'questions']) {
            const d = create({ ...sample, title: 'Products · ' + state.replaceAll('_', ' '), service_id: state === 'service_decision' ? services[0].id : undefined }, state === 'service_decision');
            if (state === 'READY')
                continue;
            if (state === 'PAUSED' || state === 'BLOCKED') {
                d.state = state;
                d.previous_state = 'RUNNING';
                if (state === 'BLOCKED')
                    d.blocker = 'The pipeline failed. Check the build log, then unblock.';
            }
            else if (state === 'MANUAL_FIX_REQUIRED') {
                advance(d, 'G5');
                d.gate = null;
                d.state = state;
                d.passes.used = 3;
                d.phases.verification.status = 'FAILED';
                d.findings = 'Product search failed the empty list test.';
            }
            else if (state === 'REAPPROVAL_REQUIRED') {
                advance(d, 'G3');
                d.gate = null;
                d.state = state;
                d.reapproval = { gates: [{ id: 'G1', changed: ['requirements.md'] }] };
            }
            else
                advance(d, state);
        }
    }
    log.length = 0;
    log.push('Opened the starting point with Shop already created.');
}
function report() {
    const text = document.querySelector('main')?.innerText ?? '';
    const chosen = document.querySelector('button[aria-current=true][aria-describedby^=queue-]')?.getAttribute('aria-describedby')?.slice(6);
    const d = runs.find(x => x.id === chosen) ?? (text.includes('GitLab projects') ? runs.filter(x => home(x) === current && !['CANCELED', 'COMPLETED'].includes(x.state)).at(-1) : runs.find(x => text.includes(x.id)) ?? focus);
    const w = (chosen || text.includes(d?.id ?? '!!')) && d ? home(d) : current;
    current = w;
    const it = d && w === home(d) ? d : undefined;
    const project = (r: 'frontend' | 'backend') => r + ' repository · ' + (w?.when[r] ?? 'not yet') + ' ' + (w?.repos.projects.find(p => p.role === r)?.path ?? w?.sources[r]?.remote ?? '');
    const list = (o: any) => Object.entries(o).map(([k, v]) => k.replaceAll('_', ' ') + ' ' + v).join(' · ');
    const link = (name: string, x: any) => name + ' · ' + (x ? 'linked · ' + (scene && !log.some(l => l.startsWith('Saved shared') && l.includes(name.toLowerCase())) ? 'starting point' : 'Save in Settings') : 'not yet');
    win.report([link('GitLab', shared.gitlab), link('Oracle', shared.oracle), 'Workspace · ' + (w ? 'created · ' + w.name + (scene && w === spaces[0] ? ' at start' : ' via Create workspace') : 'not yet'), project('backend'), project('frontend'), 'Database schema · ' + (w?.when.schema ?? 'not yet') + ' ' + (w?.profile?.schema_ref ?? ''), 'Open iteration · ' + (it && !['COMPLETED', 'CANCELED'].includes(it.state) ? 'created · ' + it.id + ' via Create iteration · ' + it.state : 'not yet'), it?.first_service ? 'No service to compare. Architecture advice comes after G2.' : it?.phases.service_fit ? 'The architect considers placement before requirements and checks again after G1.' : ''], ['Shared on this computer · Manage → Settings\n' + [shared.gitlab && list(shared.gitlab), shared.oracle && list(shared.oracle), 'Live ' + (live ? 'available' : 'unavailable') + ' · credentials ' + (token ? 'simulated' : 'missing'), list(prefs)].filter(Boolean).join('\n'),
        'Workspace · Manage → Workspaces\n' + (w ? [w.name, w.repos.group_path, ...w.repos.projects.map(x => x.path), ...Object.values(w.sources).map(s => s.path), w.profile?.schema_ref, w.ref, 'Live repositories · ' + ([...new Set([...(w.remote ?? []), ...Object.keys(w.sources)])].join(', ') || 'not configured'), 'Check commands · ' + (w.checks ? 'configured' : 'not configured'), 'Release profile · ' + (w.releaseProfile ? 'configured' : 'not configured'), 'These three settings are in local files outside the UI.', oracleReadiness(w.profile, w.check).status].filter(Boolean).join('\n') : 'None'),
        'Iteration · New iteration and decisions\n' + (it ? [it.id, it.title, it.mode, it.flow, it.scope?.builds ?? 'Scope pending', it.service?.decision?.action, it.architecture?.selection && JSON.stringify(it.architecture.selection), list(it.settings)].filter(Boolean).join(' · ') : 'None')], log);
}
export function install() {
    const mem = new Map();
    Object.defineProperty(window, 'localStorage', { value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k), clear: () => mem.clear() } });
    win.EventSource = class {
        constructor() { stream = this; setTimeout(() => this.onopen?.(), 0); }
        onopen?: () => void;
        close() { if (stream === this)
            stream = null; }
    };
    win.fetch = async (url: string, o: any = {}) => {
        try {
            const result = await route(url, typeof o.body === 'string' ? JSON.parse(o.body) : {}, !!o.method && o.method !== 'GET');
            return result instanceof Response ? result : Response.json(result);
        }
        catch (e: any) {
            log.unshift('Refused · ' + e.message);
            return Response.json({ error: { message: e.message } }, { status: e.message.includes('has changed') ? 409 : 400 });
        }
    };
    document.addEventListener('click', e => { const a = (e.target as Element).closest('a'); if (!a || a.href.startsWith('blob:') || a.href.startsWith('data:'))
        return; e.preventDefault(); event('Offline copy · no external page or contract opened.'); }, true);
    document.addEventListener('auxclick', e => e.preventDefault(), true);
    win.pretend = (what: string) => {
        if (what === 'all' || what === 'live')
            live = true;
        if (what === 'all' || what === 'gitlab')
            token = true;
        if (what === 'all' || what === 'oracle')
            password = true;
        if (['repos', 'checks', 'release'].includes(what)) {
            if (!current)
                return event('Choose a workspace first.');
            if (what === 'repos')
                current.remote = current.repos.projects.map(p => p.role).filter(r => r !== 'orchestration');
            if (what === 'checks')
                current.checks = true;
            if (what === 'release')
                current.releaseProfile = true;
        }
        event(({ all: 'Started live mode and stored fictional credentials', gitlab: 'Stored fictional GitLab tokens', oracle: 'Stored a fictional Oracle password', live: 'Started the live service', repos: 'Configured live repository addresses for bound projects', checks: 'Added build and test commands', release: 'Added a release profile' } as any)[what]);
        report();
    };
    seed();
    win.reportNow = report;
    report();
}
