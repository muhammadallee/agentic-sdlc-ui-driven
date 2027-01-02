/**
 * Verification of a live iteration (plan section 4.4).
 *
 * In order: rules the engine can decide by reading the code, then the commands a person configured,
 * and only if all of that holds, Spec Kit's converge to ask what is still missing. A model can make
 * the verdict worse. It cannot turn a failed check into a pass, and it gets no second opinion on code
 * that has not changed since it found work missing.
 */
import { failureKeys } from './progress.ts';
import { tableName, tablesChangedBy } from '../oracle/structure.ts';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { openCoordinator } from '../artifacts/coordinator.ts';
import { PhaseBlockedError, type PhaseContext, type PhaseRunner } from '../engine/phase-runner.ts';
import { dataOf } from '../engine/scope.ts';
import { resolveInside } from '../platform/paths.ts';
import { runSpecKitStep } from '../speckit/adapter.ts';
import { data, preamble } from './prompt.ts';
import { git, iterationBranch, repositoryPath, type CheckContainer, type RepositoryRole, type WorkspaceLiveConfig } from './repositories.ts';
import { hideAgentFiles } from './agent-files.ts';
import { checkEnvironment } from './check-environment.ts';
import { redactSecrets, SECRETS } from '../platform/redaction.ts';
import { parsePlanBlock } from './work-packages.ts';
import { resultsOf, type RepositoryReport } from '../results/results.ts';
import { clearReports, collectReports } from './test-reports.ts';
import { builtBefore, keepBuilt, type BuiltBefore } from '../preview/keep.ts';
import { conformanceFindings, type Repo } from './conformance.ts';
import { agentFor, type Agent } from './runner.ts';

export interface VerificationOptions {
  dataDir: string;
  guidelinesDir: string;
  agent: Agent;
  configFor: (workspaceId: string) => WorkspaceLiveConfig;
  oracleFor: (workspaceId: string) => { ready: boolean; reason: string };
  specKitInit: (dir: string) => Promise<void>;
  checkTimeoutMs?: number;
  /** How a container runtime is invoked. Replaced in tests. */
  containerProgram?: (runtime: CheckContainer['runtime']) => string[];
}

const ROLES: readonly RepositoryRole[] = ['backend', 'frontend'];

const Verdict = z.object({ remaining: z.array(z.object({ missing: z.string().trim().min(1), quote: z.string() })) });
type Missing = z.output<typeof Verdict>['remaining'][number];

