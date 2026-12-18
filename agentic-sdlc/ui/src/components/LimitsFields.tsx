/** The limits and the review rule, as one set of fields. Used for the global defaults and again when an iteration starts. */
import type { Preferences, SettingBounds } from '../types.ts';
import { field } from './ui.ts';

/** What is typed, before it is known to be a number. */
export interface Draft {
  require_documents_viewed: boolean;
  iteration_budget_usd: string;
  max_implementation_passes: string;
  max_job_attempts: string;
}

export const toDraft = (p: Preferences): Draft => ({
  require_documents_viewed: p.require_documents_viewed,
  iteration_budget_usd: String(p.iteration_budget_usd),
  max_implementation_passes: String(p.max_implementation_passes),
  max_job_attempts: String(p.max_job_attempts),
});

const names = { iteration_budget_usd: 'Spending per iteration', max_implementation_passes: 'Unattended implementation passes', max_job_attempts: 'Attempts at a phase that fails' } as const;

/** The values the draft holds, or what is wrong with it. */
export function parseDraft(draft: Draft, bounds: SettingBounds): { ok: true; values: Preferences } | { ok: false; error: string } {
  const budget = Number(draft.iteration_budget_usd);
  const b = bounds.iteration_budget_usd;
  if (draft.iteration_budget_usd.trim() === '' || !Number.isFinite(budget) || budget < b.min || budget > b.max) return { ok: false, error: `${names.iteration_budget_usd} must be an amount between ${b.min} and ${b.max} dollars.` };
  const counts = (['max_implementation_passes', 'max_job_attempts'] as const).map((key) => {
    const n = Number(draft[key]);
    const { min, max } = bounds[key];
    return draft[key].trim() !== '' && Number.isInteger(n) && n >= min && n <= max ? n : `${names[key]} must be a whole number between ${min} and ${max}.`;
  });
  const bad = counts.find((c) => typeof c === 'string');
  if (typeof bad === 'string') return { ok: false, error: bad };
  return { ok: true, values: { require_documents_viewed: draft.require_documents_viewed, iteration_budget_usd: budget, max_implementation_passes: counts[0] as number, max_job_attempts: counts[1] as number } };
}

/** Only the values that differ from a base. */
export function differences(values: Preferences, base: Preferences): Partial<Preferences> {
  const out: Partial<Preferences> = {};
  if (values.require_documents_viewed !== base.require_documents_viewed) out.require_documents_viewed = values.require_documents_viewed;
  if (values.iteration_budget_usd !== base.iteration_budget_usd) out.iteration_budget_usd = values.iteration_budget_usd;
  if (values.max_implementation_passes !== base.max_implementation_passes) out.max_implementation_passes = values.max_implementation_passes;
  if (values.max_job_attempts !== base.max_job_attempts) out.max_job_attempts = values.max_job_attempts;
  return out;
}

export function LimitsFields({ draft, bounds, onChange, disabled, id }: { draft: Draft; bounds: SettingBounds; onChange: (next: Draft) => void; disabled: boolean; id: string }) {
  const number = (key: 'iteration_budget_usd' | 'max_implementation_passes' | 'max_job_attempts', label: string, step: string) => (
    <label htmlFor={`${id}-${key}`} className="flex items-center justify-between gap-md font-body text-body-sm text-foreground">
      <span>{label}</span>
      <input id={`${id}-${key}`} type="number" inputMode="decimal" step={step} min={bounds[key].min} max={bounds[key].max} disabled={disabled}
        className={`${field} w-28 text-right font-mono tabular-nums`} value={draft[key]} onChange={(e) => onChange({ ...draft, [key]: e.target.value })} />
    </label>
  );
  return (
    <div className="flex flex-col gap-sm">
      {number('iteration_budget_usd', 'Spending per iteration, in dollars, before a person is asked', '0.5')}
      {number('max_implementation_passes', 'Unattended implementation passes', '1')}
      {number('max_job_attempts', 'Attempts at a phase that fails', '1')}
      <label className="flex items-start gap-sm">
        <input type="checkbox" className="mt-xs" checked={draft.require_documents_viewed} disabled={disabled} onChange={(e) => onChange({ ...draft, require_documents_viewed: e.target.checked })} />
        <span className="flex flex-col">
          <span className="font-label text-label text-foreground">Read every document of a gate before approving it</span>
          <span className="font-body text-body-sm text-foreground-muted">Approve stays off until each document the gate covers has been shown. A document that changed has to be shown again. Requesting a fix is never held back.</span>
        </span>
      </label>
    </div>
  );
}
