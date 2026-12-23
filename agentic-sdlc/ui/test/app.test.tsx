import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../src/App.tsx';
import * as client from '../src/api.ts';
import * as download from '../src/download.ts';
import * as live from '../src/useLiveData.ts';
import type { Role } from '../src/types.ts';

const phases = Object.fromEntries(['discovery', 'requirements', 'specify', 'clarify_apply', 'architecture_assess', 'architecture_design', 'planning', 'implementation', 'verification', 'merge'].map((n) => [n, { status: 'PENDING', generation: 1, error: null }]));
const waiting = (id: string, opened_at: string, gate = 'G1') => ({
  id, workspace_id: 'w1', title: `Work ${id}`, flow: 'feature', mode: 'simulated', requirements: 'r', state: 'WAITING_GATE', previous_state: null, revision: 3, waiting_for: null, phases,
  passes: { used: 0, max: 3 }, gate: { id: gate, opened_at, artifact_hashes: {} }, gates: {}, questions: null, architecture: null, blocker: null, updated_at: '',
});
let iterations: object[];
const policy = { limits: {}, gates: Object.fromEntries(['G1', 'G2'].map((g) => [g, { title: g, skippable: true, fix_targets: ['requirements'] }])) };

beforeEach(() => {
  // Reduced motion: the splash does not hold the page back.
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal('scrollTo', () => undefined);
  for (const name of ['artifacts', 'changes', 'manualFixStatus'] as const) vi.spyOn(client.api, name).mockResolvedValue([] as never);
  vi.spyOn(client.api, 'gateViews').mockResolvedValue({ required: false, gate: 'G1', documents: [] } as never);
  vi.spyOn(client.api, 'work').mockResolvedValue({ budget: { limit_usd: 10, spent_usd: 0 }, runs: [], attempts: [] } as never);
  vi.spyOn(client.api, 'connections').mockResolvedValue({ gitlab: null, oracle: null, suggested: { gitlab_url: null, oracle: null }, workspaces_with_database: 0 } as never);
  vi.spyOn(live, 'useLiveData').mockImplementation(() => ({ data: { iterations, workspaces: [{ id: 'w1', name: 'Bookmarks', created_at: '' }], policy }, events: [], connected: true, failure: null, refresh: async () => undefined }) as never);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

// The page signs in once per load, so every test in this file gets the same person. Only the role changes.
const person: { id: string; role: Role } = { id: 'ali', role: 'owner' };
function show(role: Role = 'owner') {
  person.role = role;
  vi.spyOn(client, 'connectSession').mockResolvedValue(person as never);
  return render(<App />);
}
const dialog = () => screen.queryByRole('dialog', { hidden: true });

it('opens the review by itself, once, and leaves the button when it is closed', async () => {
  iterations = [waiting('I-0001', 't1')];
  const view = show();
  await waitFor(() => expect(dialog()).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: /close/i, hidden: true }));
  await waitFor(() => expect(dialog()).toBeNull());
  view.rerender(<App />);
  expect(dialog()).toBeNull();
  expect(screen.getByRole('button', { name: 'Review G1' })).toBeTruthy();
  // The same gate opened again after a fix is a new request.
  iterations = [waiting('I-0001', 't2')];
  view.rerender(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Details' }));
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Details' })).getByRole('button', { name: 'Artifacts' }));
  await waitFor(() => expect(dialog()).toBeTruthy());
});
it('does not open a review on someone who may not decide it', async () => {
  iterations = [waiting('I-0001', 't1')];
  show('viewer');
  await screen.findByRole('heading', { level: 1, name: 'Work I-0001' });
  // Long enough for a review to have opened by itself.
  await new Promise((done) => setTimeout(done, 100));
  expect(dialog()).toBeNull();
});
it('starts at the iteration that waits for a person, not simply the newest', async () => {
  iterations = [waiting('I-0001', 't1'), { ...waiting('I-0002', ''), state: 'COMPLETED', gate: null }];
  show('viewer');
  expect(await screen.findByRole('heading', { level: 1, name: 'Work I-0001' })).toBeTruthy();
});
it('starts at the workspaces when there is no work yet', async () => {
  iterations = [];
  show();
  expect(await screen.findByRole('heading', { level: 1, name: 'Workspaces' })).toBeTruthy();
});

const quiet = (state = 'PAUSED') => ({ ...waiting('I-0001', ''), state, previous_state: 'RUNNING', gate: null });
const startCancel = () => { press('More actions'); fireEvent.click(screen.getByRole('menuitem', { name: 'Cancel iteration' })); };
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

it('the visual flow folds the work queue away until it is opened there, and other pages keep it', async () => {
  vi.stubGlobal('innerWidth', 1280);
  iterations = [quiet()];
  show();
  await screen.findByRole('heading', { level: 1, name: 'Work I-0001' });
  const queue = () => screen.queryByRole('complementary', { name: 'Work queue' });
  expect(queue()).toBeNull();
  press('Show the work queue');
  expect(queue()).toBeTruthy();
  press('Details');
  expect(queue()).toBeTruthy();
  press('Visual Flow');
  expect(queue()).toBeNull();
});
it('artifacts and code are pages inside Details, not in the top menu', async () => {
  iterations = [quiet()];
  show();
  await screen.findByRole('heading', { level: 1, name: 'Work I-0001' });
  const top = within(screen.getByRole('navigation', { name: 'Primary navigation' })).getAllByRole('button').map((b) => b.textContent);
  expect(top.join(' ')).not.toMatch(/Artifacts|Code/);
  press('Details');
  press('Code');
  expect(screen.getByRole('button', { name: 'Details' }).getAttribute('aria-current')).toBe('page');
});
it('canceling exports the package first unless that is switched off, and a failed export cancels nothing', async () => {
  iterations = [quiet()];
  const saved = vi.spyOn(download, 'save').mockImplementation(() => undefined);
  const pack = vi.spyOn(client.api, 'downloadPackage').mockRejectedValueOnce(new client.ApiError(403, 'too large')).mockResolvedValue({ name: 'a.zip', content: new Blob() });
  vi.spyOn(client.api, 'iteration').mockResolvedValue({ revision: 9 } as never);
  const control = vi.spyOn(client.api, 'control').mockResolvedValue({} as never);
  show();
  await screen.findByRole('heading', { level: 1, name: 'Work I-0001' });

  startCancel();
  expect((screen.getByRole('checkbox', { name: /Export the package first/ }) as HTMLInputElement).checked).toBe(true);
  press('Export and cancel');
  expect((await screen.findByRole('alert')).textContent).toContain('too large');
  expect(control).not.toHaveBeenCalled();

  startCancel();
  press('Export and cancel');
  await waitFor(() => expect(control).toHaveBeenCalledWith('I-0001', 'cancel', 9));
  expect(saved).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(dialog()).toBeNull());

  startCancel();
  fireEvent.click(screen.getByRole('checkbox', { name: /Export the package first/ }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel iteration' }));
  await waitFor(() => expect(control).toHaveBeenCalledTimes(2));
  expect(pack).toHaveBeenCalledTimes(2);
});
it('a zip and an older JSON file can both be imported, with nothing created first', async () => {
  iterations = [];
  const zip = vi.spyOn(client.api, 'importPackage').mockResolvedValue({ iteration_id: 'I-0001' });
  const json = vi.spyOn(client.api, 'importHandoff').mockResolvedValue({ iteration_id: 'I-0001' });
  show();
  await screen.findByRole('heading', { level: 1, name: 'Workspaces' });
  const choose = async (file: File) => {
    press('Import package');
    fireEvent.change(screen.getByLabelText('Package file'), { target: { files: [file] } });
    press('Import');
    await waitFor(() => expect(dialog()).toBeNull());
  };
  await choose(new File(['PK'], 'I-0001.zip'));
  expect(zip).toHaveBeenCalledTimes(1);
  press('Manage');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Workspaces' }));
  await choose(Object.assign(new File([], 'old.json'), { text: () => Promise.resolve('{"a":1}') }));
  expect(json).toHaveBeenCalledWith({ a: 1 });
});

it('names the workspace on the iteration, and the top bar shows neither a connection nor a simulated mark', async () => {
  iterations = [quiet()];
  show();
  await screen.findByRole('heading', { level: 1, name: 'Work I-0001' });
  press('Details');
  expect(screen.getByTestId('workspace-name').textContent).toContain('Bookmarks');
  expect(screen.queryByText(/^(Connected|Simulated|Disconnected)/)).toBeNull();
});
it('groups the queue by what is happening, with what is over folded away', async () => {
  vi.stubGlobal('innerWidth', 1280);
  iterations = [
    { ...waiting('I-0001', ''), state: 'COMPLETED', gate: null }, { ...waiting('I-0002', ''), state: 'CANCELED', gate: null },
    { ...waiting('I-0003', ''), flow: 'defect_fix', state: 'RUNNING', gate: null }, waiting('I-0004', 't1'),
  ];
  show('viewer');
  await screen.findByRole('heading', { level: 1, name: 'Work I-0004' });
  press('Show the work queue');
  const queue = within(screen.getByRole('complementary', { name: 'Work queue' }));
  expect(queue.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Needs you'), expect.stringContaining('Completed')]));
  expect(queue.queryByText('I-0001')).toBeNull();
  expect(queue.queryByText('I-0002')).toBeNull();
  fireEvent.click(queue.getByRole('button', { name: /^Completed/ }));
  expect(queue.getByText('I-0001')).toBeTruthy();
  expect(queue.queryByText('I-0002')).toBeNull();
  // The mouse on an item tells what it is about; the item itself calls the type Fix.
  fireEvent.mouseEnter(queue.getByRole('button', { name: /I-0003/ }));
  expect(screen.getByTestId('about-iteration').textContent).toMatch(/Bookmarks.*Fix.*Requirements/s);
  fireEvent.mouseLeave(queue.getByRole('button', { name: /I-0003/ }));
  expect(screen.queryByTestId('about-iteration')).toBeNull();
});
it('the actions menu opens with the keyboard focus in it, and Escape gives the focus back', async () => {
  iterations = [{ ...quiet('RUNNING'), previous_state: null }];
  show();
  await screen.findByRole('heading', { level: 1, name: 'Work I-0001' });
  press('More actions');
  expect(screen.getAllByRole('menuitem').map((i) => i.lastChild?.textContent)).toEqual(['Pause', 'Export package', 'Cancel iteration']);
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Pause' }));
  fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowUp' });
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Cancel iteration' }));
  fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More actions' }));
});
