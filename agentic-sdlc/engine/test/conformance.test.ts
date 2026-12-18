/** Rules the engine decides by reading generated code (plan section 5, AC-58 to AC-64). In-memory repositories. */
import { describe, expect, it } from 'vitest';
import { conformanceFindings, type Repo } from '../src/live/conformance.ts';

function repo(files: Record<string, string>): Repo {
  return { list: Object.keys(files), read: (path) => Promise.resolve(files[path] ?? null) };
}
const all = (files: Record<string, string>) => Object.keys(files);
const omit = (files: Record<string, string>, path: string) => Object.fromEntries(Object.entries(files).filter(([name]) => name !== path));
const backend = (files: Record<string, string>, changed = all(files)) => conformanceFindings({ role: 'backend', repo: repo(files), changed });
const frontend = (files: Record<string, string>, changed = all(files)) => conformanceFindings({ role: 'frontend', repo: repo(files), changed });

const CONTROLLER = `package app;
import org.springframework.web.bind.annotation.*;
@RestController
@RequestMapping("/api/v1/payments")
class PaymentController {
  @GetMapping("/{id}") String one(@PathVariable String id) { return id; }
  @PostMapping String create(@Valid @RequestBody Payment p) { return "ok"; }
}`;
const SECURITY = 'class SecurityConfig { void configure(HttpSecurity http) { http.httpBasic(withDefaults()); } }';
const INVENTORY = 's.no,api,security\n1,GET /api/v1/payments/{id},Basic Auth\n2,POST /api/v1/payments,Basic Auth\n';
const OPENAPI = `openapi: 3.0.3
paths:
  /api/v1/payments/{id}:
    get: { x-audience: internal }
  /api/v1/payments:
    post: { x-audience: partner }
`;
const POM = '<project><dependencies><dependency><artifactId>spring-boot-starter-actuator</artifactId></dependency><dependency><artifactId>micrometer-tracing-bridge-otel</artifactId></dependency></dependencies></project>';
const GOOD_BACKEND = {
  'src/main/java/app/PaymentController.java': CONTROLLER,
  'src/main/java/app/SecurityConfig.java': SECURITY,
  'artifacts/product/api/api-inventory.csv': INVENTORY,
  'artifacts/product/api/openapi.yaml': OPENAPI,
  'pom.xml': POM,
};

describe('a conforming backend', () => {
  it('has no findings', async () => {
    expect(await backend(GOOD_BACKEND)).toEqual([]);
  });
  it('is not checked for the API rules when it serves no routes', async () => {
    expect(await backend({ 'pom.xml': POM, 'src/main/java/app/Util.java': 'class Util {}' })).toEqual([]);
  });
});

