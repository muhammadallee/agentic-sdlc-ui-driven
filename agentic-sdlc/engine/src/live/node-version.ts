/** Which Node image a repository can be tested with, from the `engines.node` range in its package.json. */

type Version = [number, number, number];
interface Range { from: Version; before: Version }

/** The images on offer, the preferred one first, each with a version its tag is known to have reached. */
const IMAGES: Version[] = [[22, 21, 0], [24, 11, 0], [20, 19, 0], [18, 20, 0]];
const FIRST: Version = [0, 0, 0];
const NEVER: Version = [Infinity, 0, 0];

const compare = (a: Version, b: Version) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

function comparator(token: string): Range | null {
  const match = /^(\^|~|>=|<=|>|<|=)?v?(?:([xX*])|(0|[1-9]\d{0,4})(?:\.(?:[xX*](?:\.[xX*])?|(0|[1-9]\d{0,4})(?:\.(?:[xX*]|(0|[1-9]\d{0,4})))?))?)$/.exec(token);
  if (!match) return null;
  const [, operator = '', any] = match;
  if (any) return operator === '>' || operator === '<' ? null : { from: FIRST, before: NEVER };
  const [major, minor, patch] = [Number(match[3]), match[4] === undefined ? null : Number(match[4]), match[5] === undefined ? null : Number(match[5])];
  const start: Version = [major, minor ?? 0, patch ?? 0];
  // The first version after everything the written part stands for: `20` stands for all of 20.x.
  const after: Version = minor === null ? [major + 1, 0, 0] : patch === null ? [major, minor + 1, 0] : [major, minor, patch + 1];
  switch (operator) {
    case '>=': return { from: start, before: NEVER };
    case '>': return { from: after, before: NEVER };
    case '<': return { from: FIRST, before: start };
    case '<=': return { from: FIRST, before: after };
    case '^': return { from: start, before: [major + 1, 0, 0] };
    case '~': return { from: start, before: minor === null ? [major + 1, 0, 0] : [major, minor + 1, 0] };
    default: return { from: start, before: after };
  }
}

function alternative(text: string): Range | null {
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(text.trim());
  const tokens = hyphen ? [`>=${hyphen[1]}`, `<=${hyphen[2]}`] : text.replace(/(\^|~|>=|<=|>|<|=)\s+/g, '$1').split(/\s+/).filter(Boolean);
  let range: Range = { from: FIRST, before: NEVER };
  for (const token of tokens.length > 0 ? tokens : ['*']) {
    const next = comparator(token);
    if (!next) return null;
    range = { from: compare(next.from, range.from) > 0 ? next.from : range.from, before: compare(next.before, range.before) < 0 ? next.before : range.before };
  }
  return range;
}

/**
 * The major version to use, or null when the range cannot be read or no image is sure to satisfy it. An image tag such
 * as `node:22` moves on within 22.x, so a range has to allow everything from the version it has reached up to 23.
 */
export function nodeMajor(range: string): string | null {
  const alternatives = range.split('||').map(alternative);
  if (alternatives.some((r) => r === null)) return null;
  const fits = IMAGES.find((image) => alternatives.some((r) => r && compare(r.from, image) <= 0 && compare([image[0] + 1, 0, 0], r.before) <= 0));
  return fits ? String(fits[0]) : null;
}
