#!/usr/bin/env node
/**
 * `dc`: a thin client for a running Agentic SDLC service. It has no rules of its own; every
 * command goes through the same API as the UI.
 *
 * Exit codes: 0 ok, 10 awaiting a human decision, 20 blocked, 1 failure, 2 invalid input.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const USAGE = `usage: dc <command> [options]

  status [iteration]                         show all iterations, or one
  new-workspace <name>
  new-iteration --workspace <id> --title <t> (--requirements <text> | --requirements-file <path>) [--flow feature|defect_fix|brownfield]
                [--defect-id <id> --reproduction <text> --expected <text>]   (defect_fix)
                [--budget <usd>] [--passes <n>] [--attempts <n>] [--require-read yes|no]
                [--model <name>] [--call-budget <usd>] [--call-timeout <min>] [--pipeline-wait <min>]   (instead of the defaults)
  settings [--budget <usd>] [--passes <n>] [--attempts <n>] [--require-read yes|no]
           [--model <name>] [--call-budget <usd>] [--call-timeout <min>] [--pipeline-wait <min>]   show the defaults, or change them (owner)
  start|pause|resume|cancel|reapprove <iteration>
  record <iteration>                         what it cost, how long it worked and how long it waited
  setup <iteration>                          what the build of a live iteration still needs
  tables <iteration>                         the existing tables that were read for it
  tables <iteration> read --shared yes|no|unknown
                                             read them again: structure only, never rows
  tables <iteration> approve [--redesign]    approve what was read last
  start-build <iteration>                    begin it, once nothing is missing
  unblock <iteration> [--note <answer for the agents>]
  answer <iteration> <question> --text <answer>
  defer <iteration> <question> --reason <text>
  select <iteration> --file <selection.json>
  read <iteration>                           print the documents of the open gate (a service may ask for this before approving)
  gate <iteration> <G1..G5> approve [--comment <text>]
       at G1 also: [--extend <service> | --new-service <name> | --no-service] [--reason <text>]   (instead of the architect's advice)
  gate <iteration> <G1..G5> fix --comment <text> --target <phase>
       with --target requirements also: [--builds backend|frontend|both --data none|new|existing]   what the work needs
  gate <iteration> <G1..G5> skip --rationale <text> --risk <text> --control <text>

options: --help  --json  --revision <n>  --data-dir <path>`;

const EXIT = { ok: 0, failure: 1, invalid: 2, awaiting: 10, blocked: 20 } as const;

class Exit extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}
const usage = (message = USAGE) => new Exit(EXIT.invalid, message);

function parse() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        json: { type: 'boolean', default: false }, help: { type: 'boolean', default: false },
        revision: { type: 'string' },
        'data-dir': { type: 'string', default: fileURLToPath(new URL('../../runtime/mission-control', import.meta.url)) },
        workspace: { type: 'string' }, title: { type: 'string' }, flow: { type: 'string', default: 'feature' },
        'defect-id': { type: 'string' }, reproduction: { type: 'string' }, expected: { type: 'string' },
        requirements: { type: 'string' }, 'requirements-file': { type: 'string' },
        text: { type: 'string' }, note: { type: 'string' }, reason: { type: 'string' }, file: { type: 'string' },
        comment: { type: 'string' }, extend: { type: 'string' }, 'new-service': { type: 'string' }, 'no-service': { type: 'boolean' }, target: { type: 'string' }, builds: { type: 'string' }, data: { type: 'string' }, shared: { type: 'string' }, redesign: { type: 'boolean' }, tables: { type: 'string' },
        rationale: { type: 'string' }, risk: { type: 'string' }, control: { type: 'string' },
        budget: { type: 'string' }, passes: { type: 'string' }, attempts: { type: 'string' }, 'require-read': { type: 'string' }, model: { type: 'string' }, 'call-budget': { type: 'string' }, 'call-timeout': { type: 'string' }, 'pipeline-wait': { type: 'string' },
      },
    });
  } catch (e) {
    throw usage(`${(e as Error).message}\n\n${USAGE}`);
  }
}

interface Iteration {
  id: string;
  title: string;
  state: string;
  revision: number;
  blocker: string | null;
  gate: { id: string } | null;
  waiting_for: string | null;
}

function exitFor(state: string): number {
  if (state === 'BLOCKED') return EXIT.blocked;
  if (['WAITING_GATE', 'WAITING_CLARIFICATION', 'REAPPROVAL_REQUIRED', 'MANUAL_FIX_REQUIRED'].includes(state)) return EXIT.awaiting;
  return EXIT.ok;
}
function describe(it: Iteration): string {
  const detail = it.blocker ?? (it.gate ? `gate ${it.gate.id}` : (it.waiting_for?.replaceAll('_', ' ') ?? ''));
  return [it.id, it.state, it.title, detail].filter(Boolean).join('  ');
}

async function main(): Promise<number> {
  const { values, positionals } = parse();
  const [command, ...args] = positionals;
  if (values.help) {
    console.log(USAGE);
    return EXIT.ok;
  }

  let server: { port: number; token: string };
  function connect(): void {
    try {
      server = JSON.parse(readFileSync(join(resolve(values['data-dir']), 'server.json'), 'utf8')) as typeof server;
    } catch {
      throw new Exit(EXIT.blocked, 'Agentic SDLC is not running. Start it with scripts/mission-control.');
    }
  }
  async function api<T>(path: string, body?: unknown, method: 'POST' | 'PUT' = 'POST'): Promise<T> {
    const res = await fetch(`http://127.0.0.1:${server.port}/api/v1${path}`, {
      headers: { authorization: `Bearer ${server.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json', 'idempotency-key': randomUUID() }) },
      ...(body === undefined ? {} : { method, body: JSON.stringify(body) }),
    }).catch(() => {
      throw new Exit(EXIT.blocked, 'Agentic SDLC is not running (its last instance did not answer).');
    });
    const json = (await res.json()) as T & { error?: { message: string } };
    if (!res.ok) throw new Exit(res.status === 422 ? EXIT.invalid : EXIT.failure, json.error?.message ?? res.statusText);
    return json;
  }
  /** The limits named on the command line, as the service expects them. */
  function limitsFromFlags(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    const number = (flag: string, key: string, text: string | undefined) => {
      if (text === undefined) return;
      const n = Number(text);
      if (text.trim() === '' || !Number.isFinite(n)) throw usage(`--${flag} needs a number, not "${text}".`);
      out[key] = n;
    };
    number('budget', 'iteration_budget_usd', values.budget);
    number('passes', 'max_implementation_passes', values.passes);
    number('attempts', 'max_job_attempts', values.attempts);
    number('call-budget', 'agent_call_budget_usd', values['call-budget']);
    number('call-timeout', 'agent_call_timeout_minutes', values['call-timeout']);
    number('pipeline-wait', 'pipeline_wait_minutes', values['pipeline-wait']);
    if (values.model !== undefined) out.agent_model = values.model;
    const read = values['require-read'];
    if (read !== undefined) {
      if (read !== 'yes' && read !== 'no') throw usage('--require-read is yes or no.');
      out.require_documents_viewed = read === 'yes';
    }
    return out;
  }
  const need = (value: string | undefined): string => {
    if (!value) throw usage();
    return value;
  };
  const print = (value: unknown, human: string) => console.log(values.json ? JSON.stringify(value) : human);
  const iterationPath = (id: string) => `/iterations/${encodeURIComponent(id)}`;
  /** Sends an iteration command. Without --revision it acts on the current revision. */
  async function send(id: string, path: string, body: Record<string, unknown>): Promise<number> {
    connect();
    const revision = values.revision === undefined ? (await api<Iteration>(iterationPath(id))).revision : Number(values.revision);
    const accepted = await api<{ revision: number }>(`${iterationPath(id)}/${path}`, { ...body, expected_revision: revision });
    print(accepted, `accepted (${id} is now at revision ${accepted.revision})`);
    return EXIT.ok;
  }

  switch (command) {
    case 'status': {
      connect();
      if (args[0]) {
        const it = await api<Iteration>(iterationPath(args[0]));
        print(it, describe(it));
        return exitFor(it.state);
      }
      const all = await api<Iteration[]>('/iterations');
      print(all, all.length ? all.map(describe).join('\n') : 'no iterations');
      return EXIT.ok;
    }
    case 'new-workspace': {
      const name = need(args[0]);
      connect();
      const workspace = await api<{ id: string; name: string }>('/workspaces', { name });
      print(workspace, `created workspace ${workspace.name} (${workspace.id})`);
      return EXIT.ok;
    }
    case 'settings': {
      const patch = limitsFromFlags();
      connect();
      const current = Object.keys(patch).length > 0 ? await api<Record<string, unknown>>('/preferences', patch, 'PUT') : await api<Record<string, unknown>>('/preferences');
      print(current, Object.entries(current).map(([k, v]) => `${k.replaceAll('_', ' ')}: ${String(v)}`).join('\n'));
      return EXIT.ok;
    }
    case 'new-iteration': {
      const file = values['requirements-file'];
      const requirements = file ? readFileSync(file, 'utf8') : need(values.requirements);
      const input = { workspace_id: need(values.workspace), title: need(values.title), flow: values.flow, requirements, ...(values['defect-id'] || values.reproduction || values.expected ? { defect: { id: values['defect-id'] ?? '', reproduction: values.reproduction ?? '', expected: values.expected ?? '' } } : {}) };
      const limits = limitsFromFlags();
      connect();
      const accepted = await api<{ iteration_id: string }>('/iterations', Object.keys(limits).length > 0 ? { ...input, limits } : input);
      print(accepted, `created ${accepted.iteration_id}`);
      return EXIT.ok;
    }
    case 'start': case 'pause': case 'resume': case 'cancel': case 'reapprove':
      return send(need(args[0]), command, {});
    case 'start-build':
      return send(need(args[0]), command, {});
    case 'record': {
      const id = need(args[0]);
      connect();
      const { record, markdown } = await api<{ record: unknown; markdown: string }>(`${iterationPath(id)}/record`);
      print(record, markdown.trimEnd());
      return EXIT.ok;
    }
    case 'setup': {
      const id = need(args[0]);
      connect();
      const rows = await api<{ ok: boolean; label: string; detail: string }[]>(`${iterationPath(id)}/setup`);
      print(rows, rows.length ? rows.map((r) => `${r.ok ? 'ok      ' : 'missing '}  ${r.label}${r.detail ? `: ${r.detail}` : ''}`).join('\n') : 'nothing to prepare');
      return rows.every((r) => r.ok) ? EXIT.ok : EXIT.awaiting;
    }
    case 'tables': {
      const id = need(args[0]);
      const path = `${iterationPath(id)}/tables`;
      type Tables = { fingerprint: string; approved: boolean; differences: string[]; migrations: string | null; structure: { schema: string; tables: { name: string; columns: { name: string; type: string }[] }[] } };
      if (args[1] === 'approve') {
        connect();
        const { tables } = await api<{ tables: Tables | null }>(path);
        if (!tables) throw new Exit(EXIT.blocked, `The tables of ${id} have not been read yet. Read them first with: dc tables ${id} read --shared yes|no|unknown`);
        return send(id, 'tables/approval', { fingerprint: tables.fingerprint, ...(values.redesign ? { redesign: true } : {}) });
      }
      if (args[1] !== undefined && args[1] !== 'read') throw usage();
      const shared = args[1] === 'read' ? need(values.shared) : null;
      connect();
      const { tables } = shared ? await api<{ tables: Tables | null }>(`${path}/read`, { shared }) : await api<{ tables: Tables | null }>(path);
      print(tables, !tables ? 'the tables have not been read yet' : [
        `${tables.structure.schema}: ${tables.structure.tables.length} tables, ${tables.approved ? 'approved' : 'not approved yet'}`,
        ...tables.structure.tables.map((t) => `${t.name}: ${t.columns.map((c) => `${c.name} ${c.type}`).join(', ')}`),
        `how they are created and changed: ${tables.migrations ?? 'unknown'}`,
        ...(tables.differences.length > 0 ? ['changed since you approved them:', ...tables.differences.map((d) => `  ${d}`)] : []),
      ].join('\n'));
      return tables?.approved ? EXIT.ok : EXIT.awaiting;
    }
    case 'unblock':
      return send(need(args[0]), command, values.note === undefined ? {} : { note: values.note });
    case 'answer':
      return send(need(args[0]), `clarifications/${encodeURIComponent(need(args[1]))}/answer`, { answer: need(values.text) });
    case 'defer':
      return send(need(args[0]), `clarifications/${encodeURIComponent(need(args[1]))}/defer`, { reason: need(values.reason) });
    case 'select': {
      const selection = JSON.parse(readFileSync(need(values.file), 'utf8')) as Record<string, unknown>;
      return send(need(args[0]), 'architecture/selection', selection);
    }
    case 'read': {
      const id = need(args[0]);
      connect();
      const views = await api<{ gate: string | null; documents: { path: string }[] }>(`${iterationPath(id)}/gate-views`);
      if (!views.gate) throw new Exit(EXIT.blocked, `${id} has no gate waiting for a decision, so there is nothing to read.`);
      const versions = await api<{ phase: string; generation: number; path: string }[]>(`${iterationPath(id)}/artifacts`);
      const shown: { path: string; content: string }[] = [];
      for (const { path } of views.documents) {
        const version = versions.find((v) => v.path === path);
        if (!version) throw new Exit(EXIT.failure, `${path} is part of ${views.gate} but is not among the documents of ${id}.`);
        const { content } = await api<{ content: string }>(`${iterationPath(id)}/artifacts/${encodeURIComponent(version.phase)}/${version.generation}`);
        shown.push({ path, content });
        await api(`${iterationPath(id)}/gate-views`, { path });
      }
      // Approving G1 also decides where the work belongs, so the advice is shown with it.
      const advice = views.gate === 'G1' ? versions.filter((v) => v.phase === 'service_check').sort((a, b) => b.generation - a.generation)[0] : undefined;
      if (advice) shown.push({ path: advice.path, content: (await api<{ content: string }>(`${iterationPath(id)}/artifacts/service_check/${advice.generation}`)).content });
      print(shown, shown.map((d) => `===== ${d.path}\n${d.content}`).join('\n'));
      return EXIT.ok;
    }
    case 'gate': {
      const [id, gate, action] = [need(args[0]), need(args[1]), need(args[2])];
      const path = `gates/${encodeURIComponent(gate)}/decision`;
      switch (action) {
        case 'approve': {
          const chosen = [
            ...(values.extend === undefined ? [] : [{ action: 'enhance', service_id: need(values.extend) }]),
            ...(values['new-service'] === undefined ? [] : [{ action: 'new', name: need(values['new-service']) }]),
            ...(values['no-service'] ? [{ action: 'none' }] : []),
          ];
          if (chosen.length > 1) throw usage('Choose one of --extend, --new-service and --no-service.');
          return send(id, path, { action: 'APPROVE', ...(values.comment ? { comment: values.comment } : {}), ...(chosen[0] ? { service: { ...chosen[0], ...(values.reason ? { reason: values.reason } : {}) } } : {}), ...(values.tables ? { tables: values.tables.split(',').map((t) => t.trim()).filter(Boolean) } : {}) });
        }
        case 'fix': return send(id, path, { action: 'FIX', comment: need(values.comment), target_phase: need(values.target), ...(values.builds || values.data ? { needs: { builds: need(values.builds), data: values.data ?? (values.builds === 'frontend' ? 'none' : need(values.data)) } } : {}) });
        case 'skip': return send(id, path, { action: 'SKIP', rationale: need(values.rationale), risk: need(values.risk), compensating_control: need(values.control) });
        default: throw usage();
      }
    }
    default:
      throw usage();
  }
}

try {
  process.exitCode = await main();
} catch (e) {
  if (!(e instanceof Exit)) throw e;
  console.error(e.message);
  process.exitCode = e.code;
}