describe('API inventory (AC-58)', () => {
  it('requires the inventory when the backend serves routes', async () => {
    const without = omit(GOOD_BACKEND, 'artifacts/product/api/api-inventory.csv');
    expect(await backend(without)).toEqual([expect.stringMatching(/api-inventory\.csv.*does not exist/)]);
  });
  it('requires the exact header', async () => {
    const found = await backend({ ...GOOD_BACKEND, 'artifacts/product/api/api-inventory.csv': 'no,api,security\n1,GET /api/v1/payments/{id},Basic Auth\n2,POST /api/v1/payments,Basic Auth\n' });
    expect(found.join('\n')).toMatch(/header must be exactly `s\.no,api,security`/);
  });
  it('names an operation the inventory leaves out', async () => {
    const found = await backend({ ...GOOD_BACKEND, 'artifacts/product/api/api-inventory.csv': 's.no,api,security\n1,GET /api/v1/payments/{id},Basic Auth\n' });
    expect(found).toEqual([expect.stringMatching(/POST \/api\/v1\/payments.*not in the inventory/)]);
  });
  it('names an inventory row that no controller serves, as stale', async () => {
    const found = await backend({ ...GOOD_BACKEND, 'artifacts/product/api/api-inventory.csv': `${INVENTORY}3,PUT /api/v1/payments/{id},Basic Auth\n` });
    expect(found).toEqual([expect.stringMatching(/PUT \/api\/v1\/payments\/\{id\}.*no controller serves/)]);
  });
  it('requires serial numbers to be sequential and the rows in a deterministic order', async () => {
    const found = await backend({ ...GOOD_BACKEND, 'artifacts/product/api/api-inventory.csv': 's.no,api,security\n2,POST /api/v1/payments,Basic Auth\n1,GET /api/v1/payments/{id},Basic Auth\n' });
    expect(found.join('\n')).toMatch(/order|serial/i);
  });
  it('requires the security of a business operation to be Basic Auth', async () => {
    const found = await backend({ ...GOOD_BACKEND, 'artifacts/product/api/api-inventory.csv': 's.no,api,security\n1,GET /api/v1/payments/{id},None\n2,POST /api/v1/payments,Basic Auth\n' });
    expect(found).toEqual([expect.stringMatching(/GET \/api\/v1\/payments\/\{id\}.*Basic Auth/)]);
  });
  it('finds routes however they are declared', async () => {
    const found = await backend({
      ...GOOD_BACKEND,
      'src/main/java/app/Other.java': '@RestController\n@RequestMapping(path = "/api/v2/orders")\nclass Other {\n  @RequestMapping(value = "/{id}", method = RequestMethod.DELETE) void gone() {}\n  @PutMapping(value = {"/{id}"}) void put() {}\n}',
    });
    const text = found.join('\n');
    expect(text).toContain('DELETE /api/v2/orders/{id}');
    expect(text).toContain('PUT /api/v2/orders/{id}');
  });
  it('checks the routes even when only another file changed, because a stale inventory blocks the gate', async () => {
    const found = await backend({ ...GOOD_BACKEND, 'artifacts/product/api/api-inventory.csv': 's.no,api,security\n1,GET /api/v1/payments/{id},Basic Auth\n' }, ['README.md']);
    expect(found).toHaveLength(1);
  });
});

describe('API contract and classification (AC-59)', () => {
  it('requires an OpenAPI contract when the backend serves routes', async () => {
    const without = omit(GOOD_BACKEND, 'artifacts/product/api/openapi.yaml');
    expect(await backend(without)).toEqual([expect.stringMatching(/OpenAPI/)]);
  });
  it('requires the contract to describe exactly the routes the code serves', async () => {
    const found = await backend({ ...GOOD_BACKEND, 'artifacts/product/api/openapi.yaml': 'openapi: 3.0.3\npaths:\n  /api/v1/payments:\n    post: { x-audience: partner }\n  /api/v1/ghost:\n    get: { x-audience: public }\n' });
    const text = found.join('\n');
    expect(text).toMatch(/GET \/api\/v1\/payments\/\{id\}.*not in the OpenAPI/);
    expect(text).toMatch(/GET \/api\/v1\/ghost.*no controller serves/);
  });
  it('requires every operation to be classified', async () => {
    const found = await backend({ ...GOOD_BACKEND, 'artifacts/product/api/openapi.yaml': 'openapi: 3.0.3\npaths:\n  /api/v1/payments/{id}:\n    get: {}\n  /api/v1/payments:\n    post: { x-audience: partner }\n' });
    expect(found).toEqual([expect.stringMatching(/GET \/api\/v1\/payments\/\{id\}.*x-audience/)]);
  });
  it('requires frontend-exclusive operations to be unversioned', async () => {
    const found = await backend({ ...GOOD_BACKEND, 'artifacts/product/api/openapi.yaml': OPENAPI.replace('internal', 'frontend') });
    expect(found).toEqual([expect.stringMatching(/GET \/api\/v1\/payments\/\{id\}.*frontend-exclusive.*unversioned/)]);
  });
  it('accepts an unversioned frontend-exclusive operation', async () => {
    const files = {
      ...GOOD_BACKEND,
      'src/main/java/app/Search.java': '@RestController\nclass Search {\n  @GetMapping("/api/customers/search") String find(@RequestParam String q) { return q; }\n}',
      'artifacts/product/api/api-inventory.csv': 's.no,api,security\n1,GET /api/customers/search,Basic Auth\n2,GET /api/v1/payments/{id},Basic Auth\n3,POST /api/v1/payments,Basic Auth\n',
      'artifacts/product/api/openapi.yaml': `${OPENAPI}  /api/customers/search:\n    get: { x-audience: frontend }\n`,
    };
    expect(await backend(files)).toEqual([]);
  });
  it('requires every other class of operation to be versioned', async () => {
    const found = await backend({
      ...GOOD_BACKEND,
      'src/main/java/app/Search.java': '@RestController\nclass Search {\n  @GetMapping("/api/customers/search") String find(@RequestParam String q) { return q; }\n}',
      'artifacts/product/api/api-inventory.csv': 's.no,api,security\n1,GET /api/customers/search,Basic Auth\n2,GET /api/v1/payments/{id},Basic Auth\n3,POST /api/v1/payments,Basic Auth\n',
      'artifacts/product/api/openapi.yaml': `${OPENAPI}  /api/customers/search:\n    get: { x-audience: public }\n`,
    });
    expect(found).toEqual([expect.stringMatching(/GET \/api\/customers\/search.*public.*\/api\/v<n>/)]);
  });
  it('requires the gateway to authenticate with Basic Auth', async () => {
    const without = omit(GOOD_BACKEND, 'src/main/java/app/SecurityConfig.java');
    expect(await backend(without)).toEqual([expect.stringMatching(/Basic Auth.*httpBasic/)]);
  });
});

