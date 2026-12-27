/**
 * What a simulated iteration writes: an artifact for each phase and a small piece of working code with its pipeline.
 *
 * No agent runs. Everything is worked out from what the iteration was asked for, so the same iteration always gives
 * the same result, and nothing has to be stored to show the code again.
 */
import { createHash } from 'node:crypto';
import type { ServiceDraft } from '../catalogue/drafts.ts';
import { OpenApi } from '../catalogue/openapi.ts';
import type { ServiceView } from '../catalogue/store.ts';
import type { RepositoryChange } from '../live/changes.ts';
import type { RepositoryRole } from '../live/repositories.ts';
import { dataOf, rolesOf, statements } from './scope.ts';
export { statements } from './scope.ts';
import type { IterationDoc, PhaseName } from './types.ts';

const BRANCH_BASE = 'main';
export const PRACTICE_NOTE = '> This is a practice run. The text is an example made from your request, and no agent was called.';

/** Text from a request, in a place where only plain words belong. */
const plain = (text: string) => text.replace(/[\r\n]+/g, ' ').trim();
const slugOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'feature';
const cell = (text: string) => plain(text).replaceAll('|', '/');

/** What was chosen, in words, for the parts that are built. */
function chosenDesign(doc: IterationDoc): string {
  const chosen = doc.architecture?.selection ?? doc.inherited_architecture;
  const words = (id: string) => id.replaceAll('_', ' ');
  const places: Record<string, string> = { existing: 'goes into the existing service', microservices: doc.flow === 'brownfield' ? 'becomes a new microservice' : 'is split into microservices', modular_monolith: 'is a modular monolith' };
  const roles = rolesOf(doc);
  return [
    ...(roles.includes('backend') ? [`The backend ${places[chosen?.backend?.topology ?? 'modular_monolith'] ?? 'is one service'}, with its code organised as ${words(chosen?.backend?.organization ?? 'feature_based')}.`] : []),
    ...(roles.includes('frontend') ? [`The frontend is organised as ${words(chosen?.frontend?.organization ?? 'feature_based_spa')}.`] : []),
  ].join(' ');
}
const BUILDS = { both: 'A backend and a frontend.', backend: 'A backend only. There is no user interface to build.', frontend: 'A frontend only. There is no API to build.' };

function adviceOf(doc: IterationDoc, title: string): string[] {
  const fit = doc.service?.recommendation;
  return [
    title,
    !fit ? 'There was nothing to compare.' : fit.action === 'unsure' ? 'It cannot be told from the request alone. The architect looks again once the requirements are written.' : fit.action === 'enhance' ? `The work belongs in the existing service \`${fit.service_id ?? ''}\`.` : fit.action === 'new' ? `The work needs a new service: ${plain(fit.new_name ?? '')}.` : 'No service has to change.',
    '## Why', fit?.rationale ?? 'The catalogue is empty.',
    ...(fit && fit.coverage.length > 0 ? ['## Requirement by requirement', `| Requirement | Where it fits |\n|---|---|\n${fit.coverage.map((c) => `| ${cell(c.requirement)} | ${cell(c.note)} |`).join('\n')}`] : []),
    ...(fit && fit.considered.length > 0 ? ['## Compared with', `| Service | Result |\n|---|---|\n${fit.considered.map((c) => `| ${c.service_id} | ${cell(c.reason)} |`).join('\n')}`] : []),
  ];
}

