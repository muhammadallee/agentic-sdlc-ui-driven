/** The limits, the agent and the review rule, as one set of fields. Used for the global defaults and again when an iteration starts. */
import type { Preferences, SettingBounds } from '../types.ts';
import { Select } from './Select.tsx';
import { field } from './ui.ts';

type NumberKey = 'iteration_budget_usd' | 'max_implementation_passes' | 'max_job_attempts' | 'agent_call_budget_usd' | 'agent_call_timeout_minutes' | 'pipeline_wait_minutes';
const NUMBER_KEYS: NumberKey[] = ['iteration_budget_usd', 'max_implementation_passes', 'max_job_attempts', 'agent_call_budget_usd', 'agent_call_timeout_minutes', 'pipeline_wait_minutes'];
const WHOLE: ReadonlySet<NumberKey> = new Set(['max_implementation_passes', 'max_job_attempts', 'agent_call_timeout_minutes', 'pipeline_wait_minutes']);

/** What is typed, before it is known to be a number. */
export interface Draft {
  require_documents_viewed: boolean;
  agent_model: string;
  iteration_budget_usd: string;
  max_implementation_passes: string;
  max_job_attempts: string;
  agent_call_budget_usd: string;
  agent_call_timeout_minutes: string;
  pipeline_wait_minutes: string;
}

export const toDraft = (p: Preferences): Draft => ({
  require_documents_viewed: p.require_documents_viewed,
  agent_model: p.agent_model,
  iteration_budget_usd: String(p.iteration_budget_usd),
  max_implementation_passes: String(p.max_implementation_passes),
  max_job_attempts: String(p.max_job_attempts),
  agent_call_budget_usd: String(p.agent_call_budget_usd),
  agent_call_timeout_minutes: String(p.agent_call_timeout_minutes),
  pipeline_wait_minutes: String(p.pipeline_wait_minutes),
});

const names: Record<NumberKey, string> = {
  iteration_budget_usd: 'Spending per iteration',
  max_implementation_passes: 'Unattended implementation passes',
  max_job_attempts: 'Attempts at a phase that fails',
  agent_call_budget_usd: 'What one agent run may spend',
  agent_call_timeout_minutes: 'How long one agent run may take',
  pipeline_wait_minutes: 'How long to wait for CI after a merge',
};

/** The values the draft holds, or what is wrong with it. */
export function parseDraft(draft: Draft, bounds: SettingBounds): { ok: true; values: Preferences } | { ok: false; error: string } {
  const numbers: Partial<Record<NumberKey, number>> = {};
  for (const key of NUMBER_KEYS) {
    const n = Number(draft[key]);
    const { min, max } = bounds[key];
    const valid = draft[key].trim() !== '' && Number.isFinite(n) && n >= min && n <= max && (!WHOLE.has(key) || Number.isInteger(n));
    if (!valid) return { ok: false, error: `${names[key]} must be ${WHOLE.has(key) ? 'a whole number' : 'an amount'} between ${min} and ${max}.` };
    numbers[key] = n;
  }
  if (!bounds.agent_models.includes(draft.agent_model)) return { ok: false, error: `The model must be one of ${bounds.agent_models.join(', ')}.` };
  return { ok: true, values: { require_documents_viewed: draft.require_documents_viewed, agent_model: draft.agent_model, ...(numbers as Record<NumberKey, number>) } };
}

/** Only the values that differ from a base. */
export function differences(values: Preferences, base: Preferences): Partial<Preferences> {
  const out: Record<string, unknown> = {};
  for (const key of [...NUMBER_KEYS, 'require_documents_viewed', 'agent_model'] as const) {
    if (values[key] !== base[key]) out[key] = values[key];
  }
  return out as Partial<Preferences>;
}

export function LimitsFields({ draft, bounds, onChange, disabled, id, wide = false }: { /** Two groups beside each other. */ wide?: boolean; draft: Draft; bounds: SettingBounds; onChange: (next: Draft) => void; disabled: boolean; id: string }) {
  const number = (key: NumberKey, label: string, step: string) => (
    <label htmlFor={`${id}-${key}`} className="flex items-center justify-between gap-md font-body text-body-sm text-foreground">
      <span>{label}</span>
      <input id={`${id}-${key}`} type="number" inputMode="decimal" step={step} min={bounds[key].min} max={bounds[key].max} disabled={disabled}
        className={`${field} max-w-28 text-right font-mono tabular-nums`} value={draft[key]} onChange={(e) => onChange({ ...draft, [key]: e.target.value })} />
    </label>
  );
  return (
    <div className={`grid grid-cols-1 ${wide ? 'md:grid-cols-2 gap-x-2xl' : ''} gap-y-lg`}>
      <div className="flex flex-col gap-sm">
      <h3 className="font-label text-label text-foreground-muted">Spending and effort</h3>
      {number('iteration_budget_usd', 'Spending per iteration, in dollars, before a person is asked', '0.5')}
      {number('max_implementation_passes', 'Unattended implementation passes', '1')}
      {number('max_job_attempts', 'Attempts at a phase that fails', '1')}
      </div>
      <div className="flex flex-col gap-sm">
      <h3 className="font-label text-label text-foreground-muted">The agents</h3>
      <div className="flex items-center justify-between gap-md">
        <label htmlFor={`${id}-agent_model`} className="font-body text-body-sm text-foreground">The Claude model the agents use</label>
        <Select id={`${id}-agent_model`} className="w-40 shrink-0" disabled={disabled} value={draft.agent_model} onChange={(agent_model) => onChange({ ...draft, agent_model })}
          options={bounds.agent_models.map((m) => ({ value: m, label: m.charAt(0).toUpperCase() + m.slice(1) }))} />
      </div>
      {number('agent_call_budget_usd', 'What one agent run may spend, in dollars', '0.1')}
      {number('agent_call_timeout_minutes', 'How long one agent run may take, in minutes', '1')}
      </div>
      <div className={`flex flex-col gap-sm ${wide ? 'md:col-span-2' : ''}`}>
      <h3 className="font-label text-label text-foreground-muted">Review and release</h3>
      {number('pipeline_wait_minutes', 'How long to wait for CI after a merge, in minutes, before asking a person', '1')}
      <label className="flex items-start gap-sm">
        <input type="checkbox" className="mt-xs" checked={draft.require_documents_viewed} disabled={disabled} onChange={(e) => onChange({ ...draft, require_documents_viewed: e.target.checked })} />
        <span className="flex flex-col">
          <span className="font-label text-label text-foreground">Read every artifact of a review before approving it</span>
          <span className="font-body text-body-sm text-foreground-muted">Approve stays off until each artifact the review covers has been shown. An artifact that changed has to be shown again. Requesting a fix is never held back.</span>
        </span>
      </label>
      </div>
    </div>
  );
}