describe('backend coding rules (AC-60)', () => {
  const java = (body: string) => ({ ...GOOD_BACKEND, 'src/main/java/app/Service.java': `class Service {\n${body}\n}` });
  it('rejects field injection', async () => {
    expect((await backend(java('  @Autowired private PaymentRepository repository;'))).join('\n')).toMatch(/Service\.java.*field injection/);
  });
  it('rejects a request body that is not validated', async () => {
    const files = { ...GOOD_BACKEND, 'src/main/java/app/PaymentController.java': CONTROLLER.replace('@Valid @RequestBody', '@RequestBody') };
    expect((await backend(files)).join('\n')).toMatch(/PaymentController\.java.*@RequestBody.*@Valid/);
  });
  it('accepts @Valid after @RequestBody and @Validated', async () => {
    const files = { ...GOOD_BACKEND, 'src/main/java/app/PaymentController.java': CONTROLLER.replace('@Valid @RequestBody Payment p', '@RequestBody @Validated Payment p') };
    expect(await backend(files)).toEqual([]);
  });
  it('rejects a query built by concatenation', async () => {
    expect((await backend(java('  void f(String n) { em.createQuery("select p from Payment p where p.name = \'" + n + "\'"); }'))).join('\n')).toMatch(/Service\.java.*concatenat/);
    expect((await backend(java('  void g(String n) { em.createNativeQuery("select * from payment where name = " + n); }'))).join('\n')).toMatch(/concatenat/);
  });
  it('accepts a bound parameter', async () => {
    expect(await backend(java('  void f(String n) { em.createQuery("select p from Payment p where p.name = :n").setParameter("n", n); }'))).toEqual([]);
  });
  it('rejects an empty catch', async () => {
    expect((await backend(java('  void f() { try { run(); } catch (Exception e) { } }'))).join('\n')).toMatch(/empty catch/i);
  });
  it('only looks at the Java files that changed', async () => {
    expect(await backend(java('  @Autowired private PaymentRepository repository;'), ['README.md'])).toEqual([]);
  });
});

