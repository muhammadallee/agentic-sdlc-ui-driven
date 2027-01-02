/**
 * Does the work of the document phases of a live iteration: requirements, specification,
 * clarification, architecture and planning. Phases that touch source code are delegated.
 */
import { dataOf, rolesOf } from '../engine/scope.ts';
import { ServiceDraft, draftProblems, renderDrafts, withoutMarker } from '../catalogue/drafts.ts';
import { ServiceFit, fitProblem, type CatalogueContext } from '../catalogue/fit.ts';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { openCoordinator } from '../artifacts/coordinator.ts';
import {
  BACKEND_ORGANIZATIONS, FRONTEND_ORGANIZATIONS, OPTIONAL_PATTERNS, TOPOLOGIES,
  forExistingSystem, simulatedRecommendation, type Recommendation,
} from '../architecture/catalogue.ts';
import { ImpactSchema, PhaseBlockedError, type PhaseContext, type PhaseOutput, type PhaseRunner } from '../engine/phase-runner.ts';
import { promisesProblem, renderPromises, RequirementPromise } from '../results/promises.ts';
import type { Preferences } from '../engine/preferences.ts';
import type { PhaseName } from '../engine/types.ts';
import { ClaudeError, runClaude, type RunClaude } from '../claude/runner.ts';
import { resolveInside } from '../platform/paths.ts';
import { data, preamble } from './prompt.ts';
import { runSpecKitStep, type StepName } from '../speckit/adapter.ts';
import { applyScaffold, listTemplates, npmLockOnly, scaffoldProblems, type Installer } from './scaffold.ts';
import { PATH_RULES, PlannedPackage, planProblems, renderPlanBlock } from './work-packages.ts';

export interface AgentRequest<T> {
  cwd: string;
  prompt: string;
  access: 'read' | 'edit';
  /** The directory holds code from a repository, which must not be able to configure the agent. */
  untrusted?: boolean;
  schema?: z.ZodType<T>;
  signal: AbortSignal;
  /** What the iteration asked for. Without them the agent keeps how the service was started. */
  model?: string;
  budgetUsd?: number;
  timeoutMs?: number;
  /** Told what the run cost, whether or not it succeeded, when that is known. */
  onCost?: (usd: number) => void;
}
/** One bounded agent run. With a schema it resolves to the validated answer. */
export type Agent = <T = undefined>(request: AgentRequest<T>) => Promise<T>;

/** The same agent, with its runs recorded against the phase that is asking. */
export function agentFor(agent: Agent, ctx: PhaseContext, label: string): Agent {
  const { agents } = ctx;
  if (!agents) return (request) => agent({ ...own(ctx), ...request });
  return (request) => agents.track(label, (onCost, cap) => agent({ ...own(ctx), ...request, budgetUsd: Math.min(cap, request.budgetUsd ?? cap), onCost }));
}

/** What the iteration chose for its agents. Missing for an iteration that started before it chose. */
function own(ctx: PhaseContext): Pick<AgentRequest<unknown>, 'model' | 'budgetUsd' | 'timeoutMs'> {
  const s = ctx.doc.settings as Partial<Preferences> | undefined;
  return {
    ...(s?.agent_model ? { model: s.agent_model } : {}),
    ...(s?.agent_call_budget_usd ? { budgetUsd: s.agent_call_budget_usd } : {}),
    ...(s?.agent_call_timeout_minutes ? { timeoutMs: s.agent_call_timeout_minutes * 60_000 } : {}),
  };
}

export function claudeAgent(options: { model: string; budgetUsd: number; timeoutMs: number; run?: RunClaude }): Agent {
  const run = options.run ?? runClaude;
  return async (request) => {
    try {
      const { onCost, ...rest } = request;
      const { model, budgetUsd, timeoutMs, ...forRun } = rest;
      const result = await run({ ...forRun, model: model ?? options.model, budgetUsd: budgetUsd ?? options.budgetUsd, timeoutMs: timeoutMs ?? options.timeoutMs });
      onCost?.(result.costUsd);
      return result.output as never;
    } catch (e) {
      if (e instanceof ClaudeError && e.costUsd > 0) request.onCost?.(e.costUsd);
      if (e instanceof ClaudeError && (e.kind === 'budget' || e.kind === 'unavailable' || e.kind === 'unsafe_workspace')) throw new PhaseBlockedError(e.message);
      throw e;
    }
  };
}

export interface LiveRunnerOptions {
  dataDir: string;
  guidelinesDir: string;
  agent: Agent;
  /** Prepares a directory for Spec Kit (`specify init`). */
  specKitInit: (dir: string) => Promise<void>;
  /** The code that already exists, as text for the planning stages. Empty when there is none. */
  codeContext?: (ctx: PhaseContext) => Promise<string>;
  /** Runners for the phases that work on source code and GitLab. */
  code?: Partial<Record<'discovery' | 'implementation' | 'verification' | 'merge', PhaseRunner>>;
  /** Writes a lockfile, to try a scaffold's dependencies while the plan is made. Tests replace it. */
  install?: Installer;
}

const text = z.string().trim().min(1);

const Questions = z.strictObject({
  // The limits keep a question readable on one screen. The dialog adds one more choice for an answer in own words.
  questions: z.array(z.strictObject({ id: text, question: text.max(300), context: z.string().max(600), options: z.array(text.max(160)).max(6), recommended: text.max(160) })).max(5),
});
/** Each option once, with the recommended one among them, so that what is preselected is also what is shown. */
function offered({ options, recommended }: { options: string[]; recommended: string }): string[] {
  const unique = [...new Set(options)];
  return unique.includes(recommended) ? unique : [recommended, ...unique];
}

