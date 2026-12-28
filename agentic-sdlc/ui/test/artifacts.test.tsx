import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { ArtifactsView } from '../src/components/ArtifactsView.tsx';
import { DetailsView } from '../src/components/DetailsView.tsx';
import { FilePicker } from '../src/components/FilePicker.tsx';
import { SourcePanel } from '../src/components/SourcePanel.tsx';
import * as download from '../src/download.ts';
import type { Iteration } from '../src/types.ts';
import { summaryOf } from '../src/useArtifact.ts';

const TEXT = '# Requirements: Links\n\nPeople can **save** links.\n\n## Rules\n\nA secret detail.\n\n## Errors\n\n- none\n';
const phases = Object.fromEntries(['discovery', 'requirements', 'specify', 'clarify_apply', 'architecture_assess', 'architecture_design', 'planning', 'implementation', 'verification', 'merge'].map((n) => [n, { status: n === 'requirements' ? 'SUCCEEDED' : 'PENDING', generation: 1, error: null }]));
const iteration = {
  id: 'I-0001', workspace_id: 'w', title: 'Links', flow: 'feature', requirements: 'r', state: 'RUNNING', previous_state: null, revision: 3, waiting_for: null, phases,
  passes: { used: 0, max: 3 }, gate: null, gates: { G1: { status: 'APPROVED', actor_id: 'ali', timestamp: '2026-12-01T00:00:00Z', comment: null } }, questions: null, architecture: null, blocker: null, updated_at: '',
} as unknown as Iteration;

