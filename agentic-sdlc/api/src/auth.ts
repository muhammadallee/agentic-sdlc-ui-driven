/** Sessions for the loopback API. Secrets live in memory only and are compared by digest. */
import { createHash, randomBytes } from 'node:crypto';
import type { Actor } from '@agentic-sdlc/engine';

export interface Session {
  actor: Actor;
  csrfToken: string;
}

export interface Auth {
  /** A token for the launch URL. Valid for one exchange. */
  issueLaunchToken(actor: Actor): string;
  /** A token for local non-browser clients such as the CLI. Valid until the server stops. */
  issueBearerToken(actor: Actor): string;
  exchange(launchToken: string): { sessionId: string; session: Session } | null;
  session(sessionId: string): Session | null;
  bearer(token: string): Actor | null;
}

const secret = (): string => randomBytes(32).toString('base64url');
// Maps are keyed by digest, so lookup time does not depend on how much of a guess is right.
const digest = (value: string): string => createHash('sha256').update(value).digest('hex');

export function createAuth(): Auth {
  const launch = new Map<string, Actor>();
  const bearers = new Map<string, Actor>();
  const sessions = new Map<string, Session>();
  return {
    issueLaunchToken(actor) {
      const token = secret();
      launch.set(digest(token), actor);
      return token;
    },
    issueBearerToken(actor) {
      const token = secret();
      bearers.set(digest(token), actor);
      return token;
    },
    exchange(token) {
      const actor = launch.get(digest(token));
      if (!actor) return null;
      launch.delete(digest(token));
      const sessionId = secret();
      const session: Session = { actor, csrfToken: secret() };
      sessions.set(digest(sessionId), session);
      return { sessionId, session };
    },
    session: (sessionId) => sessions.get(digest(sessionId)) ?? null,
    bearer: (token) => bearers.get(digest(token)) ?? null,
  };
}
