import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { GitLabPanel } from '../src/components/GitLabPanel.tsx';

const workspace = { id: 'w1', name: 'Bookmarks', created_at: '2026-12-17T00:00:00Z' };
afterEach(() => vi.restoreAllMocks());

describe('GitLabPanel', () => {
  it('offers to finish when an earlier run stopped halfway', async () => {
    vi.spyOn(api, 'repositories').mockResolvedValue({ base_url: 'https://gitlab.example.com', group_id: 1, projects: [{ role: 'backend', project_id: 7 }], complete: false });
    render(<GitLabPanel workspace={workspace} role="owner" />);
    expect(await screen.findByRole('button', { name: 'Finish setting up GitLab' })).toBeTruthy();
    expect(screen.queryByText('1 project bound')).toBeNull();
  });
  it('offers nothing more once setup is complete', async () => {
    vi.spyOn(api, 'repositories').mockResolvedValue({ base_url: 'https://gitlab.example.com', group_id: 1, projects: [{ role: 'backend', project_id: 7 }], complete: true });
    render(<GitLabPanel workspace={workspace} role="owner" />);
    expect(await screen.findByText('1 project bound')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /setting up|Set up/ })).toBeNull();
  });
});