beforeEach(() => {
  vi.spyOn(api, 'artifacts').mockResolvedValue([
    { phase: 'requirements', generation: 1, path: 'r1', current: true }, { phase: 'specify', generation: 1, path: 's1', current: true },
  ]);
  vi.spyOn(api, 'artifact').mockResolvedValue({ content: TEXT });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('lists every stage, shows a summary, and the whole artifact only in the dialog', async () => {
  const saved = vi.spyOn(download, 'save').mockImplementation(() => undefined);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  render(<ArtifactsView iteration={iteration} role="owner" onReview={() => undefined} />);
  const list = within(await screen.findByRole('navigation', { name: 'Artifacts' }));
  expect(list.getAllByRole('button')).toHaveLength(2);
  fireEvent.click(list.getByRole('button', { name: /Requirements/ }));
  expect(await screen.findByText('People can save links.')).toBeTruthy();
  expect(screen.getByText('Rules')).toBeTruthy();
  expect(screen.queryByText('A secret detail.')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'View artifact' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(await dialog.findByText('A secret detail.')).toBeTruthy();
  expect(dialog.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Formatted', 'Raw']);
  fireEvent.click(dialog.getByRole('button', { name: 'Copy' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(TEXT));
  fireEvent.click(dialog.getByRole('tab', { name: 'Raw' }));
  expect(dialog.getByTestId('raw').textContent).toBe(TEXT);
  fireEvent.click(dialog.getByRole('button', { name: 'Download' }));
  expect(saved).toHaveBeenCalledWith('I-0001-requirements-v1.md', expect.any(Blob));
});
it('the overview shows the artifacts of the current stage only', async () => {
  render(<DetailsView iteration={iteration} work={null} role="owner" act={() => undefined} onAllArtifacts={() => undefined} />);
  expect(await screen.findByRole('button', { name: 'View Specification' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'View Requirements' })).toBeNull();
});
it('the overview says what each artifact is about, and that it was not reviewed yet', async () => {
  render(<DetailsView iteration={iteration} work={null} role="owner" act={() => undefined} onAllArtifacts={() => undefined} />);
  expect(await screen.findByText('People can save links.')).toBeTruthy();
  expect(screen.getByText('Awaiting review at G2')).toBeTruthy();
});
it('the overview says when the artifacts could not be loaded, and tries again', async () => {
  vi.spyOn(api, 'artifacts').mockRejectedValueOnce(new Error('offline'));
  render(<DetailsView iteration={iteration} work={null} role="owner" act={() => undefined} onAllArtifacts={() => undefined} />);
  expect((await screen.findByRole('alert')).textContent).toContain('offline');
  expect(screen.queryByText(/nothing has been written/i)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('button', { name: 'View Specification' })).toBeTruthy();
});
it('an approval that has to be given again is not shown as given', async () => {
  const changed = { ...iteration, state: 'REAPPROVAL_REQUIRED', reapproval: { gates: [{ id: 'G1', changed: [] }] } } as unknown as Iteration;
  render(<ArtifactsView iteration={changed} role="owner" onReview={() => undefined} />);
  expect((await screen.findAllByText('Needs approval again at G1')).length).toBeGreaterThan(0);
  expect(screen.queryByText('Approved at G1')).toBeNull();
});
it('a summary leaves out front matter, notes and code', () => {
  expect(summaryOf('---\na: 1\n---\n# T\n> note\n\n```\n## not this\n```\n\n| a |\n|--|\n\nThe `first` [real](x) line.\n\n## One\n')).toEqual({ lead: 'The first real line.', sections: ['One'] });
  expect(summaryOf('')).toEqual({ lead: '', sections: [] });
});
it('the file picker names the file that was chosen or dropped', () => {
  const onFile = vi.fn();
  const { container } = render(<FilePicker label="Package file" hint="A zip" accept=".zip" onFile={onFile} />);
  expect(screen.getByRole('button', { name: 'Choose file' })).toBeTruthy();
  const file = new File(['x'], 'a.zip');
  fireEvent.drop(container.firstElementChild as Element, { dataTransfer: { files: [file] } });
  expect(onFile).toHaveBeenCalledWith(file);
  expect(screen.getByText('a.zip')).toBeTruthy();
});
it('existing source is chosen by its folder, and warnings are shown', async () => {
  vi.spyOn(api, 'sources').mockResolvedValue({});
  const found = { path: 'D:\\shop', remote: 'https://gitlab.example.com/a/shop.git', role: 'backend' as const, base: 'main', commit: 'c', files: 12, languages: ['Java'], build: ['pom.xml'], warnings: ['The folder has changes that are not committed.'] };
  const link = vi.spyOn(api, 'linkSource').mockResolvedValue(found);
  render(<SourcePanel workspaceId="w" role="owner" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Use this source' }));
  expect(screen.getByRole('alert').textContent).toMatch(/Enter the folder/);
  fireEvent.change(screen.getByLabelText(/^Folder of the existing source/), { target: { value: 'D:\\shop' } });
  fireEvent.click(screen.getByRole('button', { name: 'Use this source' }));
  expect(await screen.findByText(/not committed/)).toBeTruthy();
  expect(link).toHaveBeenCalledWith('w', { path: 'D:\\shop' });
  expect(screen.getByText(/12 files, mostly Java/)).toBeTruthy();
});
it('lists the files of Spec Kit for a live run and opens them', async () => {
  const files = [{ id: 'SPEC-I-0001', kind: 'spec', file: 'spec.md', path: 'projects/w1/spec.md' }, { id: 'CONTRACT-I-0001/api.yaml', kind: 'contract', file: 'design/contracts/api.yaml', path: 'projects/w1/design/contracts/api.yaml' }];
  vi.spyOn(api, 'specKitFiles').mockResolvedValue(files);
  const read = vi.spyOn(api, 'specKitFile').mockResolvedValue({ content: 'openapi: 3.1.0' });
  render(<ArtifactsView iteration={{ ...iteration, mode: 'live' }} role="owner" onReview={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: /design\/contracts\/api\.yaml/ }));
  expect(await within(screen.getByRole('dialog')).findByText('openapi: 3.1.0')).toBeTruthy();
  // Inside the list, which keeps its place while scrolling, the top bar would be drawn over it.
  expect(screen.getByRole('dialog').closest('nav')).toBeNull();
  expect(read).toHaveBeenCalledWith('I-0001', 'CONTRACT-I-0001/api.yaml');
});
it('says why a practice run has no Spec Kit files', async () => {
  const list = vi.spyOn(api, 'specKitFiles');
  render(<ArtifactsView iteration={{ ...iteration, mode: 'simulated' }} role="owner" onReview={() => undefined} />);
  expect(await screen.findByText(/A practice run does not use Spec Kit/)).toBeTruthy();
  expect(list).not.toHaveBeenCalled();
});
