/** GitLab tokens live in the OS credential store, one per GitLab origin. They are never in files or env vars. */
import { Entry } from '@napi-rs/keyring';
import type { GitLabOptions } from '@agentic-sdlc/engine';

function read(service: string, account: string): Promise<string | null> {
  try {
    return Promise.resolve(new Entry(service, account).getPassword() || null);
  } catch {
    return Promise.resolve(null);
  }
}

export function gitlabTokens(service = 'agentic-sdlc'): GitLabOptions {
  return {
    tokenFor: (origin) => read(service, `gitlab:${origin}`),
    releaseTokenFor: (origin) => read(service, `gitlab-release:${origin}`),
  };
}
