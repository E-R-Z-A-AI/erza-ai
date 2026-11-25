import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowResponse } from '../../contracts/workflows.ts';
import { git, tempDir } from '../support/fixture.ts';
import { draftOf, publish } from '../support/workflow-manifest.ts';
import { buildAndTest, conflictMarkers, exportRef, file, forbiddenGit, gitCommands, insertBefore, itemFlow, listedLoop, onlyForward, proofWorld, replaceIn, shapeClass, testOf, wavesLoop, type ProofWorld, type Task } from '../support/parallel-proof.ts';

const worlds: ProofWorld[] = [];
afterEach(async () => { delete process.env.GIT_TRACE2_EVENT; await Promise.all(worlds.splice(0).map((w) => w.close())); });

async function world(tasks: Record<string, Task>): Promise<ProofWorld> {
  const w = await proofWorld();
  worlds.push(w);
  await w.addTasks(tasks);
  return w;
}

const outside = (root: string, dir: string) => { const r = path.relative(root, dir); return r.startsWith('..') || path.isAbsolute(r); };

function sound(w: ProofWorld, runIds: string[]): void {
  expect(git(w.root, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe(w.personBranch);
  expect(git(w.root, 'rev-parse', w.personBranch).trim()).toBe(w.personTip);
  expect(git(w.root, 'status', '--porcelain', '--untracked-files=all')).toBe('');
  expect([...w.turns, ...w.checks].filter((t) => !outside(w.root, t.cwd))).toEqual([]);
  expect(gitCommands(w.trace)).toBeGreaterThan(20);
  expect(forbiddenGit(w.trace)).toEqual([]);
  expect(git(w.root, 'remote').trim()).toBe('');
  for (const id of runIds) expect(onlyForward(w.root, w.runBranch(id))).toBe(true);
}

function builds(w: ProofWorld, runId: string): void {
  const dir = exportRef(w.root, w.runBranch(runId));
  expect(conflictMarkers(dir)).toEqual([]);
  const r = buildAndTest(dir);
  expect(r.ok, r.output).toBe(true);
}

async function history(w: ProofWorld, runId: string): Promise<string[]> {
  const keys = await w.keyOfBranch(runId);
  return git(w.root, 'log', '--first-parent', '--reverse', '--format=%s', w.runBranch(runId)).trim().split(/\r?\n/).flatMap((s) => {
    const merged = /^Merge (\S+) into /.exec(s);
    const undone = /^Revert the merge of (\S+) into /.exec(s);
    return merged ? [`+${keys.get(merged[1])}`] : undone ? [`-${keys.get(undone[1])}`] : [];
  });
}

const turn = (w: ProofWorld, key: string) => w.turns.find((t) => t.key === key);
const descends = (w: ProofWorld, older: string, newer: string) => { try { git(w.root, 'merge-base', '--is-ancestor', older, newer); return true; } catch { return false; } };

const perimeter: Task = {
  title: 'Every shape has a perimeter', writes: ['src/shape.ts', 'src/square.ts', 'src/circle.ts', 'test/perimeter.test.ts'], delayMs: 4000,
  edit: {
    'src/shape.ts': replaceIn('  area(): number;\n', '  area(): number;\n  perimeter(): number;\n'),
    'src/square.ts': insertBefore('}\n', '  perimeter(): number { return 4 * this.side; }\n'),
    'src/circle.ts': insertBefore('}\n', '  perimeter(): number { return 2 * Math.PI * this.radius; }\n'),
    'test/perimeter.test.ts': file(testOf('Square', 'square', 'assert.equal(new Square(1).perimeter(), 4);')),
  },
};
// Written against the interface its blocker adds: it builds only on top of that change.
const describeTask = (blockedBy: string[]): Task => ({
  title: 'Describe a shape', writes: ['src/describe.ts', 'test/describe.test.ts'], blockedBy,
  edit: {
    'src/describe.ts': file("import type { Shape } from './shape.ts';\n\nexport const describe = (s: Shape): string => `area ${s.area()}, perimeter ${s.perimeter()}`;\n"),
    'test/describe.test.ts': file("import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { describe } from '../src/describe.ts';\nimport { Square } from '../src/square.ts';\n\ntest('describe', () => {\n  assert.equal(describe(new Square(2)), 'area 4, perimeter 8');\n});\n"),
  },
});
const units: Task = { title: 'Units', writes: ['src/units.ts', 'test/units.test.ts'], edit: { 'src/units.ts': file('export const UNIT = 1;\n'), 'test/units.test.ts': file(testOf('UNIT', 'units', 'assert.equal(UNIT, 1);')) } };
const shape = (name: string, module: string, area: string, check: string, delayMs = 2500): Task => ({
  title: name, writes: [`src/${module}.ts`, `test/${module}.test.ts`], delayMs,
  edit: { [`src/${module}.ts`]: file(shapeClass(name, 'size', area)), [`test/${module}.test.ts`]: file(testOf(name, module, check)) },
});

describe('parallel items in order: dependencies and many merges', () => {
  it('case 4a: a task whose blocker is still working is held out of the wave, joins once the blocker is merged into the run\'s branch, starts from it, and merges after it', async () => {
    const w = await world({ perimeter, describe: describeTask(['perimeter']), units });
    const runId = await w.start(wavesLoop(w, await w.publish(itemFlow(w)), { dependsOn: 'integrated' }));
    const run = await w.finished(runId);
    expect(run.failure).toBeNull();

    expect(await history(w, runId)).toEqual(['+perimeter', '+units', '+describe']);
    const [blocker, dependent, quick] = [turn(w, 'perimeter')!, turn(w, 'describe')!, turn(w, 'units')!];
    expect(quick.endedAt).toBeLessThan(blocker.endedAt);
    expect(dependent.startedAt).toBeGreaterThan(blocker.endedAt);
    expect(descends(w, blocker.head!, dependent.head!)).toBe(true);
    expect(w.checks.map((c) => c.ok)).toEqual([true, true, true]);
    for (const key of ['perimeter', 'describe', 'units']) expect((await w.card(key)).status).toBe('in_review');
    builds(w, runId);
    sound(w, [runId]);
  });

  it('case 4b: with the default dependsOn done, the dependent never starts in this run, because its blocker is only In review, never Done by a workflow', async () => {
    const w = await world({ perimeter: { ...perimeter, delayMs: 0 }, describe: describeTask(['perimeter']), units });
    const runId = await w.start(wavesLoop(w, await w.publish(itemFlow(w))));
    const run = await w.finished(runId);
    expect(run.failure).toBeNull();

    expect(await history(w, runId)).toEqual(['+perimeter', '+units']);
    expect(turn(w, 'describe')).toBeUndefined();
    expect((await w.card('describe')).status).toBe('todo');
    builds(w, runId);
    sound(w, [runId]);
  });

  it('a board.ready that waits for merges needs a merge step in the same workflow', async () => {
    const w = await world({ units });
    const def = wavesLoop(w, await w.publish(itemFlow(w)), { dependsOn: 'integrated' });
    const id = await draftOf(w.app, { ...def, nodes: def.nodes.map((n) => (n.id === 'merge' ? { ...n, config: { ...(n.config as object), mode: 'check' } } : n)) });
    const draft = (await w.app.json<WorkflowResponse>(`/api/workflows/${id}`)).body;
    expect(draft.issues.some((i) => i.level === 'error' && i.message.includes('needs a git.integrate step in merge mode'))).toBe(true);
    expect((await publish(w.app, id)).status).not.toBe(200);
  });

  it('case 5: six items three at a time, one conflicting, alongside a second run in the same project; merges are serial and checked, each run\'s branch holds exactly its expected merges, builds and passes', async () => {
    const w = await world({
      triangle: shape('Triangle', 'triangle', 'Math.sqrt(3) / 4 * this.size * this.size', 'assert.ok(new Triangle(2).area() > 1.7);'),
      'sq-perimeter': { title: 'Square perimeter', writes: ['src/square.ts', 'test/square-perimeter.test.ts'], delayMs: 2500, edit: { 'src/square.ts': insertBefore('}\n', '  perimeter(): number { return 4 * this.side; }\n'), 'test/square-perimeter.test.ts': file(testOf('Square', 'square', 'assert.equal(new Square(2).perimeter(), 8);')) } },
      hexagon: shape('Hexagon', 'hexagon', '3 * Math.sqrt(3) / 2 * this.size * this.size', 'assert.ok(new Hexagon(1).area() > 2.5);'),
      pentagon: shape('Pentagon', 'pentagon', '1.72 * this.size * this.size', 'assert.ok(new Pentagon(1).area() > 1.7);'),
      'sq-diagonal': { title: 'Square diagonal', writes: ['src/square.ts', 'test/square-diagonal.test.ts'], delayMs: 2500, edit: { 'src/square.ts': insertBefore('}\n', '  diagonal(): number { return Math.SQRT2 * this.side; }\n'), 'test/square-diagonal.test.ts': file(testOf('Square', 'square', 'assert.ok(new Square(1).diagonal() > 1.41);')) } },
      rectangle: shape('Rectangle', 'rectangle', 'this.size * 2', 'assert.equal(new Rectangle(3).area(), 6);'),
      ellipse: shape('Ellipse', 'ellipse', 'Math.PI * this.size', 'assert.ok(new Ellipse(1).area() > 3);', 1000),
      octagon: shape('Octagon', 'octagon', '4.83 * this.size * this.size', 'assert.ok(new Octagon(1).area() > 4.8);', 1000),
    });
    const kid = await w.publish(itemFlow(w));
    const main = ['triangle', 'sq-perimeter', 'hexagon', 'pentagon', 'sq-diagonal', 'rectangle'];
    const [first, second] = await Promise.all([w.start(listedLoop(w, kid, main, 3)), w.start(listedLoop(w, kid, ['ellipse', 'octagon'], 2))]);
    const [run, other] = await Promise.all([w.finished(first), w.finished(second)]);
    expect(run.failure).toBeNull();
    expect(other.failure).toBeNull();

    const busy = main.map((k) => turn(w, k)!);
    const most = Math.max(...busy.map((a) => busy.filter((b) => b.startedAt <= a.startedAt && a.startedAt < b.endedAt).length));
    expect(most).toBeGreaterThanOrEqual(2);
    expect(most).toBeLessThanOrEqual(3);

    expect(await history(w, first)).toEqual(['+triangle', '+sq-perimeter', '+hexagon', '+pentagon', '+rectangle']);
    expect(await history(w, second)).toEqual(['+ellipse', '+octagon']);
    expect((run.values.items as { status: string }[]).map((i) => i.status)).toEqual(['done', 'done', 'done', 'done', 'done', 'done']);
    for (const key of ['triangle', 'sq-perimeter', 'hexagon', 'pentagon', 'rectangle', 'ellipse', 'octagon']) expect((await w.card(key)).status).toBe('in_review');
    const clash = await w.card('sq-diagonal');
    expect(clash.status).toBe('blocked');
    expect(clash.blockedReason).toContain('conflicts with the branch of the run');

    // Each check ran on exactly one merge commit, and every merge of either run was checked.
    const merges = [first, second].flatMap((id) => git(w.root, 'log', '--first-parent', '--merges', '--format=%H', w.runBranch(id)).trim().split(/\s+/));
    expect(w.checks.map((c) => c.head).sort()).toEqual(merges.sort());
    expect(w.checks.every((c) => c.ok)).toBe(true);
    const audit = w.app.services.audit.snapshot({ area: 'workflows', limit: 1_000 }).rows.filter((a) => a.action === 'item integrated' || a.action === 'integration conflict');
    expect(audit).toHaveLength(8);

    builds(w, first);
    builds(w, second);
    expect(git(w.root, 'show', `${w.runBranch(first)}:src/square.ts`)).not.toContain('diagonal');
    sound(w, [first, second]);
  });

  it('the git trace check catches a force, a reset or a push, and lets pass only the reset git runs to fill a new worktree', () => {
    const trace = path.join(tempDir('trace-check'), 'trace.json');
    const start = (sid: string, argv: string[]) => JSON.stringify({ event: 'start', sid, argv });
    fs.writeFileSync(trace, [
      start('a', ['git', 'worktree', 'add', '--detach', 'x', 'y']), start('a/b', ['git', 'reset', '--hard', '--no-recurse-submodules']),
      start('c', ['git', '-c', 'core.fsmonitor=false', 'push', 'origin']), start('d', ['git', 'reset', '--hard', 'HEAD~1']), start('e', ['git', 'branch', '-f', 'x']),
    ].join('\n'));
    expect(forbiddenGit(trace).map((a) => a.join(' '))).toEqual(['git -c core.fsmonitor=false push origin', 'git reset --hard HEAD~1', 'git branch -f x']);
  });
});
