import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { GateDialog } from '../src/components/GateDialog.tsx';
import { Markdown } from '../src/markdown.tsx';
import type { Iteration, Policy } from '../src/types.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Markdown', () => {
  it('shows headings, lists, tables, code and emphasis as such', () => {
    render(<Markdown text={['# Title', '', 'Some **bold** and `code`.', '', '- one', '- two', '', '| a | b |', '|---|---|', '| 1 | 2 |', '', '```', 'let x = 1;', '```'].join('\n')} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Title' })).toBeTruthy();
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['one', 'two']);
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    expect(screen.getByText('let x = 1;').closest('pre')).toBeTruthy();
  });
  it('never turns text into markup', () => {
    const { container } = render(<Markdown text={'<img src=x onerror=alert(1)> and <script>alert(2)</script>\n\n[click](javascript:alert(3))'} />);
    expect(container.querySelector('img, script')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
  });
  it('links only to web addresses', () => {
    const { container } = render(<Markdown text="[docs](https://example.com/a)" />);
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://example.com/a');
    expect(container.querySelector('a')?.getAttribute('rel')).toContain('noopener');
  });
});

const policy = { limits: { max_implementation_passes: 3, max_job_attempts: 3 }, gates: { G2: { title: 'Specification', skippable: true, fix_targets: ['specify'] } } } as unknown as Policy;
const iteration = {
  id: 'I-0001', mode: 'live', revision: 4, flow: 'feature',
  gate: { id: 'G2', opened_at: '2026-12-18T00:00:00Z', artifact_hashes: { 'artifacts/I-0001/specify.g2.md': 'a'.repeat(64) } },
} as unknown as Iteration;
const versions = [
  { phase: 'specify', generation: 1, path: 'artifacts/I-0001/specify.g1.md', current: false },
  { phase: 'specify', generation: 2, path: 'artifacts/I-0001/specify.g2.md', current: true },
  { phase: 'planning', generation: 1, path: 'artifacts/I-0001/planning.g1.md', current: true },
];
const bodies: Record<string, string> = { 'specify:1': '# Spec\n\nold line', 'specify:2': '# Spec\n\nnew line', 'planning:1': '# Plan' };
function open() {
  vi.spyOn(api, 'artifacts').mockResolvedValue(versions as never);
  vi.spyOn(api, 'artifact').mockImplementation((_id, phase, generation) => Promise.resolve({ content: bodies[`${phase}:${generation}`] ?? '' }));
  render(<GateDialog iteration={iteration} policy={policy} role="owner" onDecide={() => undefined} onClose={() => undefined} />);
}

describe('documents inside the gate', () => {
  it('shows the document this gate covers, rendered, without leaving the dialog', async () => {
    open();
    expect(await screen.findByRole('heading', { level: 1, name: 'Spec' })).toBeTruthy();
    expect(screen.getByText('new line')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: /planning/i })).toBeNull();
  });
  it('shows what changed since the previous version when there is one', async () => {
    open();
    await screen.findByText('new line');
    fireEvent.click(screen.getByRole('button', { name: /changes from version 1/i }));
    const diff = await screen.findByTestId('diff');
    expect(diff.textContent).toContain('old line');
    expect(diff.textContent).toContain('new line');
  });
  it('marks a document as viewed once it has been opened, and does not block approving', async () => {
    open();
    await screen.findByText('new line');
    expect(screen.getByRole('tab', { name: /specification.*viewed/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^approve/i })).toHaveProperty('disabled', false);
  });
  it('says so when a document cannot be loaded, and the decision is still possible', async () => {
    vi.spyOn(api, 'artifacts').mockRejectedValue(new Error('offline'));
    render(<GateDialog iteration={iteration} policy={policy} role="owner" onDecide={() => undefined} onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/offline/));
    expect(screen.getByRole('button', { name: /^approve/i })).toHaveProperty('disabled', false);
  });
});
