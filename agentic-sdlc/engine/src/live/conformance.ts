/**
 * Rules the engine decides by reading generated code (plan section 5; AC-58 to AC-64).
 *
 * These are static checks on text. They find what can be found without running the application: a route missing from the
 * API inventory, a request body that is never validated, a colour written into a component. They do not replace the
 * reviewer, and a pass here is not a claim that the code is good. Each finding says what to change.
 */
import { parse as parseYaml } from 'yaml';
import type { RepositoryRole } from './repositories.ts';

/** A repository at one commit: every path, and any file's text (null when it is missing or too large to read). */
export interface Repo {
  list: string[];
  read: (path: string) => Promise<string | null>;
}

export interface ConformanceInput {
  role: RepositoryRole;
  repo: Repo;
  /** Paths added or modified by the iteration. */
  changed: string[];
}

export const API_INVENTORY = 'artifacts/product/api/api-inventory.csv';
const INVENTORY_HEADER = 's.no,api,security';
const AUDIENCES = ['frontend', 'internal', 'partner', 'public'] as const;
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
const OPERATIONAL = /^\/(actuator|health|ready|live)(\/|$)/;

export async function conformanceFindings(input: ConformanceInput): Promise<string[]> {
  return input.role === 'backend' ? backendFindings(input) : frontendFindings(input);
}

// ---------------------------------------------------------------- backend

const isMainJava = (path: string) => path.endsWith('.java') && !/(^|\/)src\/test\//.test(path);

async function backendFindings({ repo, changed }: ConformanceInput): Promise<string[]> {
  const findings: string[] = [];
  const javaPaths = repo.list.filter(isMainJava);
  const sources = new Map<string, string>();
  for (const path of javaPaths) {
    const text = await repo.read(path);
    if (text !== null) sources.set(path, text);
  }

  const routes = new Map<string, string>(); // "GET /a/b" -> file
  for (const [path, text] of sources) for (const route of routesIn(text)) routes.set(route, path);
  if (routes.size > 0) {
    findings.push(...await inventoryFindings(repo, routes));
    findings.push(...await contractFindings(repo, routes));
    if (![...sources.values()].some((text) => /\bhttpBasic\s*\(/.test(text))) {
      findings.push('backend: every business endpoint must require Basic Auth from the gateway, but no Spring Security configuration with httpBasic( was found.');
    }
  } else if (repo.list.includes(API_INVENTORY)) {
    const rows = ((await repo.read(API_INVENTORY)) ?? '').split(/\r?\n/).filter((line) => line.trim() && !line.startsWith('s.no')).length;
    if (rows > 0) findings.push(`backend: ${API_INVENTORY} lists ${rows} operations, but no controller serves any. The inventory is stale.`);
  }

  for (const path of changed.filter(isMainJava)) {
    const text = sources.get(path) ?? await repo.read(path);
    if (text === null) continue;
    findings.push(...codingFindings(path, text));
  }

  const usesOutbound = [...sources.values()].some((text) => OUTBOUND.test(text));
  if (usesOutbound && !(await hasVirtualThreadDecision(repo, sources))) {
    findings.push('backend: outbound REST is used, but the virtual-thread strategy is not explicit. Set spring.threads.virtual.enabled to true or false in the application configuration, or create virtual threads on purpose.');
  }

  if (repo.list.includes('pom.xml') && (changed.includes('pom.xml') || changed.some(isMainJava))) {
    const pom = (await repo.read('pom.xml')) ?? '';
    if (!/spring-boot-starter-actuator/.test(pom)) findings.push('backend: pom.xml has no spring-boot-starter-actuator, so there are no health or readiness checks.');
    if (!/opentelemetry|micrometer-tracing/i.test(pom)) findings.push('backend: pom.xml has no OpenTelemetry or micrometer-tracing dependency, so requests are not traced.');
  }
  return findings;
}

const OUTBOUND = /\bRestClient\s*\.\s*(?:create|builder)\b|@HttpExchange|\bHttpServiceProxyFactory\b/;

async function hasVirtualThreadDecision(repo: Repo, sources: Map<string, string>): Promise<boolean> {
  for (const text of sources.values()) if (/Thread\s*\.\s*ofVirtual|newVirtualThreadPerTaskExecutor/.test(text)) return true;
  for (const path of repo.list.filter((p) => /(^|\/)application[^/]*\.(properties|ya?ml)$/.test(p))) {
    const text = (await repo.read(path)) ?? '';
    if (/spring\.threads\.virtual\.enabled\s*[=:]\s*(true|false)/.test(text) || /virtual:\s*\r?\n\s*enabled:\s*(true|false)/.test(text)) return true;
  }
  return false;
}

/** "GET /api/v1/payments/{id}" for each mapping in one controller file. */
function routesIn(text: string): string[] {
  if (!/@(RestController|Controller)\b/.test(text)) return [];
  const declaration = /\b(?:class|interface)\s+\w+/.exec(text);
  const split = declaration?.index ?? 0;
  const annotation = /@(Get|Post|Put|Delete|Patch|Request)Mapping\b(?:\s*\(([^)]*)\))?/g;
  let base = '';
  const found: string[] = [];
  for (let match = annotation.exec(text); match; match = annotation.exec(text)) {
    const kind = match[1] ?? '';
    const args = match[2] ?? '';
    const paths = literals(args);
    if (match.index < split) {
      if (kind === 'Request') base = paths[0] ?? '';
      continue;
    }
    const verbs = kind === 'Request' ? [...args.matchAll(/RequestMethod\.(\w+)/g)].map((m) => (m[1] ?? '').toUpperCase()) : [kind.toUpperCase()];
    for (const verb of verbs.length > 0 ? verbs : ['GET']) for (const path of paths.length > 0 ? paths : ['']) found.push(`${verb} ${joinPaths(base, path)}`);
  }
  return found;
}

