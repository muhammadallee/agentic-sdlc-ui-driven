/**
 * Runs Claude Code headlessly (plan section 4.1, ADR-SYS-003).
 *
 * The model can read, and optionally edit, files inside `cwd`. It has no shell; anything that needs
 * to execute is run by the engine. Its final answer is validated here, independently of the CLI.
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { redactSecrets } from '../platform/redaction.ts';

export type ClaudeErrorKind = 'unavailable' | 'unsafe_workspace' | 'timeout' | 'canceled' | 'budget' | 'failed' | 'invalid_output';

export class ClaudeError extends Error {
  readonly kind: ClaudeErrorKind;
  /** What the run had cost when it failed, if the CLI reported it. */
  readonly costUsd: number;
  constructor(kind: ClaudeErrorKind, message: string, costUsd = 0) {
    super(redactSecrets(message));
    this.name = 'ClaudeError';
    this.kind = kind;
    this.costUsd = costUsd;
  }
}

export interface ClaudeRequest<T> {
  cwd: string;
  prompt: string;
  access: 'read' | 'edit';
  /** `cwd` holds code from a repository. No skills are offered, and agent configuration anywhere in it stops the run. */
  untrusted?: boolean;
  model: string;
  budgetUsd: number;
  timeoutMs: number;
  /** When given, the run must end with structured output of this shape. */
  schema?: z.ZodType<T>;
  signal?: AbortSignal;
  /** The executable and any leading arguments. Tests substitute a fake. */
  command?: { file: string; args: string[] };
  env?: NodeJS.ProcessEnv;
}

export interface ClaudeResult<T> {
  output: T | undefined;
  costUsd: number;
  durationMs: number;
  version: string | null;
}

export type RunClaude = typeof runClaude;

const Event = z.object({
  type: z.string(),
  subtype: z.string().optional(),
  is_error: z.boolean().optional(),
  total_cost_usd: z.number().optional(),
  structured_output: z.unknown().optional(),
  result: z.unknown().optional(),
  claude_code_version: z.string().optional(),
});
type Event = z.infer<typeof Event>;

// Zod labels its output with the draft it follows. The CLI's validator does not know that URL and refuses the schema.
function jsonSchemaFor(schema: z.ZodType): string {
  const json = z.toJSONSchema(schema, { io: 'input' });
  delete json.$schema;
  return JSON.stringify(json);
}

// Files in a workspace that can make Claude Code run commands or connect to servers.
const UNSAFE_FILES = ['.claude/settings.json', '.claude/settings.local.json', '.mcp.json'];

function findAgentConfiguration(dir: string, within = ''): string | null {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = entry.name.toLowerCase();
    const path = within ? `${within}/${entry.name}` : entry.name;
    if (name === '.claude' || name === '.mcp.json') return path;
    if (entry.isDirectory() && name !== '.git') {
      const found = findAgentConfiguration(join(dir, entry.name), path);
      if (found) return found;
    }
  }
  return null;
}

