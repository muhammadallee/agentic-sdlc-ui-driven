import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { GateDialog } from '../src/components/GateDialog.tsx';
import { ServiceDecisionPanel } from '../src/components/ServiceDecisionPanel.tsx';
import { ServicesView } from '../src/components/ServicesView.tsx';
import { operationsOf } from '../src/openapi.ts';
import { NewIterationWizard } from '../src/components/NewIterationWizard.tsx';
import type { Iteration, Policy, Role, ServiceDecision, ServiceDetail, ServiceFit, Workspace } from '../src/types.ts';

const contract = {
  openapi: '3.1.0', info: { title: 'Orders', version: '1' }, security: [{ login: ['read'] }],
  paths: { '/orders': { post: { summary: 'Place an order', requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } }, responses: { 201: { description: 'Placed' } } }, get: { summary: 'All orders', security: [], responses: {} } } },
  components: { schemas: { Order: { type: 'object', required: ['lines'], properties: { lines: { type: 'array', items: { $ref: '#/components/schemas/Order' } }, note: { type: 'string', description: 'For the driver' } } } } },
};
const orders: ServiceDetail = {
  id: 'orders', revision: 4, name: 'Orders', description: 'Keeps orders.', capabilities: ['Find an order'], security: 'A bearer token.', directory: '', contract_path: 'openapi.json', workspace_id: 'w1', workspace_name: 'Shop', simulated: false,
  repository_url: 'git@gitlab.com:acme/orders.git', gitlab_project_url: 'https://gitlab.com/acme/orders', urls: [], history: [{ change: 'created', at: '2026-12-01T00:00:00Z', iteration_id: 'I-0001', title: 'Orders' }],
  endpoints: [{ method: 'POST', path: '/orders', summary: 'Place an order' }], security_schemes: ['login: OAuth 2 (clientCredentials)'], servers: [], contract_version: 2, updated_at: '', contract,
  versions: [{ version: 2, source: 'code', iteration_id: 'I-0001', created_at: '2026-12-01T00:00:00Z' }, { version: 1, source: 'design', iteration_id: 'I-0001', created_at: '2026-12-01T00:00:00Z' }],
};
const billing: ServiceDetail = { ...orders, id: 'billing', name: 'Billing', workspace_id: 'w2', workspace_name: 'Finance', description: 'Sends invoices.', capabilities: [], endpoints: [] };
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const catalogue = () => { vi.spyOn(api, 'services').mockResolvedValue([orders, billing]); vi.spyOn(api, 'service').mockImplementation((id) => Promise.resolve(id === 'orders' ? orders : billing)); };

it('reads payloads through references, and stops at a schema that contains itself', () => {
  const [get, post] = operationsOf(contract);
  expect(get?.security).toBe('Open to everyone');
  expect(post?.security).toBe('login (read)');
  expect(post?.payloads[0]).toMatchObject({ title: 'Request', media: 'application/json, Order' });
  expect(post?.payloads[0]?.fields.slice(0, 2)).toMatchObject([{ name: 'lines', type: 'list of Order', required: true, depth: 0 }, { name: 'lines', depth: 1 }]);
  expect(Math.max(...(post?.payloads[0]?.fields ?? []).map((f) => f.depth))).toBe(2);
});
it.each([[null], [{}], [{ paths: { '/x': { get: null, post: 'no' } } }], [{ paths: { '/x': { get: { requestBody: { $ref: '#/a' }, parameters: 'no', responses: { 200: null } } } }, a: { $ref: '#/a' } }]])('does not trip over an odd document', (odd) => expect(() => operationsOf(odd)).not.toThrow());

