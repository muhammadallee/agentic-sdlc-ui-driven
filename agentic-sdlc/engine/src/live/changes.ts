/**
 * What an iteration changed in each repository, read from the engine's local copies. It is for a person
 * reviewing at a gate, so it only reads, and it never lets a repository decide how a diff is produced.
 */
import { existsSync } from 'node:fs';
import { git, iterationBranch, repositoryPath, type RepositoryRole, type WorkspaceLiveConfig } from './repositories.ts';

/** Enough to read a large change, small enough to put in a page. */
export const MAX_DIFF_CHARS = 200_000;

export interface RepositoryChange {
  role: RepositoryRole;
  base: string;
  head: string;
  files: { status: string; path: string }[];
  diff: string;
  truncated: boolean;
}

const ROLES: readonly RepositoryRole[] = ['backend', 'frontend'];
// Attributes and config in a repository can name a program to run for diffs. Neither flag is overridable from inside it.
const SAFE_DIFF = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-renames'];

export async function readChanges(options: { dataDir: string; workspaceId: string; iterationId: string; configFor: (workspaceId: string) => WorkspaceLiveConfig }): Promise<RepositoryChange[]> {
  const config = options.configFor(options.workspaceId);
  const found: RepositoryChange[] = [];
  for (const role of ROLES) {
    const gitDir = repositoryPath(options.dataDir, options.workspaceId, options.iterationId, role);
    const repository = config.repositories[role];
    if (!repository || !existsSync(gitDir)) continue;
    const branch = `refs/heads/${iterationBranch(options.iterationId)}`;
    const range = `refs/heads/${repository.base}...${branch}`;
    const head = (await git(['rev-parse', branch], { gitDir })).trim();
    const names = await git(['diff', '--name-status', ...SAFE_DIFF, range], { gitDir });
    const files = names.split('\n').filter(Boolean).map((line) => {
      const [status = '?', ...path] = line.split('\t');
      return { status, path: path.join('\t') };
    });
    let diff = '';
    let truncated = false;
    try {
      diff = await git(['diff', ...SAFE_DIFF, range], { gitDir });
    } catch {
      truncated = true; // Larger than the helper will buffer: show the file list only.
    }
    if (diff.length > MAX_DIFF_CHARS) {
      diff = diff.slice(0, MAX_DIFF_CHARS);
      truncated = true;
    }
    found.push({ role, base: repository.base, head, files, diff, truncated });
  }
  return found;
}