const WRITERS: Record<PhaseName, (doc: IterationDoc) => string[]> = {
  service_fit: (doc) => adviceOf(doc, '# Service advice'),
  service_check: (doc) => adviceOf(doc, '# Service check'),
  discovery(doc) {
    const { source } = doc;
    return source ? [
      '# Existing system baseline',
      `The existing source is \`${source.name}\`, branch \`${source.base}\` at \`${source.commit.slice(0, 12)}\`. Nothing in it was run or changed.`,
      '## Structure',
      [`- Repository type: ${source.role}`, `- Files under version control: ${source.files}`, `- Main languages: ${source.languages.join(', ') || 'none recognised'}`].join('\n'),
      '## Build and tests',
      source.build.length > 0 ? `Build files found: ${source.build.map((b) => `\`${b}\``).join(', ')}.` : 'No build file was found at the top of the repository.',
      '## Not checked in a practice run',
      '- Which database the application uses\n- Its endpoints and how they are secured\n- What its tests cover',
    ] : [
      '# Existing system baseline',
      'No existing source was named for this iteration, so this is an example of what you would approve here.',
      '## Structure', '- A web page and an API, each in its own repository\n- The API is split by feature',
      '## Build and tests', '- Both have a build and unit tests\n- The pipeline runs on every branch',
      '## Database', '- Oracle, with versioned migrations',
      '## API and security', '- People sign in before they can use the API',
      '## Still unknown', '- How much of the code the tests cover',
    ];
  },
  requirements(doc) {
    const wanted = statements(doc.requirements);
    return [
      `# Requirements: ${plain(doc.title)}`,
      `${wanted.length} ${wanted.length === 1 ? 'requirement was' : 'requirements were'} taken from the request. Each one can be tested.`,
      ...(doc.defect ? ['## The problem', `**${plain(doc.defect.id)}.** ${plain(doc.defect.reproduction)}`, `Expected instead: ${plain(doc.defect.expected)}`] : []),
      '## Requirements',
      `| ID | Requirement | Accepted when |\n|---|---|---|\n${wanted.map((w, i) => `| REQ-${String(i + 1).padStart(3, '0')} | ${cell(w)} | A person can do this and sees the result. A mistake gives a clear message. |`).join('\n')}`,
      '## What is built', [BUILDS[doc.scope?.builds ?? 'both'], ...(rolesOf(doc).includes('backend') ? [{ none: 'Nothing is stored.', new: 'It keeps data of its own.', existing: 'It works with data that exists already.', unknown: '' }[dataOf(doc)]] : [])].filter(Boolean).join(' '),
      ...((doc.service?.questions ?? []).length > 0 ? ['## Answered beforehand', (doc.service?.questions ?? []).map((q) => `- **${plain(q.question)}** ${plain(q.answer?.text ?? '')}`).join('\n')] : []),
      '## Assumptions', '- People have already signed in\n- ' + (rolesOf(doc).includes('backend') ? (dataOf(doc) === 'none' ? 'Every request brings everything that is needed to answer it' : 'Records stay until someone deletes them') : 'The page keeps what is typed until it is reloaded'),
      '## Not included', '- Anything the request does not mention',
    ];
  },
  specify(doc) {
    return [
      `# Specification: ${plain(doc.title)}`,
      'This describes the behaviour in detail, so that it can be built and tested without guessing.',
      '## User stories',
      statements(doc.requirements).map((w, i) => `${i + 1}. ${w} (REQ-${String(i + 1).padStart(3, '0')})`).join('\n'),
      '## Rules', '- A name is required and has at most 120 characters\n- A list shows the newest record first' + (rolesOf(doc).includes('backend') ? '\n- Deleting a record that is already gone is not an error' : ''),
      '## Errors', '| Situation | What the person sees |\n|---|---|\n| The name is empty | "Enter a name" beside the field |' + (rolesOf(doc).includes('backend') ? '\n| The service does not answer | A message, and what was typed is kept |' : ''),
      '## Open questions', 'They are listed on the page and need an answer from a person.',
    ];
  },
  clarify_apply(doc) {
    const answered = (doc.questions?.items ?? []).filter((q) => q.answer);
    return [
      `# Specification with answers: ${plain(doc.title)}`,
      answered.length > 0 ? 'The answers below are now part of the specification.' : 'There was nothing to clarify.',
      ...(answered.length > 0 ? ['## Decisions', answered.map((q) => `- **${plain(q.question)}** ${plain(q.answer?.text ?? '')}`).join('\n')] : []),
    ];
  },
  architecture_assess(doc) {
    return [
      '# Architecture assessment',
      doc.service?.decision?.action === 'new' && doc.flow === 'brownfield'
        ? 'A person decided at the start that this becomes a new microservice beside the existing system.'
        : doc.flow === 'brownfield' || doc.service?.decision?.action === 'enhance'
        ? 'The change fits the existing system. It shares its data and is released with it, so a separate microservice would add work without a benefit.'
        : rolesOf(doc).includes('backend')
          ? 'A modular monolith with code grouped by feature fits this request. Nothing in it needs separate releases or scaling.'
          : 'A single page application with code grouped by feature fits this request.',
      ...(rolesOf(doc).includes('backend') ? [
        '## Compared', '| Option | For | Against |\n|---|---|---|\n| Keep it together | One release, simple transactions | Parts scale together |\n| New microservice | Released on its own | More to run and monitor |',
        ...(dataOf(doc) === 'none' ? ['## Data', 'Nothing is stored, so no database is needed.'] : ['## Fixed by policy', 'Data is kept in Oracle Database.']),
      ] : []),
    ];
  },
  architecture_design(doc) {
    const roles = rolesOf(doc);
    return [
      `# Architecture design: ${plain(doc.title)}`,
      chosenDesign(doc),
      '## Parts', `| Part | Responsibility |\n|---|---|${roles.includes('backend') ? '\n| Records | Keeps the rules: names, order, deleting |\n| HTTP service | Turns requests into calls and answers in JSON |' : ''}${roles.includes('frontend') ? '\n| Page | Shows the list and the form |\n| Messages | Decides what the page says |' : ''}${roles.includes('backend') ? '' : '\n| Records | Keeps the rules and the list, in memory |'}`,
      ...(roles.includes('backend') ? ['## Interface', '```text\nGET    /items       the list, newest first\nPOST   /items       { "name": "..." }\nDELETE /items/{id}  no content, also when it is already gone\n```'] : []),
      '## Decision record', roles.includes('backend')
        ? '**Decision:** the rules do not know about HTTP. **Why:** they can then be tested without starting a server.'
        : '**Decision:** the texts of the page are apart from the page itself. **Why:** they can then be tested without a browser.',
    ];
  },
  planning(doc) {
    const files = simulatedFiles(doc);
    const list = (role: RepositoryRole) => files.filter((f) => f.role === role).map((f) => `- \`${f.path}\``).join('\n');
    return [
      `# Plan: ${plain(doc.title)}`,
      rolesOf(doc).length > 1 ? 'Two work packages. The backend comes first, because the page uses it.' : 'One work package.',
      ...rolesOf(doc).flatMap((role, i) => [`## WP-${String(i + 1).padStart(3, '0')}: ${role === 'backend' ? 'Backend' : 'Frontend'}`, list(role)]),
      '## Tests', '- Each package brings its own tests\n- The pipeline runs them on every push',
    ];
  },
  implementation(doc) {
    const files = simulatedFiles(doc);
    return [
      `# Implementation, pass ${doc.passes.used}`,
      `${files.length} files were written: the code, its tests and a GitLab pipeline for each repository. Read them on the Code page.`,
      '## Files', `| Repository | File |\n|---|---|\n${files.map((f) => `| ${f.role} | \`${f.path}\` |`).join('\n')}`,
      '## Pipeline', 'Each `.gitlab-ci.yml` has one job, `test`. It needs no other service and installs nothing.',
    ];
  },
  verification(doc) {
    return [
      `# Verification, pass ${doc.passes.used}`,
      'The code matches the approved plan, and nothing is missing.',
      '## Checks', '| Check | Result |\n|---|---|\n| Secrets in the code | None found |\n| Every requirement has code | Yes |\n| Tests | Not run in a practice run. Run `node --test` in each repository, or let the pipeline do it. |',
    ];
  },
  merge() {
    return ['# Merge', 'A practice run opens no merge request. In a live run, this lists the merge request of each repository and its pipeline.'];
  },
};

