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
  id: 'I-0001', mode: 'live', revision: 4, flow: 'feature', gates: {}, phases: {},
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
  vi.spyOn(api, 'gateViews').mockResolvedValue({ required: false, gate: 'G2', documents: [] });
  vi.spyOn(api, 'recordGateView').mockResolvedValue({ required: false, gate: 'G2', documents: [] });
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
    expect(await screen.findByRole('tab', { name: /specification.*viewed/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^approve/i })).toHaveProperty('disabled', false);
  });
  it('ticks what an earlier review approved, and remembers what was opened before', async () => {
    const REQUIREMENTS = 'artifacts/I-0001/requirements.g1.md';
    const SPEC = 'artifacts/I-0001/specify.g2.md';
    const show = (approvedHash: string) => {
      vi.spyOn(api, 'artifacts').mockResolvedValue([{ phase: 'requirements', generation: 1, path: REQUIREMENTS, current: true }, ...versions] as never);
      vi.spyOn(api, 'artifact').mockReturnValue(new Promise(() => undefined));
      vi.spyOn(api, 'gateViews').mockResolvedValue({ required: false, gate: 'G2', documents: [{ path: REQUIREMENTS, viewed: false }, { path: SPEC, viewed: true }] });
      const covering = {
        ...iteration, gate: { ...iteration.gate, artifact_hashes: { [REQUIREMENTS]: 'b'.repeat(64), [SPEC]: 'a'.repeat(64) } },
        gates: { G1: { status: 'APPROVED', actor_id: 'ali', timestamp: '2026-12-18T00:00:00Z', comment: null, artifact_hashes: { [REQUIREMENTS]: approvedHash } } },
      } as unknown as Iteration;
      render(<GateDialog iteration={covering} policy={policy} role="owner" onDecide={() => undefined} onClose={() => undefined} />);
    };
    show('b'.repeat(64));
    expect(await screen.findByRole('tab', { name: /Requirements.*\(approved at G1\)/ })).toBeTruthy();
    expect(await screen.findByRole('tab', { name: /Specification.*\(viewed\)/ })).toBeTruthy();
    cleanup();
    // Another version than the approved one gets no tick.
    show('c'.repeat(64));
    expect(await screen.findByRole('tab', { name: 'Requirements' })).toBeTruthy();
  });
  it('says so when a document cannot be loaded, and the decision is still possible', async () => {
    vi.spyOn(api, 'artifacts').mockRejectedValue(new Error('offline'));
    vi.spyOn(api, 'gateViews').mockResolvedValue({ required: false, gate: 'G2', documents: [] });
    render(<GateDialog iteration={iteration} policy={policy} role="owner" onDecide={() => undefined} onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/offline/));
    expect(screen.getByRole('button', { name: /^approve/i })).toHaveProperty('disabled', false);
  });
});

describe('the code a final gate covers', () => {
  const g5 = { ...iteration, gate: { id: 'G5', opened_at: '2026-12-18T00:00:00Z', artifact_hashes: {} } } as unknown as Iteration;
  const g5policy = { limits: { max_implementation_passes: 3, max_job_attempts: 3 }, gates: { G5: { title: 'Final implementation', skippable: false, skip_forbidden_reason: 'Mandatory.', fix_targets: ['implementation'] } } } as unknown as Policy;
  const change = { role: 'frontend', base: 'main', head: 'abcdef1234567890'.repeat(2).slice(0, 40), files: [{ status: 'A', path: 'src/format-link.ts' }, { status: 'M', path: 'README.md' }], diff: 'diff --git a/src/format-link.ts b/src/format-link.ts\n+++ b/src/format-link.ts\n@@ -0,0 +1 @@\n+export const x = 1;\n-gone\n', truncated: false };
  it('lists the changed files and shows the lines, per repository', async () => {
    vi.spyOn(api, 'artifacts').mockResolvedValue([] as never);
    vi.spyOn(api, 'changes').mockResolvedValue([change] as never);
    render(<GateDialog iteration={g5} policy={g5policy} role="owner" onDecide={() => undefined} onClose={() => undefined} />);
    expect(await screen.findByText('src/format-link.ts')).toBeTruthy();
    expect(screen.getByText('README.md')).toBeTruthy();
    expect(screen.getByText(/frontend/i)).toBeTruthy();
    fireEvent.click(screen.getByText(/show the lines/i));
    expect((await screen.findByTestId('code-diff')).textContent).toContain('+export const x = 1;');
  });
  it('says when a change was cut short', async () => {
    vi.spyOn(api, 'artifacts').mockResolvedValue([] as never);
    vi.spyOn(api, 'changes').mockResolvedValue([{ ...change, truncated: true }] as never);
    render(<GateDialog iteration={g5} policy={g5policy} role="owner" onDecide={() => undefined} onClose={() => undefined} />);
    expect(await screen.findByText(/too large to show in full/i)).toBeTruthy();
  });
  it('is not asked for at the other gates', async () => {
    const changes = vi.spyOn(api, 'changes').mockResolvedValue([] as never);
    open();
    await screen.findByText('new line');
    expect(changes).not.toHaveBeenCalled();
  });
});