it('shows a service with its addresses, security and payloads, and finds others by endpoint or word', async () => {
  catalogue();
  render(<ServicesView role="viewer" changed={0} iterations={[]} onOpenIteration={() => undefined} />);
  const page = within(await screen.findByRole('article', { name: 'Orders' }));
  expect(page.getByRole('link', { name: 'https://gitlab.com/acme/orders' })).toBeTruthy();
  // Not a web address, so it is text and no link.
  expect(page.queryByRole('link', { name: /git@/ })).toBeNull();
  expect(page.getByText('login: OAuth 2 (clientCredentials)')).toBeTruthy();
  expect(page.getByRole('link', { name: 'Download OpenAPI' }).getAttribute('href')).toBe('/api/v1/services/orders/openapi?version=2');
  fireEvent.click(page.getByRole('button', { name: /POST/ }));
  expect(page.getAllByText('For the driver').length).toBeGreaterThan(0);
  expect((page.getByRole('button', { name: 'Edit' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Find a service or an endpoint'), { target: { value: 'invoices' } });
  expect(await screen.findByRole('article', { name: 'Billing' })).toBeTruthy();
  expect(within(screen.getByRole('navigation', { name: 'Services' })).getAllByRole('button')).toHaveLength(1);
});

it('sends only what was changed, and says what is wrong at the top', async () => {
  catalogue();
  const edit = vi.spyOn(api, 'editService').mockResolvedValue({ ...orders, revision: 5 });
  render(<ServicesView role="owner" changed={0} iterations={[]} onOpenIteration={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText(/Where it runs/), { target: { value: 'https://only-an-address' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
  expect(dialog.getByRole('alert').textContent).toContain('needs a name and an address');
  fireEvent.change(dialog.getByLabelText(/Where it runs/), { target: { value: 'User test https://test.example.com' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(edit).toHaveBeenCalledWith('orders', { expected_revision: 4, urls: [{ name: 'User test', url: 'https://test.example.com' }] }));
});

const advice: ServiceFit = { action: 'enhance', service_id: 'orders', new_name: null, rationale: 'It owns orders.', considered: [{ service_id: 'billing', reason: 'It only sends invoices.' }] };
const at = { id: 'I-0009', workspace_id: 'w1', revision: 7, flow: 'feature', phases: {} } as unknown as Iteration;
const panel = (fit: ServiceFit, over: { iteration?: Partial<Iteration>; earlier?: ServiceDecision; iterations?: Iteration[]; role?: Role } = {}) => {
  catalogue();
  const decide = vi.fn();
  render(<ServiceDecisionPanel iteration={{ ...at, ...over.iteration }} service={{ recommendation: fit, decision: null, ...(over.earlier ? { earlier: over.earlier } : {}) }} iterations={over.iterations ?? []} role={over.role ?? 'owner'} onDecide={decide} />);
  return decide;
};
it('follows the advice with one click, and shows what it rests on', async () => {
  const busy = { id: 'I-0004', title: 'Order export', state: 'RUNNING', service: { decision: { service: { id: 'orders' } } } } as unknown as Iteration;
  const decide = panel({ ...advice, existing_endpoints: ['POST /orders'], new_endpoints: ['GET /orders/export'], coverage: [{ requirement: 'REQ-001', fit: 'adds', note: 'An export.' }, { requirement: 'REQ-002', fit: 'elsewhere', note: 'Sends mail.' }], follow_ups: [{ service_id: 'billing', title: 'Mail it', reason: 'Billing sends mail.' }] }, { iterations: [busy, { ...busy, id: 'I-0003', state: 'COMPLETED' } as Iteration] });
  const follow = await screen.findByRole('button', { name: 'Extend Orders' });
  for (const text of ['1 of 2 fit here.', 'GET /orders/export', 'Order export', 'Mail it']) expect(screen.getByText(text, { exact: false })).toBeTruthy();
  expect(screen.queryByText('I-0003')).toBeNull();
  expect(screen.queryByRole('radio')).toBeNull();
  fireEvent.click(follow);
  expect(decide).toHaveBeenCalledWith({ action: 'enhance', service_id: 'orders' }, 7);
});
it('another choice needs a reason', async () => {
  const decide = panel(advice, { iteration: { workspace_id: 'w2' }, role: 'approver' });
  expect(await screen.findByText(/The iteration moves there/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Choose differently' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Build a new service' }));
  fireEvent.change(screen.getByLabelText('Name of the new service'), { target: { value: 'Returns' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm this choice' }));
  expect(screen.getByRole('alert').textContent).toContain('Say why');
  expect(decide).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Why this differs/), { target: { value: 'Another team.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm this choice' }));
  expect(decide).toHaveBeenCalledWith({ action: 'new', name: 'Returns', reason: 'Another team.' }, 7);
});
it('says so when the requirements speak against an earlier decision, which can be kept with a reason', async () => {
  const decide = panel(advice, { earlier: { action: 'new', name: 'Returns', reason: null, followed_advice: true, actor_id: 'ali', timestamp: '' } });
  expect(await screen.findByText(/You decided to build a new service, Returns/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Keep the earlier decision' }));
  fireEvent.change(screen.getByLabelText(/Why this differs/), { target: { value: 'Still right.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm this choice' }));
  expect(decide).toHaveBeenCalledWith({ action: 'new', name: 'Returns', reason: 'Still right.' }, 7);
});
describe('with the requirements at G1', () => {
  const policy = { gates: { G1: { title: 'Requirements', skippable: true, skip_forbidden_reason: null, fix_targets: ['requirements'] } } } as unknown as Policy;
  function g1(service: Partial<NonNullable<Iteration['service']>>, over: Partial<Iteration> = {}) {
    catalogue();
    vi.spyOn(api, 'gateViews').mockResolvedValue({ gate: 'G1', required: false, documents: [] });
    const decide = vi.fn();
    const iteration = { ...at, state: 'WAITING_GATE', gate: { id: 'G1', opened_at: '', artifact_hashes: {} }, gates: {}, phases: { service_check: { status: 'SUCCEEDED' } }, service: { recommendation: advice, decision: null, ...service }, ...over } as unknown as Iteration;
    render(<GateDialog iteration={iteration} policy={policy} role="owner" onDecide={decide} onClose={() => undefined} />);
    return decide;
  }
  const approve = async () => { const b = await screen.findByRole('button', { name: /Approve/ }); await waitFor(() => expect((b as HTMLButtonElement).disabled).toBe(false)); fireEvent.click(b); };
  it('approving follows the advice that is shown', async () => {
    const decide = g1({});
    expect(await screen.findByText('Extend Orders')).toBeTruthy();
    await approve();
    expect(decide).toHaveBeenCalledWith({ action: 'APPROVE' }, 7);
  });
  it('another place needs a reason, and a second service says in which folder it goes', async () => {
    const decide = g1({});
    fireEvent.click(await screen.findByRole('button', { name: 'Choose differently' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Build a new service' }));
    fireEvent.change(screen.getByLabelText('Name of the new service'), { target: { value: 'Order Returns' } });
    expect(await screen.findByText('services/order-returns')).toBeTruthy();
    await approve();
    expect(screen.getAllByRole('alert').map((a) => a.textContent).join()).toContain('Say why');
    expect(decide).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Why this differs/), { target: { value: 'Another team.' } });
    await approve();
    expect(decide).toHaveBeenCalledWith({ action: 'APPROVE', service: { action: 'new', name: 'Order Returns', reason: 'Another team.' } }, 7);
  });
  it('keeps what was decided before, and following the advice again is possible', async () => {
    const decide = g1({ decision: { action: 'new', name: 'Returns', reason: 'Another team.', followed_advice: false, actor_id: 'ali', timestamp: '' } });
    expect(await screen.findByText('Build a new service, Returns')).toBeTruthy();
    await approve();
    expect(decide).toHaveBeenCalledWith({ action: 'APPROVE' }, 7);
  });
  it('says nothing about services when the requirements need none', async () => {
    g1({}, { phases: { service_check: { status: 'SKIPPED' } } as unknown as Iteration['phases'] });
    await screen.findByRole('button', { name: /Approve/ });
    expect(screen.queryByText('Where this belongs')).toBeNull();
  });
});
it('a role that may not decide can only read', () => {
  panel({ ...advice, action: 'none', service_id: null }, { role: 'operator' });
  expect((screen.getByRole('button', { name: 'Change no service' }) as HTMLButtonElement).disabled).toBe(true);
});

it('the creation dialog offers the services that fit, and starts where the code of the chosen one is', async () => {
  catalogue();
  vi.spyOn(api, 'capabilities').mockResolvedValue({ live: false });
  vi.spyOn(api, 'settings').mockRejectedValue(new Error('no'));
  vi.spyOn(api, 'preferences').mockRejectedValue(new Error('no'));
  const create = vi.spyOn(api, 'createIteration').mockResolvedValue({ job_id: 'j', iteration_id: 'I-1', revision: 1 });
  const workspaces = [{ id: 'w1', name: 'Shop' }, { id: 'w2', name: 'Finance' }] as Workspace[];
  render(<NewIterationWizard role="owner" workspaces={workspaces} initialWorkspace="w1" onCreated={() => undefined} onClose={() => undefined} />);
  expect(screen.queryByRole('radio', { name: /Brownfield/ })).toBeNull();
  await waitFor(() => { fireEvent.click(screen.getByLabelText('Service it is about, if you know it')); expect(screen.getByRole('option', { name: /Billing/ })).toBeTruthy(); });
  fireEvent.click(screen.getByRole('option', { name: /Billing/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'T' } });
  fireEvent.change(screen.getByLabelText('Requirements'), { target: { value: 'R' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create iteration' }));
  await waitFor(() => expect(create.mock.calls[0]?.[0]).toMatchObject({ workspace_id: 'w2', service_id: 'billing', flow: 'feature' }));
});
