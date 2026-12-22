/**
 * Markdown to a minimal DOCX: headings, paragraphs and bullet lines.
 *
 * A DOCX is a zip of XML parts. Writing it here keeps the output byte for byte reproducible
 * (fixed part order, no timestamps), so a published checksum can be checked by regenerating it.
 */
import { zip } from '../platform/zip.ts';

const escape = (text: string): string =>
  text
    // XML 1.0 has no way to carry these, escaped or not.
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function paragraph(text: string, style?: string): string {
  const properties = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : '';
  return `<w:p>${properties}<w:r><w:t xml:space="preserve">${escape(text)}</w:t></w:r></w:p>`;
}

function documentXml(markdown: string): string {
  const body = markdown.split(/\r?\n/).flatMap((line) => {
    if (!line.trim()) return [];
    const heading = /^(#{1,3}) +(.*)$/.exec(line);
    if (heading) return [paragraph(heading[2] ?? '', `Heading${String(heading[1]?.length ?? 1)}`)];
    const bullet = /^\s*[-*] +(.*)$/.exec(line);
    if (bullet) return [paragraph(`• ${bullet[1] ?? ''}`)];
    return [paragraph(line)];
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}</w:body></w:document>`;
}

const style = (id: string, name: string, halfPoints: number) =>
  `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="${halfPoints}"/></w:rPr></w:style>`;

function parts(markdown: string): [string, string][] {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  return [
    ['[Content_Types].xml', `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`],
    ['_rels/.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/_rels/document.xml.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['word/document.xml', documentXml(markdown)],
    ['word/styles.xml', `${head}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${style('Heading1', 'heading 1', 32)}${style('Heading2', 'heading 2', 26)}${style('Heading3', 'heading 3', 22)}</w:styles>`],
  ];
}

export function markdownToDocx(markdown: string): Uint8Array {
  return zip(parts(markdown).map(([path, text]) => ({ path, data: Buffer.from(text, 'utf8') })));
}