describe('outbound REST (AC-61)', () => {
  const java = (body: string, extra: Record<string, string> = {}) => ({ ...GOOD_BACKEND, 'src/main/java/app/Client.java': `class Client {\n${body}\n}`, ...extra });
  it('rejects RestTemplate and raw HTTP connections', async () => {
    expect((await backend(java('  RestTemplate t = new RestTemplate();'))).join('\n')).toMatch(/Client\.java.*RestTemplate.*RestClient/);
    expect((await backend(java('  void f(java.net.URL u) throws Exception { u.openConnection(); }'))).join('\n')).toMatch(/Client\.java.*connection/i);
  });
  it('requires timeouts on a RestClient', async () => {
    const found = await backend(java('  RestClient c = RestClient.create();', { 'src/main/resources/application.properties': 'spring.threads.virtual.enabled=true' }));
    expect(found).toEqual([expect.stringMatching(/Client\.java.*RestClient.*timeout/i)]);
  });
  it('accepts a RestClient with timeouts and virtual threads decided', async () => {
    const found = await backend(java('  RestClient c = RestClient.builder().requestFactory(new JdkClientHttpRequestFactory()).build(); // connectTimeout and readTimeout set on the factory', {
      'src/main/resources/application.properties': 'spring.threads.virtual.enabled=true',
    }));
    expect(found).toEqual([]);
  });
  it('requires an explicit virtual-thread decision once outbound REST is used', async () => {
    const found = await backend(java('  RestClient c = RestClient.builder().build(); // readTimeout'));
    expect(found).toEqual([expect.stringMatching(/virtual.thread/i)]);
  });
  it('counts an explicit decision not to use virtual threads', async () => {
    const found = await backend(java('  RestClient c = RestClient.builder().build(); // readTimeout', { 'src/main/resources/application.yml': 'spring:\n  threads:\n    virtual:\n      enabled: false\n' }));
    expect(found).toEqual([]);
  });
});

describe('logging and observability (AC-62)', () => {
  const java = (body: string) => ({ ...GOOD_BACKEND, 'src/main/java/app/Service.java': `class Service {\n${body}\n}` });
  it('rejects console output and printStackTrace', async () => {
    expect((await backend(java('  void f() { System.out.println("x"); }'))).join('\n')).toMatch(/Service\.java.*System\.out.*SLF4J/);
    expect((await backend(java('  void f(Exception e) { e.printStackTrace(); }'))).join('\n')).toMatch(/printStackTrace/);
  });
  it('rejects a logging framework other than SLF4J', async () => {
    expect((await backend(java('  java.util.logging.Logger l = java.util.logging.Logger.getLogger("x");'))).join('\n')).toMatch(/SLF4J/);
  });
  it('rejects logging a secret value', async () => {
    expect((await backend(java('  void f(String password) { log.info("login {}", password); }'))).join('\n')).toMatch(/Service\.java.*secret/i);
  });
  it('accepts a message that only mentions a token', async () => {
    expect(await backend(java('  void f() { log.info("token refreshed"); }'))).toEqual([]);
  });
  it('requires health checks and tracing in the build', async () => {
    const found = await backend({ ...GOOD_BACKEND, 'pom.xml': '<project/>' });
    expect(found.join('\n')).toMatch(/actuator/);
    expect(found.join('\n')).toMatch(/OpenTelemetry|micrometer-tracing/i);
  });
});