/** Text without asterisks, backticks, line breaks or letter case, so that a faithful quote is recognised. */
const plain = (text: string) => text.replace(/[*`]/g, '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();
/** Without underscores that mark emphasis. `user_id` keeps its own, but `_id` can look like a mark, so this is only a second way to read a text. */
const unmarked = (text: string) => text.replace(/(?<![\p{L}\p{N}_])(__?)(?=[^\s_])(.*?[^\s_])\1(?![\p{L}\p{N}_])/gu, '$2');
/** Whether the quote is in the document, as whole words. A word or two would match anything. */
function isQuoted(quote: string, document: string): boolean {
  if (plain(quote).split(' ').length < 3) return false;
  const has = (text: string, wanted: string) => new RegExp(`(?<![\\p{L}\\p{N}_])${wanted.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'u').test(text);
  return has(plain(document), plain(quote)) || has(plain(unmarked(document)), plain(unmarked(quote)));
}
/** What converge last found missing, and the code it found it in. */
const Unconverged = z.object({ code: z.string(), findings: z.string(), suggestions: z.array(z.string()).default([]), keys: z.array(z.string()).default([]) });

const BUILD_FILES = /(^|\/)(pom\.xml|build\.gradle(\.kts)?|package\.json)$/;
const OTHER_DATABASES = /<artifactId>\s*(h2|postgresql|mysql-connector-j|mysql-connector-java|mariadb-java-client|sqlite-jdbc|hsqldb|derby)\s*<\/artifactId>|com\.h2database|org\.xerial:sqlite-jdbc|org\.postgresql:|mysql:mysql-connector|com\.mysql:|org\.hsqldb|org\.mariadb\.jdbc/i;

interface Target {
  role: RepositoryRole;
  gitDir: string;
  head: string;
  base: string;
  checks: string[][];
  container: CheckContainer | undefined;
  timeoutMs: number | undefined;
}

/** A build file without comments and without the lists that forbid databases: those name them to keep them out. */
function declaredIn(content: string): string {
  return content.replace(/<!--[\s\S]*?-->/g, '').replace(/<bannedDependencies>[\s\S]*?<\/bannedDependencies>/g, '');
}

/** AUTO-ADR-076. Screen changed migration DDL before relying on a newer test database.
 * This covers the documented examples, not arbitrary dynamic SQL or PL/SQL. */
function oracle19cFindings(path: string, sql: string): string[] {
  // Mask literals, quoted identifiers and comments without joining neighboring tokens.
  const statements = sql.replace(/--[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"/g,
    (token) => token.startsWith('"') ? ' quoted_identifier ' : ' ').split(';');
  const findings = new Set<string>();
  for (const statement of statements) {
    if (!/\b(?:CREATE|ALTER)\b/i.test(statement)) continue;
    if (/\b(?:TABLE|INDEX|SEQUENCE|VIEW|SYNONYM|TRIGGER|TYPE|FUNCTION|PROCEDURE|PACKAGE|USER)\s+IF\s+NOT\s+EXISTS\b/i.test(statement)) {
      findings.add('IF NOT EXISTS in DDL');
    }
    if (/\bJSON\s+RELATIONAL\s+DUALITY\s+VIEW\b/i.test(statement)) findings.add('JSON RELATIONAL DUALITY VIEW');
    if (/\b(?:CREATE\s+(?:(?:GLOBAL|PRIVATE)\s+TEMPORARY\s+)?TABLE|ALTER\s+TABLE)\b/i.test(statement)
      && /(?:[(,]|\bADD\b|\bMODIFY\b)\s*[A-Z_][\w$#]*\s+BOOLEAN\b/i.test(statement)) {
      findings.add('a native BOOLEAN column. Use NUMBER(1) with a check constraint');
    }
  }
  return [...findings].map((issue) => 'backend: ' + path + ' targets Oracle 19c. Remove ' + issue + '.');
}

/** The tables a Liquibase change log names, where it is not written in SQL. */
const CHANGE_LOG = /(change-?log|liquibase|migrations?)[^\n]*\.(xml|ya?ml|json)$/i;
const TESTS = /(^|\/)(tests?|testdata|__tests__)\//i;

/** What a person approved about the tables that were there before. Null when there are none. */
interface TableRules { existing: ReadonlySet<string>; approved: ReadonlySet<string> }

async function staticFindings(target: Target, storesNothing: boolean, tables: TableRules | null): Promise<string[]> {
  const gitDir = target.gitDir;
  const changed = (await git(['diff', '--name-only', '--no-renames', '--diff-filter=AM', '-z', `refs/heads/${target.base}...${target.head}`], { gitDir })).split('\0').filter(Boolean);
  const findings: string[] = [];
  for (const path of changed) {
    const content = await git(['cat-file', 'blob', `${target.head}:${path}`], { gitDir });
    if (storesNothing && target.role === 'backend' && /\.sql$/i.test(path)) findings.push(`backend: ${path} is a database script, but the approved requirements store no data. Remove it.`);
    if (target.role === 'backend' && /\.sql$/i.test(path)) findings.push(...oracle19cFindings(path, content));
    if (tables && target.role === 'backend' && !TESTS.test(path) && (/\.sql$/i.test(path) || CHANGE_LOG.test(path))) {
      // Only what was added: an existing script also holds what it always did.
      const added = (await git(['diff', '-U0', '--no-renames', '--no-ext-diff', '--no-color', `refs/heads/${target.base}...${target.head}`, '--', path], { gitDir })).split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)).join('\n');
      const named = /\.sql$/i.test(path) ? tablesChangedBy(added) : [...added.matchAll(/\b(?:base)?tableName["']?\s*[:=]\s*["']?([\w$#]+)/gi)].map((m) => tableName(m[1] ?? ''));
      for (const table of new Set(named)) if (tables.existing.has(table) && !tables.approved.has(table)) findings.push(`backend: ${path} changes the table ${table}, which was there before this work, and nobody approved that change. Leave the table as it is and use a table of its own.`);
    }
    for (const [what, pattern] of SECRETS) {
      if (pattern.test(content)) findings.push(`${target.role}: ${path} contains what looks like ${what}. Remove it and read the value from configuration.`);
    }
    if (BUILD_FILES.test(path) && OTHER_DATABASES.test(declaredIn(content))) findings.push(`${target.role}: ${path} declares a database other than Oracle. Oracle is the only permitted persistence, including in tests.`);
  }
  findings.push(...await conformanceFindings({ role: target.role, repo: await repoAt(gitDir, target.head), changed }));
  return findings;
}

/** The repository at one commit, for rules that need to see more than what changed. */
async function repoAt(gitDir: string, head: string): Promise<Repo> {
  const list = (await git(['ls-tree', '-r', '--name-only', '-z', head], { gitDir })).split('\0').filter(Boolean);
  const present = new Set(list);
  return {
    list,
    read: async (path) => {
      if (!present.has(path)) return null;
      const size = Number((await git(['cat-file', '-s', `${head}:${path}`], { gitDir })).trim());
      if (!(size <= MAX_READ)) return null;
      return git(['cat-file', 'blob', `${head}:${path}`], { gitDir });
    },
  };
}
const MAX_READ = 400_000;

interface Invocation {
  program: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  /** Cleans up what outlives the program when it is killed. */
  abandon?: () => Promise<void>;
}

function onThisComputer(command: string[]): Invocation {
  const [program = '', ...args] = command;
  return { program, args, env: checkEnvironment() };
}

/** Installs what the checks need, in the same image and checkout. Only this may use the network. Null when all went well. */
export async function runPrepare(container: CheckContainer, runtime: string[], cwd: string, timeoutMs: number, signal: AbortSignal): Promise<string | null> {
  for (const [index, command] of container.prepare.entries()) {
    const failure = await runCheck(command, cwd, timeoutMs, signal, { container: { ...container, network: 'bridge' }, runtime });
    signal.throwIfAborted();
    if (failure) return `\`prepare ${index + 1}\` ${failure}`;
  }
  return null;
}

/**
 * From version 25, Node has a `localStorage` of its own, which hides the one of jsdom: unit tests of a page then fail,
 * although they pass in the pipeline. The Playwright images carry such a Node. Older images are left alone, because their
 * Node may not know the option and would not start.
 */
function nodeOptions(image: string): string[] {
  const version = /(?:^|\/)playwright:v(\d+)\.(\d+)\./.exec(image);
  const recent = version !== null && (Number(version[1]) > 1 || Number(version[2]) >= 50);
  return recent ? ['--env', 'NODE_OPTIONS=--no-experimental-webstorage'] : [];
}

/**
 * The same command inside a container: only the checkout is mounted, no capabilities, and no network unless
 * the configuration allows it. The environment is the image's own, apart from what is set here.
 */
function inContainer(container: CheckContainer, runtime: string[], command: string[], checkout: string): Invocation {
  if (checkout.includes(',')) throw new PhaseBlockedError(`Checks cannot be run in a container from ${checkout}: the path contains a comma. Move the data directory of Agentic SDLC.`);
  const [entrypoint = '', ...rest] = command;
  const [program = '', ...leading] = runtime;
  const name = `agentic-check-${randomUUID()}`;
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  const env = checkEnvironment();
  return {
    program,
    env,
    args: [
      ...leading, 'run', '--rm', '--init', '--name', name,
      '--network', container.network,
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '2048',
      // Files the check writes must belong to the person running the service, so they can be cleaned up.
      ...(uid !== undefined && gid !== undefined ? ['--user', `${uid}:${gid}`] : []),
      ...(uid !== undefined && uid !== 0 && container.runtime === 'podman' ? ['--userns', 'keep-id'] : []),
      '--env', 'CI=true', '--env', 'HOME=/tmp', ...nodeOptions(container.image),
      '--mount', `type=bind,source=${checkout},target=/work`, '--workdir', '/work',
      '--entrypoint', entrypoint, container.image, ...rest,
    ],
    abandon: () => new Promise<void>((resolve) => {
      execFile(program, [...leading, 'rm', '--force', name], { env, timeout: 30_000, windowsHide: true }, () => resolve());
    }),
  };
}

// What docker and podman exit with when the runtime itself failed, as opposed to the command in the container.
const RUNTIME_FAILED = 125;

export function runCheck(command: string[], cwd: string, timeoutMs: number, signal: AbortSignal, contained?: { container: CheckContainer; runtime: string[] }): Promise<string | null> {
  if (!command[0]) return Promise.resolve('an empty command is configured');
  const { program, args, env, abandon } = contained ? inContainer(contained.container, contained.runtime, command, cwd) : onThisComputer(command);
  return new Promise((resolve, reject) => {
    execFile(program, args, { cwd, env, timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 32 * 1024 * 1024, signal, windowsHide: true }, (error, stdout, stderr) => {
      if (!error) return resolve(null);
      const tail = redactSecrets(`${stdout}\n${stderr}`).trim().slice(-4000);
      if (contained && !signal.aborted && !error.killed && (error.code === RUNTIME_FAILED || typeof error.code === 'string')) {
        const detail = tail || (error.code ?? error.message);
        return reject(new PhaseBlockedError(`The checks are set to run in a container, but ${contained.container.runtime} could not be started. Nothing was run on this computer instead. Fix the container runtime or the image, then unblock.\n\n${String(detail)}`));
      }
      const why = error.killed ? `did not finish within ${Math.round(timeoutMs / 1000)}s` : typeof error.code === 'number' ? `exited with code ${error.code}` : `could not be run (${error.code ?? error.message})`;
      const failure = tail ? `${why}\n${tail}` : why;
      if (abandon) void abandon().then(() => resolve(failure));
      else resolve(failure);
    });
  });
}

async function checkout(target: Target, into: string, indexFile: string): Promise<void> {
  mkdirSync(into, { recursive: true });
  const at = { gitDir: target.gitDir, workTree: into, indexFile };
  await git(['read-tree', target.head], at);
  await git(['checkout-index', '--all', '--force'], at);
}

export function verificationRunner(options: VerificationOptions): PhaseRunner {
  async function targets(ctx: PhaseContext): Promise<Target[]> {
    const config = options.configFor(ctx.doc.workspace_id);
    const planned = new Set(ctx.inputs.planning ? parsePlanBlock(ctx.inputs.planning).map((pkg) => pkg.repository) : []);
    const found: Target[] = [];
    for (const role of ROLES) {
      const gitDir = repositoryPath(options.dataDir, ctx.doc.workspace_id, ctx.doc.id, role);
      if (!existsSync(gitDir)) {
        if (planned.has(role)) throw new PhaseBlockedError(`The planned ${role} repository is missing. Restore it before verification.`);
        continue;
      }
      const head = (await git(['rev-parse', `refs/heads/${iterationBranch(ctx.doc.id)}`], { gitDir })).trim();
      const repository = config.repositories[role];
      // Reading code for planning also creates a local branch at the base commit.
      if (repository && !planned.has(role)) {
        const base = (await git(['rev-parse', `refs/heads/${repository.base}`], { gitDir })).trim();
        if (base === head) continue;
      }
      if (!repository || repository.checks.length === 0) throw new PhaseBlockedError(`This iteration changed the ${role}, but no checks are configured for the ${role}. Add the commands that build and test it to the workspace's live configuration, then unblock.`);
      found.push({ role, gitDir, head, base: repository.base, checks: repository.checks, container: repository.container, timeoutMs: repository.timeout_minutes === undefined ? undefined : Math.round(repository.timeout_minutes * 60_000) });
    }
    if (found.length === 0) throw new PhaseBlockedError('There is no implemented code to verify for this iteration.');
    return found;
  }

  async function converge(ctx: PhaseContext, all: Target[], scratch: string): Promise<{ missing: string; suggestions: string[]; keys: string[] }> {
    const root = resolveInside(join(options.dataDir, 'projects'), ctx.doc.workspace_id);
    const coordinator = openCoordinator(root);
    const id = `TASKS-${ctx.doc.id}`;
    const before = coordinator.read(id);
    const approved = ctx.inputs.planning;
    if (approved === undefined) throw new PhaseBlockedError('The approved planning document of this iteration is missing, so nobody can tell which work was asked for. Restore it, then unblock.');
    let missing: Missing[] = [];
    const suggestions: string[] = [];
    // Without this the reviewer sees a whole checkout and blames the iteration for files that were already there.
    const changed: string[] = [];
    for (const target of all) {
      const names = (await git(['diff', '--name-status', '--no-renames', `refs/heads/${target.base}...${target.head}`], { gitDir: target.gitDir })).trim();
      // The engine adds these two itself (AC-04); they are not what the iteration was asked to do.
      const engineAdded = /^A\t(CLAUDE|AGENTS)\.md$/i;
      for (const line of names.split('\n').filter((l) => l && !engineAdded.test(l))) changed.push(`${target.role}: ${line}`);
    }
    await runSpecKitStep({
      step: 'converge', iterationId: ctx.doc.id, baseCommit: '0'.repeat(40), coordinator, root,
      stagingRoot: join(options.dataDir, 'staging'),
      init: async (dir) => {
        await options.specKitInit(dir);
        for (const target of all) {
          const into = join(dir, 'code', target.role);
          await checkout(target, into, join(scratch, `index-converge-${target.role}`));
          hideAgentFiles(into);
        }
      },
      invoke: async ({ dir, featureDir }) => {
        const at = (file: string) => join(dir, featureDir, file);
        // Read before the agent can append anything.
        const [spec, plan, tasks] = [readFileSync(at('spec.md'), 'utf8'), readFileSync(at('plan.md'), 'utf8'), readFileSync(at('tasks.md'), 'utf8')];
        // Earlier convergence runs appended tasks, and those would justify themselves. The planning document is what a person approved.
        const required = (quote: string) => isQuoted(quote, spec) || isQuoted(quote, plan) || (isQuoted(quote, tasks) && isQuoted(quote, approved));
        const verdict = await agentFor(options.agent, ctx, 'converge')({
          cwd: dir, access: 'edit', schema: Verdict, signal: ctx.signal,
          prompt: [
            '/speckit-converge',
            preamble(options.guidelinesDir, ctx),
            `The engine has already run this skill's prerequisite script. Its output is: ${JSON.stringify({ FEATURE_DIR: join(dir, featureDir), FEATURE_SPEC: at('spec.md'), IMPL_PLAN: at('plan.md'), TASKS: at('tasks.md'), AVAILABLE_DOCS: ['tasks.md'] })}.`,
            `Changed by this iteration (name and status against the base branch):\n${data('changed_files', changed.join('\n') || 'nothing')}`,
            'Every other file under code/ was already in the repository and is not part of this change. Do not report one of them as unrequested, and do not ask for it to be removed or changed. The engine adds `CLAUDE.md` and `AGENTS.md` itself, at the root of a repository that lacks them. They are not part of the requested change: never report them.',
            'The guidelines above and the engine\'s own checks require some dependencies of every backend whether or not the specification names them: `spring-boot-starter-actuator` (health and readiness) and `micrometer-tracing` or OpenTelemetry (traces). They are required of every backend and are part of the requested change: never report them as unrequested, and do not ask for them to be removed or justified.',
            'The documents of the specification stage (`research.md`, `quickstart.md`, `data-model.md`, `contracts/`) are kept by the engine with the iteration, not in the repositories under code/. Whether they exist there is not what this check is about: never report their absence, and do not append a task that only writes one of them. Manual check steps the plan wants are part of the plan, which the engine keeps.',
            `The implemented code is under code/ (${all.map((t) => `code/${t.role}`).join(', ')}). Read it, change none of it. If work remains, append it to tasks.md as the skill describes. If nothing remains, change nothing.`,
            'The engine has already run the owner\'s build and test commands, and they passed. You have no shell and neither does the implementation agent. Running a command, or recording that one ran, is never missing work: do not append it or return it. Judge only what is in the files.',
            'Then return in `remaining` every piece of work the specification still needs from this code. Include work that an earlier convergence section already lists, unless the code now does it. Return an empty list only if nothing is missing.',
            'For each item give `missing`, what is missing and where, and `quote`, the exact words of spec.md, plan.md or tasks.md that require it: a whole sentence, copied and not paraphrased. A section that an earlier convergence run added to tasks.md is not a requirement. If no approved words require something, it is an improvement and not missing work.',
          ].join('\n\n'),
        });
        missing = verdict.remaining.filter((item) => required(item.quote));
        const unsupported = verdict.remaining.filter((item) => !missing.includes(item));
        if (unsupported.length === 0) return;
        // A real gap can be quoted badly, so the agent gets one chance to find the words before an item is set aside.
        const second = await agentFor(options.agent, ctx, 'converge quotes')({
          cwd: dir, access: 'read', schema: Verdict, signal: ctx.signal,
          prompt: [
            `A review of the code under code/ listed work as missing, but the words it quoted are not in ${at('spec.md')}, ${at('plan.md')} or the approved part of ${at('tasks.md')}.`,
            data('unsupported', JSON.stringify(unsupported, null, 2)),
            'For each item, look for the sentence in those files that requires it. Return in `remaining` only the items that have one, with `missing` unchanged and `quote` copied exactly. Leave out the others. Add nothing new. A section about convergence in tasks.md is not a requirement. Change no file.',
          ].join('\n\n'),
        });
        // Matched to the first answer, so that this call can support an item but never add one.
        for (const item of unsupported) {
          const supported = second.remaining.find((s) => plain(s.missing) === plain(item.missing) && required(s.quote));
          if (supported) missing.push({ missing: item.missing, quote: supported.quote });
          else suggestions.push(item.missing);
        }
      },
    });
    const appended = coordinator.read(id).slice(before.length).trim();
    // An agent that appended work but returned none contradicts itself, so its own words stand.
    const unexplained = missing.length + suggestions.length === 0 ? appended : '';
    return { missing: unexplained || missing.map((item) => `- ${item.missing} (required by: "${item.quote.replace(/\s+/g, ' ').trim()}")`).join('\n'), suggestions, keys: unexplained ? failureKeys('missing', unexplained) : missing.map((item) => `missing:${plain(item.quote)}`) };
  }

  /** Identifies the content of all targets. An empty commit does not change it. */
  async function codeOf(all: Target[]): Promise<string> {
    const trees: string[] = [];
    for (const t of all) trees.push(`${t.role}:${(await git(['rev-parse', `${t.head}^{tree}`], { gitDir: t.gitDir })).trim()}`);
    return trees.join(' ');
  }

  /** Identifies what was run, and where. */
  const checksOf = (all: Target[]) => createHash('sha256').update(JSON.stringify(all.map((t) => [t.role, t.checks, t.container ?? null]))).digest('hex');

  async function writeManualFixReport(ctx: PhaseContext, all: Target[], findings: string[]): Promise<void> {
    const coordinator = openCoordinator(resolveInside(join(options.dataDir, 'projects'), ctx.doc.workspace_id));
    const id = 'MANUALFIX-' + ctx.doc.id;
    const branch = iterationBranch(ctx.doc.id);
    const content = [
      '# Manual fix required: ' + ctx.doc.id,
      'All ' + String(ctx.doc.passes.max) + ' unattended implementation passes have been used and verification still fails.',
      '## What failed',
      data('findings', findings.join('\n\n')),
      '## How to fix it',
      all.map((t) => '- ' + t.role + ': clone ' + t.gitDir + ', check out ' + branch + ' (currently ' + t.head + '), commit your fix and push it back to the same branch.').join('\n'),
      'Then choose **I pushed a fix** on the page of the iteration. Verification runs again on what you pushed.',
    ].join('\n\n') + '\n';
    const existing = coordinator.list().find((entry) => entry.artifact_id === id);
    if (existing) await coordinator.replace(id, existing.content_hash, content);
    else await coordinator.register({ artifact_id: id, kind: 'manual-fix', canonical_path: 'artifacts/iterations/' + ctx.doc.id + '/quality/manual-fix-required.md', owner: 'engine', scope: { type: 'iteration', iteration_id: ctx.doc.id }, base_commit: '0'.repeat(40) }, content);
  }

  return {
    async run(ctx) {
      const all = await targets(ctx);
      // New tables are tested in a throwaway Oracle that the tests start themselves. A schema is needed only for existing data.
      if (all.some((t) => t.role === 'backend') && ['existing', 'unknown'].includes(dataOf(ctx.doc))) {
        const oracle = options.oracleFor(ctx.doc.workspace_id);
        if (!oracle.ready) throw new PhaseBlockedError(`Backend work cannot be verified without Oracle: ${oracle.reason}`);
      }

      const approvedTables = ctx.doc.tables?.approved;
      const tableRules = approvedTables && dataOf(ctx.doc) === 'existing' ? { existing: new Set(approvedTables.names), approved: new Set((ctx.doc.table_changes?.changes ?? []).map((c) => c.table)) } : null;
      const findings: string[] = [];
      const lines: string[] = [];
      for (const target of all) findings.push(...await staticFindings(target, dataOf(ctx.doc) === 'none', tableRules));

      mkdirSync(join(options.dataDir, 'work'), { recursive: true });
      const scratch = mkdtempSync(join(options.dataDir, 'work', `${ctx.doc.id}-verify-`));
      let remaining = '';
      let suggestions: string[] = [];
      /** The same failures in a form that can be compared with those of an earlier pass. */
      const failed = findings.flatMap((f) => failureKeys('rule', f));
      const reports: RepositoryReport[] = [];
      let page: { commit: string; problem: string | null } | undefined;
      let carried: BuiltBefore = new Map();
      try {
        for (const target of all) {
          const dir = join(scratch, target.role);
          await checkout(target, dir, join(scratch, `index-${target.role}`));
          const container = target.container;
          const contained = container && { container, runtime: options.containerProgram?.(container.runtime) ?? [container.runtime] };
          const timeoutMs = target.timeoutMs ?? options.checkTimeoutMs ?? 15 * 60_000;
          const unprepared = contained ? await runPrepare(contained.container, contained.runtime, dir, timeoutMs, ctx.signal) : null;
          if (unprepared) {
            lines.push(`- FAILED: ${target.role} installation. No check of it was run.`);
            findings.push(`${target.role}: ${unprepared}`);
            failed.push(...failureKeys(`${target.role}:prepare`, unprepared));
            reports.push({ repository: target.role, tests: null, problem: `The ${target.role} could not be installed, so no test of it ran.` });
            continue;
          }
          clearReports(dir, target.role);
          if (target.role === 'frontend') carried = builtBefore(dir);
          for (const [index, command] of target.checks.entries()) {
            const failure = await runCheck(command, dir, timeoutMs, ctx.signal, contained);
            ctx.signal.throwIfAborted();
            const shown = `check ${index + 1}`;
            const where = container ? ` (in ${container.image}, ${container.network === 'none' ? 'no network' : 'with network'})` : '';
            lines.push(`- ${failure ? 'FAILED' : 'passed'}: ${target.role} \`${shown}\`${where}`);
            if (failure) {
              findings.push(`${target.role}: \`${shown}\` ${failure}`);
              failed.push(...failureKeys(`${target.role}:${shown}`, failure));
            }
          }
          reports.push(collectReports(dir, target.role));
        }
        if (findings.length === 0) {
          const code = await codeOf(all);
          const memo = join(dirname(all[0]?.gitDir ?? ''), 'unconverged.json');
          const last = existsSync(memo) ? Unconverged.parse(JSON.parse(readFileSync(memo, 'utf8'))) : null;
          if (last?.code === code) {
            findings.push(`The code has not changed since the convergence check found work missing:\n${last.findings}`);
            suggestions = last.suggestions;
            failed.push(...last.keys);
          } else {
            let keys: string[];
            ({ missing: remaining, suggestions, keys } = await converge(ctx, all, scratch));
            failed.push(...keys);
            if (remaining) writeFileSync(memo, JSON.stringify({ code, findings: remaining, suggestions, keys }));
            else rmSync(memo, { force: true });
          }
        }
        // Exactly the files that were checked, so that what a person tries is what they approve.
        const frontend = all.find((t) => t.role === 'frontend');
        if (frontend && findings.length === 0 && !remaining) page = { commit: frontend.head, problem: keepBuilt(options.dataDir, ctx.doc.id, frontend.head, join(scratch, 'frontend'), carried) };
      } finally {
        rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      }
      if (remaining) findings.push(`Work remains according to the convergence check:\n${remaining}`);

      const passed = findings.length === 0;
      const about = { checks_sha: checksOf(all), code: await codeOf(all) };
      const results = ctx.doc.promises && { ...about, requirements: resultsOf(ctx.doc.promises, { ...about, reports, approved: ctx.doc.gates.G1?.status === 'APPROVED', at: new Date().toISOString() }) };
      if (!passed && ctx.doc.passes.used >= ctx.doc.passes.max) await writeManualFixReport(ctx, all, findings);
      const content = [
        `# Verification, pass ${ctx.doc.passes.used}: ${passed ? 'passed' : 'failed'}`,
        `## Commits\n\n${all.map((t) => `- ${t.role}: \`${t.head}\``).join('\n')}`,
        `## Checks\n\n${lines.join('\n')}`,
        ...(passed ? ['## Convergence\n\nNo approved work is missing.'] : [`## Findings\n\n${data('findings', findings.join('\n\n'))}`]),
        ...(suggestions.length > 0 ? [`## Suggestions outside the approved scope\n\nThe reviewing agent named these but could not quote approved words that require them. They did not fail verification. If one is really needed, request a fix.\n\n${data('suggestions', suggestions.map((s) => `- ${s}`).join('\n'))}`] : []),
      ].join('\n\n');
      return { content: `${content}\n`, ...(results ? { results } : {}), ...(page ? { page } : {}), verification: { passed, findings: findings.join('\n\n'), ...(passed ? {} : { failed: [...new Set(failed)].sort() }) } };
    },
  };
}
