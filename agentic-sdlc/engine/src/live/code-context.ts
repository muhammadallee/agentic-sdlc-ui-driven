/**
 * What the specification and planning agents are shown of the code that already exists: every file name, and the contents of
 * small text files, from the base branch. They read no repository themselves, so without this they cannot tell that
 * `src/format-link.ts` exists and block asking for it.
 */
import { ensureRepository, git, type RepositoryRole, type WorkspaceLiveConfig } from './repositories.ts';

export interface CodeContextLimits {
  /** Most file names listed per repository. */
  files: number;
  /** Largest single file whose contents are shown. */
  fileChars: number;
  /** Most contents shown across all repositories. */
  totalChars: number;
}

export const DEFAULT_LIMITS: CodeContextLimits = { files: 300, fileChars: 6_000, totalChars: 24_000 };

export interface CodeContextOptions {
  dataDir: string;
  workspaceId: string;
  iterationId: string;
  configFor: (workspaceId: string) => WorkspaceLiveConfig | Promise<WorkspaceLiveConfig>;
  envFor?: (remote: string) => Promise<NodeJS.ProcessEnv>;
  limits?: Partial<CodeContextLimits>;
}

/** Names that can hold credentials. They are listed, never shown. */
const SENSITIVE = /(^|\/)\.env(\.|$)|\.(pem|key|p12|pfx|jks|keystore)$|(^|\/)id_(rsa|dsa|ecdsa|ed25519)|secret|credential|(^|\/)\.npmrc$|(^|\/)\.netrc$/i;
const ROLES: RepositoryRole[] = ['backend', 'frontend'];

interface Entry { path: string; size: number }

/** `git ls-tree -r -l` lines: `<mode> blob <hash> <size>\t<path>`. Submodules and symlinks are left out. */
function entries(listing: string): Entry[] {
  const found: Entry[] = [];
  for (const line of listing.split('\n')) {
    const match = /^(\d+) blob \S+\s+(\d+|-)\t(.+)$/.exec(line);
    if (!match || match[1] === '120000') continue;
    found.push({ path: match[3] ?? '', size: match[2] === '-' ? 0 : Number(match[2]) });
  }
  return found;
}

export async function readCodeContext(options: CodeContextOptions): Promise<string> {
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const config = await options.configFor(options.workspaceId);
  const sections: string[] = [];
  let remaining = limits.totalChars;
  for (const role of ROLES) {
    const repository = config.repositories[role];
    if (!repository) continue;
    try {
      const env = options.envFor ? await options.envFor(repository.remote) : {};
      const gitDir = await ensureRepository(options.dataDir, options.workspaceId, options.iterationId, role, repository, env);
      const ref = `refs/heads/${repository.base}`;
      const all = entries(await git(['ls-tree', '-r', '-l', ref], { gitDir }));
      const listed = all.slice(0, limits.files);
      const shown: string[] = [];
      const withheld: string[] = [];
      for (const entry of listed) {
        const reason = withheldReason(entry, limits, remaining);
        let content: string | null = null;
        if (!reason) {
          const raw = await git(['cat-file', 'blob', `${ref}:${entry.path}`], { gitDir });
          if (raw.includes('\0')) withheld.push(`${entry.path} (binary)`);
          else {
            content = raw;
            remaining -= raw.length;
          }
        } else withheld.push(`${entry.path} (${reason})`);
        if (content !== null) shown.push(`--- ${entry.path}\n${content.replace(/\s+$/, '')}`);
      }
      sections.push([
        `## ${role} repository, branch ${repository.base}`,
        `Files (${all.length}):\n${listed.map((e) => `- ${e.path}`).join('\n')}${all.length > listed.length ? `\n- ... and ${all.length - listed.length} more files` : ''}`,
        shown.length ? `Contents shown:\n${shown.join('\n\n')}` : 'Contents shown: none.',
        withheld.length ? `Contents not shown: ${withheld.join(', ')}.` : '',
      ].filter(Boolean).join('\n\n'));
    } catch (e) {
      sections.push(`## ${role} repository, branch ${repository.base}\n\nThe repository could not be read: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown error'}. Do not assume it is empty.`);
    }
  }
  return sections.join('\n\n');
}

function withheldReason(entry: Entry, limits: CodeContextLimits, remaining: number): string | null {
  if (SENSITIVE.test(entry.path)) return 'may hold credentials';
  if (entry.size > limits.fileChars) return 'too large';
  if (entry.size > remaining) return 'over the total limit';
  return null;
}
