import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { git } from '../support/fixture.ts';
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

// The person's branch and checkout are as they were, nothing ran in the project folder, and nothing forced, reset or pushed.
function sound(w: ProofWorld, runId: string): void {
  expect(git(w.root, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe(w.personBranch);
  expect(git(w.root, 'rev-parse', w.personBranch).trim()).toBe(w.personTip);
  expect(git(w.root, 'status', '--porcelain', '--untracked-files=all')).toBe('');
  expect([...w.turns, ...w.checks].filter((t) => !outside(w.root, t.cwd))).toEqual([]);
  expect(gitCommands(w.trace)).toBeGreaterThan(20);
  expect(forbiddenGit(w.trace)).toEqual([]);
  expect(git(w.root, 'remote').trim()).toBe('');
  expect(onlyForward(w.root, w.runBranch(runId))).toBe(true);
}

// The run's branch, written out on its own, has no conflict marker, builds and passes its tests.
function builds(w: ProofWorld, runId: string): string {
  const dir = exportRef(w.root, w.runBranch(runId));
  expect(conflictMarkers(dir)).toEqual([]);
  const r = buildAndTest(dir);
  expect(r.ok, r.output).toBe(true);
  return dir;
}

// What happened on the run's branch, oldest first: "+key" merged, "-key" undone.
async function history(w: ProofWorld, runId: string): Promise<string[]> {
  const keys = await w.keyOfBranch(runId);
  const into = w.runBranch(runId);
  return git(w.root, 'log', '--first-parent', '--reverse', '--format=%s', into).trim().split(/\r?\n/).flatMap((s) => {
    const merged = /^Merge (\S+) into /.exec(s);
    const undone = /^Revert the merge of (\S+) into /.exec(s);
    return merged ? [`+${keys.get(merged[1])}`] : undone ? [`-${keys.get(undone[1])}`] : [];
  });
}

const show = (w: ProofWorld, runId: string, name: string) => git(w.root, 'show', `${w.runBranch(runId)}:${name}`);
const turn = (w: ProofWorld, key: string) => w.turns.find((t) => t.key === key)!;
const overlap = (a: { startedAt: number; endedAt: number }, b: { startedAt: number; endedAt: number }) => a.startedAt < b.endedAt && b.startedAt < a.endedAt;
const descends = (w: ProofWorld, older: string, newer: string) => { try { git(w.root, 'merge-base', '--is-ancestor', older, newer); return true; } catch { return false; } };

const perimeter = '  perimeter(): number { return 4 * this.side; }\n';
const diagonal = '  diagonal(): number { return Math.SQRT2 * this.side; }\n';
const squareTasks = (delayMs = 0): Record<string, Task> => ({
  'sq-perimeter': { title: 'Square perimeter', writes: ['src/square.ts', 'test/square-perimeter.test.ts'], delayMs, edit: { 'src/square.ts': insertBefore('}\n', perimeter), 'test/square-perimeter.test.ts': file(testOf('Square', 'square', 'assert.equal(new Square(2).perimeter(), 8);')) } },
  'sq-diagonal': { title: 'Square diagonal', writes: ['src/square.ts', 'test/square-diagonal.test.ts'], delayMs, edit: { 'src/square.ts': insertBefore('}\n', diagonal), 'test/square-diagonal.test.ts': file(testOf('Square', 'square', 'assert.ok(Math.abs(new Square(1).diagonal() - Math.SQRT2) < 1e-9);')) } },
});

describe('parallel items: the merged result is correct, builds and passes its tests', () => {
  it('case 1a: two tasks on the same file never run side by side when the board admits them; the second starts from the first\'s merge and both land', async () => {
    const w = await world(squareTasks());
    const runId = await w.start(wavesLoop(w, await w.publish(itemFlow(w))));
    const run = await w.finished(runId);
    expect(run.failure).toBeNull();
    expect(run.status).toBe('finished');

    expect(await history(w, runId)).toEqual(['+sq-perimeter', '+sq-diagonal']);
    const [first, second] = [turn(w, 'sq-perimeter'), turn(w, 'sq-diagonal')];
    expect(second.startedAt).toBeGreaterThanOrEqual(first.endedAt);
    expect(descends(w, first.head!, second.head!)).toBe(true);
    expect(show(w, runId, 'src/square.ts')).toContain(perimeter);
    expect(show(w, runId, 'src/square.ts')).toContain(diagonal);
    expect(w.checks.map((c) => c.ok)).toEqual([true, true]);
    expect((await w.card('sq-perimeter')).status).toBe('in_review');
    expect((await w.card('sq-diagonal')).status).toBe('in_review');
    builds(w, runId);
    sound(w, runId);
  });

  it('case 1b: listed side by side without admission, the second merge conflicts, nothing is forced, its card is Blocked with the reason, and the run\'s branch holds the first change only', async () => {
    const w = await world(squareTasks(2500));
    const runId = await w.start(listedLoop(w, await w.publish(itemFlow(w)), ['sq-perimeter', 'sq-diagonal'], 2));
    const run = await w.finished(runId);
    expect(run.failure).toBeNull();

    expect(overlap(turn(w, 'sq-perimeter'), turn(w, 'sq-diagonal'))).toBe(true);
    expect(await history(w, runId)).toEqual(['+sq-perimeter']);
    expect(run.values.merged).toEqual({ outcome: 'conflict', files: ['src/square.ts'] });
    const square = show(w, runId, 'src/square.ts');
    expect(square).toContain(perimeter);
    expect(square).not.toContain(diagonal);
    const blocked = await w.card('sq-diagonal');
    expect(blocked.status).toBe('blocked');
    expect(blocked.blockedReason).toContain('conflicts with the branch of the run');
    expect((await w.card('sq-perimeter')).status).toBe('in_review');
    expect(w.checks.map((c) => c.ok)).toEqual([true]);
    builds(w, runId);
    sound(w, runId);
  });

  it('case 2a: two tasks change different files that share one interface; both merge and the result builds and passes', async () => {
    const w = await world({
      'sq-perimeter': squareTasks(2500)['sq-perimeter'],
      'circle-circumference': { title: 'Circle circumference', writes: ['src/circle.ts', 'test/circle.test.ts'], delayMs: 2500, edit: { 'src/circle.ts': insertBefore('}\n', '  circumference(): number { return 2 * Math.PI * this.radius; }\n'), 'test/circle.test.ts': file(testOf('Circle', 'circle', 'assert.ok(Math.abs(new Circle(1).circumference() - 2 * Math.PI) < 1e-9);')) } },
    });
    const runId = await w.start(wavesLoop(w, await w.publish(itemFlow(w))));
    const run = await w.finished(runId);
    expect(run.failure).toBeNull();

    expect(overlap(turn(w, 'sq-perimeter'), turn(w, 'circle-circumference'))).toBe(true);
    expect(await history(w, runId)).toEqual(['+sq-perimeter', '+circle-circumference']);
    expect(w.checks.map((c) => c.ok)).toEqual([true, true]);
    expect(show(w, runId, 'src/circle.ts')).toContain('circumference()');
    expect(show(w, runId, 'src/square.ts')).toContain('perimeter()');
    builds(w, runId);
    sound(w, runId);
  });

  it('case 2b: one task widens the interface and the other adds a class that lacks the new method; the merge is clean but the check catches it, undoes that merge with a revert commit and blocks the card', async () => {
    const w = await world({
      'shape-perimeter': {
        title: 'Every shape has a perimeter', writes: ['src/shape.ts', 'src/square.ts', 'src/circle.ts', 'test/perimeter.test.ts'], delayMs: 2500,
        edit: {
          'src/shape.ts': replaceIn('  area(): number;\n', '  area(): number;\n  perimeter(): number;\n'),
          'src/square.ts': insertBefore('}\n', perimeter),
          'src/circle.ts': insertBefore('}\n', '  perimeter(): number { return 2 * Math.PI * this.radius; }\n'),
          'test/perimeter.test.ts': file(testOf('Square', 'square', 'assert.equal(new Square(1).perimeter(), 4);')),
        },
      },
      triangle: { title: 'Triangle', writes: ['src/triangle.ts', 'test/triangle.test.ts'], delayMs: 2500, edit: { 'src/triangle.ts': file(shapeClass('Triangle', 'side', 'Math.sqrt(3) / 4 * this.side * this.side')), 'test/triangle.test.ts': file(testOf('Triangle', 'triangle', 'assert.ok(new Triangle(2).area() > 1.7);')) } },
    });
    const runId = await w.start(wavesLoop(w, await w.publish(itemFlow(w))));
    const run = await w.finished(runId);
    expect(run.failure).toBeNull();

    expect(overlap(turn(w, 'shape-perimeter'), turn(w, 'triangle'))).toBe(true);
    expect(await history(w, runId)).toEqual(['+shape-perimeter', '+triangle', '-triangle']);
    expect(w.checks.map((c) => c.ok)).toEqual([true, false]);
    expect(w.checks[1].output).toContain("Property 'perimeter' is missing");
    const tip = git(w.root, 'rev-parse', w.runBranch(runId)).trim();
    expect(git(w.root, 'log', '-1', '--format=%P', tip).trim().split(' ')).toHaveLength(1);
    expect(() => show(w, runId, 'src/triangle.ts')).toThrow();
    expect(show(w, runId, 'src/shape.ts')).toContain('perimeter(): number;');
    const blocked = await w.card('triangle');
    expect(blocked.status).toBe('blocked');
    expect(blocked.blockedReason).toContain('build or tests failed');
    expect((await w.card('shape-perimeter')).status).toBe('in_review');
    builds(w, runId);
    sound(w, runId);
  });

  it('case 3: one task fails while the others succeed; it writes nothing to the run\'s branch and its card is Blocked with its reason', async () => {
    const w = await world({
      'sq-perimeter': squareTasks(2500)['sq-perimeter'],
      'circle-broken': { title: 'Circle rewrite', writes: ['src/circle.ts'], fail: true, edit: { 'src/circle.ts': replaceIn('Math.PI * this.radius * this.radius', 'this.radius.missing()') } },
      units: { title: 'Units', writes: ['src/units.ts', 'test/units.test.ts'], delayMs: 2500, edit: { 'src/units.ts': file('export const UNIT = 1;\n'), 'test/units.test.ts': file(testOf('UNIT', 'units', 'assert.equal(UNIT, 1);')) } },
    });
    const runId = await w.start(wavesLoop(w, await w.publish(itemFlow(w))));
    const run = await w.finished(runId);
    expect(run.failure).toBeNull();

    const items = run.values.items as { status: string; cardId: string; error: string | null }[];
    expect(items.map((i) => i.status)).toEqual(['done', 'failed', 'done']);
    expect(items[1].error).toContain('The agent gave up');
    expect(await history(w, runId)).toEqual(['+sq-perimeter', '+units']);
    expect(descends(w, turn(w, 'circle-broken').head!, w.runBranch(runId))).toBe(false);
    expect(show(w, runId, 'src/circle.ts')).not.toContain('missing()');
    const blocked = await w.card('circle-broken');
    expect(blocked.status).toBe('blocked');
    expect(blocked.blockedReason).toContain('The agent gave up');
    expect(w.checks.map((c) => c.ok)).toEqual([true, true]);
    builds(w, runId);
    sound(w, runId);
  });
});
