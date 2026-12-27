/** Tells a person who is looking at something else that work waits for them. The page has to be open in a tab. */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { decisionKey } from './flow.ts';
import type { Iteration, Role } from './types.ts';

const SHOWN = 'agentic-sdlc.notices.shown';
const WANTED = 'agentic-sdlc.notices.wanted';
const TITLE = 'Agentic SDLC';

export type NoticeState = 'on' | 'off' | 'refused' | 'unsupported';
const changed = new Set<() => void>();
const tell = () => changed.forEach((listener) => listener());

// Storage can be switched off in a browser. Then there are no notices, and nothing else is lost.
function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* see above */ }
}

export function noticeState(): NoticeState {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'denied') return 'refused';
  return Notification.permission === 'granted' && read(WANTED) === 'yes' ? 'on' : 'off';
}
export function useNoticeState(): NoticeState {
  return useSyncExternalStore((listener) => { changed.add(listener); return () => changed.delete(listener); }, noticeState);
}
/** Only after the person asked for it, so that the browser's question does not come out of nowhere. */
export async function askForNotices(): Promise<void> {
  if (typeof Notification === 'undefined') return;
  write(WANTED, 'yes');
  if (Notification.permission === 'default') await Notification.requestPermission();
  tell();
}
export function stopNotices(): void {
  write(WANTED, 'no');
  tell();
}

function shown(): string[] {
  try {
    const found: unknown = JSON.parse(read(SHOWN) ?? '[]');
    return Array.isArray(found) ? found.filter((k): k is string => typeof k === 'string') : [];
  } catch { return []; }
}

export function useNotices(iterations: readonly Iteration[], role: Role, open: (iterationId: string) => void): void {
  const waiting = role === 'viewer' ? [] : iterations.flatMap((i) => { const key = decisionKey(i); return key ? [{ id: i.id, key }] : []; });
  const latest = useRef({ waiting, open });
  latest.current = { waiting, open };
  const keys = waiting.map((w) => w.key).join('\n');
  const count = waiting.length;

  useEffect(() => {
    document.title = count > 0 ? `(${count}) ${TITLE}` : TITLE;
    return () => { document.title = TITLE; };
  }, [count]);

  useEffect(() => {
    function look() {
      const before = shown();
      const fresh = latest.current.waiting.filter((w) => !before.includes(w.key));
      if (fresh.length === 0) return;
      const away = document.hidden || !document.hasFocus();
      // Without permission nothing is noted down, so that it is told once permission is there.
      if (away && noticeState() !== 'on') return;
      write(SHOWN, JSON.stringify([...before, ...fresh.map((w) => w.key)].slice(-200)));
      if (!away) return;
      for (const { id, key } of fresh) {
        try {
          // The title of the work stays off the lock screen. Two tabs share the tag, so they make one notice.
          const notice = new Notification(`${id} needs you`, { tag: key });
          notice.onclick = () => { window.focus(); latest.current.open(id); notice.close(); };
        } catch { /* some browsers only allow notices from a service worker; the count in the title still works */ }
      }
    }
    look();
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    return () => { window.removeEventListener('focus', look); document.removeEventListener('visibilitychange', look); };
  }, [keys]);
}
