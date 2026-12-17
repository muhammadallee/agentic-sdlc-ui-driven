import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { gitlabTokens } from '../src/credentials.ts';

const script = fileURLToPath(new URL('../../scripts/gitlab-token.mjs', import.meta.url));
// A service name of its own, so the test never touches a real stored token.
const service = `agentic-sdlc-test-${process.pid}`;
const env = { ...process.env, AGENTIC_SDLC_KEYRING_SERVICE: service };
const origin = 'https://gitlab.invalid';
const run = (input: string, ...args: string[]) => execFileSync(process.execPath, [script, ...args], { env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });

// Uses the real OS credential store. Linux CI without a secret service skips it.
describe.runIf(process.platform === 'win32' || process.platform === 'darwin')('GitLab token in the OS credential store', () => {
  it('is stored by the script, read by the service for that origin only, and removable', async () => {
    const tokens = gitlabTokens(service);
    try {
      expect(await tokens.tokenFor(origin)).toBeNull();
      const output = run('not-a-real-token\n', origin);
      expect(output).not.toContain('not-a-real-token');
      expect(await tokens.tokenFor(origin)).toBe('not-a-real-token');
      expect(await tokens.tokenFor('https://other.invalid')).toBeNull();
    } finally {
      run('', origin, '--delete');
    }
    expect(await tokens.tokenFor(origin)).toBeNull();
  }, 30_000);
  it.each(['gitlab.invalid', 'https://gitlab.invalid/some/path', 'https://user@gitlab.invalid'])('the script refuses %s', (bad) => {
    expect(() => run('x\n', bad)).toThrow();
  });
});
