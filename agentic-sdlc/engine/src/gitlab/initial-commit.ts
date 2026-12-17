/**
 * Creates the empty commit that anchors `master` in a new project, and pushes it.
 *
 * Author, date and message are fixed, so the commit id is the same every time: pushing it again
 * is a no-op, and pushing it at a `master` with any other history is rejected by git.
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function git(args: string[], env: NodeJS.ProcessEnv, input = ''): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, { env, timeout: 60_000 }, (error, stdout) => {
      // git's own message is not passed on: it can echo the remote URL and headers.
      if (error) reject(new Error(`git ${args.find((a) => ['init', 'mktree', 'commit-tree', 'push'].includes(a)) ?? 'command'} failed`));
      else resolve(stdout.trim());
    });
    child.stdin?.end(input);
  });
}

export async function pushEmptyMaster(remote: string, token: string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-init-'));
  const repo = join(dir, 'anchor.git');
  const identity = { name: 'agentic-sdlc', email: 'agentic-sdlc@invalid', date: '2000-01-01T00:00:00Z' };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: identity.name, GIT_AUTHOR_EMAIL: identity.email, GIT_AUTHOR_DATE: identity.date,
    GIT_COMMITTER_NAME: identity.name, GIT_COMMITTER_EMAIL: identity.email, GIT_COMMITTER_DATE: identity.date,
  };
  // The token travels in the environment, scoped to this origin: not in argv, the URL or any file.
  if (/^https?:\/\//.test(remote)) {
    Object.assign(env, {
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: `http.${new URL(remote).origin}/.extraHeader`,
      GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`oauth2:${token}`).toString('base64')}`,
      GIT_CONFIG_KEY_1: 'http.followRedirects',
      GIT_CONFIG_VALUE_1: 'false',
    });
  }
  try {
    await git(['init', '--bare', '-q', repo], env);
    const tree = await git(['-C', repo, 'mktree'], env);
    const commit = await git(['-C', repo, 'commit-tree', tree, '-m', 'chore: initialize repository'], env);
    await git(['-C', repo, 'push', '-q', remote, `${commit}:refs/heads/master`], env);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
