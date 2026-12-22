import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { IterationView } from '../src/components/IterationView';
import type { Iteration, Policy } from '../src/types';

afterEach(() => vi.restoreAllMocks());

const phase = { status: 'PENDING', generation: 1, error: null };
const iteration = {
  id: 'I-0001', title: 'Saved links', flow: 'feature', mode: 'live', state: 'BLOCKED', revision: 7,
  blocker: 'The spec does not say which Node version to target. Owner must answer.',
  gate: null, gates: {}, questions: null, architecture: null, waiting_for: null, artifacts: {}, fix: null,
  passes: { used: 0, max: 3 },
  phases: new Proxy({}, { get: () => phase }),
} as unknown as Iteration;
const show = () => {
  vi.spyOn(api, 'work').mockResolvedValue({ budget: { limit_usd: 10, spent_usd: 0 }, runs: [], attempts: [] } as never);
  return render(<IterationView view="live-flow" onView={() => undefined} onCancel={() => undefined} iteration={iteration} policy={{ gates: {} } as unknown as Policy} events={[]} role="owner" act={(fn) => void fn()} onReviewGate={() => undefined} onAnswerQuestion={() => undefined} />);
};

it('a blocked iteration can be continued with an answer for the agents', () => {
  const control = vi.spyOn(api, 'control').mockResolvedValue({} as never);
  show();
  fireEvent.change(screen.getByLabelText('Your answer (optional)'), { target: { value: '  Target Node 22.  ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Blocker resolved, continue' }));
  expect(control).toHaveBeenCalledWith('I-0001', 'unblock', 7, 'Target Node 22.');
});
it('with the field left empty, no answer is sent', () => {
  const control = vi.spyOn(api, 'control').mockResolvedValue({} as never);
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Blocker resolved, continue' }));
  expect(control).toHaveBeenCalledWith('I-0001', 'unblock', 7, undefined);
});
