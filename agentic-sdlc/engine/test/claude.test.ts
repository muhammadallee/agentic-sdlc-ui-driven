import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { runClaude, type ClaudeRequest } from '../src/claude/runner.ts';

const fake = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
let cwd: string;
let dump: string;
function run(config: object, overrides: Partial<ClaudeRequest<unknown>> = {}) {
  return runClaude({
    cwd, prompt: 'Write the requirements.', access: 'read', model: 'haiku', budgetUsd: 0.5, timeoutMs: 15_000,
    command: { file: process.execPath, args: [fake] },
    env: { ...process.env, FAKE_CLAUDE: JSON.stringify({ dump, ...config }) },
    ...overrides,
  });
}
const seen = () => JSON.parse(readFileSync(dump, 'utf8')) as { argv: string[]; prompt: string; cwd: string; env: string[] };
const flag = (name: string) => {
  const argv = seen().argv;
  return argv[argv.indexOf(name) + 1];
};

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'agentic-claude-'));
  dump = join(cwd, '..', `agentic-claude-dump-${process.pid}.json`);
});
afterEach(() => {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  rmSync(dump, { force: true });
});

describe('how Claude is invoked', () => {
  it('sends the prompt on stdin, not on the command line', async () => {
    await run({});
    expect(seen().prompt).toBe('Write the requirements.');
    expect(seen().argv.join(' ')).not.toContain('Write the requirements.');
  });
  it('read access allows reading inside the workspace and nothing else', async () => {
    await run({});
    expect(flag('--tools')).toBe('Read,Glob,Grep,Skill');
    expect(flag('--allowedTools')).toBe('Skill,Read(./**)');
  });
  it('edit access adds edits inside the workspace', async () => {
    await run({}, { access: 'edit' });
    expect(flag('--tools')).toBe('Read,Glob,Grep,Skill,Write,Edit');
    expect(flag('--allowedTools')).toBe('Skill,Read(./**),Edit(./**)');
  });
  it.each(['read', 'edit'] as const)('%s access has no shell and no permission bypass', async (access) => {
    await run({}, { access });
    expect(seen().argv.join(' ')).not.toMatch(/Bash|PowerShell|dangerously|bypassPermissions/);
    expect(flag('--permission-mode')).toBe('dontAsk');
    expect(seen().argv).toContain('--strict-mcp-config');
  });
  it('sends the schema without a $schema key, which the real CLI refuses', async () => {
    await run({ structured: { a: 'x' } }, { schema: z.object({ a: z.string() }) });
    const sent = JSON.parse(flag('--json-schema') ?? '') as Record<string, unknown>;
    expect(sent).toMatchObject({ type: 'object', required: ['a'] });
    expect(Object.keys(sent)).not.toContain('$schema');
  });
  it('caps the spend and keeps no session', async () => {
    await run({}, { budgetUsd: 0.25 });
    expect(flag('--max-budget-usd')).toBe('0.25');
    expect(seen().argv).toContain('--no-session-persistence');
  });
  it('does not inherit the variables of a Claude session it may be running inside', async () => {
    await run({}, { env: { ...process.env, CLAUDECODE: '1', CLAUDE_CODE_SESSION: 'x', FAKE_CLAUDE: JSON.stringify({ dump }) } });
    expect(seen().env.filter((k) => /^CLAUDE(CODE|_CODE_)/.test(k))).toEqual([]);
  });
});

describe('results', () => {
  const Answer = z.object({ title: z.string(), count: z.int() });
  it('returns structured output that matches the schema', async () => {
    const result = await runClaude({
      cwd, prompt: 'p', access: 'read', model: 'haiku', budgetUsd: 1, timeoutMs: 15_000, schema: Answer,
      command: { file: process.execPath, args: [fake] },
      env: { ...process.env, FAKE_CLAUDE: JSON.stringify({ structured: { title: 'ok', count: 2 }, cost: 0.02 }) },
    });
    expect(result).toEqual({ output: { title: 'ok', count: 2 }, costUsd: 0.02, version: '2.1.351', durationMs: expect.any(Number) });
  });
  it('validates independently: output that does not match is an error', async () => {
    await expect(run({ structured: { title: 'ok', count: 'many' } }, { schema: Answer })).rejects.toMatchObject({ kind: 'invalid_output' });
  });
  it('missing structured output is an error when a schema was asked for', async () => {
    await expect(run({}, { schema: Answer })).rejects.toMatchObject({ kind: 'invalid_output' });
  });
  it('a run that ends without a result event is a failure, whatever it wrote', async () => {
    await expect(run({ subtype: 'none' })).rejects.toMatchObject({ kind: 'failed' });
  });
  it('when the CLI refuses to start, its own message is in the error', async () => {
    await expect(run({ subtype: 'none', stderr: 'Error: --frobnicate is not a known option\nsecond line', exitCode: 1 })).rejects.toThrow('Error: --frobnicate is not a known option');
  });
  it('an error the service reports under a success record says what it was, so a person can act on it', async () => {
    const error = await run({ isError: true, resultText: 'API Error: 529 overloaded_error\nsecond line', cost: 0.01 }).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'failed', costUsd: 0.01 });
    expect((error as Error).message).toBe('the agent reported success but flagged an error: API Error: 529 overloaded_error');
  });
  it('redacts provider diagnostics while preserving the failure reason', async () => {
    const token = 'glpat-' + 'a'.repeat(24);
    await expect(run({ isError: true, resultText: 'Overloaded ' + token })).rejects.toThrow('Overloaded [removed]');
    await expect(run({ subtype: 'none', stderr: 'Startup failed ' + token })).rejects.toThrow('Startup failed [removed]');
  });
  it('running out of budget is reported as such', async () => {
    await expect(run({ subtype: 'error_max_budget_usd', exitCode: 1 })).rejects.toMatchObject({ kind: 'budget' });
  });
  it('a missing executable is reported as unavailable', async () => {
    await expect(run({}, { command: { file: join(cwd, 'no-such-claude'), args: [] } })).rejects.toMatchObject({ kind: 'unavailable' });
  });
});

describe('stopping', () => {
  it('rejects a success record from a process that exited unsuccessfully', async () => {
    await expect(run({ exitCode: 7, cost: 0.12 })).rejects.toMatchObject({ kind: 'failed', costUsd: 0.12 });
  });
  it('accounts for billed malformed output', async () => {
    await expect(run({ structured: 4, cost: 0.12 }, { schema: z.string() })).rejects.toMatchObject({ kind: 'invalid_output', costUsd: 0.12 });
  });
  it('kills a run that exceeds its time limit', async () => {
    const started = Date.now();
    await expect(run({ hangMs: 60_000 }, { timeoutMs: 1500 })).rejects.toMatchObject({ kind: 'timeout' });
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 30_000);
  it('kills a run when its signal is aborted', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 800);
    await expect(run({ hangMs: 60_000 }, { signal: controller.signal })).rejects.toMatchObject({ kind: 'canceled' });
  }, 30_000);
});

describe('workspaces it refuses to run in', () => {
  it.each(['settings.json', 'settings.local.json'])('one that contains .claude/%s, which could define hooks', async (name) => {
    mkdirSync(join(cwd, '.claude'));
    writeFileSync(join(cwd, '.claude', name), '{"hooks":{}}');
    await expect(run({})).rejects.toMatchObject({ kind: 'unsafe_workspace' });
    expect(() => seen()).toThrow();
  });
  it('one that contains .mcp.json', async () => {
    writeFileSync(join(cwd, '.mcp.json'), '{}');
    await expect(run({})).rejects.toMatchObject({ kind: 'unsafe_workspace' });
  });
});
