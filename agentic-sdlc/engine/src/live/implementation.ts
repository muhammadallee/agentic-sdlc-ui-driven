/**
 * Implementation of a live iteration: one agent run per approved work package (plan section 4.3).
 *
 * Each package gets a fresh checkout of the iteration branch. What it changed is compared with the
 * paths it was given, and either all of it becomes one commit on the branch or none of it does.
 */
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderContextFiles } from '../portable/context-files.ts';
import { hideAgentFiles } from './agent-files.ts';
import { PhaseBlockedError, type PhaseContext, type PhaseRunner } from '../engine/phase-runner.ts';
import { ensureRepository, git, iterationBranch, type RepositoryRole, type WorkspaceLiveConfig } from './repositories.ts';
import { data, preamble } from './prompt.ts';
import { agentFor, type Agent } from './runner.ts';
import { executionOrder, isProtectedPath, matchesAllowed, mayOverlap, parsePlanBlock, type PlannedPackage } from './work-packages.ts';

export interface ImplementationOptions {
  dataDir: string;
  guidelinesDir: string;
  agent: Agent;
  configFor: (workspaceId: string) => WorkspaceLiveConfig;
  /** How many work packages of one iteration may have an agent running at once. */
  maxWorkers?: number;
  /** The GitLab path of the workspace's orchestration project, or null if there is none yet. */
  orchestrationFor?: (workspaceId: string) => Promise<string | null>;
  /** Credentials for git operations on a remote, as environment variables. */
  envFor?: (remote: string) => Promise<NodeJS.ProcessEnv>;
}

/** Things that must not exist in an agent's directory at all, found before git looks at it. */
function assertPlainTree(root: string, packageId: string): void {
  const walk = (dir: string, prefix: string) => {
    for (const name of readdirSync(dir)) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (name.toLowerCase() === '.git') throw new Error(`${packageId} created ${rel}; its work was rejected`);
      const stat = lstatSync(join(dir, name));
      if (stat.isSymbolicLink()) throw new Error(`${packageId} created a link at ${rel}; its work was rejected`);
      if (stat.isDirectory()) walk(join(dir, name), rel);
    }
  };
  walk(root, '');
}

