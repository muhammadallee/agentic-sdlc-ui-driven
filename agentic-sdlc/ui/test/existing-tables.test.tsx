import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { ChangedTables, ExistingTablesPanel } from '../src/components/ExistingTables.tsx';
import type { Iteration, OracleReadiness, Role, TablesView } from '../src/types.ts';

const iteration = { id: 'I-0001', workspace_id: 'w1', revision: 9, tables: { shared: 'unknown', found: null, approved: null } } as unknown as Iteration;
const view = (over: Partial<TablesView> = {}): TablesView => ({
  shared: 'no', fingerprint: 'f1', read_at: '2026-12-27T10:00:00Z', approved: false, differences: [], migrations: null,
  structure: { schema: 'SHOP', tables: [{ name: 'ORDERS', columns: [{ name: 'ID', type: 'NUMBER(19)', nullable: false }], primary_key: ['ID'], unique: [], foreign_keys: [{ name: 'F', columns: ['ID'], references: 'CUSTOMERS' }] }] }, ...over,
});
const linked: OracleReadiness = { database_engine: 'oracle', status: 'READY', profile: { profile_id: 'p', oracle_version: '19c', service_name: 'APPDB', environment: 'test', schema_ref: 'SHOP', login_user: 'SHOP_READ' }, reasons: [], checked_at: null };
const act = vi.fn((fn: () => Promise<unknown>) => { void fn(); });
const panel = (role: Role = 'owner') => render(<ExistingTablesPanel iteration={iteration} workspaceName="Shop" role={role} act={act} onOpenSettings={() => undefined} />);
beforeEach(() => {
  vi.spyOn(api, 'connections').mockResolvedValue({ gitlab: null, oracle: null } as never);
  vi.spyOn(api, 'readiness').mockResolvedValue(linked);
  vi.spyOn(api, 'tables').mockResolvedValue({ tables: null });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); act.mockClear(); });

describe('looking at existing tables', () => {
  it('asks who else uses the schema before it reads, and approves what was read', async () => {
    const read = vi.spyOn(api, 'readTables').mockResolvedValue({ tables: view() });
    const approve = vi.spyOn(api, 'approveTables').mockResolvedValue({} as never);
    panel();
    const button = await screen.findByRole('button', { name: 'Read the tables' }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    expect(screen.getByText('SHOP_READ')).toBeTruthy();
    fireEvent.click(button);
    expect((await screen.findByRole('alert')).textContent).toMatch(/another system/);
    expect(read).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: 'I don’t know' }));
    fireEvent.click(button);
    expect(await screen.findByRole('heading', { name: 'SHOP: 1 table' })).toBeTruthy();
    expect(read).toHaveBeenCalledWith('I-0001', 'unknown');
    expect(screen.getByText(/created and changed: unknown/)).toBeTruthy();
    expect(screen.getByText('ID refers to CUSTOMERS')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Approve these tables' }));
    expect(approve).toHaveBeenCalledWith('I-0001', 'f1', false, 9);
  });
  it('needs a linked schema, and at least one table', async () => {
    vi.spyOn(api, 'readiness').mockResolvedValue({ ...linked, status: 'NOT_CONFIGURED', profile: null });
    vi.spyOn(api, 'tables').mockResolvedValue({ tables: view({ structure: { schema: 'SHOP', tables: [] } }) });
    panel();
    expect(await screen.findByText(/No table can be seen/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Read the tables again' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Approve these tables' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('is only to look at for a person who may not decide', async () => {
    vi.spyOn(api, 'tables').mockResolvedValue({ tables: view() });
    panel('viewer');
    expect((await screen.findByRole('button', { name: 'Approve these tables' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('tables that changed before the build', () => {
  it('shows what changed, and approves it with or without a new design', async () => {
    vi.spyOn(api, 'readTables').mockResolvedValue({ tables: view({ differences: ['ORDERS: there is a new column TOTAL, NUMBER.'] }) });
    const approve = vi.spyOn(api, 'approveTables').mockResolvedValue({} as never);
    const done = vi.fn();
    render(<ChangedTables iteration={iteration} role="owner" act={act} onDone={done} />);
    expect(await screen.findByText('ORDERS: there is a new column TOTAL, NUMBER.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Approve them and design again' }));
    expect(approve).toHaveBeenCalledWith('I-0001', 'f1', true, 9);
    await waitFor(() => expect(done).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Approve the tables as they are now' }));
    expect(approve).toHaveBeenLastCalledWith('I-0001', 'f1', false, 9);
  });
});
