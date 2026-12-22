import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { GitLabPanel } from '../src/components/GitLabPanel.tsx';

const workspace = { id: 'w1', name: 'Bookmarks', created_at: '2026-12-17T00:00:00Z' };
const shared = { base_url: 'https://gitlab.example.com', parent_group: 'acme/products' };
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('GitLabPanel', () => {
  it('offers to finish when an earlier run stopped halfway', async () => {
    vi.spyOn(api, 'repositories').mockResolvedValue({ base_url: 'https://gitlab.example.com', group_id: 1, projects: [{ role: 'backend', project_id: 7 }], complete: false });
    render(<GitLabPanel workspace={workspace} role="owner" shared={shared} onOpenSettings={() => undefined} />);
    expect(await screen.findByRole('button', { name: 'Finish setting up GitLab' })).toBeTruthy();
    expect(screen.queryByText('1 project bound')).toBeNull();
  });
  it('offers nothing more once setup is complete', async () => {
    vi.spyOn(api, 'repositories').mockResolvedValue({ base_url: 'https://gitlab.example.com', group_id: 1, projects: [{ role: 'backend', project_id: 7 }], complete: true });
    render(<GitLabPanel workspace={workspace} role="owner" shared={shared} onOpenSettings={() => undefined} />);
    expect(await screen.findByText('1 project bound')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /setting up|Set up/ })).toBeNull();
  });
  it('takes the server from Settings and suggests short project names', async () => {
    vi.spyOn(api, 'repositories').mockResolvedValue({ base_url: null, group_id: null, projects: [], complete: false } as never);
    const preview = vi.spyOn(api, 'gitlabPreview').mockResolvedValue({ hash: 'h', items: [], blockers: [], proposals: [] } as never);
    render(<GitLabPanel workspace={workspace} role="owner" shared={shared} onOpenSettings={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set up GitLab' }));
    expect(screen.queryByLabelText(/GitLab URL/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await waitFor(() => expect(preview).toHaveBeenCalledWith('w1', {
      ...shared, group: 'bookmarks', create_group_if_missing: true,
      projects: [{ role: 'orchestration', path: 'agentic-sdlc' }, { role: 'frontend', path: 'bookmarks-web' }, { role: 'backend', path: 'bookmarks-api' }],
    }));
  });
  it('withdraws the preview when a name changes, so only what is on screen can be confirmed', async () => {
    vi.spyOn(api, 'repositories').mockResolvedValue({ base_url: null, group_id: null, projects: [], complete: false } as never);
    vi.spyOn(api, 'gitlabPreview').mockResolvedValue({ hash: 'h', items: [], blockers: [], proposals: [] } as never);
    render(<GitLabPanel workspace={workspace} role="owner" shared={shared} onOpenSettings={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set up GitLab' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByRole('button', { name: 'Confirm and create' });
    fireEvent.change(screen.getByLabelText('Backend'), { target: { value: 'links-api' } });
    expect(screen.queryByRole('button', { name: 'Confirm and create' })).toBeNull();
  });
  it('sends the person to Settings while GitLab is not described', async () => {
    vi.spyOn(api, 'repositories').mockResolvedValue({ base_url: null, group_id: null, projects: [], complete: false } as never);
    const go = vi.fn();
    render(<GitLabPanel workspace={workspace} role="owner" shared={null} onOpenSettings={go} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open GitLab settings' }));
    expect(go).toHaveBeenCalled();
  });
});