/** The URL strings in an annotation's arguments, leaving out produces, consumes, params, headers and name. */
function literals(args: string): string[] {
  const cleaned = args.replace(/\b(?:produces|consumes|params|headers|name)\s*=\s*(?:\{[^}]*\}|"[^"]*"|[\w.]+)/g, '');
  return [...cleaned.matchAll(/"([^"]*)"/g)].map((m) => m[1] ?? '');
}

function joinPaths(base: string, path: string): string {
  const joined = `/${base}/${path}`.replace(/\/{2,}/g, '/').replace(/\{(\w+):[^}]*\}/g, '{$1}');
  return joined.length > 1 ? joined.replace(/\/$/, '') : joined;
}

async function inventoryFindings(repo: Repo, routes: Map<string, string>): Promise<string[]> {
  const text = await repo.read(API_INVENTORY);
  if (text === null) return [`backend: ${API_INVENTORY} does not exist, but the code serves ${routes.size} operations. Write the inventory with the header \`${INVENTORY_HEADER}\`, one row per operation.`];
  const findings: string[] = [];
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines[0]?.trim() !== INVENTORY_HEADER) findings.push(`backend: ${API_INVENTORY}: the header must be exactly \`${INVENTORY_HEADER}\`.`);
  const rows = lines.slice(1).map((line) => line.split(',').map((cell) => cell.trim()));
  const listed = new Map<string, string>();
  const apis: string[] = [];
  rows.forEach((cells, index) => {
    if (cells.length !== 3) {
      findings.push(`backend: ${API_INVENTORY}: row ${index + 1} must have exactly three columns (${INVENTORY_HEADER}).`);
      return;
    }
    const [serial = '', api = '', security = ''] = cells;
    if (Number(serial) !== index + 1) findings.push(`backend: ${API_INVENTORY}: serial numbers must run 1, 2, 3... in the order of the API column; row ${index + 1} has \`${serial}\`.`);
    if (!/^(GET|POST|PUT|PATCH|DELETE) \/\S*$/.test(api)) findings.push(`backend: ${API_INVENTORY}: row ${index + 1} has \`${api}\`, which is not \`METHOD /path\`.`);
    listed.set(api, security);
    apis.push(api);
  });
  if (apis.some((api, i) => i > 0 && (apis[i - 1] ?? '') > api)) findings.push(`backend: ${API_INVENTORY}: rows are not in the deterministic order (sorted by the API column), so serial numbers are not stable.`);
  for (const route of routes.keys()) if (!listed.has(route)) findings.push(`backend: \`${route}\` is served by ${routes.get(route)} but is not in the inventory ${API_INVENTORY}.`);
  for (const [api, security] of listed) {
    if (!routes.has(api)) findings.push(`backend: \`${api}\` is in the inventory, but no controller serves it. The inventory is stale.`);
    else if (!OPERATIONAL.test(api.split(' ')[1] ?? '') && !/^basic auth$/i.test(security)) findings.push(`backend: \`${api}\` must show Basic Auth as its security in the inventory, not \`${security}\`: the gateway authenticates to the backend with it.`);
  }
  return findings;
}

