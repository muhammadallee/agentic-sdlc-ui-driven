import { useEffect, useRef } from 'react';

/** What went wrong, at the top of the form it belongs to. It brings itself into view, because the button may be far below. */
export function FormError({ children }: { children: string | null }) {
  const box = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (children) box.current?.scrollIntoView?.({ block: 'nearest' }); }, [children]);
  if (!children) return null;
  return <p ref={box} role="alert" className="scroll-mt-20 bg-danger-muted text-on-danger-muted rounded-md p-md font-body text-body-sm break-words">{children}</p>;
}
