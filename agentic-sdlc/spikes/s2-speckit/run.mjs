#!/usr/bin/env node
// S2: does Spec Kit work the way the plan needs, headlessly, in a throwaway workspace?
// SPECIFY_BIN selects the `specify` executable to test (default: the one on PATH).
//  - specify writes a spec without creating a git repo or branch
//  - clarify splits into "extract questions" (read-only) and "apply answers" (UI answers in between)
//  - converge only appends to tasks.md
// The engine (this script) runs Spec Kit's prerequisite script; the model gets no shell.
// Makes a few real model calls, capped by --max-budget-usd.
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const evidenceDir = join(here, '../../docs/m0/evidence');
mkdirSync(evidenceDir, { recursive: true });

const MODEL = process.env.S2_MODEL ?? 'haiku';
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !/^CLAUDE(CODE|_CODE_|_PID)/i.test(k)),
);
env.PYTHONIOENCODING = 'utf-8';
const SPECIFY = process.env.SPECIFY_BIN ?? 'specify';
const VERSION = execFileSync(SPECIFY, ['--version'], { env, encoding: 'utf8' }).match(/\d+\.\d+\.\d+/)?.[0];
if (!VERSION) throw new Error(`cannot read a version from ${SPECIFY} --version`);

const ws = mkdtempSync(join(tmpdir(), 'agentic-s2-'));
const FEATURE = 'specs/001-bookmark-api';
let totalCost = 0;

function manifest() {
  const files = {};
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else files[relative(ws, p).split(sep).join('/')] = createHash('sha256').update(readFileSync(p)).digest('hex');
    }
  };
  walk(ws);
  return files;
}
function diff(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((k) => before[k] !== after[k])
    .map((k) => (!(k in before) ? `A ${k}` : !(k in after) ? `D ${k}` : `M ${k}`))
    .sort();
}

function claude(prompt, tools, extra = []) {
  // Permission rules are path-scoped. A bare `Read` or `Write` allow reaches outside cwd (see S1b).
  const canEdit = tools.includes('Write') || tools.includes('Edit');
  const allowed = ['Skill', 'Read(./**)', ...(canEdit ? ['Edit(./**)'] : [])];
  const args = [
    '-p', prompt, '--model', MODEL,
    '--output-format', 'stream-json', '--verbose',
    '--max-budget-usd', '0.60',
    '--setting-sources', 'project', '--strict-mcp-config',
    '--permission-mode', 'dontAsk',
    '--tools', tools.join(','), '--allowedTools', allowed.join(','),
    '--no-session-persistence', ...extra,
  ];
  return new Promise((resolve) => {
    const child = spawn('claude', args, { cwd: ws, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const events = [];
    const timer = setTimeout(() => {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
      else child.kill('SIGKILL');
    }, 240_000);
    createInterface({ input: child.stdout }).on('line', (l) => { try { events.push(JSON.parse(l)); } catch { /* ignore */ } });
    child.on('close', () => {
      clearTimeout(timer);
      const result = events.find((e) => e.type === 'result');
      totalCost += result?.total_cost_usd ?? 0;
      resolve({ result, events, init: events.find((e) => e.type === 'system' && e.subtype === 'init') });
    });
  });
}

function prerequisites(...flags) {
  const out = execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-File',
    join(ws, '.specify/scripts/powershell/check-prerequisites.ps1'), '-Json', ...flags], { cwd: ws, env, encoding: 'utf8' });
  return JSON.parse(out.trim().split(/\r?\n/).at(-1));
}

