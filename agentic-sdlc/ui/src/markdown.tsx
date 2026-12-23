import type { ReactNode } from 'react';

/**
 * A small Markdown renderer for reading generated artifacts. Everything is built as React elements from text,
 * so nothing in an artifact can become markup or a script. Links are kept only if they are web addresses.
 */
const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(\[[^\]\n]+\]\([^)\s]+\))/g;

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const match of text.matchAll(INLINE)) {
    const at = match.index;
    if (at > last) out.push(text.slice(last, at));
    const token = match[0];
    const key = `${keyBase}-${n++}`;
    if (match[1]) out.push(<code key={key} className="font-mono text-mono bg-surface-sunken rounded-sm px-xs">{token.slice(1, -1)}</code>);
    else if (match[2]) out.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    else if (match[3]) out.push(<em key={key}>{token.slice(1, -1)}</em>);
    else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      const label = link?.[1] ?? token;
      const href = link?.[2] ?? '';
      if (/^https?:\/\//i.test(href)) out.push(<a key={key} href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline">{label}</a>);
      else out.push(label);
    }
    last = at + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const cells = (row: string) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const isSeparator = (row: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(row);
const HEADING = ['font-h2 text-h2', 'font-h2 text-h2', 'font-h3 text-h3', 'font-label text-label', 'font-label text-label', 'font-label text-label'] as const;

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  const key = () => `b${blocks.length}`;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line.trim() === '') { i++; continue; }

    if (/^```/.test(line)) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i] ?? '')) code.push(lines[i++] ?? '');
      i++;
      blocks.push(<pre key={key()} className="bg-surface-sunken border border-border rounded-md p-md font-mono text-mono overflow-x-auto"><code>{code.join('\n')}</code></pre>);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = (heading[1] ?? '#').length;
      const Tag = `h${level}` as 'h1';
      blocks.push(<Tag key={key()} className={`${HEADING[level - 1]} text-foreground mt-md`}>{inline(heading[2] ?? '', key())}</Tag>);
      i++;
      continue;
    }
    if (line.includes('|') && isSeparator(lines[i + 1] ?? '')) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && (lines[i] ?? '').includes('|') && (lines[i] ?? '').trim() !== '') rows.push(cells(lines[i++] ?? ''));
      blocks.push(
        <div key={key()} className="overflow-x-auto">
          <table className="border-collapse font-body text-body-sm">
            <thead><tr>{head.map((c, n) => <th key={n} className="border border-border px-sm py-xs text-left font-label text-label">{inline(c, `${key()}h${n}`)}</th>)}</tr></thead>
            <tbody>{rows.map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m} className="border border-border px-sm py-xs">{inline(c, `${key()}r${n}c${m}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    const bullet = /^\s*[-*+]\s+/;
    const numbered = /^\s*\d+[.)]\s+/;
    if (bullet.test(line) || numbered.test(line)) {
      const ordered = numbered.test(line);
      const marker = ordered ? numbered : bullet;
      const items: string[] = [];
      while (i < lines.length && marker.test(lines[i] ?? '')) items.push((lines[i++] ?? '').replace(marker, ''));
      const List = ordered ? 'ol' : 'ul';
      blocks.push(<List key={key()} className={`${ordered ? 'list-decimal' : 'list-disc'} pl-lg flex flex-col gap-xs font-body text-body-sm`}>{items.map((t, n) => <li key={n}>{inline(t, `${key()}i${n}`)}</li>)}</List>);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i] ?? '')) quoted.push((lines[i++] ?? '').replace(/^>\s?/, ''));
      blocks.push(<blockquote key={key()} className="border-l-2 border-border pl-md text-foreground-muted font-body text-body-sm">{inline(quoted.join(' '), key())}</blockquote>);
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && (lines[i] ?? '').trim() !== '' && !/^(#{1,6}\s|```|\s*[-*+]\s|\s*\d+[.)]\s|>\s?)/.test(lines[i] ?? '')) paragraph.push(lines[i++] ?? '');
    if (paragraph.length === 0) { paragraph.push(lines[i++] ?? ''); }
    blocks.push(<p key={key()} className="font-body text-body-sm text-foreground">{inline(paragraph.join(' '), key())}</p>);
  }
  return <div className="flex flex-col gap-sm">{blocks}</div>;
}
