import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { OracleReadinessPanel } from '../src/components/OracleReadinessPanel.tsx';
import type { OracleReadiness } from '../src/types.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const profile = { profile_id: 'free-test', oracle_version: '23ai Free', service_name: 'FREEPDB1', environment: 'test', schema_ref: 'APP_TEST' };
const blocked: OracleReadiness = { database_engine: 'oracle', status: 'BLOCKED', profile, reasons: ['No connection or migration test has run against this profile.'], checked_at: null };
const ready: OracleReadiness = { database_engine: 'oracle', status: 'READY', profile, reasons: [], checked_at: '2026-12-18T10:00:00.000Z' };

const common = { name: 'Links', shared: { oracle_version: '23ai Free', service_name: 'FREEPDB1', environment: 'test' as const }, onOpenSettings: () => undefined };

describe('the Oracle readiness panel', () => {
  it('offers the check to an owner when a profile is linked, and shows READY after it passes', async () => {
    vi.spyOn(api, 'readiness').mockResolvedValue(blocked);
    const run = vi.spyOn(api, 'runOracleCheck').mockResolvedValue(ready);
    render(<OracleReadinessPanel {...common} workspaceId="w1" role="owner" />);
    fireEvent.click(await screen.findByRole('button', { name: /test the connection/i }));
    await waitFor(() => expect(screen.getByText('Ready')).toBeTruthy());
    expect(run).toHaveBeenCalledWith('w1');
    expect(screen.getByText(/last tested/i)).toBeTruthy();
  });
  it('shows why a failed check failed and keeps the button for another try', async () => {
    vi.spyOn(api, 'readiness').mockResolvedValue(blocked);
    vi.spyOn(api, 'runOracleCheck').mockResolvedValue({ ...blocked, checked_at: '2026-12-18T10:00:00.000Z', reasons: ['The last check failed: ORA-12541: no listener'] });
    render(<OracleReadinessPanel {...common} workspaceId="w1" role="operator" />);
    fireEvent.click(await screen.findByRole('button', { name: /test the connection/i }));
    expect(await screen.findByText(/ORA-12541: no listener/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /test the connection/i })).toBeTruthy();
  });
  it('says the check is running, and cannot be started twice meanwhile', async () => {
    vi.spyOn(api, 'readiness').mockResolvedValue(blocked);
    let finish: (r: OracleReadiness) => void = () => {};
    const run = vi.spyOn(api, 'runOracleCheck').mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<OracleReadinessPanel {...common} workspaceId="w1" role="owner" />);
    fireEvent.click(await screen.findByRole('button', { name: /test the connection/i }));
    const busy = await screen.findByRole('button', { name: /testing/i });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(busy);
    expect(run).toHaveBeenCalledTimes(1);
    finish(ready);
    await waitFor(() => expect(screen.getByText('Ready')).toBeTruthy());
  });
  it('shows an error when the check could not be run at all', async () => {
    vi.spyOn(api, 'readiness').mockResolvedValue(blocked);
    vi.spyOn(api, 'runOracleCheck').mockRejectedValue(new Error('The Oracle check is not available on this service.'));
    render(<OracleReadinessPanel {...common} workspaceId="w1" role="owner" />);
    fireEvent.click(await screen.findByRole('button', { name: /test the connection/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/not available on this service/);
  });
  it('does not offer the check to a viewer or an approver', async () => {
    vi.spyOn(api, 'readiness').mockResolvedValue(blocked);
    render(<OracleReadinessPanel {...common} workspaceId="w1" role="viewer" />);
    await screen.findByText('Blocked');
    expect(screen.queryByRole('button', { name: /test the connection/i })).toBeNull();
  });
  it('lets an operator describe the database, and sends no password', async () => {
    vi.spyOn(api, 'readiness').mockResolvedValue({ ...blocked, status: 'NOT_CONFIGURED', profile: null, reasons: ['No Oracle profile is linked to this workspace.'] });
    const link = vi.spyOn(api, 'linkDatabase').mockResolvedValue(blocked);
    render(<OracleReadinessPanel {...common} workspaceId="w1" role="operator" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add the schema' }));
    for (const [label, value] of [['Schema', 'APP_TEST'], ['Where the password is kept', 'os-keychain:oracle-test']] as const) {
      fireEvent.change(screen.getByLabelText(new RegExp(`^${label}`)), { target: { value } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Save database' }));
    await screen.findByText('Blocked');
    expect(link).toHaveBeenCalledWith('w1', { schema_ref: 'APP_TEST', credential_ref: 'os-keychain:oracle-test' });
    expect(screen.queryByRole('button', { name: 'Save database' })).toBeNull();
  });
  it('keeps what was typed when saving is refused', async () => {
    vi.spyOn(api, 'readiness').mockResolvedValue(blocked);
    vi.spyOn(api, 'linkDatabase').mockRejectedValue(new Error('credential_ref: credentials are referenced, never embedded'));
    render(<OracleReadinessPanel {...common} workspaceId="w1" role="owner" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change the schema' }));
    fireEvent.change(screen.getByLabelText(/^Schema/), { target: { value: 'NEW' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Oracle database' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/never embedded/);
    expect((screen.getByLabelText(/^Schema/) as HTMLInputElement).value).toBe('NEW');
  });
  it('does not offer to change it to a viewer', async () => {
    vi.spyOn(api, 'readiness').mockResolvedValue(blocked);
    render(<OracleReadinessPanel {...common} workspaceId="w1" role="viewer" />);
    await screen.findByText('Blocked');
    expect(screen.queryByRole('button', { name: /schema/ })).toBeNull();
  });
  it('changes only the schema when the credential is left empty', async () => {
    vi.spyOn(api, 'readiness').mockResolvedValue(blocked);
    const link = vi.spyOn(api, 'linkDatabase').mockResolvedValue(blocked);
    render(<OracleReadinessPanel {...common} workspaceId="w1" role="owner" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change the schema' }));
    fireEvent.change(screen.getByLabelText(/^Schema/), { target: { value: 'NEW' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save database' }));
    await waitFor(() => expect(link).toHaveBeenCalledWith('w1', { schema_ref: 'NEW' }));
  });
  it('sends the person to Settings while no server is described', async () => {
    vi.spyOn(api, 'readiness').mockResolvedValue({ ...blocked, status: 'NOT_CONFIGURED', profile: null });
    const go = vi.fn();
    render(<OracleReadinessPanel workspaceId="w1" name="Links" role="owner" shared={null} onOpenSettings={go} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Oracle settings' }));
    expect(go).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Add the schema' })).toBeNull();
  });
  it('does not offer the check when no profile is linked', async () => {
    vi.spyOn(api, 'readiness').mockResolvedValue({ database_engine: 'oracle', status: 'NOT_CONFIGURED', profile: null, reasons: ['No Oracle profile is linked to this workspace.'], checked_at: null });
    render(<OracleReadinessPanel {...common} workspaceId="w1" role="owner" />);
    await screen.findByText('Not configured');
    expect(screen.queryByRole('button', { name: /test the connection/i })).toBeNull();
  });
});
