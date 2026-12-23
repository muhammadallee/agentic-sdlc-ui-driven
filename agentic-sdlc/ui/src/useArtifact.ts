import { useEffect, useState } from 'react';
import { api } from './api.ts';
import type { PhaseName } from './types.ts';

type Loaded = { kind: 'loading' } | { kind: 'failed'; message: string } | { kind: 'ready'; content: string };

/** The content of one version of an artifact. Nothing is asked for while the version is null. */
export function useArtifact(iterationId: string, phase: PhaseName | undefined, generation: number | null | undefined): Loaded {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  useEffect(() => {
    if (!phase || generation === null || generation === undefined) return;
    let current = true;
    setLoaded({ kind: 'loading' });
    api.artifact(iterationId, phase, generation).then(
      ({ content }) => { if (current) setLoaded({ kind: 'ready', content }); },
      (e: Error) => { if (current) setLoaded({ kind: 'failed', message: e.message }); },
    );
    return () => { current = false; };
  }, [iterationId, phase, generation]);
  return loaded;
}

/** What an artifact says in short, taken from its own words: its first paragraph and the titles of its sections. */
export function summaryOf(markdown: string): { lead: string; sections: string[] } {
  // Front matter and code are not part of the prose.
  const text = markdown.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '').replace(/^```[\s\S]*?^```.*$/gm, '');
  const bare = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '').replace(/\s+/g, ' ').trim();
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim().replace(/^#{1,6}\s.*\n?/, '').trim()).filter((p) => p && !/^(?:#|\||>|-{3,}|<!--)/.test(p)).map((p) => bare(p.replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')));
  const first = paragraphs[0] ?? '';
  return {
    lead: first.length > 420 ? `${first.slice(0, 420).replace(/\s+\S*$/, '')}…` : first,
    sections: [...text.matchAll(/^##\s+(.+?)\s*#*$/gm)].map((m) => bare(m[1] ?? '')).slice(0, 12),
  };
}