const side = <T extends readonly [string, ...string[]]>(ids: T) => z.strictObject({
  recommended: z.enum(ids), rationale: text, evidence: z.array(text), dependency_rules: z.array(text),
});
const Assessment = z.strictObject({
  backend: side(BACKEND_ORGANIZATIONS),
  topology: z.strictObject({ recommended: z.enum(TOPOLOGIES), rationale: text }),
  patterns: z.strictObject({ recommended: z.array(z.enum(OPTIONAL_PATTERNS)) }),
  frontend: side(FRONTEND_ORGANIZATIONS),
  missing_information: z.array(text),
});
/** Only what would change the recommendation. Each option says what it would change, so the person sees why it is asked. */
const Decisive = { decisive_questions: z.array(z.strictObject({
  question: text.max(300), context: z.string().max(400), options: z.array(z.strictObject({ answer: text.max(80), changes: text.max(80) })).min(2).max(4), assumed: text.max(80),
})).max(3) };
type DecisiveQuestion = z.output<typeof Decisive.decisive_questions>[number];
const Scope = z.strictObject({
  builds: z.enum(['both', 'backend', 'frontend']), reason: text,
  because: z.strictObject({ backend: text.nullable(), frontend: text.nullable() }),
  data: z.strictObject({ need: z.enum(['none', 'new', 'existing']), because: text }),
});
const scopeFrom = ({ because, ...rest }: z.output<typeof Scope>): NonNullable<PhaseOutput['scope']> => ({ ...rest, because: { ...(because.backend ? { backend: because.backend } : {}), ...(because.frontend ? { frontend: because.frontend } : {}) } });

/** Asks only about what is built. A change to an existing system goes into it or beside it. */
function assessmentFor(roles: readonly string[], existing: boolean, settled: boolean, mayAsk: boolean): z.ZodType<Partial<z.output<typeof Assessment>> & { missing_information: string[]; decisive_questions?: DecisiveQuestion[] }> {
  const base = mayAsk ? Assessment.extend(Decisive) : Assessment;
  const asked = existing ? base.extend({ topology: z.strictObject({ recommended: z.enum(['existing', 'microservices']), rationale: text }) }) : base;
  if (settled) return roles.includes('frontend') ? asked.omit({ topology: true }) : asked.omit({ topology: true, frontend: true });
  if (!roles.includes('frontend')) return asked.omit({ frontend: true });
  return roles.includes('backend') ? asked : asked.omit({ backend: true, topology: true, patterns: true });
}

const Design = z.strictObject({
  document: text,
  adrs: z.array(z.strictObject({ title: text, context: text, decision: text, alternatives: text, consequences: text, related_requirements: text })).min(1),
});

const DesignWithServices = Design.extend({ services: z.array(ServiceDraft).min(1).max(12) });
/** Asked only when it was approved that nothing is stored. */
/** Only for data that exists already. A person approves a change to a table that was there before by its name. */
const TableChanges = { table_changes: z.array(z.strictObject({ table: text, change: text, why: text })).max(60) };
const TABLE_CHANGES = 'Return in `table_changes` every table this work creates or changes, with its exact name, what changes in it, in one sentence, and which requirement needs that. A person approves each change to an existing table by name, so leave none out. Return an empty list when none changes.';
const needsData = { needs_data: text.max(1000).nullable() };

/** Enough to compare with. The full contract is given only for the service that is extended. */
const MAX_LISTED_ENDPOINTS = 40;
const MAX_CONTRACT_IN_PROMPT = 120_000;
function catalogueText({ services, in_progress }: CatalogueContext, own: string): string {
  return JSON.stringify({
    services: services.map((s) => ({
      id: s.id, name: s.name, workspace: s.workspace_name, in_this_workspace: s.workspace_id === own, description: s.description, capabilities: s.capabilities, security: [...s.security_schemes, s.security].filter(Boolean),
      endpoints: s.endpoints.slice(0, MAX_LISTED_ENDPOINTS).map((e) => `${e.method} ${e.path}${e.summary ? `: ${e.summary}` : ''}`), ...(s.endpoints.length > MAX_LISTED_ENDPOINTS ? { more_endpoints: s.endpoints.length - MAX_LISTED_ENDPOINTS } : {}),
    })),
    being_built_now: in_progress,
  }, null, 1);
}

const Analysis = z.strictObject({
  findings: z.array(z.strictObject({ severity: z.enum(['low', 'medium', 'high', 'critical']), summary: text })),
});

const Packages = z.strictObject({ work_packages: z.array(PlannedPackage) });

