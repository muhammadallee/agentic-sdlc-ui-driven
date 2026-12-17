/**
 * Verification of a live iteration (plan section 4.4).
 *
 * In order: rules the engine can decide by reading the code, then the commands a person configured,
 * and only if all of that holds, Spec Kit's converge to ask what is still missing. A model can make
 * the verdict worse. It cannot turn a failed check into a pass, and it gets no second opinion on code
 * that has not changed since it found work missing.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { openCoordinator } from '../artifacts/coordinator.ts';
import { PhaseBlockedError, type PhaseContext, type PhaseRunner } from '../engine/phase-runner.ts';
import { resolveInside } from '../platform/paths.ts';
import { runSpecKitStep } from '../speckit/adapter.ts';
import { data, preamble } from './prompt.ts';
import { git, iterationBranch, repositoryPath, type RepositoryRole, type WorkspaceLiveConfig } from './repositories.ts';
import { hideAgentFiles } from './agent-files.ts';
import { agentFor, type Agent } from './runner.ts';

export interface VerificationOptions {
  dataDir: string;
  guidelinesDir: string;
  agent: Agent;
  configFor: (workspaceId: string) => WorkspaceLiveConfig;
  oracleFor: (workspaceId: string) => { ready: boolean; reason: string };
  specKitInit: (dir: string) => Promise<void>;
  checkTimeoutMs?: number;
}

const ROLES: readonly RepositoryRole[] = ['backend', 'frontend'];

const Verdict = z.object({ remaining: z.array(z.string().trim().min(1)) });
/** What converge last found missing, and the code it found it in. */
const Unconverged = z.object({ code: z.string(), findings: z.string() });

// What a build or test run legitimately needs. Everything else in the service's environment stays out.
const PASSED_THROUGH = new Set([
  'PATH', 'PATHEXT', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'TMPDIR', 'SYSTEMROOT', 'SYSTEMDRIVE', 'COMSPEC',
  'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMDATA', 'NUMBER_OF_PROCESSORS',
  'JAVA_HOME', 'MAVEN_HOME', 'LANG', 'LC_ALL',
]);

function checkEnvironment(): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => PASSED_THROUGH.has(key.toUpperCase()))), CI: 'true' };
}

