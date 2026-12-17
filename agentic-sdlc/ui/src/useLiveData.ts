import { useCallback, useEffect, useState } from 'react';
import { api } from './api.ts';
import type { EngineEvent, Iteration, Policy, Workspace } from './types.ts';

export interface LiveData {
  iterations: Iteration[];
  workspaces: Workspace[];
  policy: Policy;
}

/** Engine state for the signed-in session. The event stream says when to refetch; the API says what is true. */
export function useLiveData(onSessionLost: () => void) {
  const [data, setData] = useState<LiveData | null>(null);
  const [events, setEvents] = useState<EngineEvent[]>([]);
  const [connected, setConnected] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [iterations, workspaces, policy] = await Promise.all([api.iterations(), api.workspaces(), api.policy()]);
      setData({ iterations, workspaces, policy });
      setFailure(null);
    } catch (e) {
      if ((e as { status?: number }).status === 401) onSessionLost();
      else setFailure(e instanceof Error ? e.message : String(e));
    }
  }, [onSessionLost]);

  useEffect(() => {
    let source: EventSource;
    let retry: number | undefined;
    let refetch: number | undefined;
    let cursor = 0;
    const open = () => {
      source = new EventSource(`/api/v1/events?after=${cursor}`);
      source.onopen = () => {
        setConnected(true);
        void refresh();
      };
      source.onmessage = (message: MessageEvent<string>) => {
        const event = JSON.parse(message.data) as EngineEvent;
        if (event.id <= cursor) return;
        cursor = event.id;
        setEvents((current) => [...current, event]);
        window.clearTimeout(refetch);
        refetch = window.setTimeout(() => void refresh(), 60);
      };
      source.onerror = () => {
        setConnected(false);
        source.close();
        // Reopen ourselves: the browser gives up after an HTTP error, and a 401 here means signed out.
        void refresh();
        retry = window.setTimeout(open, 2000);
      };
    };
    open();
    void refresh();
    return () => {
      source.close();
      window.clearTimeout(retry);
      window.clearTimeout(refetch);
    };
  }, [refresh]);

  return { data, events, connected, failure, refresh };
}
