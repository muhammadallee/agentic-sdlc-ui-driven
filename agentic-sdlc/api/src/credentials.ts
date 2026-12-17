/** GitLab tokens live in the OS credential store, one per GitLab origin. They are never in files or env vars. */
import { Entry } from '@napi-rs/keyring';
import type { GitLabOptions } from '@agentic-sdlc/engine';

export function gitlabTokens(service = 'agentic-sdlc'): GitLabOptions {
  return {
    tokenFor(origin) {
      try {
        return Promise.resolve(new Entry(service, `gitlab:${origin}`).getPassword() || null);
      } catch {
        return Promise.resolve(null);
      }
    },
  };
}