export function createLiveRunner(options: LiveRunnerOptions): PhaseRunner {
  /**
   * The agent for one phase, shown the code that already exists. The planning agents read no repository, so without this
   * they cannot tell that a file exists and block asking for it. A failure to read the code never stops the stage.
   */
  function agentWithCode(ctx: PhaseContext): Agent {
    const base = agentFor(options.agent, ctx, ctx.phase);
    const read = options.codeContext;
    if (!read) return base;
    let shown: Promise<string> | undefined;
    return async (request) => {
      shown ??= read(ctx).catch(() => '');
      const code = await shown;
      if (!code) return base(request);
      return base({
        ...request,
        prompt: `${request.prompt}\n\nThese repositories already exist and hold the files below, as of the base branch. A file named here exists in the repository: do not treat it as missing or ask for it, and do not add a second copy. A file that is listed but whose contents are not shown still exists.\n${data('existing_code', code)}`,
      });
    };
  }

  function inputs(ctx: PhaseContext, ...phases: PhaseName[]): string {
    return phases.flatMap((phase) => {
      const content = ctx.inputs[phase];
      return content === undefined ? [] : [data(phase, content)];
    }).join('\n\n');
  }

  const templatesDir = join(options.guidelinesDir, '..', 'templates');
  /** Agents have no shell, so they cannot make a new project's lockfile. The engine starts one from a template. */
  function scaffoldAdvice(): string {
    const templates = listTemplates(templatesDir);
    if (templates.length === 0) return 'An agent has no shell. It cannot run npm and cannot create package-lock.json, so a package never creates a project manifest or a lockfile.';
    return [
      'An agent has no shell. It cannot run npm and cannot create package-lock.json. A package therefore never creates package.json or package-lock.json by hand.',
      `When a repository has no project yet (no package.json in the code you were shown), the first package of that repository is a scaffold package: set "scaffold" to {"template", "name", "dependencies"} and the engine makes the project from a reviewed template and writes the lockfile. Put in "dependencies" only libraries the requirements need beyond the template, each with one exact version ("dev": true for a development tool). Every other package of that repository depends on the scaffold package. Templates: ${templates.map((t) => `${t.name} (${t.role}): ${t.description}. It pins ${t.pins.join(', ')}`).join('; ')}. A library you add must install with those exact versions, so check its peer dependencies against them. Prefer to add nothing the template already covers (lint, type check, Playwright with axe).`,
      'Do not use a scaffold package when the repository already has a package.json.',
    ].join('\n');
  }

  /** Tries what each scaffold of a plan would install, so a plan that cannot be installed is never put in front of a person. */
  async function installProblems(ctx: PhaseContext, packages: readonly PlannedPackage[]): Promise<string[]> {
    const problems: string[] = [];
    for (const pkg of packages) {
      if (!pkg.scaffold) continue;
      const work = join(options.dataDir, 'work');
      mkdirSync(work, { recursive: true });
      const dir = mkdtempSync(join(work, `${ctx.doc.id}-install-`));
      try {
        await applyScaffold({ templatesDir, scaffold: pkg.scaffold, workTree: dir, install: options.install ?? npmLockOnly, signal: ctx.signal });
      } catch (e) {
        ctx.signal.throwIfAborted();
        problems.push(`${pkg.id}: the dependencies cannot be installed with the template: ${(e instanceof Error ? e.message : String(e)).slice(0, 1800)}`);
      } finally {
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      }
    }
    return problems;
  }

  async function ask<T>(ctx: PhaseContext, schema: z.ZodType<T>, prompt: string): Promise<T> {
    const work = join(options.dataDir, 'work');
    mkdirSync(work, { recursive: true });
    const cwd = mkdtempSync(join(work, `${ctx.doc.id}-${ctx.phase}-`));
    try {
      return await agentWithCode(ctx)({ cwd, prompt, access: 'read', schema, signal: ctx.signal });
    } finally {
      rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }

  function project(ctx: PhaseContext) {
    const projects = join(options.dataDir, 'projects');
    mkdirSync(projects, { recursive: true });
    const root = resolveInside(projects, ctx.doc.workspace_id);
    mkdirSync(root, { recursive: true });
    const coordinator = openCoordinator(root);
    const step = (name: StepName, invoke: (dir: string, featureDir: string) => Promise<void>) => runSpecKitStep({
      step: name, iterationId: ctx.doc.id, baseCommit: '0'.repeat(40), coordinator, root,
      stagingRoot: join(options.dataDir, 'staging'), init: options.specKitInit,
      invoke: ({ dir, featureDir }) => invoke(dir, featureDir),
    });
    return { coordinator, step, read: (kind: 'SPEC' | 'PLAN' | 'TASKS') => coordinator.read(`${kind}-${ctx.doc.id}`) };
  }

  /** What the skill's own setup script would have told it. The agent has no shell to run it with. */
  function paths(dir: string, featureDir: string): string {
    const at = (file: string) => join(dir, featureDir, file);
    return `The engine has already run this skill's prerequisite script. Its output is: ${JSON.stringify({
      REPO_ROOT: dir, FEATURE_DIR: join(dir, featureDir), FEATURE_SPEC: at('spec.md'), IMPL_PLAN: at('plan.md'), TASKS: at('tasks.md'),
    })}. Do not try to run scripts. Create files by writing them.`;
  }

  async function skill(ctx: PhaseContext, name: StepName, extra: string): Promise<void> {
    await project(ctx).step(name, async (dir, featureDir) => {
      await agentWithCode(ctx)({
        cwd: dir, access: 'edit', signal: ctx.signal,
        prompt: `/speckit-${name}\n\n${preamble(options.guidelinesDir, ctx)}\n\n${paths(dir, featureDir)}\nSPECIFY_FEATURE_DIRECTORY=${featureDir}\n\n${extra}`,
      });
    });
  }

  const scopeQuestion = 'Also return the scope: whether the requirements need a backend, a frontend or both, with a one-sentence reason a person can check. In `because`, name for each part that is needed the requirement that causes it, as "REQ-001: ...", and null for a part that is not. In `data`, say whether something has to be kept between requests: `none`, `new` when it needs tables that do not exist yet, or `existing` when it works on data that an existing system already keeps, with the requirement that causes it, or why nothing has to be kept. Do not ask for data because services usually have some. A request for an API, a job or an integration that mentions no user interface is `backend`. A change to pages that use an API that already exists, or need none, is `frontend`. Do not add a part because products usually have one. If the intake says what is or is not wanted, that decides it.';

  /** The architect compares the work with the services that exist: first the request, and again once the requirements are written. */
  async function compare(ctx: PhaseContext, final: boolean): Promise<PhaseOutput> {
    const catalogue = ctx.catalogue ?? { services: [], in_progress: [] };
    const { defect, service, preferred_service } = ctx.doc;
    const named = catalogue.services.find((s) => s.id === preferred_service);
    const answer = await ask(ctx, ServiceFit, [
      preamble(options.guidelinesDir, ctx),
      `You are the architect. ${final ? 'The requirements below were just written, and a person reviews them together with your advice. Compare each of them' : 'Before anything is planned, compare the request'} with the services that already exist, and advise where the backend work belongs. Use \`enhance\` with the service_id when an existing service should be extended, \`new\` with a short new_name when it needs a service of its own, and \`none\` when no service has to change. A service of another workspace may be the right place: the work then continues in that workspace. Look at what the work is for, not at single words. In \`considered\`, name the services that came close and why each is or is not the place. Leave service_id and new_name null when they do not apply. A person decides, once, together with the requirements.`,
      final
        ? 'You have to give an answer now: `unsure` is not allowed. In `coverage`, list every requirement with its id: `has` when the recommended service does it already, `adds` when the work adds it there, `elsewhere` when it belongs somewhere else, each with a short note. If the requirements contradict an earlier decision, say so plainly in the rationale. If they do not, keep to it.'
        : 'Use `unsure` when the request does not settle it, for example because it is vague, or because two services could own it and it depends on whose data or rules it is about. A guess is worse than `unsure`: you look again once the requirements are written. Then return in `questions` at most three questions whose answers would settle it, with ids S1, S2, ... Ask about the business, such as which records change or who owns a rule, in words a product owner understands. Never ask which service to use. Give each at most 6 options with the recommended one word for word among them. Leave `questions` empty in every other case.',
      'In `existing_endpoints`, list the endpoints of the recommended service that already do part of this, as "GET /path", and in `new_endpoints` those the work would add. An iteration changes one service. When others have to change too, recommend the main one and name each of the others in `follow_ups`, as a separate piece of work.',
      `The kind of work: ${{ feature: 'new behaviour', defect_fix: 'a fix of a defect', brownfield: 'a change to an existing system' }[ctx.doc.flow]}.`,
      ...(named ? [`The person who asked for this named the service ${named.name} (${named.id}). Recommend it unless there is a concrete reason against it, and give that reason.`] : []),
      data('request', `${ctx.doc.title}\n\n${ctx.doc.requirements}${defect ? `\n\nHow to reproduce the defect:\n${defect.reproduction}\n\nExpected instead:\n${defect.expected}` : ''}`),
      ...(final ? [inputs(ctx, 'discovery', 'requirements'), ...answersOf(ctx), ...(service?.first ? [data('first_look', `${service.first.action}: ${service.first.rationale}`)] : [])] : []),
      data('service_catalogue', catalogueText(catalogue, ctx.doc.workspace_id)),
    ].join('\n\n'));
    const problem = fitProblem(answer, catalogue.services, final);
    if (problem) throw new Error(`the service advice cannot be used: ${problem}`);
    const chosen = catalogue.services.find((s) => s.id === answer.service_id);
    // Shown as what exists, so only what is in the contract is kept.
    const known = new Map((chosen?.endpoints ?? []).map((e) => [`${e.method} ${e.path}`.toLowerCase(), `${e.method} ${e.path}`]));
    const fit: ServiceFit = {
      ...answer,
      existing_endpoints: [...new Set(answer.existing_endpoints.flatMap((e) => known.get(e.trim().toLowerCase()) ?? []))],
      questions: answer.action === 'unsure' ? answer.questions.map((q, i) => ({ ...q, id: `S${i + 1}`, options: offered(q) })) : [],
    };
    const called = (id: string | null) => { const s = catalogue.services.find((x) => x.id === id); return s ? `${s.name} (${s.workspace_name})` : ''; };
    const section = (title: string, lines: string[]) => (lines.length > 0 ? [`## ${title}\n\n${lines.map((l) => `- ${l}`).join('\n')}`] : []);
    const content = [
      final ? '# Service check' : '# Service advice',
      fit.action === 'unsure' ? 'It cannot be told from the request alone. The architect looks again once the requirements are written.' : fit.action === 'enhance' ? `Extend the existing service ${called(fit.service_id)}.` : fit.action === 'new' ? `Build a new service: ${fit.new_name ?? ''}.` : 'No service has to change.',
      `## Why\n\n${fit.rationale}`,
      ...section('Requirement by requirement', fit.coverage.map((c) => `**${c.requirement}**: ${c.note}`)),
      ...section('Endpoints that already do part of it', fit.existing_endpoints),
      ...section('Endpoints this would add', fit.new_endpoints),
      ...section('Separate work on other services', fit.follow_ups.map((f) => `**${f.title}**${f.service_id ? ` in ${called(f.service_id)}` : ''}: ${f.reason}`)),
      ...section('What has to be known first', fit.questions.map((q) => q.question)),
      `## Compared with\n\n${fit.considered.map((c) => `- **${called(c.service_id)}**: ${c.reason}`).join('\n') || `None of the ${catalogue.services.length} services in the catalogue came close.`}`,
    ].join('\n\n');
    return { content: `${content}\n`, service_fit: fit };
  }

  /** What a person answered to the questions of the first look. */
  function answersOf(ctx: PhaseContext): string[] {
    const answered = (ctx.doc.service?.questions ?? []).filter((q) => q.answer);
    return answered.length > 0 ? [data('answers', answered.map((q) => `Question: ${q.question}\nAccepted answer: ${q.answer?.text ?? ''}`).join('\n\n'))] : [];
  }

  const phases: Partial<Record<PhaseName, (ctx: PhaseContext) => Promise<PhaseOutput>>> = {
    service_fit: (ctx) => compare(ctx, false),
    service_check: (ctx) => compare(ctx, true),

    async requirements(ctx) {
      const promises = z.array(RequirementPromise).min(1);
      /** The document as a person approves it: with how each requirement would be noticed to be broken. */
      const promised = (answer: { document: string; promises: RequirementPromise[] }) => {
        const problem = promisesProblem(answer.document, answer.promises);
        if (problem) throw new Error(`the requirements cannot be used: ${problem}`);
        return { content: `${[answer.document, ...(answer.promises.length > 0 ? [renderPromises(answer.promises)] : [])].join('\n\n')}\n`, promises: answer.promises };
      };
      const task = [
        preamble(options.guidelinesDir, ctx),
        'Turn the intake below into a requirements document in Markdown: numbered requirements (REQ-001, ...), each with measurable acceptance criteria, then the gaps and assumptions. Do not invent scope.',
        'Also return in `promises` one entry for every requirement id in the document, and no other: its `id`, the requirement in one sentence as `text`, and in `broken_when` what a person would see or get if it were broken. Say something that can be observed in the finished software, not "the requirement is not met". The engine adds these sentences to the document, so do not write them there. Use REQ ids only for the requirements of this document, and do not mention those of other work.',
        data('intake', ctx.doc.requirements),
        ...(answersOf(ctx).length > 0 ? ['A person answered these questions about it beforehand. The answers are requirements too: work them in, and do not leave them open.', ...answersOf(ctx)] : []),
        ...(ctx.doc.service && !ctx.doc.service.decision ? ['Whether this extends an existing service or becomes a new one is decided together with the requirements, once they are written. State which records and business rules the work is about and who owns them, and do not assume either.'] : []),
        ...(ctx.inputs.discovery ? ['This is an existing system. A person approved the baseline below; write requirements for the change only, and keep what the baseline shows as it is.', inputs(ctx, 'discovery')] : []),
        ...(ctx.doc.baseline?.requirements?.affected ? [`The requirements were approved once before this baseline was made. It changes them for this reason: ${ctx.doc.baseline.requirements.rationale}`] : []),
      ];
      const { defect } = ctx.doc;
      if (!defect) {
        const answer = await ask(ctx, z.strictObject({ document: text, promises, scope: Scope }), [...task, scopeQuestion].join('\n\n'));
        return { ...promised(answer), scope: scopeFrom(answer.scope) };
      }
      const answer = await ask(ctx, z.strictObject({ document: text, promises, impact: ImpactSchema, scope: Scope }), [
        ...task,
        scopeQuestion,
        data('defect', `Defect: ${defect.id}\n\nHow to reproduce it:\n${defect.reproduction}\n\nWhat should happen instead:\n${defect.expected}`),
        'This is a defect fix. Also return the impact assessment: whether fixing it changes the specified behaviour (specification) and whether it changes the approved architecture (architecture), each with a one-sentence rationale. If you are not sure, say it is affected. A person decides which stages to leave out.',
      ].join('\n\n'));
      return { ...promised(answer), impact: answer.impact, scope: scopeFrom(answer.scope) };
    },

    async specify(ctx) {
      await skill(ctx, 'specify', `Specify this feature. Leave open points as [NEEDS CLARIFICATION: ...] markers and finish.\n\n${inputs(ctx, 'requirements') || data('intake', ctx.doc.requirements)}`);
      const { coordinator, step, read } = project(ctx);
      const before = coordinator.get(`SPEC-${ctx.doc.id}`).content_hash;
      let found: z.output<typeof Questions>['questions'] = [];
      await step('clarify', async (dir, featureDir) => {
        const answer = await agentWithCode(ctx)({
          cwd: dir, access: 'read', schema: Questions, signal: ctx.signal,
          prompt: `/speckit-clarify\n\n${preamble(options.guidelinesDir, ctx)}\n\n${paths(dir, featureDir)}\n\nEXTRACTION run. Do the ambiguity scan from the skill against the spec, then stop: change no file. Return at most five questions whose answers would change what gets built, with ids Q1, Q2, ... Give each at most 6 different options, with the recommended one word for word among them. A question has at most 300 characters, its context 600 and an option 160. Return none if nothing important is open. Never ask about something the requirements already decide, and never recommend an answer that contradicts them. A person will answer the questions in another screen.\n\n${data('requirements', ctx.inputs.requirements ?? ctx.doc.requirements)}`,
        });
        found = answer.questions.map((q) => ({ ...q, options: offered(q) }));
      });
      if (coordinator.get(`SPEC-${ctx.doc.id}`).content_hash !== before) throw new Error('the specification changed while questions were being extracted');
      return { content: read('SPEC'), questions: found };
    },

    async clarify_apply(ctx) {
      const answered = (ctx.doc.questions?.items ?? []).filter((q) => q.answer);
      if (answered.length > 0) {
        const answers = answered.map((q) => `Question: ${q.question}\nAccepted answer: ${q.answer?.text ?? ''}`).join('\n\n');
        await skill(ctx, 'clarify', `APPLY run. A person answered the questions below. Record each answer in the spec as the skill describes. Record the answers in spec.md. You may change checklists/requirements.md only to tick or untick its checkboxes: do not reword, add or remove any other text there, and do not create other files. Ask nothing further, and finish.\n\n${data('answers', answers)}`);
      }
      return { content: project(ctx).read('SPEC') };
    },

    async architecture_assess(ctx) {
      const decided = ctx.doc.service?.decision?.action;
      const existing = ctx.doc.flow === 'brownfield' || decided === 'enhance';
      /** Where the change goes was decided about the service, so it is not asked again. */
      const settled = decided === 'enhance' ? 'existing' as const : ctx.doc.flow === 'brownfield' && decided === 'new' ? 'microservices' as const : undefined;
      const roles = rolesOf(ctx.doc);
      const answered = (ctx.doc.architecture_questions ?? []).filter((q) => q.answer);
      const mayAsk = !ctx.doc.architecture_questions;
      const assessment = await ask(ctx, assessmentFor(roles, existing, settled !== undefined && roles.includes('backend'), mayAsk), [
        preamble(options.guidelinesDir, ctx),
        `Recommend ${roles.length > 1 ? `a backend organisation, ${settled ? '' : 'a deployment topology, '}optional patterns and a frontend organisation` : roles[0] === 'backend' ? `a backend organisation${settled ? '' : ', a deployment topology'} and optional patterns` : 'a frontend organisation'} for this specification. Recommend the simplest option that satisfies the real requirements and tie each rationale to requirement ids. Persistence is Oracle Database and is not up for choice. A person makes the final selection.`,
        ...(existing && !settled && roles.includes('backend') ? ['This changes an existing system. For the topology, decide where the change goes: `existing` puts it in the existing service, `microservices` makes it a new microservice beside it. Recommend a new microservice only if the baseline and the requirements give a concrete reason, such as separate releases, scaling, ownership or data. Name that reason in the rationale. A person can still decide to keep it in the existing service.'] : []),
        mayAsk
          ? 'Return in `decisive_questions` at most three facts that are missing and would change what you recommend. For each option give the `answer` and what it `changes` in the recommendation, and set `assumed` to the answer your recommendation is based on. A person answers them and you assess once more. If no missing fact would change it, return an empty list: every question costs a person time. A missing fact that changes nothing belongs in `missing_information`, and in only one of the two lists.'
          : 'A person answered what you had to know. Base the recommendation on the answers. You cannot ask again: what is still missing belongs in `missing_information`.',
        ...(answered.length > 0 ? [data('answers', answered.map((q) => `${q.question}\n${q.answer?.text ?? ''}`).join('\n\n'))] : []),
        inputs(ctx, 'discovery', 'requirements', 'clarify_apply'),
      ].join('\n\n'));
      const questions = (assessment.decisive_questions ?? []).map((q, i) => {
        const shown = q.options.map((o) => ({ answer: o.answer, text: `${o.answer} (${o.changes})` }));
        const recommended = shown.find((o) => o.answer === q.assumed)?.text ?? q.assumed;
        return { id: `A${i + 1}`, question: q.question, context: q.context, options: offered({ options: shown.map((o) => o.text), recommended }), recommended };
      });
      const catalogue = existing ? forExistingSystem(simulatedRecommendation(ctx.doc.requirements), settled) : simulatedRecommendation(ctx.doc.requirements);
      const recommendation: Recommendation = {
        simulated: false,
        requirements_revision: `${ctx.doc.id}.g${ctx.generation}`,
        missing_information: assessment.missing_information,
        ...(assessment.backend ? { backend: { ...assessment.backend, options: catalogue.backend.options } } : {}),
        ...(assessment.topology ? { topology: { ...assessment.topology, options: catalogue.topology.options } } : settled && roles.includes('backend') ? { topology: catalogue.topology } : {}),
        ...(assessment.patterns ? { patterns: { ...assessment.patterns, options: catalogue.patterns.options } } : {}),
        ...(assessment.frontend ? { frontend: { ...assessment.frontend, options: catalogue.frontend.options } } : {}),
      };
      const content = [
        '# Architecture assessment',
        ...(assessment.backend ? [`## Backend: ${assessment.backend.recommended}\n\n${assessment.backend.rationale}`] : []),
        ...(assessment.topology ? [`## Deployment: ${assessment.topology.recommended}\n\n${assessment.topology.rationale}`] : []),
        ...(assessment.patterns ? [`## Optional patterns\n\n${assessment.patterns.recommended.join(', ') || 'None recommended.'}`] : []),
        ...(assessment.frontend ? [`## Frontend: ${assessment.frontend.recommended}\n\n${assessment.frontend.rationale}`] : []),
        ...(answered.length > 0 ? [`## Answered by a person\n\n${answered.map((q) => `- ${q.question} ${q.answer?.text ?? ''}`).join('\n')}`] : []),
        `## Missing information\n\n${assessment.missing_information.map((m) => `- ${m}`).join('\n') || 'None.'}`,
      ].join('\n\n');
      return { content: `${content}\n`, recommendation, ...(questions.length > 0 ? { questions } : {}) };
    },

    async architecture_design(ctx) {
      const selection = ctx.doc.architecture?.selection;
      if (!selection) throw new PhaseBlockedError('No architecture has been selected by a person, so there is nothing to design.');
      const roles = rolesOf(ctx.doc);
      const decision = ctx.doc.service?.decision;
      const extend = decision?.service?.id ?? null;
      const existing = ctx.doc.flow === 'brownfield' || extend !== null;
      // The catalogue is part of what the architect answers for. Work that changes no service has nothing to add to it.
      const describes = roles.includes('backend') && decision?.action !== 'none';
      const contract = ctx.catalogue?.contract ? JSON.stringify(ctx.catalogue.contract) : null;
      const storesNothing = roles.includes('backend') && dataOf(ctx.doc) === 'none';
      const shape = describes ? DesignWithServices : Design;
      const answer: z.output<typeof Design> & { services?: ServiceDraft[]; needs_data?: string | null; table_changes?: PhaseOutput['table_changes'] } = await ask(ctx, storesNothing ? shape.extend(needsData) : ctx.tables ? shape.extend(TableChanges) : shape, [
        preamble(options.guidelinesDir, ctx),
        ...(existing && selection.backend ? [selection.backend.topology === 'microservices'
          ? 'The change becomes a new microservice. Design it in a directory of its own, `services/<name>`, in the backend repository, with its own build and its own data, and say how the existing system calls it. Change existing code only where it has to call the new service.'
          : 'The change goes into the existing service. Keep its structure and conventions, and do not split anything off.'] : []),
        `A person selected this architecture. Design for it, even where it differs from the recommendation:\n${JSON.stringify({ backend: selection.backend, frontend: selection.frontend, rationale: selection.rationale }, null, 2)}`,
        'Return the technical design in Markdown (module tree, dependency rules, data model, API outline, testing strategy) and one ADR per significant decision.',
        ...(ctx.tables ? [TABLE_CHANGES] : []),
        ...(storesNothing ? ['A person approved that nothing is stored. If a requirement cannot be met without storing something, do not design around it: say in `needs_data` which requirement and what has to be stored, in words a person can send back as a correction. Otherwise set it to null.'] : []),
        ...(describes ? [
          `You also keep the service catalogue. Return in \`services\` every service this work creates${extend ? ' or extends' : ''}: what it is for, what it can do, how callers are authenticated and authorised, and its complete API contract as an OpenAPI 3.1 document with the security schemes and the schema of every request and response body. ${extend ? `Set service_id to "${extend}" for the service that is extended. Its description and its contract must cover what it has now together with what is added, and must not break its callers.` : 'Set service_id to null, because each of them is new.'} Set directory to where the code of the service is in the backend repository, empty when it is the whole repository, and contract_path to where the repository keeps the contract, such as openapi.json. Never put a password, a token or an invented address of a running system in it.`,
          ...(contract ? [contract.length <= MAX_CONTRACT_IN_PROMPT ? data('current_contract', contract) : 'The current contract is too long to show here. Its endpoints are in the service catalogue below, and all of them have to stay.'] : []),
        ] : []),
        ...(ctx.catalogue && ctx.catalogue.services.length > 0 ? ['These services exist already. Where this work needs what one of them does, call it through its API instead of building it again.', data('service_catalogue', catalogueText(ctx.catalogue, ctx.doc.workspace_id))] : []),
        inputs(ctx, 'clarify_apply', 'architecture_assess'),
      ].join('\n\n'));
      const problems = draftProblems(answer.services ?? [], extend, describes ? decision?.directory : undefined);
      if (problems.length > 0) throw new Error(`the service catalogue entry cannot be used: ${problems.join('; ')}`);
      const adrs = answer.adrs.map((adr, i) => [
        `### ADR-${String(i + 1).padStart(3, '0')}: ${adr.title}`,
        '#### Status\nProposed until G3 is approved.',
        `#### Context\n${adr.context}`,
        `#### Decision\n${adr.decision}`,
        `#### Alternatives\n${adr.alternatives}`,
        `#### Consequences\n${adr.consequences}`,
        `#### Related Requirements\n${adr.related_requirements}`,
      ].join('\n\n'));
      return { ...(answer.needs_data ? { correction: { target_phase: 'requirements' as const, comment: answer.needs_data } } : {}), ...(answer.table_changes ? { table_changes: answer.table_changes } : {}), content: `${withoutMarker(`${answer.document}\n\n## Decision records\n\n${adrs.join('\n\n')}`)}\n${answer.services ? `\n${renderDrafts(answer.services)}\n` : ''}` };
    },

    async planning(ctx) {
      // A defect fix may have no specification stage. The approved requirements are then what is planned from.
      const id = `SPEC-${ctx.doc.id}`;
      const { coordinator } = project(ctx);
      if (ctx.doc.defect && !coordinator.list().some((entry) => entry.artifact_id === id)) {
        await coordinator.register({ artifact_id: id, kind: 'spec', canonical_path: `artifacts/iterations/${ctx.doc.id}/spec.md`, owner: 'spec-kit', scope: { type: 'iteration', iteration_id: ctx.doc.id }, base_commit: '0'.repeat(40) }, ctx.inputs.requirements ?? ctx.doc.requirements);
      }
      const inherited = ctx.doc.inherited_architecture;
      const architecture = inherited
        ? data('architecture', `Keep the architecture approved in ${inherited.iteration_id}. Do not restructure anything.\n${JSON.stringify({ backend: inherited.backend, frontend: inherited.frontend }, null, 2)}`)
        : inputs(ctx, 'architecture_design');
      await skill(ctx, 'plan', `Write the implementation plan for the approved design.\n\n${architecture}`);
      await skill(ctx, 'checklist', 'Write a checklist that tests whether the requirements in the spec are complete, unambiguous and measurable, at most 15 items, each an unticked checkbox with an id (CHK001, ...). It is for the person who approves the plan. Write it to checklists/requirements.md in the feature directory, keeping any items already there, and write no other file. Ask nothing.');
      await skill(ctx, 'tasks', 'Write the task list for the plan.');
      let findings: z.output<typeof Analysis>['findings'] = [];
      await project(ctx).step('analyze', async (dir, featureDir) => {
        const answer = await agentWithCode(ctx)({
          cwd: dir, access: 'read', schema: Analysis, signal: ctx.signal,
          prompt: `/speckit-analyze\n\n${preamble(options.guidelinesDir, ctx)}\n\n${paths(dir, featureDir)}\n\nReturn the findings. Change no file. Use critical only for something that would make implementation build the wrong thing or miss a requirement.`,
        });
        findings = answer.findings;
      });
      const critical = findings.filter((f) => f.severity === 'critical');
      if (critical.length > 0) throw new PhaseBlockedError(`analysis found problems that must be fixed before planning can be approved: ${critical.map((f) => f.summary).join('; ')}`);

      const { read } = project(ctx);
      // Without a design of its own, the plan is where a change to an existing table is seen first.
      const undesigned = Boolean(ctx.tables) && ctx.inputs.architecture_design === undefined;
      const shape: z.ZodType<z.output<typeof Packages> & { table_changes?: PhaseOutput['table_changes'] }> = undesigned ? Packages.extend(TableChanges) : Packages;
      const question = [
        preamble(options.guidelinesDir, ctx),
        'Split the tasks below into work packages for implementation agents. Each package belongs to one repository (backend or frontend), lists the narrowest paths it needs to write, relative to that repository, and says what to build and which tests to write. Use ids WP-001, WP-002, ... and depends_on for ordering. Never include CI configuration, .git or .claude in the paths.',
        PATH_RULES,
        'The packages run as soon as a person approves this plan, and nobody is asked anything in between. Never tell a package to wait for a confirmation, a decision, a review or another gate. Where something is still open, decide it here: follow the requirements, including any file names and languages they state.',
        ...(rolesOf(ctx.doc).includes('backend') ? ['The repository keeps the API contract of each service as an OpenAPI document, at the contract_path the approved design names. The package that adds or changes endpoints also writes that file, so that it says exactly what the code does. List the file in its paths.'] : []),
        scaffoldAdvice(),
        ...(undesigned ? [TABLE_CHANGES] : []),
        ...(ctx.doc.defect ? [`This fixes defect ${ctx.doc.defect.id}. Where the repository can run tests, the first thing the first package does is add a regression test that fails because of the defect, before changing the code. If that is not feasible, its instructions must say why.`] : []),
        data('requirements', ctx.doc.requirements),
        data('plan', read('PLAN')),
        data('tasks', read('TASKS')),
      ].join('\n\n');
      const structural = (packages: z.output<typeof Packages>['work_packages']) => [
        ...planProblems(packages),
        ...packages.filter((p) => !rolesOf(ctx.doc).includes(p.repository)).map((p) => `${p.id} is for the ${p.repository}, but this iteration builds none`),
        ...scaffoldProblems(packages, templatesDir),
      ];
      let answer = await ask(ctx, shape, question);
      const refused = structural(answer.work_packages);
      // Starting the phase over would repeat the plan and the tasks, and the agent would not learn what was wrong.
      if (refused.length > 0) {
        answer = await ask(ctx, shape, [question, `Your answer was refused:\n${data('problems', refused.join('\n'))}\nReturn the whole list of work packages again. Change only what the problems make necessary.`].join('\n\n'));
        const still = structural(answer.work_packages);
        if (still.length > 0) throw new Error(still.join('; '));
      }
      // The planner cannot see a registry. Dependencies it names that do not install with the template go back to it once.
      const uninstallable = await installProblems(ctx, answer.work_packages);
      if (uninstallable.length > 0) {
        answer = await ask(ctx, shape, [question, `Your answer was refused because a scaffold's dependencies do not install with the template:\n${data('problems', uninstallable.join('\n\n'))}\nReturn the whole list of work packages again. Change only what the message makes necessary, usually a version or a library to leave out.`].join('\n\n'));
        const again = [...structural(answer.work_packages), ...await installProblems(ctx, answer.work_packages)];
        if (again.length > 0) throw new Error(again.join('; '));
      }
      // Plan and tasks come from a tool; their own fences must not be mistaken for the package block.
      const embedded = (document: string) => document.replaceAll('```json work-packages', '```json');
      const content = [
        embedded(read('PLAN')).trim(),
        embedded(read('TASKS')).trim(),
        `## Requirements checklist\n\n${coordinator.read(`CHECKLIST-${ctx.doc.id}`).trim().replace(/^#+ .*\n+/, '')}`,
        `## Analysis\n\n${findings.map((f) => `- **${f.severity}**: ${f.summary.replaceAll('\n', ' ')}`).join('\n') || 'No findings.'}`,
        `## Work packages\n\n${renderPlanBlock(answer.work_packages)}`,
      ].join('\n\n');
      return { ...(answer.table_changes ? { table_changes: answer.table_changes } : {}), content };
    },
  };

  return {
    run(ctx) {
      const phase = phases[ctx.phase];
      if (phase) return phase(ctx);
      const delegate = options.code?.[ctx.phase as 'discovery' | 'implementation' | 'verification' | 'merge'];
      if (delegate) return delegate.run(ctx);
      return Promise.reject(new PhaseBlockedError(`${ctx.phase} is not configured for live iterations on this service.`));
    },
  };
}
