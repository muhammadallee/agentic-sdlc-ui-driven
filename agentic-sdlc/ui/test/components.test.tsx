import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { ClarifyDialog } from '../src/components/ClarifyDialog.tsx';
import { ArchitectureSelection } from '../src/components/ArchitectureSelection.tsx';
import { GateDialog } from '../src/components/GateDialog.tsx';
import type { Iteration, Policy, Recommendation } from '../src/types.ts';

const policy: Policy = {
  limits: { max_implementation_passes: 3, max_job_attempts: 3 },
  gates: {
    G0: { title: 'Baseline', skippable: false, skip_forbidden_reason: 'Baseline first.', fix_targets: ['discovery'] },
    G1: { title: 'Requirements', skippable: true, fix_targets: ['requirements'] },
    G2: { title: 'Specification', skippable: true, fix_targets: ['requirements', 'specify'] },
    G3: { title: 'Architecture', skippable: false, skip_forbidden_reason: 'Needs a human.', fix_targets: ['architecture_design'] },
    G4: { title: 'Planning', skippable: true, fix_targets: ['planning'] },
    G5: { title: 'Final implementation', skippable: false, skip_forbidden_reason: 'The final gate is mandatory.', fix_targets: ['implementation'] },
  },
};
function at(gate: 'G1' | 'G2' | 'G5', revision = 7): Iteration {
  return {
    id: 'I-0001', workspace_id: 'w', title: 'Bookmarks', flow: 'feature', requirements: 'r', state: 'WAITING_GATE', previous_state: null, revision,
    waiting_for: null, phases: {} as Iteration['phases'], passes: { used: 0, max: 3 }, gate: { id: gate, opened_at: '', artifact_hashes: { 'artifacts/I-0001/requirements.g1.md': 'abc' } },
    gates: {}, questions: null, architecture: null, blocker: null, updated_at: '',
  };
}
function gate(iteration: Iteration, role: 'owner' | 'viewer' = 'owner') {
  const onDecide = vi.fn();
  const view = render(<GateDialog iteration={iteration} policy={policy} role={role} onDecide={onDecide} onClose={() => {}} />);
  return { onDecide, view };
}
const click = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('GateDialog', () => {
  beforeEach(() => { vi.spyOn(api, 'gateViews').mockImplementation(() => Promise.resolve({ required: false, gate: 'G1', documents: [] })); });
  const ready = () => waitFor(() => expect(screen.getByRole('button', { name: /^approve/i })).toHaveProperty('disabled', false));
  it('shows Skip disabled on G5, with the policy reason', () => {
    gate(at('G5'));
    expect(screen.getByRole('button', { name: /^skip/i })).toHaveProperty('disabled', true);
    expect(screen.getByText('The final gate is mandatory.')).toBeTruthy();
  });
  it('approves with the revision the dialog was opened at', async () => {
    const { onDecide } = gate(at('G1', 7));
    await ready();
    click(/^approve/i);
    expect(onDecide).toHaveBeenCalledWith({ action: 'APPROVE' }, 7);
  });
  it('keeps the revision the person saw, even if the iteration moves on underneath', async () => {
    const { onDecide, view } = gate(at('G1', 7));
    await ready();
    view.rerender(<GateDialog iteration={at('G1', 12)} policy={policy} role="owner" onDecide={onDecide} onClose={() => {}} />);
    click(/^approve/i);
    expect(onDecide).toHaveBeenCalledWith({ action: 'APPROVE' }, 7);
  });
  it('shows what the work needs and why, and sends another answer back with the reason', async () => {
    const scope: Iteration['scope'] = { builds: 'both', decided_by: 'requirements', reason: 'r', because: { backend: 'REQ-001: Save a link.', frontend: 'REQ-002: A page.' }, data: { need: 'new', because: 'REQ-001: Save a link.', decided_by: 'requirements' } };
    const { onDecide } = gate({ ...at('G1'), scope });
    const needs = screen.getByRole('region', { name: 'What it needs' });
    for (const text of ['Backend: yes', 'REQ-002: A page.', 'Data: new data', 'database administrator']) expect(needs.textContent).toContain(text);
    click(/^change what it needs/i);
    fireEvent.click(screen.getByRole('checkbox', { name: 'A frontend' }));
    type(/what needs to change/i, 'Only an API.');
    click(/^send fix/i);
    expect(onDecide).toHaveBeenCalledWith({ action: 'FIX', comment: 'Only an API.', target_phase: 'requirements', needs: { builds: 'backend', data: 'new' } }, 7);
  });
  it('always leaves a backend or a frontend, and a page keeps no data', () => {
    const scope: Iteration['scope'] = { builds: 'backend', decided_by: 'requirements', reason: 'r', data: { need: 'new', because: '', decided_by: 'requirements' } };
    const { onDecide } = gate({ ...at('G1'), scope });
    click(/^change what it needs/i);
    fireEvent.click(screen.getByRole('checkbox', { name: 'A backend' }));
    expect(screen.getByRole('checkbox', { name: 'A frontend' })).toHaveProperty('checked', true);
    expect(screen.queryByLabelText('Data')).toBeNull();
    type(/what needs to change/i, 'Only a page.');
    click(/^send fix/i);
    expect(onDecide).toHaveBeenCalledWith({ action: 'FIX', comment: 'Only a page.', target_phase: 'requirements', needs: { builds: 'frontend', data: 'none' } }, 7);
  });
  it('a design that needs data after all goes back with the correction filled in', async () => {
    const scope: Iteration['scope'] = { builds: 'backend', decided_by: 'requirements', reason: 'r', data: { need: 'none', because: '', decided_by: 'requirements' } };
    const { onDecide } = gate({ ...at('G2'), scope, correction: { gate: 'G2', target_phase: 'requirements', comment: 'REQ-002 asks for a history.' } });
    await screen.findByText(/this design needs some/);
    expect(screen.getByRole('button', { name: /^approve/i })).toHaveProperty('disabled', true);
    click(/^go back to the requirements/i);
    click(/^send fix/i);
    expect(onDecide).toHaveBeenCalledWith({ action: 'FIX', comment: 'REQ-002 asks for a history.', target_phase: 'requirements', needs: { builds: 'backend', data: 'new' } }, 7);
  });
  it('a change to an existing table is approved by its name', async () => {
    const changing = { ...at('G1'), gate: { ...at('G1').gate, id: 'G3' }, tables: { shared: 'yes', found: null, approved: null }, table_changes: { phase: 'architecture_design', changes: [{ table: 'ORDERS', change: 'Add a column STATE.', why: 'REQ-001' }, { table: 'LOGS', change: 'Drop it.', why: 'REQ-002' }] } } as Iteration;
    vi.spyOn(api, 'gateViews').mockResolvedValue({ required: false, gate: 'G3', documents: [] });
    const { onDecide } = gate(changing);
    await screen.findByText(/Another system uses this schema/);
    const button = screen.getByRole('button', { name: /^approve/i });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Approve the change to ORDERS' }));
    expect(button).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Approve the change to LOGS' }));
    await waitFor(() => expect(button).toHaveProperty('disabled', false));
    fireEvent.click(button);
    expect(onDecide).toHaveBeenCalledWith({ action: 'APPROVE', tables: ['ORDERS', 'LOGS'] }, 7);
  });
  it('will not send a Fix without a comment', () => {
    const { onDecide } = gate(at('G2'));
    click(/^request fix/i);
    click(/^send fix/i);
    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/comment/i);
  });
  it('sends a Fix with its target phase', () => {
    const { onDecide } = gate(at('G2'));
    click(/^request fix/i);
    type(/what needs to change/i, 'Tags are missing');
    fireEvent.click(screen.getByLabelText(/send back to/i));
    fireEvent.click(screen.getByRole('option', { name: 'Requirements' }));
    click(/^send fix/i);
    expect(onDecide).toHaveBeenCalledWith({ action: 'FIX', comment: 'Tags are missing', target_phase: 'requirements' }, 7);
  });
  it('will not Skip until rationale, risk and compensating control are all given', () => {
    const { onDecide } = gate(at('G1'));
    click(/^skip/i);
    type(/rationale/i, 'spike');
    type(/risk/i, 'rework');
    click(/^confirm skip/i);
    expect(onDecide).not.toHaveBeenCalled();
    type(/compensating control/i, 'review at G2');
    click(/^confirm skip/i);
    expect(onDecide).toHaveBeenCalledWith({ action: 'SKIP', rationale: 'spike', risk: 'rework', compensating_control: 'review at G2' }, 7);
  });
  it('gives a viewer no way to decide', () => {
    gate(at('G1'), 'viewer');
    for (const name of [/^approve/i, /^request fix/i, /^skip/i]) expect(screen.getByRole('button', { name })).toHaveProperty('disabled', true);
  });
});

