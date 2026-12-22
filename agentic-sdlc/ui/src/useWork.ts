import { useCallback, useEffect, useState } from 'react';
import { api } from './api.ts';
import type { Iteration, IterationWork } from './types.ts';

/** What the agents of an iteration did and spent. Runs start and end without the iteration changing, so it is polled. */
export function useWork(iteration: Pick<Iteration, 'id' | 'revision'>): IterationWork | null {
  const [work, setWork] = useState<IterationWork | null>(null);
  const { id, revision } = iteration;
  const load = useCallback(() => api.work(id).then(setWork, () => undefined), [id]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [load, revision]);
  return work;
}