async function contractFindings(repo: Repo, routes: Map<string, string>): Promise<string[]> {
  const candidates = repo.list.filter((p) => /(^|\/)openapi\.(ya?ml|json)$/.test(p));
  const path = candidates.find((p) => p.startsWith('artifacts/product/api/')) ?? candidates[0];
  if (!path) return ['backend: there is no OpenAPI contract. Add openapi.yaml under artifacts/product/api/ describing every operation, each with an x-audience.'];
  let document: unknown;
  try {
    document = parseYaml((await repo.read(path)) ?? '');
  } catch {
    return [`backend: ${path} is not valid OpenAPI (it cannot be parsed).`];
  }
  const paths = (document as { paths?: Record<string, Record<string, unknown>> } | null)?.paths ?? {};
  const findings: string[] = [];
  const described = new Set<string>();
  for (const [url, item] of Object.entries(paths)) {
    for (const method of METHODS) {
      const operation = item?.[method];
      if (operation === undefined) continue;
      const key = `${method.toUpperCase()} ${url}`;
      described.add(key);
      if (!routes.has(key)) {
        findings.push(`backend: \`${key}\` is in the OpenAPI contract, but no controller serves it.`);
        continue;
      }
      if (OPERATIONAL.test(url)) continue;
      const audience = (operation as { 'x-audience'?: unknown } | null)?.['x-audience'];
      if (typeof audience !== 'string' || !(AUDIENCES as readonly string[]).includes(audience)) {
        findings.push(`backend: \`${key}\` has no x-audience in the OpenAPI contract (one of ${AUDIENCES.join(', ')}).`);
      } else if (audience === 'frontend') {
        if (/\/v\d+(\/|$)/.test(url)) findings.push(`backend: \`${key}\` is classified frontend-exclusive, so its URL must be unversioned.`);
      } else if (!/^\/api\/v\d+\//.test(url)) {
        findings.push(`backend: \`${key}\` is classified ${audience}, so its URL must be versioned as /api/v<n>/....`);
      }
    }
  }
  for (const route of routes.keys()) if (!described.has(route) && !OPERATIONAL.test(route.split(' ')[1] ?? '')) findings.push(`backend: \`${route}\` is served by the code but is not in the OpenAPI contract.`);
  return findings;
}

