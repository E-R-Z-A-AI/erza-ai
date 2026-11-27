import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { BoardCard } from '../../contracts/board.ts';
import type { PersonaV2Wire } from '../../contracts/api.ts';
import type { WorkflowDefinition, WorkflowNode } from '../../contracts/workflows.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import type { RunState } from '../../server/src/features/workflows/engine/port.ts';
import { runBranchName } from '../../server/src/features/workflows/engine/run-branch.ts';
import { waitFor } from './app.ts';
import { boardWorld, type BoardWorld } from './board.ts';
import { git, tempDir } from './fixture.ts';
import { writeKitTask } from './kit-tasks.ts';
import { scriptedProvider } from './providers.ts';
import { draftOf, publishApproved } from './workflow-manifest.ts';

const TSC = path.join(path.dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin', 'tsc');

const FILES: Record<string, string> = {
  'package.json': '{ "type": "module" }\n',
  'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'es2022', module: 'nodenext', moduleResolution: 'nodenext', strict: true, noEmit: true, allowImportingTsExtensions: true, types: [], skipLibCheck: true }, include: ['src'] }, null, 2),
  'src/shape.ts': 'export interface Shape {\n  area(): number;\n}\n',
  'src/square.ts': "import type { Shape } from './shape.ts';\n\nexport class Square implements Shape {\n  readonly side: number;\n  constructor(side: number) { this.side = side; }\n  area(): number { return this.side * this.side; }\n}\n",
  'src/circle.ts': "import type { Shape } from './shape.ts';\n\nexport class Circle implements Shape {\n  readonly radius: number;\n  constructor(radius: number) { this.radius = radius; }\n  area(): number { return Math.PI * this.radius * this.radius; }\n}\n",
  'test/shapes.test.ts': "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { Square } from '../src/square.ts';\nimport { Circle } from '../src/circle.ts';\n\ntest('areas', () => {\n  assert.equal(new Square(3).area(), 9);\n  assert.ok(Math.abs(new Circle(1).area() - Math.PI) < 1e-9);\n});\n",
};

// A task an agent does in its copy: each file is rewritten from what the copy holds, then committed there.
export interface Task { title: string; writes: string[]; edit: Record<string, (now: string | null) => string>; delayMs?: number; fail?: boolean; blockedBy?: string[] }

export const insertBefore = (marker: string, text: string) => (now: string | null) => {
  if (now === null || !now.includes(marker)) throw new Error(`the file does not hold ${marker}`);
  const at = now.lastIndexOf(marker);
  return `${now.slice(0, at)}${text}${now.slice(at)}`;
};
export const replaceIn = (from: string, to: string) => (now: string | null) => {
  if (now === null || !now.includes(from)) throw new Error(`the file does not hold ${from}`);
  return now.replace(from, to);
};
export const file = (text: string) => () => text;
export const shapeClass = (name: string, field: string, area: string, more = '') => `import type { Shape } from './shape.ts';\n\nexport class ${name} implements Shape {\n  readonly ${field}: number;\n  constructor(${field}: number) { this.${field} = ${field}; }\n  area(): number { return ${area}; }\n${more}}\n`;
export const testOf = (name: string, module: string, body: string) => `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { ${name} } from '../src/${module}.ts';\n\ntest('${module}', () => {\n  ${body}\n});\n`;

export interface Turn { key: string; cwd: string; startedAt: number; endedAt: number; head: string | null }

// Build with tsc and run the tests with node, in a folder that holds the project's files.
export function buildAndTest(dir: string): { ok: boolean; output: string } {
  const tsc = spawnSync(process.execPath, [TSC, '-p', dir], { cwd: dir, encoding: 'utf8' });
  if (tsc.status !== 0) return { ok: false, output: `tsc: ${tsc.stdout}${tsc.stderr}` };
  const tests = spawnSync(process.execPath, ['--test', 'test/**/*.test.ts'], { cwd: dir, encoding: 'utf8' });
  return { ok: tests.status === 0, output: `tests: ${tests.stdout}${tests.stderr}` };
}

const keyIn = (prompt: string) => /TASK-([a-z0-9-]+)/.exec(prompt)?.[1] ?? null;

export interface ProofWorld extends BoardWorld {
  root: string;
  tasks: Map<string, Task>;
  cards: Map<string, BoardCard>;
  turns: Turn[];
  checks: { cwd: string; head: string; ok: boolean; output: string }[];
  builder: string;
  checker: string;
  trace: string;
  personBranch: string;
  personTip: string;
  addTasks(tasks: Record<string, Task>): Promise<void>;
  start(def: WorkflowDefinition): Promise<string>;
  finished(runId: string): Promise<RunState>;
  publish(def: WorkflowDefinition): Promise<string>;
  runBranch(runId: string): string;
  keyOfBranch(runId: string): Promise<Map<string, string>>;
  card(key: string): Promise<BoardCard>;
}

// A real project folder with a small TypeScript program, ERZA's app around it, and one scripted agent runtime
// that does each card's task in the folder its session was given, as a real agent would.
export async function proofWorld(env: Record<string, string> = {}): Promise<ProofWorld> {
  const root = tempDir('par-proof');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  git(root, 'config', 'user.name', 'fixture');
  for (const [name, text] of Object.entries(FILES)) { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), text); }
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'shapes');
  const trace = path.join(tempDir('par-proof-trace'), 'git-trace.log');
  process.env.GIT_TRACE2_EVENT = trace;

  const tasks = new Map<string, Task>();
  const turns: Turn[] = [];
  const checks: ProofWorld['checks'] = [];
  const agent = scriptedProvider('claude', async (ctx: TurnContext) => {
    ctx.emit({ kind: 'init', providerSessionId: `proof-${turns.length + checks.length}` });
    if (ctx.prompt.includes('CHECK-BUILD')) {
      const r = buildAndTest(ctx.root);
      checks.push({ cwd: ctx.root, head: git(ctx.root, 'rev-parse', 'HEAD').trim(), ...r });
      ctx.emit({ kind: 'text', text: `${r.ok ? 'The build and tests pass.' : `The build or tests fail.\n${r.output.slice(0, 400)}`}\nEXIT: ${r.ok ? 'pass' : 'fail'}` });
      ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
      return;
    }
    const key = keyIn(ctx.prompt);
    const task = key ? tasks.get(key) : undefined;
    const turn: Turn = { key: key ?? '?', cwd: ctx.root, startedAt: Date.now(), endedAt: 0, head: null };
    turns.push(turn);
    if (!task) { ctx.emit({ kind: 'result', ok: false, subtype: 'error', text: 'no task in the prompt' }); return; }
    if (task.delayMs) await new Promise((r) => setTimeout(r, task.delayMs));
    for (const [name, edit] of Object.entries(task.edit)) {
      const where = path.join(ctx.root, name);
      const asked = await ctx.requestApproval('Write', `write ${name}`, ctx.signal, undefined, { paths: [where] });
      if (!asked.allow) { ctx.emit({ kind: 'result', ok: false, subtype: 'error', text: `writing ${name} was refused` }); return; }
      fs.mkdirSync(path.dirname(where), { recursive: true });
      // A copy checks files out with the person's own line endings; a task edits the text, not the endings.
      fs.writeFileSync(where, edit(fs.existsSync(where) ? fs.readFileSync(where, 'utf8').replaceAll('\r\n', '\n') : null));
    }
    git(ctx.root, 'add', '--', ...Object.keys(task.edit));
    git(ctx.root, 'commit', '-qm', `TASK-${key}`);
    turn.head = git(ctx.root, 'rev-parse', 'HEAD').trim();
    turn.endedAt = Date.now();
    if (task.fail) { ctx.emit({ kind: 'error', message: 'The agent gave up: the change does not work.' }); ctx.emit({ kind: 'result', ok: false, subtype: 'error' }); return; }
    ctx.emit({ kind: 'text', text: `Done: ${key}` });
    ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
  });

  const w = boardWorld({
    ACC_WORKFLOW_SESSION_POLL_MS: '20', ACC_AGILE_REVIEW_LIMIT: '50', ACC_BOARD_START_ALL_MAX: '8', ACC_MAX_RUNNING_SESSIONS: '8', ACC_ISOLATION_WORKTREE_LIMIT: '40',
    ACC_ISOLATION_DIR: tempDir('par-proof-copies'), ...env,
  }, undefined, root, [agent]);
  const policy = await w.app.json(`/api/projects/${w.projectId}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: { read: 'allow-logged', write: 'allow-logged', shell: 'ask', network: 'ask', external: 'ask' } } });
  if (policy.status !== 200) throw new Error(`policy: ${policy.status}`);
  const persona = async (name: string, denies: string[]) => (await w.app.json<{ persona: PersonaV2Wire }>('/api/personas', { method: 'POST', body: { name, instructions: 'Work.', profileId: 'claude', denies } })).body.persona.id;
  const builder = await persona('Builder', []);
  const checker = await persona('Checker', ['write']);
  const cards = new Map<string, BoardCard>();
  const config = w.app.config;
  const runs = w.app.services.workflowRuns;
  let taskNumber = 0;

  const proof: ProofWorld = {
    ...w, root, tasks, cards, turns, checks, builder, checker, trace,
    personBranch: 'main', personTip: '',
    async addTasks(more) {
      const ids = new Map<string, string>();
      for (const [key, t] of Object.entries(more)) {
        tasks.set(key, t);
        ids.set(key, `T-${String(++taskNumber).padStart(3, '0')}`);
        writeKitTask(root, { id: ids.get(key)!, state: 'ready', title: `TASK-${key} ${t.title}`, writes: t.writes });
      }
      for (const key of Object.keys(more)) {
        const made = await w.call<{ card: BoardCard }>('/kit/cards', 'POST', { ref: `S-001/${ids.get(key)}` });
        if (made.status !== 201 && made.status !== 200) throw new Error(`card ${key}: ${made.status} ${JSON.stringify(made.body)}`);
        cards.set(key, made.body.card);
      }
      for (const [key, t] of Object.entries(more)) {
        if (!t.blockedBy?.length) continue;
        const card = (await w.call<{ card: BoardCard }>(`/cards/${cards.get(key)!.id}`)).body.card;
        const patched = await w.call<{ card: BoardCard }>(`/cards/${card.id}`, 'PATCH', { version: card.version, blockedBy: t.blockedBy.map((b) => cards.get(b)!.id) });
        if (patched.status !== 200) throw new Error(`blockers of ${key}: ${patched.status} ${JSON.stringify(patched.body)}`);
      }
      // The kit's task files are the person's own commit; everything after this must leave the checkout alone.
      git(root, 'add', '-A');
      git(root, 'commit', '-qm', 'tasks');
      proof.personTip = git(root, 'rev-parse', 'main').trim();
    },
    publish: async (def) => {
      const id = await draftOf(w.app, def, `Proof ${Math.random().toString(36).slice(2, 8)}`);
      const published = await publishApproved(w.app, id);
      if (!published.version) throw new Error(`Not published: ${JSON.stringify(published)}`);
      return id;
    },
    start: async (def) => {
      const started = await w.app.json<{ runId: string }>(`/api/workflows/${await proof.publish(def)}/runs`, { method: 'POST', body: { input: {} } });
      if (started.status !== 201) throw new Error(`Not started: ${started.status} ${JSON.stringify(started.body)}`);
      return started.body.runId;
    },
    finished: (runId) => waitFor(async () => {
      const run = (await w.app.json<{ run: RunState }>(`/api/workflow-runs/${runId}`)).body.run;
      return run.status === 'finished' || run.status === 'failed' ? run : null;
    }, 180_000),
    runBranch: (runId) => runBranchName(config.boardBranchPrefix, config.workflowRunBranchSegment, runId),
    async keyOfBranch(runId) {
      const kids = (await runs.runs.childrenOf(runId)).map((c) => c.id);
      const out = new Map<string, string>();
      for (const copy of w.app.services.isolation.ofRuns(kids)) {
        const cardId = (await runs.runs.get(copy.runId!))?.item?.cardId;
        const key = [...cards.entries()].find(([, c]) => c.id === cardId)?.[0];
        if (key) out.set(copy.branch, key);
      }
      return out;
    },
    card: async (key) => (await w.call<{ card: BoardCard }>(`/cards/${cards.get(key)!.id}`)).body.card,
  };
  return proof;
}

const edge = (from: string, to: string, fromPort = 'next', toPort = 'in', when?: string) => ({ from, fromPort, to, toPort, ...(when ? { when: { lang: 'cel' as const, src: when } } : {}) });
const cel = (src: string) => ({ lang: 'cel' as const, src });
const keep = (...keys: string[]) => Object.fromEntries(keys.map((k) => [k, { schema: {}, reducer: 'last' as const }]));

export function itemFlow(w: ProofWorld): WorkflowDefinition {
  return {
    schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, entry: 'start', state: keep('out'),
    nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'build', type: 'agent.persona', config: { personaId: w.builder, prompt: 'Do the task named in the inputs, in this folder, and commit it.', output: 'out' } }, { id: 'end', type: 'flow.end', config: {} }],
    edges: [edge('start', 'build'), edge('build', 'end')], settings: { projectId: w.projectId },
  };
}

// Each finished item is merged into the run's branch one at a time; a conflict merges nothing and blocks its card,
// a clean merge is checked by building and testing the run's branch, and a failed check undoes that merge and blocks the card.
function mergeNodes(w: ProofWorld): { nodes: WorkflowNode[]; edges: ReturnType<typeof edge>[] } {
  return {
    nodes: [
      { id: 'each', type: 'flow.foreach', config: { items: cel('state.items.filter(i, i.status == "done")'), item: 'it' } },
      { id: 'merge', type: 'git.integrate', config: { branch: cel('state.it.runId'), mode: 'merge', output: 'merged' } },
      { id: 'outcome', type: 'flow.router', config: { cases: ['merged'] } },
      { id: 'check', type: 'agent.persona', config: { personaId: w.checker, prompt: 'CHECK-BUILD: build the project and run its tests here.', output: 'verdict', cases: [{ name: 'pass', description: 'The build and every test pass.' }, { name: 'fail', description: 'The build or a test fails.' }] } },
      { id: 'undo', type: 'git.integrate', config: { branch: cel('state.it.runId'), mode: 'undo', output: 'undone' } },
      { id: 'broken', type: 'board.card', config: { card: cel('state.it.cardId'), status: 'blocked', reason: 'It merged cleanly, but the build or tests failed on the branch of the run, so that merge was undone.' } },
      { id: 'clash', type: 'board.card', config: { card: cel('state.it.cardId'), status: 'blocked', reason: 'Its branch conflicts with the branch of the run; nothing was merged.' } },
    ],
    edges: [
      edge('each', 'merge', 'body'), edge('merge', 'outcome'),
      edge('outcome', 'check', 'merged', 'in', 'state.merged.outcome == "merged"'), edge('outcome', 'clash', 'default'),
      edge('check', 'each', 'pass', 'again'), edge('check', 'undo', 'fail'), edge('check', 'undo', 'default'),
      edge('undo', 'broken'), edge('broken', 'each', 'next', 'again'), edge('clash', 'each', 'next', 'again'),
    ],
  };
}

const MAP = (kid: string, items: ReturnType<typeof cel>, concurrency: number): WorkflowNode => ({
  id: 'fan', type: 'flow.map',
  config: { items, workflowId: kid, card: cel('item.cardId'), writes: cel('item.writes'), label: cel('item.title'), itemsKey: 'items', output: 'results', errors: 'failed', onItemError: 'collect-errors', concurrency },
});

const loopDef = (w: ProofWorld, nodes: WorkflowNode[], edges: ReturnType<typeof edge>[]): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, entry: 'start',
  state: keep('wave', 'results', 'failed', 'items', 'it', 'merged', 'verdict', 'undone'),
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, ...nodes, { id: 'end', type: 'flow.end', config: {} }],
  edges, settings: { projectId: w.projectId, singleRun: true },
});

// Waves the board admits: board.ready picks cards that may start together, the wave runs in parallel, then merges.
export function wavesLoop(w: ProofWorld, kid: string, ready: Record<string, unknown> = {}, concurrency = 3): WorkflowDefinition {
  const m = mergeNodes(w);
  return loopDef(w, [
    { id: 'rounds', type: 'flow.until', config: { condition: cel('size(state.wave) == 0'), max: 6 } },
    { id: 'ready', type: 'board.ready', config: { ...ready, output: 'wave' } },
    { id: 'any', type: 'flow.router', config: { cases: ['empty'] } },
    MAP(kid, cel('state.wave'), concurrency), ...m.nodes,
  ], [
    edge('start', 'rounds'), edge('rounds', 'ready', 'body'), edge('ready', 'any'),
    edge('any', 'rounds', 'empty', 'again', 'size(state.wave) == 0'), edge('any', 'fan', 'default'), edge('fan', 'each'),
    ...m.edges, edge('each', 'rounds', 'done', 'again'), edge('rounds', 'end', 'done'),
  ]);
}

// The designer lists the cards directly, so no admission keeps overlapping ones apart; only the merge step stands between them.
export function listedLoop(w: ProofWorld, kid: string, keys: string[], concurrency: number): WorkflowDefinition {
  const items = keys.map((k) => ({ cardId: w.cards.get(k)!.id, writes: w.tasks.get(k)!.writes, title: `TASK-${k}` }));
  const m = mergeNodes(w);
  return loopDef(w, [MAP(kid, cel(JSON.stringify(items)), concurrency), ...m.nodes], [edge('start', 'fan'), edge('fan', 'each'), ...m.edges, edge('each', 'end', 'done')]);
}

// The tree of a ref, written out to a folder of its own, so it is built without touching any checkout.
export function exportRef(repo: string, ref: string): string {
  const dir = tempDir('par-proof-tree');
  for (const name of git(repo, 'ls-tree', '-r', '--name-only', ref).trim().split(/\r?\n/)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), execFileSync('git', ['show', `${ref}:${name}`], { cwd: repo }));
  }
  return dir;
}

export const conflictMarkers = (dir: string): string[] => {
  const out: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/^(<{7}|={7}|>{7})( |$)/m.test(fs.readFileSync(p, 'utf8'))) out.push(p); } };
  walk(dir);
  return out;
};

const subcommand = (argv: string[]) => argv.slice(1).find((x, i) => !x.startsWith('-') && argv[i] !== '-c');

// Every git process any program started (git's trace2 log, with each process's parent): a command or flag that forces,
// resets or pushes. The one exception is git's own reset that fills a new worktree, run as a child of "worktree add".
export function forbiddenGit(trace: string): string[][] {
  if (!fs.existsSync(trace)) return [];
  const starts = new Map<string, string[]>();
  for (const line of fs.readFileSync(trace, 'utf8').split(/\r?\n/).filter(Boolean)) {
    const e = JSON.parse(line) as { event: string; sid: string; argv?: string[] };
    if (e.event === 'start' && e.argv) starts.set(e.sid, e.argv);
  }
  return [...starts.entries()].filter(([sid, argv]) => {
    const parent = starts.get(sid.slice(0, sid.lastIndexOf('/')));
    const fillsWorktree = subcommand(argv) === 'reset' && !!parent && subcommand(parent) === 'worktree' && parent.includes('add');
    return !fillsWorktree && (['push', 'reset'].includes(subcommand(argv) ?? '') || argv.some((x) => ['--force', '-f', '--hard', '-D'].includes(x)));
  }).map(([, argv]) => argv);
}

export const gitCommands = (trace: string): number => (fs.existsSync(trace) ? fs.readFileSync(trace, 'utf8').split(/\r?\n/).filter((l) => l.includes('"event":"start"')).length : 0);

// Each update of the run's branch moved it forward from where it was: nothing was rewritten or reset.
export function onlyForward(repo: string, branch: string): boolean {
  const tips = git(repo, 'reflog', 'show', '--format=%H', `refs/heads/${branch}`).trim().split(/\s+/).reverse();
  return tips.every((t, i) => i === 0 || spawnSync('git', ['merge-base', '--is-ancestor', tips[i - 1], t], { cwd: repo }).status === 0);
}
