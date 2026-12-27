import { act as reactAct, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { ManualFixPanel } from '../src/components/ManualFixPanel.tsx';
import type { Iteration, ManualFixRepository, RepositoryChange } from '../src/types.ts';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

const iteration = { id: 'I-0001', revision: 9, mode: 'live', passes: { used: 3, max: 3 }, findings: 'LinkList shows 2 links, expected 3 (src/LinkList.tsx)' } as unknown as Iteration;
const web = {
  project: 'https://gitlab.example.com/acme/web', branch: 'https://gitlab.example.com/acme/web/-/tree/feature-agentic/i-0001',
  edit: 'https://gitlab.example.com/acme/web/-/edit/feature-agentic/i-0001/', ide: 'https://gitlab.example.com/-/ide/project/acme/web/edit/feature-agentic/i-0001/-/',
};
const head = (c: string) => c.repeat(40);
const repository = (state: ManualFixRepository['state'], remote: string | null = head('a')): ManualFixRepository => ({ role: 'frontend', branch: 'feature-agentic/i-0001', local_head: head('a'), remote_head: remote, state, web });
const changes: RepositoryChange[] = [{ role: 'frontend', base: 'main', head: head('a'), files: [{ status: 'M', path: 'README.md' }, { status: 'A', path: 'src/LinkList.tsx' }], diff: '', truncated: false }];
const act = vi.fn((fn: () => Promise<unknown>) => void fn());

function show(status: ManualFixRepository[]) {
  const poll = vi.spyOn(api, 'manualFixStatus').mockResolvedValue(status);
  vi.spyOn(api, 'changes').mockResolvedValue(changes);
  render(<ManualFixPanel iteration={iteration} role="owner" act={act} />);
  return poll;
}
beforeEach(() => { act.mockClear(); });

it('says when the last pass brought an old failure back', () => {
  vi.spyOn(api, 'manualFixStatus').mockResolvedValue([]);
  vi.spyOn(api, 'changes').mockResolvedValue([]);
  render(<ManualFixPanel iteration={{ ...iteration, repeats_pass: 1 }} role="owner" act={act} />);
  expect(screen.getByText(/Pass 3 failed in the same way as pass 1/)).toBeTruthy();
});

describe('opening the fix in GitLab', () => {
  it('offers the editor on each changed file, the file the failure names first', async () => {
    show([repository('in_sync')]);
    const links = await screen.findAllByRole('link', { name: /edit .* in gitlab/i });
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      'https://gitlab.example.com/acme/web/-/edit/feature-agentic/i-0001/src/LinkList.tsx',
      'https://gitlab.example.com/acme/web/-/edit/feature-agentic/i-0001/README.md',
    ]);
    expect(links[0]?.getAttribute('target')).toBe('_blank');
    expect(links[0]?.getAttribute('rel')).toContain('noopener');
    expect(screen.getByText(/named in the failure/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: /open the branch in gitlab/i }).getAttribute('href')).toBe(web.branch);
  });
  it('asks before publishing a branch GitLab does not have, then shows the links', async () => {
    const poll = show([repository('unpublished', null)]);
    const publish = vi.spyOn(api, 'publishManualFix').mockResolvedValue([repository('in_sync')]);
    expect(screen.queryByRole('link', { name: /edit .* in gitlab/i })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /publish the branch to gitlab/i }));
    await waitFor(() => expect(publish).toHaveBeenCalledWith('I-0001'));
    poll.mockResolvedValue([repository('in_sync')]);
    expect((await screen.findAllByRole('link', { name: /edit .* in gitlab/i })).length).toBe(2);
  });
  it('without a web address for the remote it shows no GitLab links and keeps the local instructions', async () => {
    show([{ ...repository('in_sync'), web: null }]);
    await waitFor(() => expect(screen.getByRole('button', { name: /i pushed a fix, verify it/i })).toBeTruthy());
    expect(screen.queryByRole('link', { name: /gitlab/i })).toBeNull();
    expect(screen.getByText(/manual-fix-required\.md/)).toBeTruthy();
  });
});

describe('noticing commits made in GitLab', () => {
  it('checks again every few seconds and shows a new commit when one appears', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const poll = show([repository('in_sync')]);
    await screen.findAllByRole('link', { name: /edit .* in gitlab/i });
    expect(screen.queryByText(/new commit/i)).toBeNull();
    poll.mockResolvedValue([repository('remote_changed', head('b'))]);
    await reactAct(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(await screen.findByText(/new commit on gitlab/i)).toBeTruthy();
    expect(screen.getByText(/bbbbbbbb/)).toBeTruthy();
  });
  it('brings the commits in, then verifies them', async () => {
    show([repository('remote_changed', head('b'))]);
    const imported = vi.spyOn(api, 'importManualFix').mockResolvedValue([{ role: 'frontend', from: head('a'), to: head('b'), commits: [{ sha: head('b'), author: 'Pat', title: 'Fix it' }] }]);
    const control = vi.spyOn(api, 'manualFix').mockResolvedValue({} as never);
    fireEvent.click(await screen.findByRole('button', { name: /bring in the commits and verify/i }));
    await waitFor(() => expect(imported).toHaveBeenCalledWith('I-0001'));
    await waitFor(() => expect(control).toHaveBeenCalledWith('I-0001', 'capture', 9));
    expect(imported.mock.invocationCallOrder[0]).toBeLessThan(control.mock.invocationCallOrder[0] ?? 0);
  });
  it('does not verify when the commits could not be brought in, and says why', async () => {
    show([repository('remote_changed', head('b'))]);
    vi.spyOn(api, 'importManualFix').mockRejectedValue(new Error('both have moved on'));
    const control = vi.spyOn(api, 'manualFix').mockResolvedValue({} as never);
    fireEvent.click(await screen.findByRole('button', { name: /bring in the commits and verify/i }));
    expect((await screen.findByRole('alert')).textContent).toContain('both have moved on');
    expect(control).not.toHaveBeenCalled();
  });
  it('a viewer can see the state but cannot act on it', async () => {
    vi.spyOn(api, 'manualFixStatus').mockResolvedValue([repository('remote_changed', head('b'))]);
    vi.spyOn(api, 'changes').mockResolvedValue(changes);
    render(<ManualFixPanel iteration={iteration} role="viewer" act={act} />);
    expect((await screen.findByRole('button', { name: /bring in the commits and verify/i })).hasAttribute('disabled')).toBe(true);
  });
});
