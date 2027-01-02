import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { PreviewPage } from '../types.ts';
import { button, note } from './ui.ts';

/** At the last review: opens the page that was built and checked, so that a person tries it before approving. */
export function PagePreview({ iterationId }: { iterationId: string }) {
  const [page, setPage] = useState<PreviewPage | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    api.preview(iterationId).then((r) => { if (current) setPage(r.page); }, (e: Error) => { if (current) setFailure(e.message); });
    return () => { current = false; };
  }, [iterationId]);
  if (failure) return <p role="alert" className="font-body text-body-sm text-on-danger-muted">It could not be checked whether the page can be opened: {failure}</p>;
  if (!page) return null;
  return (
    <section aria-labelledby="preview-heading" className="flex flex-col items-start gap-sm">
      <h3 id="preview-heading" className="font-h3 text-h3 text-foreground">Try the page</h3>
      {page.problem ? <p className={note}>{page.problem}</p> : (
        <>
          <p className={note}>Preview with sample data. This is the page exactly as it was checked. It has no backend, and what you enter stays in this browser.</p>
          <a className={button.secondary} href={api.previewUrl(iterationId)} target="_blank" rel="noopener noreferrer">
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">open_in_new</span>Open the page<span className="sr-only"> in a new tab</span>
          </a>
        </>
      )}
    </section>
  );
}
