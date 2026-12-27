/** The small repairs of the product review: R2 to R6. */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { DetailsView } from '../src/components/DetailsView.tsx';
import { IterationView } from '../src/components/IterationView.tsx';
import type { Iteration, IterationWork, Policy } from '../src/types.ts';

const phases = Object.fromEntries(['requirements', 'specify', 'clarify_apply', 'architecture_assess', 'architecture_design', 'planning', 'implementation', 'verification', 'merge'].map((n) => [n, { status: 'PENDING', generation: 1, error: null }]));
const base = {
  id: 'I-0001', workspace_id: 'w', title: 'Bookmarks', flow: 'feature', mode: 'simulated', requirements: 'r', state: 'WAITING_GATE', previous_state: null, revision: 3, waiting_for: null, phases,
  passes: { used: 0, max: 3 }, gate: { id: 'G1', opened_at: 't', artifact_hashes: {} }, gates: {}, questions: null, architecture: null, blocker: null, updated_at: '',
} as unknown as Iteration;
const work = { budget: { limit_usd: 10, spent_usd: 1 }, runs: [], attempts: [{ id: 'a', phase: 'requirements', generation: 1, status: 'succeeded', error: null, started_at: '2027-01-01T10:00:00Z', ended_at: '2027-01-01T10:00:05Z' }], packages: [] } as unknown as IterationWork;

beforeEach(() => {
  vi.spyOn(api, 'work').mockResolvedValue(work);
  vi.spyOn(api, 'artifacts').mockResolvedValue([]);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const nothing = () => undefined;
const page = (over: Partial<Iteration>) => render(<IterationView view="live-flow" onView={nothing} onCancel={nothing} iteration={{ ...base, ...over }} policy={{ gates: {} } as unknown as Policy} events={[]} role="owner" act={nothing} onReviewGate={nothing} onAnswerQuestion={nothing} />);
const details = (over: Partial<Iteration>) => render(<DetailsView iteration={{ ...base, ...over }} work={work} role="owner" act={nothing} onAllArtifacts={nothing} />);

it('says beside the title whether it is a practice run or a live one', () => {
  page({});
  expect(screen.getByText('Practice run')).toBeTruthy();
  cleanup();
  page({ mode: 'live' });
  expect(screen.getByText('Live run')).toBeTruthy();
  expect(screen.queryByText('Practice run')).toBeNull();
});
it('says why no agent ran, for a practice run and for a live one', () => {
  details({});
  expect(screen.getByText('This is a practice run, so no agent was called.')).toBeTruthy();
  cleanup();
  details({ mode: 'live' });
  expect(screen.getByText('No agent has run for this iteration.')).toBeTruthy();
});
it('says once that a person is needed', () => {
  const { container } = page({});
  expect(container.textContent?.match(/needs your decision|is waiting for|input needed/g)).toEqual(['needs your decision']);
  expect(screen.getByRole('button', { name: 'Review G1' })).toBeTruthy();
});
it('has times and costs in Details and not on the Visual Flow', () => {
  page({});
  expect(screen.queryByText('Time and cost')).toBeNull();
  expect(screen.queryByText(/ZONE/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Trace the path' })).toBeTruthy();
  cleanup();
  details({});
  expect(within(screen.getByRole('region', { name: 'Time and cost' })).getByText('5s of work')).toBeTruthy();
});
it('shows which file versions an approval covered, or that they were not kept', () => {
  const approval = { status: 'APPROVED' as const, actor_id: 'ali', timestamp: '2027-01-01T10:00:00Z', comment: null };
  details({ gates: { G1: { ...approval, artifact_hashes: { 'artifacts/I-0001/requirements.g1.md': 'abcdef0123456789' } }, G2: approval } });
  expect(screen.getByText('abcdef012345')).toBeTruthy();
  expect(screen.getByText('Which file versions this covered was not kept at the time.')).toBeTruthy();
});
