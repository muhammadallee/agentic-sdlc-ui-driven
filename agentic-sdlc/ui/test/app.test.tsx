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

function show(role: Role = 'owner') {
  vi.spyOn(client, 'connectSession').mockResolvedValue({ id: 'ali', role } as never);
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
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Details' })).getByRole('button', { name: 'Documents' }));
  await waitFor(() => expect(dialog()).toBeTruthy());
});
it('does not open a review on someone who may not decide it', async () => {
  iterations = [waiting('I-0001', 't1')];
  show('viewer');
  await screen.findByRole('heading', { level: 1, name: 'Work I-0001' });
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
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

it('the live flow folds the work queue away until it is opened there, and other pages keep it', async () => {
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
  press('Live Flow');
  expect(queue()).toBeNull();
});
it('documents and code are pages inside Details, not in the top menu', async () => {
  iterations = [quiet()];
  show();
  await screen.findByRole('heading', { level: 1, name: 'Work I-0001' });
  const top = within(screen.getByRole('navigation', { name: 'Primary navigation' })).getAllByRole('button').map((b) => b.textContent);
  expect(top.join(' ')).not.toMatch(/Documents|Code/);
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

  press('Cancel iteration');
  expect((screen.getByRole('checkbox', { name: /Export the package first/ }) as HTMLInputElement).checked).toBe(true);
  press('Export and cancel');
  expect((await screen.findByRole('alert')).textContent).toContain('too large');
  expect(control).not.toHaveBeenCalled();

  press('Cancel iteration');
  press('Export and cancel');
  await waitFor(() => expect(control).toHaveBeenCalledWith('I-0001', 'cancel', 9));
  expect(saved).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(dialog()).toBeNull());

  press('Cancel iteration');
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
  press('Workspaces');
  await choose(Object.assign(new File([], 'old.json'), { text: () => Promise.resolve('{"a":1}') }));
  expect(json).toHaveBeenCalledWith({ a: 1 });
});