describe('the Spec Kit files that the plan rests on', () => {
  const at = (file: string) => `projects/w1/artifacts/iterations/I-0001/${file}`;
  const files = [
    { id: 'SPEC-I-0001', kind: 'spec', file: 'spec.md', path: at('spec.md') },
    { id: 'RESEARCH-I-0001', kind: 'research', file: 'design/research.md', path: at('design/research.md') },
    { id: 'CONTRACT-I-0001/api.yaml', kind: 'contract', file: 'design/contracts/api.yaml', path: at('design/contracts/api.yaml') },
  ];
  const hashes = Object.fromEntries(['artifacts/I-0001/planning.g1.md', at('design/research.md'), at('design/contracts/api.yaml')].map((p) => [p, 'b'.repeat(64)]));
  const atG4 = { ...iteration, gate: { ...iteration.gate, id: 'G4', artifact_hashes: hashes } } as unknown as Iteration;
  const views = { required: false, gate: 'G4', documents: [] } as never;
  function openG4() {
    vi.spyOn(api, 'artifacts').mockResolvedValue(versions as never);
    vi.spyOn(api, 'artifact').mockResolvedValue({ content: '# Plan' });
    vi.spyOn(api, 'setup').mockResolvedValue([]);
    vi.spyOn(api, 'gateViews').mockResolvedValue(views);
    render(<GateDialog iteration={atG4} policy={{ ...policy, gates: { G4: policy.gates.G2 } } as unknown as Policy} role="owner" onDecide={() => undefined} onClose={() => undefined} />);
  }
  it('are tabs of the review, and opening one counts as reading it', async () => {
    vi.spyOn(api, 'specKitFiles').mockResolvedValue(files);
    vi.spyOn(api, 'specKitFile').mockImplementation((_id, file) => Promise.resolve({ content: file.startsWith('CONTRACT') ? '# a comment\nopenapi: 3.1.0' : '# Why this library' }));
    const record = vi.spyOn(api, 'recordGateView').mockResolvedValue(views);
    openG4();
    fireEvent.click(await screen.findByRole('tab', { name: /Research/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Why this library' })).toBeTruthy();
    await waitFor(() => expect(record).toHaveBeenCalledWith('I-0001', at('design/research.md')));
    fireEvent.click(screen.getByRole('tab', { name: /Contract api\.yaml/ }));
    expect((await screen.findByText(/openapi: 3\.1\.0/)).tagName).toBe('PRE');
    expect(screen.queryByRole('tab', { name: /^Specification/ })).toBeNull();
  });
  it('do not hide the plan when they cannot be loaded', async () => {
    vi.spyOn(api, 'specKitFiles').mockRejectedValue(new Error('no answer'));
    vi.spyOn(api, 'recordGateView').mockResolvedValue(views);
    openG4();
    expect(await screen.findByRole('heading', { level: 1, name: 'Plan' })).toBeTruthy();
    expect(await screen.findByText(/Spec Kit files of this plan could not be loaded here: no answer/)).toBeTruthy();
  });
});