export function simulatedArtifact(doc: IterationDoc, phase: PhaseName, generation: number): string {
  const revision = generation > 1 ? [`Version ${generation}. ${lastComment(doc, phase)}`.trim()] : [];
  const [title = '', ...rest] = WRITERS[phase](doc);
  return `${[title, ...revision, ...rest, PRACTICE_NOTE].join('\n\n')}\n`;
}
function lastComment(doc: IterationDoc, phase: PhaseName): string {
  const asked = (doc.overrides ?? []).filter((o) => o.target_phase === phase).at(-1);
  return asked ? `Written again because of this comment: ${plain(asked.comment)}` : '';
}

export interface SimulatedFile { role: RepositoryRole; path: string; content: string }

/** A pipeline that passes on any runner that can pull the image: it installs nothing and talks to nothing. */
const PIPELINE = `# Runs the tests on every push. "test" is the job a release waits for.
image: node:22

stages:
  - test

test:
  stage: test
  script:
    - node --test
`;

const ITEMS = `/** The rules for records. Nothing here knows about HTTP or a page. */
export function createItems() {
  const items = new Map();
  let next = 1;
  return {
    list: () => [...items.values()].reverse(),
    add(name) {
      const clean = typeof name === 'string' ? name.trim() : '';
      if (!clean) throw new RangeError('Enter a name');
      if (clean.length > 120) throw new RangeError('A name has at most 120 characters');
      const item = { id: next++, name: clean };
      items.set(item.id, item);
      return item;
    },
    /** Deleting something that is already gone is not an error. */
    remove: (id) => items.delete(id),
  };
}
`;
const ITEM_TESTS = `test('the newest record comes first', () => {
  const items = createItems();
  items.add('first');
  items.add(' second ');
  assert.deepEqual(items.list().map((item) => item.name), ['second', 'first']);
});

test('an empty name is refused', () => {
  assert.throws(() => createItems().add('  '), /Enter a name/);
});

`;

