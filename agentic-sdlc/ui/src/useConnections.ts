import { useEffect, useState } from 'react';
import { api } from './api.ts';
import type { Connections } from './types.ts';

/** The GitLab server and Oracle database every workspace shares. */
export function useConnections() {
  const [connections, setConnections] = useState<Connections | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    api.connections().then((c) => { if (current) setConnections(c); }, (e: Error) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, []);
  return { connections, setConnections, error };
}
