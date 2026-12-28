import { expect, it } from 'vitest';
import { claudeProblem } from '../src/claude/signed-in.ts';

const says = (stdout: string, code = 0) => ({ file: process.execPath, args: ['-e', `process.stdout.write(${JSON.stringify(stdout)}); process.exitCode = ${code}`, '--'] });

it('says how to sign in when nobody is, also when the command ends with an error', async () => {
  expect(await claudeProblem(says('{"loggedIn":false}', 1))).toMatch(/not signed in.*claude auth login/);
});
it('has nothing to say when somebody is signed in', async () => {
  expect(await claudeProblem(says('{"loggedIn":true,"email":"person@example.com"}'))).toBeNull();
});
it('does not stop work because of an answer it cannot understand', async () => {
  expect(await claudeProblem(says('unknown command', 1))).toBeNull();
});
it('says so when Claude Code is not installed', async () => {
  expect(await claudeProblem({ file: 'no-such-program-here', args: [] })).toMatch(/was not found/);
});