const STANDALONE = `import { createItems } from './items.js';
import { messageFor } from './messages.js';

const items = createItems();
const list = document.querySelector('#list');
const message = document.querySelector('#message');

function show() {
  const all = items.list();
  message.textContent = messageFor(200, all.length);
  // As text, never as HTML: a name can contain anything.
  list.replaceChildren(...all.map((item) => Object.assign(document.createElement('li'), { textContent: item.name })));
}

document.querySelector('#add').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    items.add(new FormData(form).get('name'));
    form.reset();
    show();
  } catch (error) {
    message.textContent = error.message;
  }
});

show();
`;

export function simulatedFiles(doc: Pick<IterationDoc, 'title' | 'scope'>): SimulatedFile[] {
  const title = plain(doc.title);
  // Without a backend of its own the page keeps its records itself, so that it works as it is.
  const alone = !rolesOf(doc).includes('backend');
  const name = slugOf(doc.title);
  const manifest = (suffix: string, start: string) => `${JSON.stringify({ name: `${name}-${suffix}`, version: '0.1.0', private: true, type: 'module', engines: { node: '>=22' }, scripts: { start, test: 'node --test' } }, null, 2)}\n`;
  const file = (role: RepositoryRole, path: string, content: string): SimulatedFile => ({ role, path, content });
  const files = [
    file('backend', '.gitlab-ci.yml', PIPELINE),
    file('backend', 'README.md', `# ${title}: backend\n\nA small HTTP service. It keeps its records in memory.\n\n- Start it with \`npm start\`, then open http://127.0.0.1:3000/items\n- Run the tests with \`npm test\`\n`),
    file('backend', 'package.json', manifest('api', 'node src/server.js')),
    file('backend', 'src/items.js', ITEMS),
    file('backend', 'src/server.js', `import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createItems } from './items.js';

export function createApp(items = createItems()) {
  return createServer(async (request, response) => {
    const send = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const { pathname } = new URL(request.url, 'http://localhost');
    const id = /^\\/items\\/(\\d+)$/.exec(pathname)?.[1];
    if (request.method === 'GET' && pathname === '/items') return send(200, items.list());
    if (request.method === 'DELETE' && id) {
      items.remove(Number(id));
      return send(204);
    }
    if (request.method === 'POST' && pathname === '/items') {
      let text = '';
      for await (const chunk of request) text += chunk;
      try {
        return send(201, items.add(JSON.parse(text).name));
      } catch (error) {
        return send(400, { error: error instanceof RangeError ? error.message : 'Send JSON with a name' });
      }
    }
    return send(404, { error: 'Not found' });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createApp().listen(3000, '127.0.0.1', () => console.log('http://127.0.0.1:3000/items'));
}
`),
    file('backend', 'test/items.test.js', `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createItems } from '../src/items.js';
import { createApp } from '../src/server.js';

${ITEM_TESTS}test('a record can be added, listed and deleted twice over HTTP', async (t) => {
  const app = createApp();
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const url = \`http://127.0.0.1:\${app.address().port}/items\`;
  const added = await fetch(url, { method: 'POST', body: JSON.stringify({ name: 'hello' }) });
  assert.equal(added.status, 201);
  const { id } = await added.json();
  assert.equal((await (await fetch(url)).json()).length, 1);
  for (let i = 0; i < 2; i++) assert.equal((await fetch(\`\${url}/\${id}\`, { method: 'DELETE' })).status, 204);
  assert.deepEqual(await (await fetch(url)).json(), []);
});
`),
    file('frontend', '.gitlab-ci.yml', PIPELINE),
    file('frontend', 'README.md', `# ${title}: frontend\n\nOne page without a build step. ${alone ? 'It keeps its records in memory, so they are gone after a reload. Serve this folder with any web server. To use an API, replace src/items.js with calls to it.' : 'Serve this folder behind the same address as the backend.'}\n\n- Run the tests with \`npm test\`\n`),
    file('frontend', 'index.html', `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</title>
  </head>
  <body>
    <main>
      <h1>${title.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</h1>
      <form id="add">
        <label>Name <input name="name" required maxlength="120" /></label>
        <button>Add</button>
      </form>
      <p id="message" role="status"></p>
      <ul id="list"></ul>
    </main>
    <script type="module" src="src/main.js"></script>
  </body>
</html>
`),
    file('frontend', 'package.json', manifest('web', 'node --test')),
    ...(alone ? [file('frontend', 'src/items.js', ITEMS), file('frontend', 'test/items.test.js', `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createItems } from '../src/items.js';

${ITEM_TESTS.trimEnd()}
`)] : []),
    file('frontend', 'src/main.js', alone ? STANDALONE : `import { messageFor } from './messages.js';

const list = document.querySelector('#list');
const message = document.querySelector('#message');

async function show() {
  const response = await fetch('/items');
  const items = response.ok ? await response.json() : [];
  message.textContent = messageFor(response.status, items.length);
  // As text, never as HTML: a name can contain anything.
  list.replaceChildren(...items.map((item) => Object.assign(document.createElement('li'), { textContent: item.name })));
}

document.querySelector('#add').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  await fetch('/items', { method: 'POST', body: JSON.stringify({ name: new FormData(form).get('name') }) });
  form.reset();
  await show();
});

await show();
`),
    file('frontend', 'src/messages.js', `/** What the page says above the list. */
export function messageFor(status, count) {
  if (status !== 200) return 'The list could not be loaded. Try again.';
  if (count === 0) return 'Nothing here yet.';
  return count === 1 ? '1 item' : \`\${count} items\`;
}
`),
    file('frontend', 'test/messages.test.js', `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messageFor } from '../src/messages.js';

test('the page says how many items there are', () => {
  assert.equal(messageFor(200, 0), 'Nothing here yet.');
  assert.equal(messageFor(200, 1), '1 item');
  assert.equal(messageFor(200, 3), '3 items');
});

test('the page says when the list could not be loaded', () => {
  assert.match(messageFor(500, 0), /could not be loaded/);
});
`),
  ];
  const roles = rolesOf(doc);
  return files.filter((f) => roles.includes(f.role));
}

