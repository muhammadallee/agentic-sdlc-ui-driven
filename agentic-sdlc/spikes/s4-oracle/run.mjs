#!/usr/bin/env node
// S4: Spring Boot 4 + Flyway + ojdbc + Testcontainers against real Oracle Database Free.
// Always: compile app and tests on JDK 21 and JDK 25, and enforce the no-substitute-database rule.
// With a working Docker daemon: run the Oracle integration tests (./mvnw verify) on both JDKs.
// Without one: record that part as BLOCKED. It is never reported as passed.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const evidenceDir = join(here, '../../docs/m0/evidence');
mkdirSync(evidenceDir, { recursive: true });
const win = process.platform === 'win32';

function findJdk(major) {
  if (process.env[`JDK${major}_HOME`]) return process.env[`JDK${major}_HOME`];
  const base = join(homedir(), '.jdks');
  if (!existsSync(base)) return null;
  const hasJava = (dir) => existsSync(join(dir, 'bin', win ? 'java.exe' : 'java'));
  for (const name of readdirSync(base).filter((d) => !d.startsWith('.') && new RegExp(`(^|-)${major}\\.`).test(d))) {
    const dir = join(base, name);
    if (hasJava(dir)) return dir;
    // Some distributions unpack with one extra directory level.
    const nested = readdirSync(dir).map((d) => join(dir, d)).find(hasJava);
    if (nested) return nested;
  }
  return null;
}

function mvnw(jdk, args) {
  const env = { ...process.env, JAVA_HOME: jdk };
  const [cmd, argv] = win ? ['cmd', ['/c', join(here, 'mvnw.cmd'), ...args]] : [join(here, 'mvnw'), args];
  try {
    return { ok: true, out: execFileSync(cmd, argv, { cwd: here, env, encoding: 'utf8', timeout: 1_800_000, maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (e) {
    return { ok: false, out: `${e.stdout ?? ''}\n${e.stderr ?? ''}` };
  }
}
const errorLines = (out) => out.split(/\r?\n/).filter((l) => /\[ERROR\]|BUILD FAILURE/.test(l)).slice(0, 15);

let dockerVersion = null;
try {
  dockerVersion = execFileSync('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
} catch { /* daemon unavailable */ }

const checks = [];
const record = (name, status, detail) => {
  checks.push({ name, status, detail });
  console.log(`${status.padEnd(7)} ${name} :: ${JSON.stringify(detail)}`);
};

for (const major of [21, 25]) {
  const jdk = findJdk(major);
  if (!jdk) {
    record(`JDK ${major}: available`, 'BLOCKED', `no JDK ${major} found; set JDK${major}_HOME`);
    continue;
  }
  const build = mvnw(jdk, ['-B', '-ntp', 'clean', 'test-compile', 'dependency:tree']);
  record(`JDK ${major}: Spring Boot 4.2.0 app and Oracle integration test compile; enforcer passes`,
    build.ok ? 'PASS' : 'FAIL', build.ok ? 'BUILD SUCCESS' : errorLines(build.out));
  if (build.ok) {
    const banned = build.out.match(/(com\.h2database|org\.hsqldb|org\.apache\.derby|org\.postgresql:postgresql|com\.mysql|sqlite-jdbc)[^\s]*/g) ?? [];
    record(`JDK ${major}: no substitute database driver in the dependency tree`, banned.length === 0 ? 'PASS' : 'FAIL', banned);
    const versions = [...new Set(build.out.match(/(ojdbc17|flyway-database-oracle|flyway-core|testcontainers-oracle-free|hibernate-core):jar:[^:\s]+/g) ?? [])];
    record(`JDK ${major}: resolved versions`, 'PASS', versions);
  }
  if (!dockerVersion) {
    record(`JDK ${major}: migration and JPA tests against Oracle Database Free`, 'BLOCKED', 'Docker daemon is not reachable on this machine');
  } else if (build.ok) {
    const verify = mvnw(jdk, ['-B', '-ntp', 'verify']);
    const summary = verify.out.match(/Tests run: \d+, Failures: \d+, Errors: \d+, Skipped: \d+/g)?.at(-1) ?? null;
    record(`JDK ${major}: migration and JPA tests against Oracle Database Free`, verify.ok ? 'PASS' : 'FAIL', verify.ok ? summary : errorLines(verify.out));
  }
}

const evidence = { spike: 'S4', ranAt: new Date().toISOString(), platform: `${process.platform}-${process.arch}`, dockerServer: dockerVersion, checks };
writeFileSync(join(evidenceDir, 's4-oracle.json'), JSON.stringify(evidence, null, 2) + '\n');
process.exitCode = checks.some((c) => c.status === 'FAIL') ? 1 : 0;
