import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { GateDialog } from '../src/components/GateDialog.tsx';
import type { Iteration, Policy, RequirementResults, ResultValue, Role } from '../src/types.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
beforeEach(() => {
  vi.spyOn(api, 'artifacts').mockResolvedValue([]);
  vi.spyOn(api, 'changes').mockResolvedValue([]);
  vi.spyOn(api, 'preview').mockResolvedValue({ page: null });
  vi.spyOn(api, 'gateViews').mockResolvedValue({ required: false, gate: 'G5', documents: [] });
});

const policy = { gates: { G5: { title: 'Final', skippable: false, skip_forbidden_reason: 'The final review cannot be skipped.', fix_targets: ['implementation'] } } } as unknown as Policy;
const iteration = { id: 'I-0001', mode: 'live', revision: 4, flow: 'feature', gates: {}, phases: {}, gate: { id: 'G5', opened_at: '', artifact_hashes: {} } } as unknown as Iteration;
const result = (id: string, value: ResultValue, reason: string) => ({ requirement_id: id, value, reason, text: `Text of ${id}`, broken_when: `${id} is gone`, checks: value === 'unknown' ? [] : [{ repository: 'frontend' as const, name: `${id} test`, place: 'src/a.test.ts', passed: value === 'shown', failed_on_broken_code: null }], set_by: 'engine' as const, at: '' });
const mixed: RequirementResults = { recorded: true, history: [], current: [result('REQ-001', 'shown', 'fine'), result('REQ-002', 'unknown', 'No test names it.'), result('REQ-003', 'failed', 'Its test failed.'), result('REQ-004', 'shown', 'fine'), result('REQ-005', 'shown', 'fine')] };
function open(results: RequirementResults, role: Role = 'owner', given = iteration) {
  vi.spyOn(api, 'results').mockResolvedValue(results);
  const decide = vi.fn();
  render(<GateDialog iteration={given} policy={policy} role={role} onDecide={decide} onClose={() => undefined} />);
  return decide;
}

it('opens on the results, failed first, and says beside Approve what is open and what approving does', async () => {
  open(mixed);
  const section = await screen.findByRole('region', { name: 'Requirements' });
  expect(within(section).getAllByText(/^REQ-00\d$/).map((e) => e.textContent)).toEqual(['REQ-003', 'REQ-002', 'REQ-001', 'REQ-004', 'REQ-005']);
  expect(section.textContent).toContain('No test names it.');
  expect(screen.getByText(/Approving opens the merge requests\. A person then merges them on GitLab\. 1 requirement failed and 1 is not known\./)).toBeTruthy();
});
it('says when every requirement is shown', async () => {
  open({ ...mixed, current: [result('REQ-001', 'shown', 'fine')] });
  expect(await screen.findByText(/Every requirement is shown\./)).toBeTruthy();
});
it('keeps the judgement of a person, with a note, and approves what is there after it', async () => {
  const decide = open(mixed);
  const set = vi.spyOn(api, 'setResult').mockResolvedValue({ iteration_id: 'I-0001', revision: 5 } as never);
  fireEvent.click(await screen.findByRole('button', { name: 'Decide REQ-002 yourself' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save result' }));
  expect(screen.getByText('Say what you saw.')).toBeTruthy();
  expect(set).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('What you saw'), { target: { value: 'It works on my phone.' } });
  vi.spyOn(api, 'results').mockResolvedValue({ ...mixed, current: mixed.current.map((r) => (r.requirement_id === 'REQ-002' ? { ...r, value: 'shown' as const, set_by: { actor_id: 'ali', note: 'It works on my phone.' } } : r)) });
  fireEvent.click(screen.getByRole('button', { name: 'Save result' }));
  expect(await screen.findByText('ali decided this: It works on my phone.')).toBeTruthy();
  expect(set).toHaveBeenCalledWith('I-0001', { requirement_id: 'REQ-002', value: 'shown', note: 'It works on my phone.' }, 4);
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(decide).toHaveBeenCalledWith({ action: 'APPROVE' }, 5));
});
it('lets a viewer read the results and not change them', async () => {
  open(mixed, 'viewer');
  await screen.findByRole('region', { name: 'Requirements' });
  expect(screen.queryByRole('button', { name: /yourself/ })).toBeNull();
});
it('says that an older iteration or a practice run has no results', async () => {
  open({ recorded: false, current: [], history: [] }, 'owner', { ...iteration, mode: 'simulated' } as Iteration);
  expect(await screen.findByText('Results were not recorded for this iteration.')).toBeTruthy();
});
it('still lets the person decide when the results cannot be loaded', async () => {
  open(mixed);
  cleanup();
  vi.spyOn(api, 'results').mockRejectedValue(new Error('offline'));
  render(<GateDialog iteration={iteration} policy={policy} role="owner" onDecide={vi.fn()} onClose={() => undefined} />);
  expect((await screen.findByRole('alert')).textContent).toContain('offline');
  await waitFor(() => expect((screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(false));
});

it('offers the built page in a tab of its own, and says that it has sample data only', async () => {
  vi.spyOn(api, 'preview').mockResolvedValue({ page: { commit: 'abc', problem: null } });
  open(mixed);
  const link = await screen.findByRole('link', { name: /^Open the page/ });
  expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toEqual(['/api/v1/iterations/I-0001/preview/open', '_blank', 'noopener noreferrer']);
  expect(screen.getByText(/^Preview with sample data\./)).toBeTruthy();
});

it('says why the page cannot be opened, and shows nothing when there is no page', async () => {
  vi.spyOn(api, 'preview').mockResolvedValue({ page: { commit: 'abc', problem: 'The checks do not build it.' } });
  open(mixed);
  expect(await screen.findByText('The checks do not build it.')).toBeTruthy();
  expect(screen.queryByRole('link', { name: /^Open the page/ })).toBeNull();
  cleanup();
  vi.spyOn(api, 'preview').mockResolvedValue({ page: null });
  open(mixed);
  await screen.findByRole('region', { name: 'Requirements' });
  expect(screen.queryByText('Try the page')).toBeNull();
});
