/** What a check command may see of this computer. */

// What a build or test run legitimately needs. Everything else in the service's environment stays out.
const PASSED_THROUGH = new Set([
  'PATH', 'PATHEXT', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'TMPDIR', 'SYSTEMROOT', 'SYSTEMDRIVE', 'COMSPEC',
  'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMDATA', 'NUMBER_OF_PROCESSORS',
  'JAVA_HOME', 'MAVEN_HOME', 'LANG', 'LC_ALL',
]);

export function checkEnvironment(): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => PASSED_THROUGH.has(key.toUpperCase()))), CI: 'true' };
}
