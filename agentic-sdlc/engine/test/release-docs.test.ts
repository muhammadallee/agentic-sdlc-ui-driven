/** Release notes and the transition plan, as deterministic DOCX files (plan 7.3 step 3, AC-49). */
import { crc32, inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { markdownToDocx } from '../src/release/docx.ts';
import { releaseDocuments, type DocumentFacts } from '../src/release/documents.ts';

/** Reads a zip by its central directory, checking every checksum on the way. */
function unzip(bytes: Uint8Array): Map<string, string> {
  const buf = Buffer.from(bytes);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const files = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(at)).toBe(0x02014b50);
    const method = buf.readUInt16LE(at + 10);
    const crc = buf.readUInt32LE(at + 16);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(dataAt, dataAt + size);
    const data = method === 8 ? inflateRawSync(raw) : raw;
    expect(crc32(data)).toBe(crc);
    files.set(name, data.toString('utf8'));
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return files;
}

describe('DOCX', () => {
  const docx = () => markdownToDocx('# Release 1.0.0.0\n\nPeople can save links.\n\n## Components\n\n- frontend at abc\n- backend unchanged\n');
  it('is a zip holding the parts Word requires', () => {
    expect([...unzip(docx()).keys()].sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/styles.xml']);
  });
  it('keeps headings as headings and text as text', () => {
    const body = unzip(docx()).get('word/document.xml') ?? '';
    expect(body).toContain('<w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">Release 1.0.0.0</w:t>');
    expect(body).toContain('<w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t xml:space="preserve">Components</w:t>');
    expect(body).toContain('People can save links.');
    expect(body).toContain('• frontend at abc');
  });
  it('the same input gives the same bytes, so a checksum means something', () => {
    expect(docx()).toEqual(docx());
  });
  it('text cannot become markup', () => {
    const body = unzip(markdownToDocx('Use <w:p> & "quotes".')).get('word/document.xml') ?? '';
    expect(body).toContain('Use &lt;w:p&gt; &amp; &quot;quotes&quot;.');
  });
  it('characters XML does not allow are dropped', () => {
    const body = unzip(markdownToDocx(`bell${String.fromCharCode(7)}here`)).get('word/document.xml') ?? '';
    expect(body).toContain('bellhere');
  });
});

describe('release documents', () => {
  const facts: DocumentFacts = {
    version: '1.0.0.0',
    release_id: 'R-0001',
    iterations: [{ id: 'I-0001', title: 'Saved links', flow: 'feature' }, { id: 'I-0002', title: 'Broken delete button', flow: 'defect_fix' }],
    components: [
      { role: 'frontend', changed: true, baseline: 'a'.repeat(40), candidate: 'b'.repeat(40), commits: 4 },
      { role: 'backend', changed: false, baseline: 'c'.repeat(40), candidate: 'c'.repeat(40), commits: 0 },
    ],
  };
  const docs = () => releaseDocuments(facts);
  const text = (name: string) => docs().find((d) => d.name === name)?.markdown ?? '';

  it('are the release notes and the transition plan', () => {
    expect(docs().map((d) => d.name)).toEqual(['release-notes', 'transition-plan']);
  });
  it('the notes list features and defect fixes under their own headings', () => {
    expect(text('release-notes')).toMatch(/## Features\n\n- I-0001 Saved links/);
    expect(text('release-notes')).toMatch(/## Defect fixes\n\n- I-0002 Broken delete button/);
  });
  it('the notes say which repositories change and which stay where they are', () => {
    expect(text('release-notes')).toContain(`- frontend: changed, ${'a'.repeat(12)} to ${'b'.repeat(12)} (4 commits)`);
    expect(text('release-notes')).toContain(`- backend: unchanged, stays at ${'c'.repeat(12)}`);
  });
  it('the plan says what to go back to', () => {
    expect(text('transition-plan')).toContain(`- frontend: ${'a'.repeat(40)}`);
  });
  it('what nobody has established is marked as not provided, not invented', () => {
    expect(text('transition-plan')).toContain('## Configuration\n\nNot provided.');
    expect(text('release-notes')).toContain('## Known issues\n\nNone recorded.');
  });
  it('does not contain the orchestration commit it will itself become part of', () => {
    const withOps: DocumentFacts = { ...facts, components: [...facts.components, { role: 'orchestration', changed: true, baseline: 'd'.repeat(40), candidate: 'e'.repeat(40), commits: 2 }] };
    expect(JSON.stringify(releaseDocuments(withOps))).not.toContain('e'.repeat(12));
  });
});
