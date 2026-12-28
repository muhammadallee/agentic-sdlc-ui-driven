/** Whether agents can run at all, asked before a person starts paid work. It costs nothing. */
import { execFile } from 'node:child_process';

const HOW = 'Run `claude auth login` in a terminal on this computer and start again. Nothing was spent.';

/** Why no agent could run, or null. An answer that cannot be understood stops nobody: the run itself then says what is wrong. */
export function claudeProblem(command: { file: string; args: string[] } = { file: 'claude', args: [] }): Promise<string | null> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^CLAUDE(CODE|_CODE_|_PID)/i.test(key)));
  return new Promise((resolve) => {
    execFile(command.file, [...command.args, 'auth', 'status', '--json'], { env, timeout: 20_000, windowsHide: true }, (error, stdout) => {
      if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return resolve('Claude Code was not found on this computer, so no agent can run. Install it and start again. Nothing was spent.');
      try {
        // The answer also names the account. Only this one field is looked at, and nothing of it is kept.
        const { loggedIn } = JSON.parse(stdout) as { loggedIn?: unknown };
        resolve(loggedIn === false ? `Claude Code is not signed in, so no agent can run. ${HOW}` : null);
      } catch {
        resolve(null);
      }
    });
  });
}
