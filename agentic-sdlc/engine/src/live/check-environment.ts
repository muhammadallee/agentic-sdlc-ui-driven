/** What a check command may see of this computer, and what is never shown of its output. */

// What a build or test run legitimately needs. Everything else in the service's environment stays out.
const PASSED_THROUGH = new Set([
  'PATH', 'PATHEXT', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'TMPDIR', 'SYSTEMROOT', 'SYSTEMDRIVE', 'COMSPEC',
  'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMDATA', 'NUMBER_OF_PROCESSORS',
  'JAVA_HOME', 'MAVEN_HOME', 'LANG', 'LC_ALL',
]);

export function checkEnvironment(): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => PASSED_THROUGH.has(key.toUpperCase()))), CI: 'true' };
}

export const SECRETS: readonly [string, RegExp][] = [
  ['a GitLab access token', /glpat-[\w-]{20,}/],
  ['a GitHub access token', /ghp_[A-Za-z0-9]{36}/],
  ['an Anthropic API key', /sk-ant-[\w-]{20,}/],
  ['an AWS access key', /AKIA[0-9A-Z]{16}/],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];


/** Output with anything that looks like a credential replaced. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const [, pattern] of SECRETS) out = out.replace(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`), '[removed]');
  return out;
}
