/**
 * Whether another pass is worth its money. Failures are reduced to what stays the same between two runs of the
 * same check, and a pass that brings back everything an earlier pass failed on has made no progress.
 */
const NOISE: readonly [RegExp, string][] = [
  [/\u001b\[[0-9;]*m/g, ''],
  [/\d{4}-\d\d-\d\d[T ][\d:.]+Z?/g, '<time>'],
  [/\S*I-\d{4,}-verify-[^\\/\s]+[\\/]/g, ''],
  [/\b\d+(\.\d+)?\s?(ms|s)\b/g, '<duration>'],
  [/\b(?=[0-9a-f]*\d)[0-9a-f]{7,64}\b/g, '<id>'],
  [/:\d+(:\d+)?\b/g, ''],
];
const FAILING = /\b(error|fail(ed|ure)?|not ok|expected|cannot|exception)\b|[✗✘×]/i;

export function failureKeys(source: string, output: string): string[] {
  const lines = output.split('\n').map((line) => NOISE.reduce((text, [noise, by]) => text.replace(noise, by), line).trim()).filter(Boolean);
  const failing = lines.filter((line) => FAILING.test(line));
  return [...new Set((failing.length > 0 ? failing : lines.slice(-5)).map((line) => `${source}: ${line.slice(0, 200)}`))].sort();
}

/** The index of an earlier pass whose failures have all come back, or null. Fewer failures than before is progress. */
export function repeats(history: readonly (readonly string[])[]): number | null {
  const last = new Set(history.at(-1));
  const found = history.slice(0, -1).findIndex((earlier) => earlier.length > 0 && earlier.every((key) => last.has(key)));
  return found < 0 ? null : found;
}