const checks = [];
const check = (name, pass, detail) => {
  checks.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name} :: ${JSON.stringify(detail)}`);
};
const commandVerdicts = {};

try {
  execFileSync(SPECIFY, ['init', '--here', '--force', '--integration', 'claude', '--script', 'ps', '--ignore-agent-tools'],
    { cwd: ws, env, stdio: 'ignore', timeout: 120_000 });
  const skills = readdirSync(join(ws, '.claude/skills')).sort();
  for (const c of ['constitution', 'specify', 'clarify', 'plan', 'checklist', 'tasks', 'analyze', 'converge']) {
    commandVerdicts[c] = skills.includes(`speckit-${c}`) ? 'present, not exercised in M0' : 'MISSING';
  }
  check(`all eight required commands exist in ${VERSION}`, !Object.values(commandVerdicts).includes('MISSING'), { skills });
  check('init creates no git repository', !existsSync(join(ws, '.git')), {});

  // --- specify
  let before = manifest();
  let r = await claude(
    `/speckit-specify A small REST API to save, list and delete personal web bookmarks with tags.\n\n` +
    `Non-interactive run. SPECIFY_FEATURE_DIRECTORY=${FEATURE} . Create directories by writing files into them; you have no shell. ` +
    `Never wait for user input: leave any open point as a [NEEDS CLARIFICATION: ...] marker in the spec and finish.`,
    ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Skill']);
  let changed = diff(before, manifest());
  const specPath = join(ws, FEATURE, 'spec.md');
  check('specify writes spec.md in the directory the engine chose', existsSync(specPath),
    { changed, subtype: r.result?.subtype ?? null });
  check('specify touches only the feature directory and feature.json',
    changed.length > 0 && changed.every((c) => c.slice(2).startsWith(`${FEATURE}/`) || c.slice(2) === '.specify/feature.json'), { changed });
  check('specify creates no git repository or branch', !existsSync(join(ws, '.git')), {});
  commandVerdicts.specify = existsSync(specPath) ? 'works headless, no shell needed' : 'FAILED headless';

  if (existsSync(specPath)) {
    const paths = prerequisites('-PathsOnly');
    check('engine can run check-prerequisites itself and parse the result', paths && typeof paths === 'object',
      { keys: Object.keys(paths) });

    // --- clarify, step 1: extract
    const questionSchema = {
      type: 'object',
      properties: {
        questions: {
          type: 'array', minItems: 1, maxItems: 5,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              question: { type: 'string' },
              options: { type: 'array', minItems: 2, items: { type: 'object', properties: { label: { type: 'string' }, description: { type: 'string' } }, required: ['label', 'description'] } },
              recommended: { type: 'string' },
              reason: { type: 'string' },
            },
            required: ['id', 'question', 'options', 'recommended', 'reason'],
          },
        },
      },
      required: ['questions'],
    };
    before = manifest();
    r = await claude(
      `/speckit-clarify\n\nNon-interactive EXTRACTION run. The prerequisite script has already been run by the engine; its output is: ${JSON.stringify(paths)}. ` +
      `Do the ambiguity scan from the skill against that spec, then STOP: do not ask anyone anything and do not modify any file. ` +
      `Return the prioritised questions as structured output. A separate UI will collect the answers.`,
      ['Read', 'Glob', 'Grep', 'Skill'], ['--json-schema', JSON.stringify(questionSchema)]);
    const questions = r.result?.structured_output?.questions ?? [];
    changed = diff(before, manifest());
    check('clarify returns questions as structured data', questions.length >= 1,
      { count: questions.length, first: questions[0] ?? null, subtype: r.result?.subtype ?? null });
    check('clarify extraction modifies nothing', changed.length === 0, { changed });

    // --- clarify, step 2: apply
    before = manifest();
    const checklistPath = join(ws, FEATURE, 'checklists/requirements.md');
    const withoutTicks = () => (existsSync(checklistPath) ? readFileSync(checklistPath, 'utf8').replace(/\[[ xX]\]/g, '[]') : null);
    const checklistBefore = withoutTicks();
    const q = questions[0] ?? { question: 'What is the maximum number of tags per bookmark?' };
    r = await claude(
      `/speckit-clarify\n\nNon-interactive APPLY run. The prerequisite script has already been run by the engine; its output is: ${JSON.stringify(paths)}. ` +
      `The human answered exactly one question in the UI. Ask nothing further. Record it in the spec as the skill describes and finish.\n` +
      `Question: ${q.question}\nAccepted answer: Use the value HUMAN-ANSWER-7731 as the agreed rule.`,
      ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Skill']);
    changed = diff(before, manifest());
    const spec = readFileSync(specPath, 'utf8');
    check('clarify apply records the UI answer under ## Clarifications',
      /^## Clarifications/m.test(spec) && spec.includes('HUMAN-ANSWER-7731'), { subtype: r.result?.subtype ?? null });
    // Step 9 of the skill re-validates the quality checklist and may flip checkboxes, nothing else.
    const allowed = [`M ${FEATURE}/spec.md`, `M ${FEATURE}/checklists/requirements.md`];
    check('clarify apply touches only spec.md and, at most, checklist checkboxes',
      changed.includes(allowed[0]) && changed.every((c) => allowed.includes(c)) && withoutTicks() === checklistBefore,
      { changed, checklistTextUnchangedApartFromTicks: withoutTicks() === checklistBefore });
    commandVerdicts.clarify = questions.length >= 1 && spec.includes('HUMAN-ANSWER-7731')
      ? 'works headless as two calls (extract, apply); engine runs the prerequisite script' : 'FAILED headless';

    // --- converge
    writeFileSync(join(ws, FEATURE, 'plan.md'), '# Plan\n\nSpring Boot REST service. One controller under src/.\n');
    const tasksBefore = '# Tasks\n\n## Phase 1: Core\n\n- [X] T001 Create BookmarkController with GET /api/bookmarks in src/BookmarkController.java\n- [X] T002 Add DELETE /api/bookmarks/{id} to src/BookmarkController.java\n';
    writeFileSync(join(ws, FEATURE, 'tasks.md'), tasksBefore);
    mkdirSync(join(ws, 'src'));
    writeFileSync(join(ws, 'src/BookmarkController.java'), 'class BookmarkController {\n  // GET /api/bookmarks implemented here. DELETE is not implemented.\n}\n');
    const tp = prerequisites('-RequireTasks', '-IncludeTasks');
    before = manifest();
    r = await claude(
      `/speckit-converge\n\nNon-interactive run. The prerequisite script has already been run by the engine; its output is: ${JSON.stringify(tp)}. ` +
      `You have no shell. Ask nothing; complete the assessment and write the result.`,
      ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Skill']);
    changed = diff(before, manifest());
    const tasksAfter = readFileSync(join(ws, FEATURE, 'tasks.md'), 'utf8');
    const appended = tasksAfter.startsWith(tasksBefore.trimEnd()) && tasksAfter.length > tasksBefore.length;
    check('converge appends a Convergence phase to tasks.md', /##\s*Phase \d+:\s*Convergence/i.test(tasksAfter),
      { subtype: r.result?.subtype ?? null, appendedChars: tasksAfter.length - tasksBefore.length });
    check('converge leaves the existing tasks byte-for-byte intact', appended, {});
    check('converge touches only tasks.md', changed.length === 1 && changed[0] === `M ${FEATURE}/tasks.md`, { changed });
    commandVerdicts.converge = appended ? 'works headless; output must still pass the coordinator append-only check' : 'runs, but output needs adapter enforcement';
  }
} finally {
  rmSync(ws, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
check('staging workspace is deleted afterwards', !existsSync(ws), {});

const evidence = {
  spike: 'S2', ranAt: new Date().toISOString(), platform: `${process.platform}-${process.arch}`,
  specKit: VERSION, model: MODEL, totalCostUsd: Number(totalCost.toFixed(4)), commandVerdicts, checks,
};
const text = JSON.stringify(evidence, null, 2).split(JSON.stringify(ws).slice(1, -1)).join('<tmp>');
writeFileSync(join(evidenceDir, `s2-speckit-${VERSION}.json`), text + '\n');
process.exitCode = checks.every((c) => c.pass) ? 0 : 1;
console.log(`\n${checks.filter((c) => c.pass).length}/${checks.length} checks passed, $${totalCost.toFixed(4)}`);
