/** Reads the test reports that Vitest, Playwright, Maven and Gradle can all write: JUnit XML. */
export interface ReportedTest {
  name: string;
  /** The file or class, where the report names one. */
  place: string;
  outcome: 'passed' | 'failed' | 'skipped';
  /** The requirements named in the test, as REQ-001. */
  requirements: string[];
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
function decoded(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (name !== undefined) return ENTITIES[name] ?? whole;
    const code = dec !== undefined ? Number(dec) : parseInt(hex ?? '', 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** Java names cannot have a dash, so REQ_001 and REQ001 count too. */
export function requirementsIn(name: string): string[] {
  return [...new Set([...name.matchAll(/(?<![a-z\d])REQ[-_ ]?(\d{3,})(?!\d)/gi)].map((m) => `REQ-${m[1] ?? ''}`))];
}

/** Null when the text is not a complete report. A damaged report says nothing about any test. */
export function readJunit(xml: string): ReportedTest[] | null {
  // What a test printed may look like markup.
  const text = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '').trim();
  const tags = [...text.matchAll(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/g)];
  // Every opening sign has to belong to a tag that was understood.
  if (tags.length !== (text.match(/</g) ?? []).length) return null;
  const root = tags[0]?.[2];
  if (root !== 'testsuites' && root !== 'testsuite') return null;

  const tests: ReportedTest[] = [];
  const open: string[] = [];
  let current: ReportedTest | null = null;
  let ended = false;
  for (const [, closing, tag = '', attributes = '', single] of tags) {
    if (ended) return null;
    if (closing) {
      if (open.pop() !== tag) return null;
      if (tag === 'testcase') current = null;
    } else {
      if (tag === 'testcase') {
        const given = new Map([...attributes.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1], decoded(m[2] ?? m[3] ?? '')]));
        const name = given.get('name') ?? '';
        current = { name, place: given.get('file') ?? given.get('classname') ?? '', outcome: 'passed', requirements: requirementsIn(name) };
        tests.push(current);
        if (single) current = null;
      } else if (current && open.at(-1) === 'testcase') {
        if (tag === 'failure' || tag === 'error') current.outcome = 'failed';
        else if (tag === 'skipped' && current.outcome === 'passed') current.outcome = 'skipped';
      }
      if (!single) open.push(tag);
    }
    ended = open.length === 0;
  }
  return ended ? tests : null;
}