const SECRETS: readonly [string, RegExp][] = [
  ['a GitLab access token', /glpat-[\w-]{20,}/],
  ['a GitHub access token', /ghp_[A-Za-z0-9]{36}/],
  ['an Anthropic API key', /sk-ant-[\w-]{20,}/],
  ['an AWS access key', /AKIA[0-9A-Z]{16}/],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

const BUILD_FILES = /(^|\/)(pom\.xml|build\.gradle(\.kts)?|package\.json)$/;
const OTHER_DATABASES = /<artifactId>\s*(h2|postgresql|mysql-connector-j|mysql-connector-java|mariadb-java-client|sqlite-jdbc|hsqldb|derby)\s*<\/artifactId>|com\.h2database|org\.xerial:sqlite-jdbc|org\.postgresql:|mysql:mysql-connector|com\.mysql:|org\.hsqldb|org\.mariadb\.jdbc/i;

interface Target {
  role: RepositoryRole;
  gitDir: string;
  head: string;
  base: string;
  checks: string[][];
}

async function staticFindings(target: Target): Promise<string[]> {
  const gitDir = target.gitDir;
  const changed = (await git(['diff', '--name-only', '--no-renames', '--diff-filter=AM', '-z', `refs/heads/${target.base}...${target.head}`], { gitDir })).split('\0').filter(Boolean);
  const findings: string[] = [];
  for (const path of changed) {
    const content = await git(['cat-file', 'blob', `${target.head}:${path}`], { gitDir });
    for (const [what, pattern] of SECRETS) {
      if (pattern.test(content)) findings.push(`${target.role}: ${path} contains what looks like ${what}. Remove it and read the value from configuration.`);
    }
    if (BUILD_FILES.test(path) && OTHER_DATABASES.test(content)) findings.push(`${target.role}: ${path} declares a database other than Oracle. Oracle is the only permitted persistence, including in tests.`);
  }
  return findings;
}

function runCheck(command: string[], cwd: string, timeoutMs: number, signal: AbortSignal): Promise<string | null> {
  const [program, ...args] = command;
  if (!program) return Promise.resolve('an empty command is configured');
  return new Promise((resolve) => {
    execFile(program, args, { cwd, env: checkEnvironment(), timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, signal, windowsHide: true }, (error, stdout, stderr) => {
      if (!error) return resolve(null);
      const tail = `${stdout}\n${stderr}`.trim().slice(-4000);
      const why = error.killed ? `did not finish within ${Math.round(timeoutMs / 1000)}s` : typeof error.code === 'number' ? `exited with code ${error.code}` : `could not be run (${error.code ?? error.message})`;
      resolve(tail ? `${why}\n${tail}` : why);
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
    const found: Target[] = [];
    for (const role of ROLES) {
      const gitDir = repositoryPath(options.dataDir, ctx.doc.workspace_id, ctx.doc.id, role);
      if (!existsSync(gitDir)) continue;
      const repository = config.repositories[role];
      if (!repository || repository.checks.length === 0) throw new PhaseBlockedError(`This iteration changed the ${role}, but no checks are configured for the ${role}. Add the commands that build and test it to the workspace's live configuration, then unblock.`);
      const head = (await git(['rev-parse', `refs/heads/${iterationBranch(ctx.doc.id)}`], { gitDir })).trim();
      found.push({ role, gitDir, head, base: repository.base, checks: repository.checks });
    }
    if (found.length === 0) throw new PhaseBlockedError('There is no implemented code to verify for this iteration.');
    return found;
  }

  async function converge(ctx: PhaseContext, all: Target[], scratch: string): Promise<string> {
    const root = resolveInside(join(options.dataDir, 'projects'), ctx.doc.workspace_id);
    const coordinator = openCoordinator(root);
    const id = `TASKS-${ctx.doc.id}`;
    const before = coordinator.read(id);
    let missing: string[] = [];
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
        const verdict = await agentFor(options.agent, ctx, 'converge')({
          cwd: dir, access: 'edit', schema: Verdict, signal: ctx.signal,
          prompt: [
            '/speckit-converge',
            preamble(options.guidelinesDir, ctx),
            `The engine has already run this skill's prerequisite script. Its output is: ${JSON.stringify({ FEATURE_DIR: join(dir, featureDir), FEATURE_SPEC: at('spec.md'), IMPL_PLAN: at('plan.md'), TASKS: at('tasks.md'), AVAILABLE_DOCS: ['tasks.md'] })}.`,
            `The implemented code is under code/ (${all.map((t) => `code/${t.role}`).join(', ')}). Read it, change none of it. If work remains, append it to tasks.md as the skill describes. If nothing remains, change nothing.`,
            'The engine has already run the owner\'s build and test commands, and they passed. You have no shell and neither does the implementation agent. Running a command, or recording that one ran, is never missing work: do not append it or return it. Judge only what is in the files.',
            'Then return in `remaining` every piece of work the specification still needs from this code. Include work that an earlier convergence section already lists, unless the code now does it. Return an empty list only if nothing is missing.',
          ].join('\n\n'),
        });
        missing = verdict.remaining;
      },
    });
    const appended = coordinator.read(id).slice(before.length).trim();
    return [appended, ...missing.map((item) => `- ${item}`)].filter(Boolean).join('\n');
  }

  /** Identifies the content of all targets. An empty commit does not change it. */
  async function codeOf(all: Target[]): Promise<string> {
    const trees: string[] = [];
    for (const t of all) trees.push(`${t.role}:${(await git(['rev-parse', `${t.head}^{tree}`], { gitDir: t.gitDir })).trim()}`);
    return trees.join(' ');
  }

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
      'Then choose **I pushed a fix** in Mission Control. Verification runs again on what you pushed.',
    ].join('\n\n') + '\n';
    const existing = coordinator.list().find((entry) => entry.artifact_id === id);
    if (existing) await coordinator.replace(id, existing.content_hash, content);
    else await coordinator.register({ artifact_id: id, kind: 'manual-fix', canonical_path: 'artifacts/iterations/' + ctx.doc.id + '/quality/manual-fix-required.md', owner: 'engine', scope: { type: 'iteration', iteration_id: ctx.doc.id }, base_commit: '0'.repeat(40) }, content);
  }

  return {
    async run(ctx) {
      const all = await targets(ctx);
      if (all.some((t) => t.role === 'backend')) {
        const oracle = options.oracleFor(ctx.doc.workspace_id);
        if (!oracle.ready) throw new PhaseBlockedError(`Backend work cannot be verified without Oracle: ${oracle.reason}`);
      }

      const findings: string[] = [];
      const lines: string[] = [];
      for (const target of all) findings.push(...await staticFindings(target));

      mkdirSync(join(options.dataDir, 'work'), { recursive: true });
      const scratch = mkdtempSync(join(options.dataDir, 'work', `${ctx.doc.id}-verify-`));
      let remaining = '';
      try {
        for (const target of all) {
          const dir = join(scratch, target.role);
          await checkout(target, dir, join(scratch, `index-${target.role}`));
          for (const command of target.checks) {
            const failure = await runCheck(command, dir, options.checkTimeoutMs ?? 15 * 60_000, ctx.signal);
            ctx.signal.throwIfAborted();
            const shown = command.join(' ');
            lines.push(`- ${failure ? 'FAILED' : 'passed'}: ${target.role} \`${shown.replaceAll('`', "'")}\``);
            if (failure) findings.push(`${target.role}: \`${shown}\` ${failure}`);
          }
        }
        if (findings.length === 0) {
          const code = await codeOf(all);
          const memo = join(dirname(all[0]?.gitDir ?? ''), 'unconverged.json');
          const last = existsSync(memo) ? Unconverged.parse(JSON.parse(readFileSync(memo, 'utf8'))) : null;
          if (last?.code === code) {
            findings.push(`The code has not changed since the convergence check found work missing:\n${last.findings}`);
          } else {
            remaining = await converge(ctx, all, scratch);
            if (remaining) writeFileSync(memo, JSON.stringify({ code, findings: remaining }));
            else rmSync(memo, { force: true });
          }
        }
      } finally {
        rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      }
      if (remaining) findings.push(`Work remains according to the convergence check:\n${remaining}`);

      const passed = findings.length === 0;
      if (!passed && ctx.doc.passes.used >= ctx.doc.passes.max) await writeManualFixReport(ctx, all, findings);
      const content = [
        `# Verification, pass ${ctx.doc.passes.used}: ${passed ? 'passed' : 'failed'}`,
        `## Commits\n\n${all.map((t) => `- ${t.role}: \`${t.head}\``).join('\n')}`,
        `## Checks\n\n${lines.join('\n')}`,
        ...(passed ? ['## Convergence\n\nNo remaining work was found.'] : [`## Findings\n\n${data('findings', findings.join('\n\n'))}`]),
      ].join('\n\n');
      return { content: `${content}\n`, verification: { passed, findings: findings.join('\n\n') } };
    },
  };
}