describe('frontend quality (AC-63)', () => {
  const PACKAGE = JSON.stringify({
    scripts: { lint: 'eslint .', typecheck: 'tsc -p .', build: 'vite build' },
    dependencies: { react: '19.0.1', 'react-dom': '19.0.1' },
    devDependencies: { typescript: '6.0.2' },
  });
  const GOOD_FRONTEND = {
    'package.json': PACKAGE,
    'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
    'eslint.config.js': 'export default [{ rules: { "no-restricted-imports": ["error", { patterns: ["../../*"] }] } }];',
    'src/App.tsx': 'export const App = () => <div className="text-primary">hi</div>;',
  };
  it('has no findings when it builds strictly, lints and enforces dependency rules', async () => {
    expect(await frontend(GOOD_FRONTEND)).toEqual([]);
  });
  it('is not checked when there is no package.json', async () => {
    expect(await frontend({ 'src/a.ts': 'export {}' })).toEqual([]);
  });
  it('requires strict TypeScript', async () => {
    expect((await frontend({ ...GOOD_FRONTEND, 'tsconfig.json': '{ "compilerOptions": { "strict": false } }' })).join('\n')).toMatch(/strict/);
    const none = omit(GOOD_FRONTEND, 'tsconfig.json');
    expect((await frontend(none)).join('\n')).toMatch(/tsconfig/);
  });
  it('requires lint and typecheck scripts', async () => {
    const found = await frontend({ ...GOOD_FRONTEND, 'package.json': JSON.stringify({ scripts: { build: 'vite build' }, dependencies: { react: '19.0.1' }, devDependencies: { typescript: '6.0.2' } }) });
    expect(found.join('\n')).toMatch(/lint/);
    expect(found.join('\n')).toMatch(/typecheck|tsc/);
  });
  it('requires React and TypeScript to be pinned', async () => {
    const found = await frontend({ ...GOOD_FRONTEND, 'package.json': PACKAGE.replace('"19.0.1"', '"^19.0.1"') });
    expect(found.join('\n')).toMatch(/react.*pinned/i);
  });
  it('requires a dependency architecture rule', async () => {
    const without = omit(GOOD_FRONTEND, 'eslint.config.js');
    expect((await frontend({ ...without, 'eslint.config.js': 'export default [];' })).join('\n')).toMatch(/dependency.*architecture|no-restricted-imports/i);
  });
  it('accepts dependency-cruiser as the dependency rule', async () => {
    expect(await frontend({ ...GOOD_FRONTEND, 'eslint.config.js': 'export default [];', '.dependency-cruiser.cjs': 'module.exports = {};' })).toEqual([]);
  });
  it('rejects a colour written into a component instead of a design token', async () => {
    expect((await frontend({ ...GOOD_FRONTEND, 'src/Card.tsx': 'export const Card = () => <div style={{ color: "#ff0000" }} />;' })).join('\n')).toMatch(/Card\.tsx.*design token/);
  });
  it('allows colours where tokens are defined', async () => {
    expect(await frontend({ ...GOOD_FRONTEND, 'src/index.css': '@theme { --color-primary: #3b82f6; }' })).toEqual([]);
    expect((await frontend({ ...GOOD_FRONTEND, 'src/card.css': '.card { color: #ff0000; }' })).join('\n')).toMatch(/card\.css.*design token/);
  });
});

describe('frontend gateway and credentials (AC-64)', () => {
  const BASE = {
    'package.json': JSON.stringify({ scripts: { lint: 'eslint .', typecheck: 'tsc' }, dependencies: { react: '19.0.1' }, devDependencies: { typescript: '6.0.2' } }),
    'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
    '.dependency-cruiser.cjs': 'module.exports = {};',
    'src/api/client.ts': 'export const get = (p: string) => fetch(p);',
  };
  it('lets the gateway client call the network', async () => {
    expect(await frontend(BASE)).toEqual([]);
  });
  it('rejects a network call outside the typed gateway client', async () => {
    expect((await frontend({ ...BASE, 'src/pages/List.tsx': 'export const load = () => fetch("/api/x");' })).join('\n')).toMatch(/List\.tsx.*gateway client/);
    expect((await frontend({ ...BASE, 'src/pages/List.tsx': 'import axios from "axios"; export const load = () => axios.get("/api/x");' })).join('\n')).toMatch(/gateway client/);
  });
  it('rejects backend credentials in the browser code', async () => {
    expect((await frontend({ ...BASE, 'src/api/auth.ts': 'export const h = { Authorization: "Basic dXNlcjpwYXNz" };' })).join('\n')).toMatch(/auth\.ts.*credentials/i);
    expect((await frontend({ ...BASE, 'src/api/auth.ts': 'export const h = () => btoa(user + ":" + pass);' })).join('\n')).toMatch(/credentials/i);
  });
  it('rejects tokens kept in browser storage and secrets in environment files', async () => {
    expect((await frontend({ ...BASE, 'src/api/session.ts': 'localStorage.setItem("authToken", t);' })).join('\n')).toMatch(/session\.ts.*storage/i);
    expect((await frontend({ ...BASE, '.env': 'VITE_API_PASSWORD=hunter2' })).join('\n')).toMatch(/\.env.*secret/i);
  });
});
