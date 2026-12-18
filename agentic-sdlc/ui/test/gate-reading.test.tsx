import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { GateDialog } from '../src/components/GateDialog.tsx';
import { SettingsView } from '../src/components/SettingsView.tsx';
import type { GateViews, Iteration, Policy, Settings } from '../src/types.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const policy = { limits: { max_implementation_passes: 3, max_job_attempts: 3 }, gates: { G2: { title: 'Specification', skippable: true, fix_targets: ['specify'] } } } as unknown as Policy;
const PATH = 'artifacts/I-0001/specify.g2.md';
const iteration = { id: 'I-0001', mode: 'live', revision: 4, flow: 'feature', gate: { id: 'G2', opened_at: '2026-12-18T00:00:00Z', artifact_hashes: { [PATH]: 'a'.repeat(64) } } } as unknown as Iteration;
const versions = [{ phase: 'specify', generation: 1, path: PATH, current: true }];
const views = (viewed: boolean, required = true): GateViews => ({ required, gate: 'G2', documents: [{ path: PATH, viewed }] });

function open(initial: GateViews, afterReading: GateViews = views(true), role: 'owner' | 'viewer' = 'owner') {
  vi.spyOn(api, 'artifacts').mockResolvedValue(versions as never);
  vi.spyOn(api, 'artifact').mockResolvedValue({ content: '# Spec\n\nbody' });
  vi.spyOn(api, 'gateViews').mockResolvedValue(initial);
  const record = vi.spyOn(api, 'recordGateView').mockResolvedValue(afterReading);
  const decide = vi.fn();
  render(<GateDialog iteration={iteration} policy={policy} role={role} onDecide={decide} onClose={() => undefined} />);
  return { record, decide };
}
const approve = () => screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement;

describe('approving when the documents have to be read first', () => {
  it('keeps Approve off while a document is unread, and says which one is left', async () => {
    open(views(false), views(false));
    await waitFor(() => expect(approve().disabled).toBe(true));
    expect(screen.getByText(/read .* before approving/i).textContent).toContain(PATH);
  });
  it('turns Approve on once the service has counted the document as read', async () => {
    const { record } = open(views(false), views(true));
    await waitFor(() => expect(record).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(/read .* before approving/i)).toBeNull());
    expect(approve().disabled).toBe(false);
  });
  it('tells the service when a document was shown, so the reading counts', async () => {
    const { record } = open(views(false));
    await waitFor(() => expect(record).toHaveBeenCalledWith('I-0001', PATH));
  });
  it('does not block when reading is not required', async () => {
    open(views(false, false));
    await screen.findByRole('tablist');
    expect(approve().disabled).toBe(false);
    expect(screen.queryByText(/before approving/i)).toBeNull();
  });
  it('does not block on its own when the status could not be loaded: the service still decides', async () => {
    vi.spyOn(api, 'artifacts').mockResolvedValue(versions as never);
    vi.spyOn(api, 'artifact').mockResolvedValue({ content: 'x' });
    vi.spyOn(api, 'gateViews').mockRejectedValue(new Error('offline'));
    vi.spyOn(api, 'recordGateView').mockRejectedValue(new Error('offline'));
    render(<GateDialog iteration={iteration} policy={policy} role="owner" onDecide={() => undefined} onClose={() => undefined} />);
    await screen.findByRole('tablist');
    expect(approve().disabled).toBe(false);
  });
  it('requesting a fix is never held back by reading', async () => {
    open(views(false));
    await waitFor(() => expect(approve().disabled).toBe(true));
    expect((screen.getByRole('button', { name: 'Request fix' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

const settings: Settings = { iteration_budget_usd: 10, live: true, guidelines: [], toolchain: {} };
const policyFull = { limits: { max_implementation_passes: 3, max_job_attempts: 3 }, gates: {} } as unknown as Policy;
function showSettings(role: 'owner' | 'approver', required = false) {
  vi.spyOn(api, 'settings').mockResolvedValue(settings);
  vi.spyOn(api, 'preferences').mockResolvedValue({ require_documents_viewed: required });
  render(<SettingsView actor={{ id: 'ali', role }} policy={policyFull} />);
}

describe('the setting on the settings screen', () => {
  it('lets the owner turn it on, and shows what the service answered', async () => {
    showSettings('owner');
    const save = vi.spyOn(api, 'setPreferences').mockResolvedValue({ require_documents_viewed: true });
    const toggle = await screen.findByRole('checkbox', { name: /read.*before.*approv/i }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.checked).toBe(true));
    expect(save).toHaveBeenCalledWith({ require_documents_viewed: true });
  });
  it('shows an error and puts the switch back when saving failed', async () => {
    showSettings('owner');
    vi.spyOn(api, 'setPreferences').mockRejectedValue(new Error('role approver may not change settings'));
    const toggle = await screen.findByRole('checkbox', { name: /read.*before.*approv/i }) as HTMLInputElement;
    fireEvent.click(toggle);
    expect((await screen.findByRole('alert')).textContent).toContain('may not change settings');
    expect(toggle.checked).toBe(false);
  });
  it('shows it, but does not let an approver change it', async () => {
    showSettings('approver', true);
    const toggle = await screen.findByRole('checkbox', { name: /read.*before.*approv/i }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    expect(toggle.disabled).toBe(true);
    expect(screen.getByText(/only an owner/i)).toBeTruthy();
  });
});
