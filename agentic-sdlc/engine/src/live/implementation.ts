/**
 * Implementation of a live iteration: one agent run per approved work package (plan section 4.3).
 *
 * Each package gets a fresh checkout of the iteration branch. What it changed is compared with the
 * paths it was given, and either all of it becomes one commit on the branch or none of it does.
 */
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { renderContextFiles } from '../portable/context-files.ts';
import { hideAgentFiles } from './agent-files.ts';
import { PhaseBlockedError, type PhaseContext, type PhaseRunner } from '../engine/phase-runner.ts';
import { ensureRepository, git, iterationBranch, type CheckContainer, type RepositoryConfig, type RepositoryRole, type WorkspaceLiveConfig } from './repositories.ts';
import { runCheck, runPrepare } from './verification.ts';
import { data, preamble } from './prompt.ts';
import { agentFor, type Agent } from './runner.ts';
import { applyDependencies, describeTrailer, LOCKFILE, REQUEST_FILE, takeRequests, trailerFor, TRAILER, type DependencyRequest } from './dependency-requests.ts';
import { PIPELINE_FILE, renderPipeline } from './pipeline.ts';
import { applyScaffold, npmLockOnly, type Installer } from './scaffold.ts';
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
  /** The reviewed templates a scaffold package starts from. Defaults to `templates` beside the guidelines. */
  templatesDir?: string;
  /** Writes a lockfile for a new project. Tests replace it; it never receives credentials. */
  install?: Installer;
  /** How a container runtime is invoked. Replaced in tests. */
  containerProgram?: (runtime: CheckContainer['runtime']) => string[];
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

  /** Runs a repository's quick checks on a copy of `tree`. Returns what the first failure said, or null when all passed. */
  async function quickCheckFailure(ctx: PhaseContext, gitDir: string, tree: string, repository: RepositoryConfig, scratch: string): Promise<string | null> {
    const dir = join(scratch, `quick-${randomUUID()}`);
    mkdirSync(dir);
    try {
      const at = { gitDir, workTree: dir, indexFile: join(scratch, `quick-index-${randomUUID()}`) };
      await git(['read-tree', tree], at);
      await git(['checkout-index', '--all', '--force'], at);
      const container = repository.container;
      const contained = container && { container, runtime: options.containerProgram?.(container.runtime) ?? [container.runtime] };
      const timeoutMs = (repository.timeout_minutes ?? 15) * 60_000;
      const unprepared = contained ? await runPrepare(contained.container, contained.runtime, dir, timeoutMs, ctx.signal) : null;
      if (unprepared) return unprepared;
      for (const command of repository.quick_checks ?? []) {
        const failure = await runCheck(command, dir, timeoutMs, ctx.signal, contained);
        ctx.signal.throwIfAborted();
        if (failure) return failure;
      }
      return null;
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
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
    // A project is started once. A later pass builds on it: starting it again would refuse a repository that already has it,
    // and the package's agent is the one that has to fix what verification found in the files the template wrote.
    const started = pkg.scaffold !== undefined && (await git(['log', '--format=%H', '-n', '1', '--fixed-strings', `--grep=Agentic-Work-Package: ${ctx.doc.id}/${pkg.id}/pass-`, branch], { gitDir })).trim() !== '';
    if (started && !ctx.findings) return;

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
      let scaffolded: string[] | null = null;
      const repository = options.configFor(ctx.doc.workspace_id).repositories[pkg.repository];
      const prompt = [
        preamble(options.guidelinesDir, ctx),
        `Implement work package ${pkg.id}: ${pkg.title}`,
        pkg.instructions,
        `You may create, change or delete files only under these paths. Anything else causes all of your work to be discarded:\n${pkg.allowed_paths.map((p) => `- ${p}`).join('\n')}`,
        'A person has approved this plan and nothing is waiting for confirmation. If the instructions leave a choice open, make the choice the specification supports and build it.',
        'Write the tests for what you build. You cannot run anything; the engine runs the tests afterwards.',
        `Begin the name of a test with the id of the requirement it checks, such as "REQ-003 a saved bookmark survives a reload", so that its result can be shown beside that requirement. A Java test carries it in its method name, as REQ_003_savedBookmarkSurvives.${pkg.repository === 'frontend' ? ' Every test runner has to write a JUnit report into the folder `reports/tests`, each to a file of its own, beside what it prints. If the configuration of a runner is among your paths and does not do that yet, add it: for Playwright the reporter `junit` with `outputFile`, for Vitest the reporter `junit` with `outputFile`. Keep the folder out of version control.' : ''}`,
        `You cannot run npm, so never edit package-lock.json, and never add or change a dependency in package.json yourself, because the lockfile would no longer match. You may still edit package.json's scripts and other fields when the paths above include it. If this package needs a library the repository does not have yet, write ${REQUEST_FILE} in the repository root as {"dependencies":[{"name":"...","version":"1.2.3","dev":false,"reason":"why"}]} with one exact version for each (a range is refused), at most 5. The engine adds them to package.json, writes the lockfile and deletes the file. A person sees what was added when the work is reviewed. Ask only for what the requirements need.`,
        ...(ctx.findings ? [`The previous attempt failed verification. Fix what belongs to this package:\n${data('verification', ctx.findings)}`] : []),
        ...context,
      ].join('\n\n');
      /** One agent run in the package's checkout. Files that agents load by name are hidden for as long as it runs. */
      const lockfile = join(workTree, LOCKFILE);
      const lockText = () => (existsSync(lockfile) ? readFileSync(lockfile, 'utf8') : null);
      const manifest = join(workTree, 'package.json');
      const manifestText = () => (existsSync(manifest) ? readFileSync(manifest, 'utf8') : null);
      const mayEditManifest = matchesAllowed('package.json', pkg.allowed_paths);
      const asked: DependencyRequest[] = [];
      const work = async (text: string): Promise<void> => {
        const lockBefore = lockText();
        const manifestBefore = manifestText();
        const restoreAgentFiles = hideAgentFiles(workTree);
        await agentFor(options.agent, ctx, pkg.id)({ cwd: workTree, untrusted: true, access: 'edit', signal: ctx.signal, prompt: text });
        ctx.signal.throwIfAborted();
        assertPlainTree(workTree, pkg.id);
        restoreAgentFiles();
        const wanted = takeRequests(workTree);
        // A lockfile an agent wrote could point anywhere. Only the installer writes one.
        if (lockText() !== lockBefore) throw new Error(`${pkg.id} changed ${LOCKFILE}. ${LOCKFILE} is written by the engine from a dependency request; its work was rejected`);
        // The engine writes package.json for a request, so the paths do not have to include it. The agent's own edit still has to.
        if (!mayEditManifest && manifestText() !== manifestBefore) throw new Error(`${pkg.id} changed package.json, which is outside its allowed paths; its work was rejected`);
        if (wanted.length === 0) return;
        await applyDependencies({ workTree, requests: wanted, install: options.install ?? npmLockOnly, signal: ctx.signal });
        asked.push(...wanted);
      };
      // --force: an ignore file the agent wrote must not decide which of its writes we get to see.
      const stage = async (): Promise<string> => {
        await git(['add', '--all', '--force'], at);
        return (await git(['write-tree'], at)).trim();
      };

      if (pkg.scaffold && !started) {
        // The engine makes a new project itself: only a program can write its lockfile.
        scaffolded = await applyScaffold({ templatesDir: options.templatesDir ?? join(options.guidelinesDir, '..', 'templates'), scaffold: pkg.scaffold, workTree, install: options.install ?? npmLockOnly, signal: ctx.signal });
      } else {
        await work(prompt);
        // The cheap checks of the repository run on a copy of what the agent wrote, so what they leave behind is never committed.
        // Whatever is left after the last attempt is committed anyway: verification then reports it with everything else.
        for (let attempt = 0; repository?.quick_checks?.length && attempt < (repository.repair_attempts ?? 2); attempt++) {
          const failure = await quickCheckFailure(ctx, gitDir, await stage(), repository, scratch);
          if (!failure) break;
          await work([
            prompt,
            `You already wrote files for this package, and they are in your directory now. The engine ran the repository's quick checks on them and one failed. Fix it by changing only the paths above. You cannot run anything; the engine runs the checks again afterwards.\n${data('check_failure', failure)}`,
          ].join('\n\n'));
        }
      }
      await stage();
      const changed = (await git(['diff', '--cached', '--name-only', '--no-renames', '-z', head], at)).split('\0').filter(Boolean);
      if (scaffolded) {
        // The engine's own files may include protected ones, such as .gitignore. Anything else is not the template's.
        const extra = changed.filter((path) => !scaffolded.includes(path));
        if (extra.length > 0) throw new Error(`${pkg.id} changed ${extra.join(', ')}, which is not part of the template; its work was rejected`);
      } else {
        // The lockfile of a dependency the engine added is the engine's own write.
        const outside = changed.filter((path) => isProtectedPath(path) || !(matchesAllowed(path, pkg.allowed_paths) || (asked.length > 0 && (path === LOCKFILE || path === 'package.json'))));
        if (outside.length > 0) throw new Error(`${pkg.id} changed ${outside.join(', ')}, which is outside its allowed paths; its work was rejected`);
      }

      const tree = (await git(['write-tree'], at)).trim();
      const message = [trailer, ...asked.map((request) => trailerFor(pkg.id, request))].join('\n');
      await movingBranch(() => commitPackage(gitDir, branch, scratch, pkg, message, head, tree, changed));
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

    await commitFiles(ctx, gitDir, head, missing.map((name) => ({ name, content: rendered[name] })));
    return `Added ${missing.map((name) => `\`${name}\``).join(' and ')}.`;
  }

  /** Puts files of the engine's own at the top of the iteration branch, as one commit on `head`. */
  async function commitFiles(ctx: PhaseContext, gitDir: string, head: string, files: { name: string; content: string }[]): Promise<void> {
    const branch = `refs/heads/${iterationBranch(ctx.doc.id)}`;
    const scratch = mkdtempSync(join(options.dataDir, 'work', `${ctx.doc.id}-context-`));
    try {
      const at = { gitDir, indexFile: join(scratch, 'index') };
      await git(['read-tree', head], at);
      for (const { name, content } of files) {
        const file = join(scratch, name);
        writeFileSync(file, content);
        const blob = (await git(['hash-object', '-w', '--no-filters', '--', file], { gitDir })).trim();
        await git(['update-index', '--add', '--cacheinfo', `100644,${blob},${name}`], at);
      }
      const tree = (await git(['write-tree'], at)).trim();
      const commit = (await git(['commit-tree', tree, '-p', head, '-m', `Add ${files.map((f) => f.name).join(' and ')}`], { gitDir })).trim();
      await git(['update-ref', branch, commit, head], { gitDir });
    } finally {
      rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }

  /** A repository without a pipeline can never have a passing one, and a merge waits for that. A pipeline that exists is not touched. */
  async function addPipeline(ctx: PhaseContext, config: WorkspaceLiveConfig, role: RepositoryRole, gitDir: string): Promise<string | null> {
    const branch = `refs/heads/${iterationBranch(ctx.doc.id)}`;
    if (!(await git(['diff', '--name-only', `refs/heads/${config.repositories[role]?.base ?? 'main'}...${branch}`], { gitDir })).trim()) return null;
    const head = (await git(['rev-parse', branch], { gitDir })).trim();
    const present = new Set((await git(['ls-tree', '--name-only', '-z', head], { gitDir })).split('\0'));
    if (present.has(PIPELINE_FILE)) return null;
    const content = await renderPipeline(options.templatesDir ?? join(options.guidelinesDir, '..', 'templates'), (path) => present.has(path) ? git(['show', `${head}:${path}`], { gitDir }) : Promise.resolve(null));
    if (content === null) return `The repository has no \`${PIPELINE_FILE}\`, and it is not clear how it is built and tested, so none was added. A merge needs a pipeline that passes.`;
    await commitFiles(ctx, gitDir, head, [{ name: PIPELINE_FILE, content }]);
    return `Added \`${PIPELINE_FILE}\` from a template, filled in for this repository. Read it before you approve.`;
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
        const added = [await addContextFiles(ctx, config, role, gitDir), await addPipeline(ctx, config, role, gitDir)].filter((note) => note !== null);
        if (added.length > 0) notes.set(role, added.join('\n\n'));
      }

      const sections = [`# Implementation, pass ${ctx.doc.passes.used}`];
      // What agents asked the engine to add stays in the commits, so it is listed again after a later pass.
      const addedByAgents: string[] = [];
      for (const [role, gitDir] of gitDirs) {
        const base = config.repositories[role]?.base ?? 'main';
        const log = await git(['log', '--format=%B', `refs/heads/${base}..refs/heads/${iterationBranch(ctx.doc.id)}`], { gitDir });
        for (const line of log.split('\n').filter((l) => l.startsWith(TRAILER))) {
          const described = describeTrailer(line, role);
          if (described) addedByAgents.push(described);
        }
      }
      for (const [role, gitDir] of gitDirs) {
        const base = config.repositories[role]?.base ?? 'main';
        const branch = iterationBranch(ctx.doc.id);
        const head = (await git(['rev-parse', `refs/heads/${branch}`], { gitDir })).trim();
        const files = (await git(['diff', '--name-status', '--no-renames', `refs/heads/${base}...refs/heads/${branch}`], { gitDir })).trim();
        const note = notes.get(role);
        sections.push(`## ${role}\n\nBranch \`${branch}\` at \`${head}\`.\n\n${files ? `\`\`\`text\n${files}\n\`\`\`` : 'No files changed.'}${note ? `\n\n${note}` : ''}`);
      }
      if (addedByAgents.length > 0) sections.push(`## Dependencies added by agents\n\nThe engine added these at an agent's request, with exact versions, and wrote the lockfile without running any package's scripts. Check that you want each one.\n\n${addedByAgents.join('\n')}`);
      return { content: `${sections.join('\n\n')}\n` };
    },
  };
}