function killTree(pid: number, fallback: () => void): void {
  if (process.platform === 'win32') {
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { timeout: 5000, windowsHide: true }, (error) => {
      if (error) fallback();
    });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

export function runClaude<T = undefined>(request: ClaudeRequest<T>): Promise<ClaudeResult<T>> {
  const unsafe = request.untrusted
    ? findAgentConfiguration(request.cwd)
    : UNSAFE_FILES.find((file) => existsSync(join(request.cwd, file)));
  if (unsafe) return Promise.reject(new ClaudeError('unsafe_workspace', `${unsafe} exists in the workspace. It could make Claude Code run commands, so no agent was started.`));
  if (request.signal?.aborted) return Promise.reject(new ClaudeError('canceled', 'the run was canceled before it started'));

  const edit = request.access === 'edit';
  const skills = request.untrusted ? [] : ['Skill'];
  const tools = ['Read', 'Glob', 'Grep', ...skills, ...(edit ? ['Write', 'Edit'] : [])];
  // Path-scoped: a bare Read or Write rule would reach outside the workspace (see spike S1).
  const allowed = [...skills, 'Read(./**)', ...(edit ? ['Edit(./**)'] : [])];
  const args = [
    ...(request.command?.args ?? []),
    '-p', '--model', request.model,
    '--output-format', 'stream-json', '--verbose',
    '--max-budget-usd', String(request.budgetUsd),
    '--setting-sources', 'project', '--strict-mcp-config',
    '--permission-mode', 'dontAsk',
    '--tools', tools.join(','), '--allowedTools', allowed.join(','),
    '--no-session-persistence',
    ...(request.schema ? ['--json-schema', jsonSchemaFor(request.schema)] : []),
  ];
  const env = Object.fromEntries(Object.entries(request.env ?? process.env).filter(([key]) => !/^CLAUDE(CODE|_CODE_|_PID)/i.test(key)));

  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(request.command?.file ?? 'claude', args, {
      cwd: request.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true,
    });
    let version: string | null = null;
    // Kept only to explain a run that never produced a result: usually a refused flag or a login problem.
    let complaint = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      if (complaint.length < 2000) complaint += chunk;
    });
    let result: Event | null = null;
    let stopped: ClaudeError | null = null;
    const stop = (error: ClaudeError) => {
      stopped ??= error;
      if (child.pid !== undefined) killTree(child.pid, () => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      });
    };
    const timer = setTimeout(() => stop(new ClaudeError('timeout', `the agent did not finish within ${Math.round(request.timeoutMs / 1000)}s and was stopped`)), request.timeoutMs);
    const onAbort = () => stop(new ClaudeError('canceled', 'the run was canceled'));
    request.signal?.addEventListener('abort', onAbort, { once: true });
    const finish = () => {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', onAbort);
    };

    createInterface({ input: child.stdout }).on('line', (line) => {
      let event: Event;
      try {
        event = Event.parse(JSON.parse(line));
      } catch {
        return;
      }
      if (event.type === 'system' && event.claude_code_version) version = event.claude_code_version;
      if (event.type === 'result') result = event;
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(request.prompt);

    child.once('error', () => {
      finish();
      reject(new ClaudeError('unavailable', 'Claude Code could not be started. Check that `claude` is installed and on the PATH.'));
    });
    child.once('close', (code, signal) => {
      finish();
      if (stopped) return reject(stopped);
      const end = result as Event | null;
      if (!end) return reject(new ClaudeError('failed', ['the agent process ended without reporting a result', complaint.trim().split(/\r?\n/)[0]?.slice(0, 300)].filter(Boolean).join(': ')));
      if (end.subtype === 'error_max_budget_usd') return reject(new ClaudeError('budget', `the agent reached its spending limit of $${request.budgetUsd}`, end.total_cost_usd ?? 0));
      if (end.subtype !== 'success' || end.is_error) {
        // An error under a "success" record (an overloaded service, a usage limit) says what it was in its result text.
        const said = typeof end.result === 'string' ? end.result.trim().split(/\r?\n/)[0]?.slice(0, 300) : undefined;
        const what = end.subtype === 'success' ? `the agent reported success but flagged an error${said ? `: ${said}` : ''}` : `the agent reported ${end.subtype ?? 'an error'}`;
        return reject(new ClaudeError('failed', what, end.total_cost_usd ?? 0));
      }
      if (code !== 0 || signal) return reject(new ClaudeError('failed', `the agent reported success but ended with ${signal ?? 'exit code ' + code}`, end.total_cost_usd ?? 0));
      let output: T | undefined;
      if (request.schema) {
        const parsed = request.schema.safeParse(end.structured_output);
        if (!parsed.success) return reject(new ClaudeError('invalid_output', `the agent's answer did not match the required format: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`, end.total_cost_usd ?? 0));
        output = parsed.data;
      }
      resolve({ output, costUsd: end.total_cost_usd ?? 0, durationMs: Date.now() - started, version });
    });
  });
}
