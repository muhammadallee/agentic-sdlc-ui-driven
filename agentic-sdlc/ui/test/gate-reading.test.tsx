import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { GateDialog } from '../src/components/GateDialog.tsx';
import { SettingsView } from '../src/components/SettingsView.tsx';
import { NewIterationWizard } from '../src/components/NewIterationWizard.tsx';
import type { GateViews, Iteration, Policy, Preferences, Settings, Workspace } from '../src/types.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const policy = { limits: { max_implementation_passes: 3, max_job_attempts: 3 }, gates: { G2: { title: 'Specification', skippable: true, fix_targets: ['specify'] } } } as unknown as Policy;
const PATH = 'artifacts/I-0001/specify.g2.md';
const iteration = { id: 'I-0001', mode: 'live', revision: 4, flow: 'feature', gates: {}, phases: {}, gate: { id: 'G2', opened_at: '2026-12-18T00:00:00Z', artifact_hashes: { [PATH]: 'a'.repeat(64) } } } as unknown as Iteration;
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
  it('waits until it is known whether something has to be read', async () => {
    open(views(false, false));
    expect(approve().disabled).toBe(true);
    await waitFor(() => expect(approve().disabled).toBe(false));
  });
  it('keeps what was read when an older answer arrives later', async () => {
    let answerLate: (answer: GateViews) => void = () => undefined;
    vi.spyOn(api, 'artifacts').mockResolvedValue(versions as never);
    vi.spyOn(api, 'artifact').mockResolvedValue({ content: 'x' });
    vi.spyOn(api, 'gateViews').mockReturnValue(new Promise((resolve) => { answerLate = resolve; }));
    vi.spyOn(api, 'recordGateView').mockResolvedValue(views(true));
    render(<GateDialog iteration={iteration} policy={policy} role="owner" onDecide={() => undefined} onClose={() => undefined} />);
    await waitFor(() => expect(approve().disabled).toBe(false));
    await act(async () => { answerLate(views(false)); await Promise.resolve(); });
    expect(approve().disabled).toBe(false);
  });
  it('marks nothing as read that the service did not count, and can try again', async () => {
    const { record } = open(views(false), views(true));
    record.mockReset().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(views(true));
    expect((await screen.findByRole('alert')).textContent).toContain('offline');
    expect(screen.queryByText(/\(viewed\)/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText(/\(viewed\)/);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(approve().disabled).toBe(false);
  });
  it('does not block on its own when the status could not be loaded: the service still decides', async () => {
    vi.spyOn(api, 'artifacts').mockResolvedValue(versions as never);
    vi.spyOn(api, 'artifact').mockResolvedValue({ content: 'x' });
    vi.spyOn(api, 'gateViews').mockRejectedValue(new Error('offline'));
    vi.spyOn(api, 'recordGateView').mockRejectedValue(new Error('offline'));
    render(<GateDialog iteration={iteration} policy={policy} role="owner" onDecide={() => undefined} onClose={() => undefined} />);
    await screen.findByRole('button', { name: 'Check again' });
    expect(approve().disabled).toBe(false);
  });
  it('requesting a fix is never held back by reading', async () => {
    open(views(false));
    await waitFor(() => expect(approve().disabled).toBe(true));
    expect((screen.getByRole('button', { name: 'Request fix' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

const bounds = {
  iteration_budget_usd: { min: 0.5, max: 1000 }, max_implementation_passes: { min: 1, max: 3 }, max_job_attempts: { min: 1, max: 10 },
  agent_models: ['haiku', 'sonnet', 'opus'], agent_call_budget_usd: { min: 0.1, max: 50 }, agent_call_timeout_minutes: { min: 1, max: 120 }, pipeline_wait_minutes: { min: 0, max: 30 },
};
const settings: Settings = { iteration_budget_usd: 10, bounds, live: true, guidelines: [], toolchain: {} };
const policyFull = { limits: { max_implementation_passes: 3, max_job_attempts: 3 }, gates: {} } as unknown as Policy;
const defaults: Preferences = {
  require_documents_viewed: false, iteration_budget_usd: 10, max_implementation_passes: 3, max_job_attempts: 3,
  agent_model: 'sonnet', agent_call_budget_usd: 2, agent_call_timeout_minutes: 30, pipeline_wait_minutes: 3,
};
function showSettings(role: 'owner' | 'approver', values: Preferences = defaults) {
  vi.spyOn(api, 'settings').mockResolvedValue(settings);
  vi.spyOn(api, 'preferences').mockResolvedValue(values);
  render(<SettingsView actor={{ id: 'ali', role }} policy={policyFull} section="defaults" onSection={() => undefined} />);
}
const spending = () => screen.findByLabelText(/spending per iteration/i) as Promise<HTMLInputElement>;

describe('the global defaults on the settings screen', () => {
  it('lets the owner change several, and saves only what changed', async () => {
    showSettings('owner');
    const save = vi.spyOn(api, 'setPreferences').mockResolvedValue({ ...defaults, require_documents_viewed: true, iteration_budget_usd: 4 });
    fireEvent.change(await spending(), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /read.*before.*approv/i }));
    fireEvent.click(screen.getByRole('button', { name: /save defaults/i }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ require_documents_viewed: true, iteration_budget_usd: 4 }));
    await waitFor(() => expect((screen.getByRole('button', { name: /save defaults/i }) as HTMLButtonElement).disabled).toBe(true));
  });
  it('has nothing to save until something changed', async () => {
    showSettings('owner');
    await spending();
    expect((screen.getByRole('button', { name: /save defaults/i }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('shows the bounds, and does not send a value outside them', async () => {
    showSettings('owner');
    const save = vi.spyOn(api, 'setPreferences').mockResolvedValue(defaults);
    const passes = await screen.findByLabelText(/unattended implementation passes/i) as HTMLInputElement;
    expect(passes.min).toBe('1');
    expect(passes.max).toBe('3');
    fireEvent.change(passes, { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: /save defaults/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/between 1 and 3/);
    expect(save).not.toHaveBeenCalled();
  });
  it('shows the service\'s refusal and keeps what is saved', async () => {
    showSettings('owner');
    vi.spyOn(api, 'setPreferences').mockRejectedValue(new Error('role approver may not change settings'));
    fireEvent.change(await spending(), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: /save defaults/i }));
    expect((await screen.findByRole('alert')).textContent).toContain('may not change settings');
  });
  it('shows them to an approver, who cannot change them', async () => {
    showSettings('approver', { ...defaults, require_documents_viewed: true });
    const box = await screen.findByRole('checkbox', { name: /read.*before.*approv/i }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(true);
    expect((await spending()).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /save defaults/i })).toBeNull();
    expect(screen.getByText(/only an owner/i)).toBeTruthy();
  });
});

describe('the agent and CI settings', () => {
  it('offers the models, and saves a different one with a different wait for CI', async () => {
    showSettings('owner');
    const save = vi.spyOn(api, 'setPreferences').mockResolvedValue({ ...defaults, agent_model: 'haiku', pipeline_wait_minutes: 10 });
    const model = await screen.findByLabelText(/model the agents use/i);
    expect(model.textContent).toBe('Sonnet');
    fireEvent.click(model);
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Haiku', 'Sonnet', 'Opus']);
    fireEvent.click(screen.getByRole('option', { name: 'Haiku' }));
    fireEvent.change(screen.getByLabelText(/wait for ci/i), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: /save defaults/i }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ agent_model: 'haiku', pipeline_wait_minutes: 10 }));
  });
  it('does not send a spending cap per agent run outside its bounds', async () => {
    showSettings('owner');
    const save = vi.spyOn(api, 'setPreferences').mockResolvedValue(defaults);
    fireEvent.change(await screen.findByLabelText(/one agent run may spend/i), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: /save defaults/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/between 0\.1 and 50/);
    expect(save).not.toHaveBeenCalled();
  });
});

describe('the limits chosen when an iteration starts', () => {
  const workspaces = [{ id: 'w1', name: 'Payments', oracle_profile: null, created_at: '' }] as unknown as Workspace[];
  async function toStepTwo(values: Preferences = defaults) {
    vi.spyOn(api, 'capabilities').mockResolvedValue({ live: false });
    vi.spyOn(api, 'settings').mockResolvedValue(settings);
    vi.spyOn(api, 'preferences').mockResolvedValue(values);
    const create = vi.spyOn(api, 'createIteration').mockResolvedValue({ job_id: 'j', iteration_id: 'I-0001', revision: 1 });
    const created = vi.fn();
    render(<NewIterationWizard role="owner" workspaces={workspaces} onCreated={created} onClose={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Saved links' } });
    fireEvent.change(screen.getByLabelText('Requirements'), { target: { value: 'People can save links.' } });
    return { create, created };
  }
  it('a new product is named here, and its workspace is made with the iteration, once', async () => {
    vi.spyOn(api, 'capabilities').mockResolvedValue({ live: false });
    vi.spyOn(api, 'settings').mockResolvedValue(settings);
    vi.spyOn(api, 'preferences').mockResolvedValue(defaults);
    const workspace = vi.spyOn(api, 'createWorkspace').mockResolvedValue({ id: 'w9', name: 'Expense claims' } as Workspace);
    const create = vi.spyOn(api, 'createIteration').mockRejectedValueOnce(new Error('try again')).mockResolvedValue({ job_id: 'j', iteration_id: 'I-0001', revision: 1 });
    const created = vi.fn();
    render(<NewIterationWizard role="owner" workspaces={workspaces} onCreated={created} onClose={() => undefined} />);
    fireEvent.click(screen.getByLabelText('Product'));
    fireEvent.click(screen.getByRole('option', { name: 'A new product' }));
    const name = screen.getByLabelText(/^Name of the new product/);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('alert').textContent).toMatch(/a name/);
    fireEvent.change(name, { target: { value: 'payments' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('alert').textContent).toMatch(/called Payments already/);
    fireEvent.change(name, { target: { value: 'Expense claims' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Claims' } });
    fireEvent.change(screen.getByLabelText('Requirements'), { target: { value: 'People claim expenses.' } });
    expect(workspace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Create iteration' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/try again/);
    fireEvent.click(screen.getByRole('button', { name: 'Create iteration' }));
    await waitFor(() => expect(created).toHaveBeenCalledWith('I-0001'));
    expect(workspace).toHaveBeenCalledTimes(1);
    expect(create.mock.calls.map(([input]) => (input as { workspace_id: string }).workspace_id)).toEqual(['w9', 'w9']);
  });
  it('a click outside closes an untouched form, and not one with a changed limit or a described defect', async () => {
    vi.spyOn(api, 'capabilities').mockResolvedValue({ live: false });
    vi.spyOn(api, 'preferences').mockResolvedValue(defaults);
    vi.spyOn(api, 'settings').mockResolvedValue(settings);
    const onClose = vi.fn();
    render(<NewIterationWizard role="owner" workspaces={workspaces} onCreated={() => undefined} onClose={onClose} />);
    const outside = () => fireEvent.click(screen.getByRole('presentation'));
    fireEvent.click(screen.getByRole('radio', { name: /^Fix/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByText(/limits for this iteration/i));
    outside();
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText(/spending per iteration/i), { target: { value: '4' } });
    outside();
    fireEvent.click(screen.getByRole('button', { name: 'Use the defaults' }));
    fireEvent.change(screen.getByLabelText('Defect ID'), { target: { value: 'BUG-1' } });
    outside();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('starts from the global defaults and sends nothing extra when they are left alone', async () => {
    const { create } = await toStepTwo({ ...defaults, iteration_budget_usd: 6 });
    fireEvent.click(await screen.findByText(/limits for this iteration/i));
    expect((screen.getByLabelText(/spending per iteration/i) as HTMLInputElement).value).toBe('6');
    fireEvent.click(screen.getByRole('button', { name: 'Create iteration' }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]?.[0]).not.toHaveProperty('limits');
  });
  it('sends only the values that were changed', async () => {
    const { create } = await toStepTwo();
    fireEvent.click(await screen.findByText(/limits for this iteration/i));
    fireEvent.change(screen.getByLabelText(/attempts at a phase that fails/i), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /read.*before.*approv/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Create iteration' }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]?.[0]).toMatchObject({ limits: { max_job_attempts: 5, require_documents_viewed: true } });
    expect((create.mock.calls[0]?.[0] as { limits: object }).limits).not.toHaveProperty('iteration_budget_usd');
  });
  it('can go back to the defaults', async () => {
    await toStepTwo();
    fireEvent.click(await screen.findByText(/limits for this iteration/i));
    const attempts = screen.getByLabelText(/attempts at a phase that fails/i) as HTMLInputElement;
    fireEvent.change(attempts, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /use the defaults/i }));
    fireEvent.click(await screen.findByText(/limits for this iteration/i));
    expect((screen.getByLabelText(/attempts at a phase that fails/i) as HTMLInputElement).value).toBe('3');
  });
  it('refuses a value outside the bounds before anything is created', async () => {
    const { create } = await toStepTwo();
    fireEvent.click(await screen.findByText(/limits for this iteration/i));
    fireEvent.change(screen.getByLabelText(/unattended implementation passes/i), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create iteration' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/between 1 and 3/);
    expect(create).not.toHaveBeenCalled();
  });
});