const opt = (id: string, label: string) => ({ id, label, fits: `${label} fits`, tradeoff: `${label} costs` });
const recommendation: Recommendation = {
  simulated: true, requirements_revision: 'x', missing_information: ['Peak load is unknown.'],
  backend: { recommended: 'feature_based', rationale: 'b', evidence: ['REQ-001'], dependency_rules: [], options: [opt('feature_based', 'Feature-based'), opt('clean', 'Clean Architecture')] },
  topology: { recommended: 'modular_monolith', rationale: 't', options: [opt('modular_monolith', 'Modular monolith'), opt('microservices', 'Microservices')] },
  patterns: { recommended: [], options: [opt('cqrs', 'CQRS')] },
  frontend: { recommended: 'feature_based_spa', rationale: 'f', evidence: [], dependency_rules: [], options: [opt('feature_based_spa', 'Feature-based SPA'), opt('feature_sliced', 'Feature-Sliced Design')] },
};
function architecture(given = recommendation) {
  const onSelect = vi.fn();
  render(<ArchitectureSelection recommendation={given} revision={9} role="owner" onSelect={onSelect} />);
  return onSelect;
}

describe('ArchitectureSelection', () => {
  it('preselects the recommendation but does not submit it by itself', () => {
    const onSelect = architecture();
    expect(screen.queryAllByRole('radio')).toEqual([]);
    click(/^choose differently/i);
    expect(screen.getByRole('radio', { name: /^Feature-based(?! SPA)/ })).toHaveProperty('checked', true);
    expect(onSelect).not.toHaveBeenCalled();
  });
  it('confirms the defaults without asking for a rationale', () => {
    const onSelect = architecture();
    click(/^use this architecture/i);
    expect(onSelect).toHaveBeenCalledWith({ backend: { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] }, frontend: { organization: 'feature_based_spa' } }, 9);
  });
  it('requires a rationale once anything differs', () => {
    const onSelect = architecture();
    click(/^choose differently/i);
    fireEvent.click(screen.getByRole('radio', { name: /^Clean Architecture/ }));
    click(/^confirm architecture/i);
    expect(onSelect).not.toHaveBeenCalled();
    type(/why this differs/i, 'Rich domain rules');
    click(/^confirm architecture/i);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ rationale: 'Rich domain rules', backend: expect.objectContaining({ organization: 'clean' }) }), 9);
  });
  it('says what is recommended for each part, why, and one drawback, with what is unknown as a quiet line', () => {
    architecture();
    for (const text of ['Feature-based', 'b', 'Drawback: Feature-based costs.', 'Modular monolith', 't', 'Feature-based SPA', 'Not known yet: Peak load is unknown.']) expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText('Clean Architecture')).toBeNull();
  });
  it('goes back to the recommendation and forgets what was chosen', () => {
    const onSelect = architecture();
    click(/^choose differently/i);
    fireEvent.click(screen.getByRole('radio', { name: /^Clean Architecture/ }));
    click(/^back to the recommendation/i);
    click(/^use this architecture/i);
    expect(onSelect).toHaveBeenCalledWith({ backend: { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] }, frontend: { organization: 'feature_based_spa' } }, 9);
  });
  it('offers no database engine choice', () => {
    architecture();
    expect(screen.queryByText(/postgres|mysql|h2\b/i)).toBeNull();
    expect(screen.getByText(/Oracle Database/)).toBeTruthy();
  });
  it('asks only about the part that is built', () => {
    const api = { ...recommendation };
    delete api.frontend;
    const onSelect = architecture(api);
    expect(screen.queryByRole('heading', { name: 'Frontend' })).toBeNull();
    click(/^use this architecture/i);
    expect(onSelect).toHaveBeenCalledWith({ backend: { organization: 'feature_based', topology: 'modular_monolith', optional_patterns: [] } }, 9);
  });
  it('asks nothing about a backend when only a user interface is built', () => {
    const ui = { ...recommendation };
    delete ui.backend;
    delete ui.topology;
    delete ui.patterns;
    const onSelect = architecture(ui);
    for (const name of ['Backend', 'Deployment', 'Optional patterns']) expect(screen.queryByRole('heading', { name })).toBeNull();
    click(/^use this architecture/i);
    expect(onSelect).toHaveBeenCalledWith({ frontend: { organization: 'feature_based_spa' } }, 9);
  });
  it('lets a person keep a change in the existing service without an explanation', () => {
    const onSelect = architecture({ ...recommendation, topology: { recommended: 'microservices', rationale: 't', options: [opt('existing', 'In the existing service'), opt('microservices', 'As a new microservice')] } });
    click(/^choose differently/i);
    fireEvent.click(screen.getByRole('radio', { name: 'In the existing service' }));
    click(/^confirm architecture/i);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ backend: expect.objectContaining({ topology: 'existing' }) }), 9);
  });
});

describe('ClarifyDialog', () => {
  it('sends no answer that is not on the screen', () => {
    const onAnswer = vi.fn();
    const question = { id: 'Q1', question: 'Who?', context: 'c', options: ['One', 'Two'], recommended: 'Three', answer: null };
    render(<ClarifyDialog iteration={at('G1')} question={question} role="owner" onAnswer={onAnswer} onDefer={() => undefined} onClose={() => undefined} />);
    click(/submit answer/i);
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: 'Two' }));
    click(/submit answer/i);
    expect(onAnswer).toHaveBeenCalledWith('Two', 7);
  });
  it('keeps an option apart from the answer in own words, whatever it is called', () => {
    const question = { id: 'Q1', question: 'Who?', context: 'c', options: ['Yes', '__other__'], recommended: '__other__', answer: null };
    render(<ClarifyDialog iteration={at('G1')} question={question} role="owner" onAnswer={() => undefined} onDefer={() => undefined} onClose={() => undefined} />);
    expect(screen.getAllByRole('radio', { name: 'Something else' })).toHaveLength(1);
    expect(screen.queryByLabelText('Your answer')).toBeNull();
  });
});
