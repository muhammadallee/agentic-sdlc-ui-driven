/** Commands as a person types them, one per line, and as the service runs them: a program and its arguments. There is no shell, so nothing else is understood. */
export function splitCommand(line: string): string[] {
  const words: string[] = [];
  let word: string | null = null;
  let quote: string | null = null;
  for (const c of line) {
    if (quote) {
      if (c === quote) quote = null;
      else word = (word ?? '') + c;
    } else if (c === '"' || c === "'") {
      quote = c;
      word ??= '';
    } else if (/\s/.test(c)) {
      if (word !== null) words.push(word);
      word = null;
    } else word = (word ?? '') + c;
  }
  if (quote) throw new Error(`A quotation mark is not closed in: ${line.trim()}`);
  if (word !== null) words.push(word);
  return words;
}

/** Signs that only mean something to a shell. They would reach the program as plain text. */
const SHELL = new Set(['&&', '||', '|', ';', '>', '>>', '<']);
export function parseCommands(text: string): string[][] {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const words = splitCommand(line);
    const sign = words.find((w) => SHELL.has(w));
    if (sign) throw new Error(`Write one command per line, without ${sign}: ${line}`);
    return words;
  });
}
export const showCommands = (commands: string[][]) => commands.map((c) => c.map((w) => (/^[^\s"']+$/.test(w) ? w : w.includes('"') ? `'${w}'` : `"${w}"`)).join(' ')).join('\n');
