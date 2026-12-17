/** What the release service needs from one workspace: its repositories, the release credential and its profile. */
import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import { EngineError } from '../engine/errors.ts';
import { createGitLabClient } from '../gitlab/client.ts';
import { createReleaseClient } from '../gitlab/release-client.ts';
import type { GitLabOptions, Repositories } from '../gitlab/service.ts';
import { resolveInside } from '../platform/paths.ts';
import type { ReleaseConnection, ReleaseProfile } from './service.ts';
import type { Role } from './scope.ts';

const jobs = z.array(z.string().min(1)).min(1);
const Profile = z.strictObject({
  jobs: z.strictObject({ frontend: jobs.optional(), backend: jobs.optional(), orchestration: jobs.optional() }),
});

export function releaseProfileReader(dataDir: string): (workspaceId: string) => ReleaseProfile | null {
  return (workspaceId) => {
    const relative = `config/releases/${workspaceId}.json`;
    const file = resolveInside(dataDir, relative);
    if (!existsSync(file)) return null;
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw new EngineError('invalid', `the release profile at ${relative} is not valid JSON`);
    }
    const parsed = Profile.safeParse(raw);
    if (!parsed.success) throw new EngineError('invalid', `the release profile at ${relative} is not valid: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    // Zod leaves absent optional keys out, so this is the same shape as the file.
    return parsed.data as ReleaseProfile;
  };
}

export function releaseConnector(
  repositories: (workspaceId: string) => Repositories,
  options: GitLabOptions | undefined,
): (workspaceId: string) => Promise<ReleaseConnection> {
  return async (workspaceId) => {
    const bound = repositories(workspaceId);
    if (!bound.base_url || !bound.complete) throw new EngineError('policy', 'This workspace has no fully bound GitLab repositories yet. Set them up in the GitLab panel first.');
    const origin = new URL(bound.base_url).origin;
    // Deliberately not the provisioning token: tagging and publishing are a separate identity.
    const token = await options?.releaseTokenFor?.(origin);
    if (!token) throw new EngineError('policy', `No release token is stored for ${origin}. Add one with: node scripts/gitlab-token.mjs ${origin} --release`);
    return {
      projects: Object.fromEntries(bound.projects.map((p) => [p.role as Role, p.project_id])),
      release: createReleaseClient({ baseUrl: bound.base_url, token }),
      gitlab: createGitLabClient({ baseUrl: bound.base_url, token }),
    };
  };
}