export function implementationRunner(options: ImplementationOptions): PhaseRunner {
  const maxWorkers = options.maxWorkers ?? 3;
  /** Agents work side by side, but branches are moved by one package at a time. */
  let branchQueue: Promise<unknown> = Promise.resolve();
  function movingBranch<T>(fn: () => Promise<T>): Promise<T> {
    const next = branchQueue.then(fn, fn);
    branchQueue = next.catch(() => undefined);
    return next;
  }

  /**
   * Puts what a package produced on top of the branch as it is now. Packages that ran beside this one
   * may have committed since it started; they can only have touched other paths, and that is checked.
   */
  async function commitPackage(gitDir: string, branch: string, scratch: string, pkg: PlannedPackage, trailer: string, start: string, tree: string, changed: string[]): Promise<void> {
    const head = (await git(['rev-parse', branch], { gitDir })).trim();
    let result = tree;
    if (head !== start) {
      const since = new Set((await git(['diff', '--name-only', '--no-renames', '-z', start, head], { gitDir })).split('\0').filter(Boolean));
      const clash = changed.filter((path) => since.has(path));
      if (clash.length > 0) throw new Error(`${pkg.id} changed ${clash.join(', ')}, which changed on the branch while it was working; its work was rejected`);
      const at = { gitDir, indexFile: join(scratch, 'commit-index') };
      await git(['read-tree', head], at);
      for (const path of changed) {
        const entry = (await git(['ls-tree', '-z', tree, '--', path], { gitDir })).split('\0')[0] ?? '';
        const match = /^(\d+) blob ([0-9a-f]+)\t/.exec(entry);
        if (match) await git(['update-index', '--add', '--cacheinfo', `${match[1] ?? ''},${match[2] ?? ''},${path}`], at);
        else await git(['update-index', '--force-remove', '--', path], at);
      }
      result = (await git(['write-tree'], at)).trim();
    }
    const commit = (await git(['commit-tree', result, '-p', head, '-m', `${pkg.id}: ${pkg.title}`, '-m', trailer], { gitDir })).trim();
    // Compare-and-swap: fails if anything outside this queue moved the branch.
    await git(['update-ref', branch, commit, head], { gitDir });
  }

  /** Runs every package once its dependencies are done and nothing running could touch the same files. */
  function schedule(packages: readonly PlannedPackage[], work: (pkg: PlannedPackage) => Promise<void>): Promise<void> {
    return new Promise((resolve, reject) => {
      const waiting = [...packages];
      const running = new Map<string, PlannedPackage>();
      const done = new Set<string>();
      let failure: unknown = null;
      const pump = () => {
        while (failure === null && running.size < maxWorkers) {
          const index = waiting.findIndex((p) => p.depends_on.every((dep) => done.has(dep)) && ![...running.values()].some((other) => mayOverlap(p, other)));
          const [next] = index < 0 ? [] : waiting.splice(index, 1);
          if (!next) break;
          running.set(next.id, next);
          work(next).then(() => void done.add(next.id), (e: unknown) => void (failure ??= e ?? new Error(`${next.id} failed`))).finally(() => {
            running.delete(next.id);
            pump();
          });
        }
        if (running.size > 0) return;
        if (failure !== null) reject(failure instanceof Error ? failure : new Error(String(failure)));
        else resolve();
      };
      pump();
    });
  }

  function planFrom(ctx: PhaseContext): PlannedPackage[] {
    try {
      return executionOrder(parsePlanBlock(ctx.inputs.planning ?? ''));
    } catch (e) {
      throw new PhaseBlockedError(`The approved planning document cannot be implemented: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function runPackage(ctx: PhaseContext, gitDir: string, pkg: PlannedPackage): Promise<void> {
    const branch = `refs/heads/${iterationBranch(ctx.doc.id)}`;
    const trailer = `Agentic-Work-Package: ${ctx.doc.id}/${pkg.id}/pass-${ctx.doc.passes.used}`;
    // A commit with this trailer means an earlier attempt at this pass already finished the package.
    if ((await git(['log', '--format=%H', '-n', '1', '--fixed-strings', `--grep=${trailer}`, branch], { gitDir })).trim()) return;

    const head = (await git(['rev-parse', branch], { gitDir })).trim();
    mkdirSync(join(options.dataDir, 'work'), { recursive: true });
    const scratch = mkdtempSync(join(options.dataDir, 'work', `${ctx.doc.id}-${pkg.id}-`));
    try {
      const workTree = join(scratch, 'files');
      mkdirSync(workTree);
      // The index lives outside the directory the agent can write to.
      const at = { gitDir, workTree, indexFile: join(scratch, 'index') };
      await git(['read-tree', head], at);
      await git(['checkout-index', '--all', '--force'], at);

      const context = (['clarify_apply', 'architecture_design'] as const).flatMap((phase) => {
        const content = ctx.inputs[phase];
        return content === undefined ? [] : [data(phase, content)];
      });
      const restoreAgentFiles = hideAgentFiles(workTree);
      await agentFor(options.agent, ctx, pkg.id)({
        cwd: workTree, untrusted: true, access: 'edit', signal: ctx.signal,
        prompt: [
          preamble(options.guidelinesDir, ctx),
          `Implement work package ${pkg.id}: ${pkg.title}`,
          pkg.instructions,
          `You may create, change or delete files only under these paths. Anything else causes all of your work to be discarded:\n${pkg.allowed_paths.map((p) => `- ${p}`).join('\n')}`,
          'A person has approved this plan and nothing is waiting for confirmation. If the instructions leave a choice open, make the choice the specification supports and build it.',
          'Write the tests for what you build. You cannot run anything; the engine runs the tests afterwards.',
          ...(ctx.findings ? [`The previous attempt failed verification. Fix what belongs to this package:\n${data('verification', ctx.findings)}`] : []),
          ...context,
        ].join('\n\n'),
      });
      ctx.signal.throwIfAborted();

      assertPlainTree(workTree, pkg.id);
      restoreAgentFiles();
      // --force: an ignore file the agent wrote must not decide which of its writes we get to see.
      await git(['add', '--all', '--force'], at);
      const changed = (await git(['diff', '--cached', '--name-only', '--no-renames', '-z', head], at)).split('\0').filter(Boolean);
      const outside = changed.filter((path) => isProtectedPath(path) || !matchesAllowed(path, pkg.allowed_paths));
      if (outside.length > 0) throw new Error(`${pkg.id} changed ${outside.join(', ')}, which is outside its allowed paths; its work was rejected`);

      const tree = (await git(['write-tree'], at)).trim();
      await movingBranch(() => commitPackage(gitDir, branch, scratch, pkg, trailer, head, tree, changed));
    } finally {
      rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }

  /**
   * A branch with no changes has nothing to verify, and verifying it would spend the passes on the same
   * outcome. Its empty commits are taken back, so that unblocking runs the packages again.
   */
  async function refuseEmptyImplementation(ctx: PhaseContext, config: WorkspaceLiveConfig, gitDirs: Map<RepositoryRole, string>): Promise<void> {
    const branch = `refs/heads/${iterationBranch(ctx.doc.id)}`;
    const empty: { gitDir: string; base: string; head: string }[] = [];
    for (const [role, gitDir] of gitDirs) {
      const base = `refs/heads/${config.repositories[role]?.base ?? 'main'}`;
      if ((await git(['diff', '--name-only', `${base}...${branch}`], { gitDir })).trim()) return;
      empty.push({ gitDir, base: (await git(['merge-base', base, branch], { gitDir })).trim(), head: (await git(['rev-parse', branch], { gitDir })).trim() });
    }
    for (const { gitDir, base, head } of empty) await git(['update-ref', branch, base, head], { gitDir });
    throw new PhaseBlockedError('Implementation finished without changing any file, so there is nothing to verify. Read the work packages in the approved plan: one of them may be telling the agent to wait for a decision. Unblock to run them again, or cancel the iteration.');
  }

  /**
   * Adds CLAUDE.md and AGENTS.md to a repository this iteration changed, as a commit of its own on the
   * iteration branch. A file that already exists, in any spelling, belongs to the team and is not touched.
   */
  async function addContextFiles(ctx: PhaseContext, config: WorkspaceLiveConfig, role: RepositoryRole, gitDir: string): Promise<string | null> {
    const orchestration = await options.orchestrationFor?.(ctx.doc.workspace_id);
    const repository = config.repositories[role];
    if (!orchestration || !repository) return null;
    const branch = `refs/heads/${iterationBranch(ctx.doc.id)}`;
    if (!(await git(['diff', '--name-only', `refs/heads/${repository.base}...${branch}`], { gitDir })).trim()) return null;
    let rendered;
    try {
      const product = orchestration.split('/').at(-2) ?? orchestration;
      rendered = renderContextFiles(role === 'backend'
        ? { role, product, orchestration, dbSourcePath: repository.db_path ?? 'src/main/resources/db' }
        : { role, product, orchestration });
    } catch (e) {
      return `CLAUDE.md and AGENTS.md were not added: ${e instanceof Error ? e.message : String(e)}.`;
    }
    const head = (await git(['rev-parse', branch], { gitDir })).trim();
    const present = new Set((await git(['ls-tree', '--name-only', '-z', head], { gitDir })).split('\0').map((name) => name.toLowerCase()));
    const missing = (['CLAUDE.md', 'AGENTS.md'] as const).filter((name) => !present.has(name.toLowerCase()));
    if (missing.length === 0) return null;

    const scratch = mkdtempSync(join(options.dataDir, 'work', `${ctx.doc.id}-context-`));
    try {
      const at = { gitDir, indexFile: join(scratch, 'index') };
      await git(['read-tree', head], at);
      for (const name of missing) {
        const file = join(scratch, name);
        writeFileSync(file, rendered[name]);
        const blob = (await git(['hash-object', '-w', '--no-filters', '--', file], { gitDir })).trim();
        await git(['update-index', '--add', '--cacheinfo', `100644,${blob},${name}`], at);
      }
      const tree = (await git(['write-tree'], at)).trim();
      const commit = (await git(['commit-tree', tree, '-p', head, '-m', `Add ${missing.join(' and ')}`], { gitDir })).trim();
      await git(['update-ref', branch, commit, head], { gitDir });
    } finally {
      rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
    return `Added ${missing.map((name) => `\`${name}\``).join(' and ')}.`;
  }

  return {
    async run(ctx) {
      const packages = planFrom(ctx);
      const config = options.configFor(ctx.doc.workspace_id);
      const gitDirs = new Map<RepositoryRole, string>();
      for (const role of new Set(packages.map((p) => p.repository))) {
        const repository = config.repositories[role];
        if (!repository) throw new PhaseBlockedError(`The plan changes the ${role}, but no ${role} repository is configured for this workspace. Add it to the workspace's live configuration and unblock the iteration.`);
        gitDirs.set(role, await ensureRepository(options.dataDir, ctx.doc.workspace_id, ctx.doc.id, role, repository, await options.envFor?.(repository.remote)));
      }
      await schedule(packages, async (pkg) => {
        const gitDir = gitDirs.get(pkg.repository);
        if (gitDir) await runPackage(ctx, gitDir, pkg);
      });
      if (!ctx.findings) await refuseEmptyImplementation(ctx, config, gitDirs);

      const notes = new Map<RepositoryRole, string>();
      for (const [role, gitDir] of gitDirs) {
        const note = await addContextFiles(ctx, config, role, gitDir);
        if (note) notes.set(role, note);
      }

      const sections = [`# Implementation, pass ${ctx.doc.passes.used}`];
      for (const [role, gitDir] of gitDirs) {
        const base = config.repositories[role]?.base ?? 'main';
        const branch = iterationBranch(ctx.doc.id);
        const head = (await git(['rev-parse', `refs/heads/${branch}`], { gitDir })).trim();
        const files = (await git(['diff', '--name-status', '--no-renames', `refs/heads/${base}...refs/heads/${branch}`], { gitDir })).trim();
        const note = notes.get(role);
        sections.push(`## ${role}\n\nBranch \`${branch}\` at \`${head}\`.\n\n${files ? `\`\`\`text\n${files}\n\`\`\`` : 'No files changed.'}${note ? `\n\n${note}` : ''}`);
      }
      return { content: `${sections.join('\n\n')}\n` };
    },
  };
}
