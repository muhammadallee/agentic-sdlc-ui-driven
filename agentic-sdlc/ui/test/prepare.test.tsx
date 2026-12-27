import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { parseCommands, showCommands } from '../src/commands.ts';
import { ChecksForm } from '../src/components/ChecksForm.tsx';
import { PreparePanel } from '../src/components/PreparePanel.tsx';
import { buildFlow, progress } from '../src/flow.ts';
import type { ChecksView, Iteration, IterationWork, PhaseName, Role, SetupRow } from '../src/types.ts';

const names = ['requirements', 'specify', 'clarify_apply', 'architecture_assess', 'architecture_design', 'planning', 'implementation', 'verification', 'merge'] as PhaseName[];
const approved = { status: 'APPROVED', actor_id: 'ali', timestamp: '2026-12-20T00:00:00Z' } as never;
const iteration = (over: Partial<Iteration> = {}) => ({
  id: 'I-0001', workspace_id: 'w1', flow: 'feature', mode: 'live', state: 'WAITING_CLARIFICATION', waiting_for: 'build_setup', revision: 9, gate: null, gates: { G1: approved, G4: approved }, questions: null, blocker: null, passes: { used: 0, max: 3 },
  phases: Object.fromEntries(names.map((n) => [n, { status: 'PENDING', generation: 1, error: null }])), ...over,
} as unknown as Iteration);
const work = { budget: { limit_usd: 10, spent_usd: 3.5 }, runs: [], attempts: [], packages: [{ id: 'WP-1', title: 'x', repository: 'backend' }, { id: 'WP-2', title: 'y', repository: 'frontend' }] } as IterationWork;
const row = (over: Partial<SetupRow>): SetupRow => ({ id: 'gitlab', group: 'projects', fix: 'gitlab', ok: true, label: 'GitLab projects', detail: '', ...over });
const checks: ChecksView = { role: 'frontend', remote: null, answer: null, decided_by: null, proposal: { install: [['npm', 'ci']], checks: [['npm', 'test']], place: { kind: 'container', image: 'node:22', runtime: 'docker' } } };
const act = vi.fn((fn: () => Promise<unknown>) => { void fn(); });
const show = (role: Role = 'owner') => render(<PreparePanel iteration={iteration()} iterations={[]} workspaceName="Shop" work={work} role={role} act={act} onOpenSettings={() => undefined} />);
beforeEach(() => { vi.spyOn(api, 'connections').mockResolvedValue({ gitlab: null, oracle: null } as never); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); act.mockClear(); });

describe('the prepare panel', () => {
  it('shows what is missing with one button each, and folds what passed', async () => {
    vi.spyOn(api, 'setup').mockResolvedValue([row({}), row({ id: 'token', label: 'GitLab token' }), row({ id: 'checks:frontend', group: 'checks', fix: 'checks', role: 'frontend', ok: false, label: 'Checks of the frontend', detail: 'Say how.' })]);
    show();
    expect(await screen.findByText('2 checks passed')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Set the checks: Checks of the frontend' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Projects' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Start build' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('does not start the build when the last row is settled', async () => {
    const missing = row({ id: 'checks:frontend', group: 'checks', fix: 'checks', role: 'frontend', ok: false, label: 'Checks of the frontend' });
    vi.spyOn(api, 'setup').mockResolvedValueOnce([missing]).mockResolvedValue([{ ...missing, ok: true }]);
    vi.spyOn(api, 'checks').mockResolvedValue([checks]);
    const save = vi.spyOn(api, 'setChecks').mockResolvedValue([checks]);
    const start = vi.spyOn(api, 'startBuild').mockResolvedValue({} as never);
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Set the checks/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith('w1', 'frontend', checks.proposal));
    expect(await screen.findByText(/Everything is in place\. It builds the backend and the frontend\. \$6\.50 of \$10\.00 is left\./)).toBeTruthy();
    expect(start).not.toHaveBeenCalled();
    const button = screen.getByRole('button', { name: 'Start build' }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    expect(start).toHaveBeenCalledWith('I-0001', 9);
  });
  it('lets a person who may not start work only look', async () => {
    vi.spyOn(api, 'setup').mockResolvedValue([row({})]);
    show('viewer');
    await screen.findByText('1 check passed');
    expect(screen.getByText('Everything is in place. It builds the backend and the frontend. $6.50 of $10.00 is left.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Start build' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('the checks form', () => {
  it('says what a mistake is, and offers this computer to an owner only', async () => {
    const save = vi.spyOn(api, 'setChecks');
    render(<ChecksForm workspaceId="w1" view={{ ...checks, proposal: { ...checks.proposal, place: { kind: 'this_computer' } } }} role="operator" onSaved={() => undefined} onClose={() => undefined} />);
    fireEvent.change(screen.getByLabelText(/Check commands/), { target: { value: 'npm test && npm run lint' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toMatch(/one command per line, without &&/);
    fireEvent.change(screen.getByLabelText(/Check commands/), { target: { value: 'npm test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toMatch(/container image/);
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('combobox', { name: 'Where they run' }));
    expect(screen.queryByRole('option', { name: 'Directly on this computer' })).toBeNull();
  });
});

describe('commands as text', () => {
  it.each([
    ['mvn -B  verify', [['mvn', '-B', 'verify']]],
    ['npm run "unit tests"\n\n npm ci ', [['npm', 'run', 'unit tests'], ['npm', 'ci']]],
    ["node -e 'a \"b\"'", [['node', '-e', 'a "b"']]],
    ['', []],
  ])('reads %j', (text, commands) => {
    expect(parseCommands(text)).toEqual(commands);
    expect(parseCommands(showCommands(commands))).toEqual(commands);
  });
  it('refuses a quotation mark that is not closed', () => expect(() => parseCommands('npm run "x')).toThrow(/not closed/));
});

describe('the prepare stage in the drawing', () => {
  const stage = (over: Partial<Iteration>) => buildFlow(iteration(over), null).stages.find((s) => s.id === 'prepare');
  it('stands between the plan and the build of a live iteration only', () => {
    const { stages, edges } = buildFlow(iteration(), null);
    expect(stages.map((s) => s.id).slice(-9, -6)).toEqual(['plan', 'prepare', 'backend']);
    expect(edges).toContainEqual({ from: 'prepare', to: 'backend', state: 'pending' });
    expect(stage({ mode: 'simulated' })).toBeUndefined();
  });
  it('waits for a person, and is done once the build was let through', () => {
    expect(stage({})).toMatchObject({ state: 'gate', badge: 'YOUR TURN' });
    expect(stage({ state: 'RUNNING', waiting_for: null, setup: { ready_for: 1, asked: false } })?.state).toBe('done');
    expect(stage({ state: 'WAITING_GATE', waiting_for: null, gates: {} })?.state).toBe('pending');
    const { steps, current } = progress(iteration());
    expect(steps.map((s) => s.label)).toContain('Prepare');
    expect(progress(iteration({ gates: { G1: approved, G2: approved, G3: approved, G4: approved } })).steps[progress(iteration({ gates: { G1: approved, G2: approved, G3: approved, G4: approved } })).current]?.label).toBe('Prepare');
    expect(current).toBeGreaterThan(-1);
  });
});
