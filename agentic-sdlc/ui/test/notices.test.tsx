import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Notices } from '../src/components/Notices.tsx';
import { decisionKey } from '../src/flow.ts';
import { useNotices } from '../src/useNotices.ts';
import type { Iteration, Role } from '../src/types.ts';

const iteration = (id: string, over: Partial<Iteration> = {}) => ({ id, title: 'Secret plan', state: 'WAITING_GATE', revision: 3, waiting_for: null, gate: { id: 'G1', opened_at: 't1', artifact_hashes: {} }, phases: { specify: { generation: 1 }, planning: { generation: 1 } }, ...over }) as unknown as Iteration;
class Fake {
  static permission: NotificationPermission = 'granted';
  static made: Fake[] = [];
  static answer: NotificationPermission = 'granted';
  static requestPermission = vi.fn(() => { Fake.permission = Fake.answer; return Promise.resolve(Fake.answer); });
  onclick: (() => void) | null = null;
  close = vi.fn();
  title: string;
  options: NotificationOptions;
  constructor(title: string, options: NotificationOptions) { this.title = title; this.options = options; Fake.made.push(this); }
}
let focused = false;
const opened = vi.fn();
function Page({ iterations, role = 'owner' }: { iterations: Iteration[]; role?: Role }) {
  useNotices(iterations, role, opened);
  return null;
}
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('agentic-sdlc.notices.wanted', 'yes');
  Object.assign(Fake, { permission: 'granted', answer: 'granted', made: [] });
  Fake.requestPermission.mockClear();
  opened.mockClear();
  focused = false;
  vi.stubGlobal('Notification', Fake);
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  vi.spyOn(window, 'focus').mockImplementation(() => undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('notices', () => {
  it('tells once in the background, without the title of the work, and not again after a reload or in a second tab', () => {
    const page = render(<Page iterations={[iteration('I-0003')]} />);
    expect(Fake.made.map((n) => [n.title, n.options])).toEqual([['I-0003 needs you', { tag: 'I-0003 G1 t1' }]]);
    page.rerender(<Page iterations={[iteration('I-0003', { revision: 4 })]} />);
    page.unmount();
    render(<Page iterations={[iteration('I-0003')]} />);
    render(<Page iterations={[iteration('I-0003')]} />);
    expect(Fake.made).toHaveLength(1);
  });
  it('tells again when the same iteration asks for something else', () => {
    const page = render(<Page iterations={[iteration('I-0003')]} />);
    page.rerender(<Page iterations={[iteration('I-0003', { gate: { id: 'G1', opened_at: 't2', artifact_hashes: {} } })]} />);
    expect(Fake.made).toHaveLength(2);
  });
  it('is quiet while the person looks at the page, also about the same thing later', () => {
    focused = true;
    render(<Page iterations={[iteration('I-0003')]} />);
    focused = false;
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(Fake.made).toHaveLength(0);
  });
  it('counts in the title of the tab, and down again', () => {
    const page = render(<Page iterations={[iteration('I-0001'), iteration('I-0002'), iteration('I-0004', { state: 'RUNNING' })]} />);
    expect(document.title).toBe('(2) Agentic SDLC');
    page.rerender(<Page iterations={[iteration('I-0001')]} />);
    expect(document.title).toBe('(1) Agentic SDLC');
    page.rerender(<Page iterations={[]} />);
    expect(document.title).toBe('Agentic SDLC');
  });
  it('opens the iteration when the notice is pressed', () => {
    render(<Page iterations={[iteration('I-0003')]} />);
    Fake.made[0]?.onclick?.();
    expect(window.focus).toHaveBeenCalled();
    expect(opened).toHaveBeenCalledWith('I-0003');
  });
  it('still counts when permission is refused, when notices are not supported, and tells a viewer nothing', () => {
    Fake.permission = 'denied';
    render(<Page iterations={[iteration('I-0003')]} />);
    expect([Fake.made.length, document.title]).toEqual([0, '(1) Agentic SDLC']);
    cleanup();
    vi.stubGlobal('Notification', undefined);
    render(<Page iterations={[iteration('I-0003')]} />);
    expect(document.title).toBe('(1) Agentic SDLC');
    cleanup();
    render(<Page iterations={[iteration('I-0003')]} role="viewer" />);
    expect(document.title).toBe('Agentic SDLC');
  });
});

describe('the switch in the settings', () => {
  it('asks the browser only after the button is pressed, and can be switched off', async () => {
    localStorage.clear();
    Fake.permission = 'default';
    render(<Notices />);
    expect(Fake.requestPermission).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Tell me when I am needed' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Stop telling me' }));
    expect(screen.getByRole('button', { name: 'Tell me when I am needed' })).toBeTruthy();
  });
  it('says why there are none', async () => {
    localStorage.clear();
    Object.assign(Fake, { permission: 'default', answer: 'denied' });
    render(<Notices />);
    fireEvent.click(screen.getByRole('button', { name: 'Tell me when I am needed' }));
    expect(await screen.findByText(/your browser was told not to allow them/)).toBeTruthy();
    cleanup();
    vi.stubGlobal('Notification', undefined);
    render(<Notices />);
    expect(screen.getByText(/This browser cannot show notices/)).toBeTruthy();
  });
});

it('has another key for every request of a person, and none when nobody is needed', () => {
  const waits = (waiting_for: string, over: Partial<Iteration> = {}) => decisionKey(iteration('I-1', { state: 'WAITING_CLARIFICATION', waiting_for, gate: null, ...over } as Partial<Iteration>));
  const keys = [
    decisionKey(iteration('I-1')), waits('architecture_selection'), waits('service_decision'), waits('existing_tables'), waits('build_setup'),
    waits('questions', { questions: { items: [{ id: 'Q1', answer: null }] } } as unknown as Partial<Iteration>),
    ...(['REAPPROVAL_REQUIRED', 'MANUAL_FIX_REQUIRED', 'BLOCKED'] as const).map((state) => decisionKey(iteration('I-1', { state }))),
  ];
  expect(keys.every(Boolean)).toBe(true);
  expect(new Set(keys).size).toBe(keys.length);
  expect(waits('build_setup', { revision: 9 })).toBe(waits('build_setup'));
  expect(decisionKey(iteration('I-1', { state: 'RUNNING' }))).toBeNull();
  expect(decisionKey(iteration('I-1', { handed_off_at: 'x' }))).toBeNull();
});
