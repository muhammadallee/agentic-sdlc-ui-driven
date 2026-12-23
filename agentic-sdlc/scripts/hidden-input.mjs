// Asks for a secret in the terminal without showing it. What was typed is kept as it is: a password may start or end with a space. Reads standard input when there is no terminal.
export function readHidden(prompt) {
  return new Promise((resolve, reject) => {
    const { stdin } = process;
    let value = '';
    if (stdin.isTTY) {
      process.stdout.write(prompt);
      stdin.setRawMode(true);
    }
    stdin.setEncoding('utf8');
    const finish = () => {
      if (stdin.isTTY) {
        stdin.setRawMode(false);
        process.stdout.write('\n');
      }
      stdin.pause();
      resolve(value);
    };
    stdin.on('data', (chunk) => {
      for (const ch of chunk) {
        if (ch === '\u0003') {
          if (stdin.isTTY) stdin.setRawMode(false);
          return reject(new Error('canceled'));
        }
        if (ch === '\r' || ch === '\n') return finish();
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    });
    stdin.on('end', finish);
  });
}
