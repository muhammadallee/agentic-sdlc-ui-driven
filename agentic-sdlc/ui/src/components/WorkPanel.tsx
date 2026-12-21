/** What the agents of an iteration did and spent, what went wrong, and how to move the work elsewhere. */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { Iteration, IterationWork, Role } from '../types.ts';
import { button, card, field, phaseLabels, sunken } from './ui.ts';

const usd = (value: number) => `$${value.toFixed(2)}`;

function useWork(iteration: Iteration): IterationWork | null {
  const [work, setWork] = useState<IterationWork | null>(null);
  const { id, revision } = iteration;
  const load = useCallback(() => api.work(id).then(setWork, () => undefined), [id]);
  useEffect(() => {
    void load();
    // Agent runs start and end without the iteration itself changing.
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [load, revision]);
  return work;
}

function save(name: string, content: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Spending({ iteration, work, role, act }: { iteration: Iteration; work: IterationWork; role: Role; act: (fn: () => Promise<unknown>) => void }) {
  const [amount, setAmount] = useState('');
  const { limit_usd, spent_usd, reserved_usd = 0 } = work.budget;
  const committed = spent_usd + reserved_usd;
  const value = Number(amount);
  const allowed = role === 'owner' || role === 'approver';
  const over = committed >= limit_usd;
  return (
    <section aria-labelledby="spending-heading" className={`${card} flex flex-col gap-md`}>
      <h2 id="spending-heading" className="font-h3 text-h3 text-foreground">Spending</h2>
      <p data-testid="spending" className="font-body text-body text-foreground">
        <span className="font-mono tabular-nums">{usd(spent_usd)} of {usd(limit_usd)}</span> spent on agents for this iteration.
      </p>
      <div className="h-2 rounded-full bg-surface-sunken border border-border overflow-hidden" aria-hidden="true">
        <div className={`h-full ${over ? 'bg-danger' : 'bg-primary'}`} style={{ width: `${Math.min(100, (committed / limit_usd) * 100)}%` }} />
      </div>
      <p className="font-body text-body-sm text-foreground-muted">{reserved_usd > 0 ? `${usd(reserved_usd)} reserved for running or interrupted agents. Check interrupted runs before raising the limit.` : 'Each new agent reserves up to its per-run limit from the remaining funds.'}</p>
      <form className="flex flex-wrap items-end gap-sm" onSubmit={(e) => {
        e.preventDefault();
        if (!(value > 0)) return;
        act(() => api.raiseBudget(iteration.id, value, iteration.revision));
        setAmount('');
      }}>
        <label className="flex flex-col gap-xs font-label text-label text-foreground">
          Add to the limit (USD)
          <input className={field} type="number" min="0.01" step="any" value={amount} disabled={!allowed} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <button type="submit" className={button.secondary} disabled={!allowed || !(value > 0)}>Raise the limit</button>
      </form>
      {!allowed && <p className="font-body text-body-sm text-foreground-muted">Only an owner or approver can raise the limit.</p>}
    </section>
  );
}

function Runs({ work }: { work: IterationWork }) {
  return (
    <section aria-labelledby="runs-heading" className={`${card} flex flex-col gap-md`}>
      <h2 id="runs-heading" className="font-h3 text-h3 text-foreground">Agents</h2>
      {work.runs.length === 0 ? (
        <p className="font-body text-body-sm text-foreground-muted">No agent has run for this iteration.</p>
      ) : (
        <ul aria-label="Agent runs" className="flex flex-col gap-sm">
          {work.runs.map((run) => (
            <li key={run.id} className={`${sunken} flex flex-wrap items-baseline justify-between gap-sm`}>
              <span className="font-body text-body-sm text-foreground"><strong>{run.label}</strong> · {phaseLabels[run.phase] ?? run.phase}</span>
              <span className="font-label text-label text-foreground-muted">{run.status} · <span className="font-mono tabular-nums">{usd(run.cost_usd)}{run.status === 'running' || run.status === 'interrupted' ? ' reserved' : ''}</span></span>
              {run.error && <span className="basis-full font-body text-body-sm text-on-danger-muted break-words">{run.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Attempts({ work }: { work: IterationWork }) {
  return (
    <section aria-labelledby="attempts-heading" className={`${card} flex flex-col gap-md`}>
      <h2 id="attempts-heading" className="font-h3 text-h3 text-foreground">Attempts</h2>
      {work.attempts.length === 0 ? (
        <p className="font-body text-body-sm text-foreground-muted">No phase has finished an attempt yet.</p>
      ) : (
        <ul aria-label="Attempts" className="flex flex-col gap-sm">
          {work.attempts.map((attempt) => (
            <li key={attempt.id} className={`${sunken} flex flex-col gap-xs`}>
              <span className="font-label text-label text-foreground">
                {phaseLabels[attempt.phase] ?? attempt.phase} · {attempt.status}
                <time className="ml-sm text-foreground-muted" dateTime={attempt.started_at}>{new Date(attempt.started_at).toLocaleString()}</time>
              </span>
              {attempt.error && <span className="font-body text-body-sm text-on-danger-muted whitespace-pre-wrap break-words">{attempt.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Handoff({ iteration, role, act }: { iteration: Iteration; role: Role; act: (fn: () => Promise<unknown>) => void }) {
  const allowed = role === 'owner' || role === 'operator';
  const atRest = iteration.state === 'PAUSED' || iteration.state === 'BLOCKED';
  const download = () => act(async () => save(`${iteration.id}-handoff.json`, await api.exportHandoff(iteration.id)));
  return (
    <section aria-labelledby="handoff-heading" className={`${card} flex flex-col gap-md`}>
      <h2 id="handoff-heading" className="font-h3 text-h3 text-foreground">Continue on another computer</h2>
      {iteration.mode !== 'live' ? (
        <p className="font-body text-body-sm text-foreground-muted">Simulated iterations cannot be handed off.</p>
      ) : iteration.handed_off_at ? (
        <>
          <p className="font-body text-body-sm text-foreground">If the download did not arrive, you can get the same file again.</p>
          <div><button type="button" className={button.secondary} disabled={!allowed} onClick={download}>Download the file again</button></div>
        </>
      ) : (
        <>
          <p className="font-body text-body-sm text-foreground">
            The code is pushed to a handoff branch and you get a file with the state, the documents and what has been spent. After that this computer stops working on {iteration.id}. On the other computer, choose “Import a handoff file” on the Home screen.
          </p>
          <div><button type="button" className={button.secondary} disabled={!allowed || !atRest} onClick={download}>Hand off to another computer</button></div>
          {!atRest && <p className="font-body text-body-sm text-foreground-muted">Pause the iteration first.</p>}
        </>
      )}
    </section>
  );
}

export function WorkPanel({ iteration, role, act }: { iteration: Iteration; role: Role; act: (fn: () => Promise<unknown>) => void }) {
  const work = useWork(iteration);
  if (!work) return <p className="font-body text-body-sm text-foreground-muted">Loading…</p>;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-lg items-start">
      <div className="flex flex-col gap-lg">
        <Spending iteration={iteration} work={work} role={role} act={act} />
        <Handoff iteration={iteration} role={role} act={act} />
      </div>
      <div className="flex flex-col gap-lg">
        <Runs work={work} />
        <Attempts work={work} />
      </div>
    </div>
  );
}