/** The example contract: what the example code answers. */
function exampleContract(title: string, path: string): OpenApi {
  const item = { $ref: '#/components/schemas/Item' };
  const json = (schema: object) => ({ 'application/json': { schema } });
  return {
    openapi: '3.1.0', info: { title, version: '1.0.0' }, servers: [{ url: 'http://127.0.0.1:3000' }], security: [{ signedIn: [] }],
    paths: {
      [path]: {
        get: { summary: 'The list, newest first', responses: { 200: { description: 'The items', content: json({ type: 'array', items: item }) } } },
        post: { summary: 'Add an item', requestBody: { required: true, content: json({ $ref: '#/components/schemas/NewItem' }) }, responses: { 201: { description: 'The new item', content: json(item) }, 400: { description: 'The name is missing or too long', content: json({ $ref: '#/components/schemas/Error' }) } } },
      },
      [`${path}/{id}`]: { delete: { summary: 'Delete an item, also when it is already gone', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 204: { description: 'It is gone' } } } },
    },
    components: {
      securitySchemes: { signedIn: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      schemas: {
        NewItem: { type: 'object', required: ['name'], properties: { name: { type: 'string', minLength: 1, maxLength: 120 } } },
        Item: { type: 'object', required: ['id', 'name'], properties: { id: { type: 'integer' }, name: { type: 'string' } } },
        Error: { type: 'object', required: ['error'], properties: { error: { type: 'string' } } },
      },
    },
  };
}
/** What the example design says about the service: a new one, or the chosen one with one more group of endpoints. */
export function simulatedServices(doc: IterationDoc, extend: ServiceView | null, contract: OpenApi | null): ServiceDraft[] {
  const chosen = doc.service?.decision;
  const wanted = statements(doc.requirements).map((s) => s.slice(0, 200));
  const security = 'Callers send the token they got when they signed in.';
  if (extend) {
    const added = exampleContract(extend.name, `/${slugOf(doc.title)}`);
    const components = (contract?.components ?? {}) as Record<string, object>;
    const extra = added.components as Record<string, object>;
    // What the service already has stays as it is.
    const openapi: OpenApi = contract ? { ...contract, paths: { ...added.paths, ...contract.paths }, components: { ...components, schemas: { ...extra.schemas, ...components.schemas }, securitySchemes: { ...extra.securitySchemes, ...components.securitySchemes } } } : added;
    return [{ service_id: extend.id, name: extend.name, description: extend.description, capabilities: [...new Set([...extend.capabilities, ...wanted])].slice(0, 20), directory: extend.directory, contract_path: extend.contract_path, security: extend.security || security, openapi }];
  }
  const name = chosen?.name ?? (plain(doc.title).replace(/[`"<>]+/g, ' ').trim().slice(0, 80) || 'Example service');
  const beside = chosen?.directory ?? (doc.flow === 'brownfield' ? `services/${slugOf(name)}` : '');
  return [{ service_id: null, name, description: wanted[0] ?? name, capabilities: wanted.slice(1), directory: beside, contract_path: `${beside ? `${beside}/` : ''}openapi.json`, security, openapi: exampleContract(name, '/items') }];
}

/** Whether the iteration has got as far as writing code. */
export const hasSimulatedCode = (doc: IterationDoc): boolean => doc.mode !== 'live' && doc.artifacts.implementation !== undefined;

/** The same code in the form a live iteration's changes have: every file is new. */
export function simulatedChanges(doc: IterationDoc): RepositoryChange[] {
  if (!hasSimulatedCode(doc)) return [];
  const all = simulatedFiles(doc);
  return rolesOf(doc).map((role) => {
    const files = all.filter((f) => f.role === role);
    const diff = files.map(({ path, content }) => {
      const lines = content.replace(/\n$/, '').split('\n');
      return `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}\n`;
    }).join('');
    return {
      role, base: BRANCH_BASE, head: createHash('sha1').update(diff).digest('hex'),
      files: files.map((f) => ({ status: 'A', path: f.path })), diff, truncated: false,
    };
  });
}
