import { api } from '../api.ts';
import type { Iteration, Role } from '../types.ts';
import { button, card, sunken } from './ui.ts';

export function ManualFixPanel({ iteration, role, act }: { iteration: Iteration; role: Role; act: (fn: () => Promise<unknown>) => void }) {
  const send = (action: 'capture' | 'authorize') => act(() => api.manualFix(iteration.id, action, iteration.revision));
  return (
    <section aria-labelledby="manual-fix-heading" className={`${card} flex flex-col gap-md`}>
      <h2 id="manual-fix-heading" className="font-h3 text-h3 text-foreground">This needs a person</h2>
      <p className="font-body text-body-sm text-foreground">
        Verification still fails after {iteration.passes.used} implementation passes, and no more will run on their own.
        {iteration.mode === 'live' && <> Fix the code on the iteration branch and push it, or allow one more pass. The push address is in <span className="font-mono">manual-fix-required.md</span>.</>}
      </p>
      {iteration.findings && (
        <pre tabIndex={0} aria-label="What failed" className={`${sunken} font-mono text-mono text-foreground whitespace-pre-wrap overflow-x-auto max-h-[280px]`}>{iteration.findings}</pre>
      )}
      <div className="flex flex-wrap gap-sm">
        <button type="button" className={button.primary} disabled={role !== 'owner' && role !== 'operator'} onClick={() => send('capture')}>I pushed a fix, verify it</button>
        <button type="button" className={button.secondary} disabled={role !== 'owner' && role !== 'approver'} onClick={() => send('authorize')}>Allow one more pass</button>
      </div>
    </section>
  );
}
