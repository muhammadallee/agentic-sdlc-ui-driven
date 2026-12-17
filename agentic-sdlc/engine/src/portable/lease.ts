/**
 * The writer lease of a workspace (plan section 2.2, AC-47).
 *
 * It is a branch on the shared remote whose newest commit says who holds it. It is only ever
 * advanced by a fast-forward push, which git servers apply atomically: of two machines that try
 * at the same moment, one push is refused.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { PhaseBlockedError, type PhaseRunner } from '../engine/phase-runner.ts';
import { git } from '../live/repositories.ts';
import { resolveInside } from '../platform/paths.ts';

const Held = z.object({ host: z.string(), state: z.enum(['held', 'released']) });

/** A phase that only starts once this computer holds the writer lease of the workspace. */
export function withWriterLease(runner: PhaseRunner, claim: (workspaceId: string) => Promise<void>): PhaseRunner {
  return {
    async run(ctx) {
      await claim(ctx.doc.workspace_id);
      return runner.run(ctx);
    },
  };
}

export interface WriterLease {
  /** The machine holding the lease, or null. */
  holder(): Promise<string | null>;
  acquire(): Promise<void>;
  release(): Promise<void>;
}

export function writerLease(options: { dataDir: string; workspaceId: string; remote: string; host: string; env?: NodeJS.ProcessEnv }): WriterLease {
  const ref = `refs/heads/agentic-lease/${options.workspaceId}`;
  const env = options.env ?? {};

  async function scratch(): Promise<string> {
    const root = join(options.dataDir, 'leases');
    mkdirSync(root, { recursive: true });
    const gitDir = resolveInside(root, `${options.workspaceId}.git`);
    if (!existsSync(join(gitDir, 'HEAD'))) await git(['init', '--quiet', '--bare', gitDir]);
    return gitDir;
  }

  async function read(): Promise<{ commit: string; host: string; state: 'held' | 'released' } | null> {
    const gitDir = await scratch();
    try {
      const listed = (await git(['ls-remote', '--', options.remote, ref], { gitDir, env })).trim();
      if (!listed) return null;
      await git(['fetch', '--quiet', '--no-tags', '--', options.remote, `+${ref}:refs/lease/current`], { gitDir, env });
      const commit = (await git(['rev-parse', 'refs/lease/current'], { gitDir })).trim();
      const message = await git(['log', '-n', '1', '--format=%B', commit], { gitDir });
      return { commit, ...Held.parse(JSON.parse(message)) };
    } catch {
      // Underlying errors are dropped: they can contain the remote URL.
      throw new PhaseBlockedError('The engine could not verify which computer is working on this workspace, so it will not write to it. Check that the repository is reachable, then unblock.');
    }
  }

  async function write(parent: string | null, state: 'held' | 'released'): Promise<boolean> {
    const gitDir = await scratch();
    const empty = join(gitDir, 'empty-tree');
    writeFileSync(empty, '');
    const tree = (await git(['hash-object', '-t', 'tree', '-w', empty], { gitDir })).trim();
    const message = JSON.stringify({ host: options.host, state, at: new Date().toISOString() });
    const commit = (await git(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', message], { gitDir })).trim();
    return git(['push', '--quiet', '--', options.remote, `${commit}:${ref}`], { gitDir, env }).then(() => true, () => false);
  }

  const taken = (host: string) => new PhaseBlockedError(`This workspace is being worked on from ${host}. Only one computer may write to it at a time. Export a handoff there and import it here, then unblock.`);

  return {
    async holder() {
      const current = await read();
      return current?.state === 'held' ? current.host : null;
    },
    async acquire() {
      const current = await read();
      if (current?.state === 'held') {
        if (current.host === options.host) return;
        throw taken(current.host);
      }
      if (await write(current?.commit ?? null, 'held')) return;
      const winner = await read();
      if (winner?.state === 'held' && winner.host === options.host) return;
      if (winner?.state === 'held') throw taken(winner.host);
      throw new PhaseBlockedError('The engine could not take the writer lease for this workspace: the repository refused the push. Check the token can push branches, then unblock.');
    },
    async release() {
      const current = await read();
      if (current?.state !== 'held') return;
      if (current.host !== options.host) throw taken(current.host);
      if (!(await write(current.commit, 'released'))) throw new PhaseBlockedError('The writer lease could not be released: the repository refused the push.');
    },
  };
}