function codingFindings(path: string, text: string): string[] {
  const findings: string[] = [];
  const add = (what: string) => findings.push(`backend: ${path}: ${what}`);
  // AC-60: coding rules.
  if (/@Autowired\s+(?:(?:private|protected|public)\s+)?(?:final\s+)?[\w<>?,.[\] ]+?\s+\w+\s*(?:=[^;]*)?;/.test(text)) add('uses field injection (@Autowired on a field). Inject through the constructor.');
  if (/@(RestController|Controller)\b/.test(text)) {
    for (const match of text.matchAll(/@RequestBody\b/g)) {
      const at = match.index;
      const before = Math.max(text.lastIndexOf('(', at), text.lastIndexOf(',', at));
      const ends = [text.indexOf(',', at + 12), text.indexOf(')', at + 12)].filter((i) => i >= 0);
      const parameter = text.slice(before < 0 ? 0 : before, ends.length ? Math.min(...ends) : text.length);
      if (!/@Valid(ated)?\b/.test(parameter)) {
        add('has a @RequestBody that is not validated. Add @Valid or @Validated to it.');
        break;
      }
    }
  }
  if (/create(?:Native)?Query\(\s*"[^"]*"\s*\+/.test(text)) add('builds a query by concatenating strings. Use the Criteria API or bind parameters.');
  if (/catch\s*\([^)]*\)\s*\{\s*\}/.test(text)) add('has an empty catch block. Handle the exception or let it propagate.');
  // AC-61: outbound REST.
  if (/\bnew\s+RestTemplate\b|\bRestTemplate\s+\w+/.test(text)) add('uses RestTemplate. Outbound REST must use RestClient or an @HttpExchange interface.');
  if (/\.openConnection\s*\(|\bHttpURLConnection\b/.test(text)) add('opens a raw HTTP connection. Outbound REST must use RestClient or an @HttpExchange interface.');
  if (/\bRestClient\s*\.\s*(?:create|builder)\b/.test(text) && !/connectTimeout|readTimeout|requestFactory|ClientHttpRequestFactorySettings/i.test(text)) add('creates a RestClient without a connect or read timeout.');
  // AC-62: logging.
  if (/\bSystem\s*\.\s*(?:out|err)\s*\./.test(text)) add('writes to System.out or System.err. Log with SLF4J.');
  if (/\.printStackTrace\s*\(/.test(text)) add('calls printStackTrace. Log the exception with SLF4J.');
  if (/java\.util\.logging|org\.apache\.log4j|org\.apache\.logging\.log4j|\bLogger\s*\.\s*getLogger\s*\(/.test(text)) add('uses a logging API other than SLF4J.');
  for (const call of text.matchAll(/\blog(?:ger)?\s*\.\s*(?:trace|debug|info|warn|error)\s*\(([^;]*)\)\s*;/g)) {
    const args = (call[1] ?? '').replace(/"(?:[^"\\]|\\.)*"/g, '');
    if (/\b\w*(?:password|passwd|secret|token|apikey|authorization)\w*\b/i.test(args)) {
      add('logs what looks like a secret value (a password, token or key). Redact it.');
      break;
    }
  }
  return findings;
}

// --------------------------------------------------------------- frontend

const SOURCE = /\.(?:ts|tsx|js|jsx)$/;
const TEST_FILE = /\.(?:test|spec)\.[jt]sx?$|(^|\/)(?:test|tests|e2e|__tests__)\//;
const GATEWAY_LAYER = /(^|\/)src\/(?:api|gateway|client)\/|(^|\/)[\w-]*client\.[jt]sx?$/;
const TOKEN_FILE = /^(?:index|tokens?|theme|variables|globals?)\.css$|(^|\/)(?:tokens|theme)\//i;

async function frontendFindings({ repo, changed }: ConformanceInput): Promise<string[]> {
  const findings: string[] = [];
  const add = (path: string, what: string) => findings.push(`frontend: ${path}: ${what}`);
  const packageText = repo.list.includes('package.json') ? await repo.read('package.json') : null;
  if (packageText !== null) findings.push(...await buildFindings(repo, packageText));

  for (const path of changed) {
    if (TEST_FILE.test(path)) continue;
    const base = path.slice(path.lastIndexOf('/') + 1);
    if (/(^|\/)\.env(\..*)?$/.test(path)) {
      const text = (await repo.read(path)) ?? '';
      if (/^\s*VITE_\w*(?:PASSWORD|SECRET|CREDENTIAL|BASIC|PRIVATE)\w*\s*=/im.test(text)) add(path, 'puts a secret in an environment file. Anything named VITE_ ships in the browser bundle.');
      continue;
    }
    const isCss = path.endsWith('.css');
    if (!SOURCE.test(path) && !isCss) continue;
    const text = await repo.read(path);
    if (text === null) continue;
    // AC-63: design tokens.
    if (path.endsWith('.tsx') && /#[0-9a-fA-F]{3,8}\b/.test(text)) add(path, 'writes a colour into a component. Use a design token.');
    if (isCss && !TOKEN_FILE.test(base) && !TOKEN_FILE.test(path) && /#[0-9a-fA-F]{3,8}\b/.test(text)) add(path, 'writes a colour outside the files that define design tokens. Use a design token.');
    if (isCss || !/(^|\/)src\//.test(path)) continue;
    // AC-64: the gateway and credentials.
    if (!GATEWAY_LAYER.test(path) && /\bfetch\s*\(|\baxios\b|new\s+XMLHttpRequest/.test(text)) add(path, 'calls the network directly. Go through the typed gateway client in src/api/.');
    if (/Authorization['"]?\s*[:=]\s*[`'"]Basic\s+[A-Za-z0-9+/=]{6,}/.test(text) || /\bbtoa\s*\([^)]*[`'"]:[`'"]/.test(text)) add(path, 'contains backend credentials (a Basic Authorization header or an encoded user:password). Only the gateway holds them.');
    if (/(?:localStorage|sessionStorage)\.setItem\(\s*[`'"][^`'"]*(?:token|password|secret|credential|basic)/i.test(text)) add(path, 'keeps a credential in browser storage.');
  }
  return findings;
}

async function buildFindings(repo: Repo, packageText: string): Promise<string[]> {
  const findings: string[] = [];
  const add = (what: string) => findings.push(`frontend: ${what}`);
  let manifest: { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  try {
    manifest = JSON.parse(packageText) as typeof manifest;
  } catch {
    return ['frontend: package.json is not valid JSON.'];
  }
  const versions = { ...manifest.dependencies, ...manifest.devDependencies };
  for (const name of ['react', 'typescript']) {
    const version = versions[name];
    if (version === undefined) add(`package.json has no ${name} dependency.`);
    else if (!/^\d+\.\d+\.\d+/.test(version)) add(`${name} is not pinned (${version}). Use an exact version.`);
  }
  const scripts = manifest.scripts ?? {};
  if (!scripts.lint) add('package.json has no lint script.');
  if (!scripts.typecheck && !Object.values(scripts).some((command) => /\btsc\b/.test(command))) add('package.json has no typecheck script (or any script that runs tsc).');

  const configs = repo.list.filter((p) => !p.includes('/') && /^tsconfig[^/]*\.json$/.test(p));
  if (configs.length === 0) add('there is no tsconfig.json.');
  else {
    let strict = false;
    for (const path of configs) if (/"strict"\s*:\s*true/.test((await repo.read(path)) ?? '')) strict = true;
    if (!strict) add('TypeScript is not strict: set "strict": true in tsconfig.');
  }

  let architecture = repo.list.some((p) => /^\.dependency-cruiser\.(?:js|cjs|mjs|json)$/.test(p));
  for (const path of repo.list.filter((p) => !p.includes('/') && /^(?:eslint\.config\.[cm]?[jt]s|\.eslintrc(?:\.[\w]+)?)$/.test(p))) {
    if (/no-restricted-imports|no-restricted-paths|eslint-plugin-boundaries|boundaries\/|import\/no-cycle/.test((await repo.read(path)) ?? '')) architecture = true;
  }
  if (!architecture) add('there is no dependency architecture rule. Configure no-restricted-imports or eslint-plugin-boundaries in the ESLint config, or dependency-cruiser.');
  return findings;
}
