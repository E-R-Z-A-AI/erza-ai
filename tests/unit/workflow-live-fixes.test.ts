import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { SAMPLE } from '../support/workflow-sample.ts';
import { codeFailure } from '../../server/src/features/workflows/engine/code-failure.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { modelProblem } from '../../server/src/features/workflows/model-problem.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';

const cel = celLanguage(2_000);
const str = { type: 'string' };
const call = (profileId: string): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { out: { schema: str, reducer: 'last' } }, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'ask', type: 'model.call', config: { profileId, prompt: 'hi', output: 'out' } }, { id: 'end', type: 'flow.end', config: {} }],
  edges: [{ from: 'start', fromPort: 'next', to: 'ask', toPort: 'in' }, { from: 'ask', fromPort: 'next', to: 'end', toPort: 'in' }],
});

describe('a model step whose profile cannot be called', () => {
  it('is an error when the profile names no endpoint and model, found before publishing', () => {
    const refs = { model: (id: string) => modelProblem({ resolve: () => ({ id, runtime: 'claude', model: null }), authFailure: () => undefined }, id) };
    const issues = validateWorkflow(call('claude:haiku'), cel, refs).issues;
    expect(issues).toEqual([expect.objectContaining({ level: 'error', nodeId: 'ask', pointer: '/nodes/1/config/profileId', message: expect.stringContaining('names no API endpoint and model') })]);
  });

  it('is a warning, not a block, when the profile was last refused its key', () => {
    const profile = { id: 'p', runtime: 'codex', model: 'm', launch: { baseUrl: 'https://x.test/v1' } };
    const refs = { model: (id: string) => modelProblem({ resolve: () => profile, authFailure: () => 'The provider refused the API key (401).' }, id) };
    const result = validateWorkflow(call('p'), cel, refs);
    expect(result.issues).toEqual([expect.objectContaining({ level: 'warning', message: expect.stringContaining('refused the API key') })]);
    expect(result.definition).not.toBeNull();
  });

  it('passes when the profile has an endpoint and model', () => {
    const profile = { id: 'p', runtime: 'codex', model: 'm', launch: { baseUrl: 'https://x.test/v1' } };
    const refs = { model: (id: string) => modelProblem({ resolve: () => profile, authFailure: () => undefined }, id) };
    expect(validateWorkflow(call('p'), cel, refs).issues).toEqual([]);
  });
});

describe('warnings and publishing', () => {
  it('a flow with no End step has one error saying so, not one per step', () => {
    const def = structuredClone(SAMPLE);
    def.nodes = def.nodes.filter((n) => n.id !== 'end');
    def.edges = def.edges.filter((e) => e.to !== 'end');
    const errors = validateWorkflow(def, cel).issues.filter((i) => i.level === 'error');
    expect(errors.map((i) => i.message)).toEqual([expect.stringContaining('Add an End step')]);
  });
});

describe('method calls on text and lists', () => {
  const run = (src: string, scope: Record<string, unknown> = {}) => {
    const r = cel.compile(src);
    if (!r.ok) throw new Error(r.error);
    return r.compiled.evaluate(scope, 1_000);
  };
  const scope = { state: { risk: 'very high', tags: ['a', 'b'] } };

  it("state.risk.contains('high') is the same as contains(state.risk, 'high'), and chains", () => {
    expect(run("state.risk.contains('high')", scope)).toBe(true);
    expect(run("state.risk.upper().startsWith('VERY')", scope)).toBe(true);
    expect(run("state.tags.size() == 2 && state.tags.join('-') == 'a-b'", scope)).toBe(true);
  });

  it('still reads the field as a state read', () => {
    const r = cel.compile("state.risk.contains('x')");
    expect(r.ok && r.compiled.reads).toEqual(['state.risk']);
  });

  it('refuses any member that is not one of the existing functions', () => {
    for (const src of ["state.risk.constructor('x')", "state.risk.toString()", "state.risk.__proto__()", "inputs.process.exit()", "state.risk.constructor.constructor('return 1')()", "state.risk.eval('1')"]) {
      const r = cel.compile(src);
      expect(r.ok, src).toBe(false);
    }
    const r = cel.compile("state.risk.nope('x')");
    expect(!r.ok && r.error).toContain('contains');
  });

  it('never calls a field value as a function', () => {
    expect(cel.compile("state.risk('x')").ok).toBe(false);
    expect(run("state.risk.size", scope)).toBeNull();
  });
});

describe('a failed code step', () => {
  it('says how to load a module when require is used', () => {
    expect(codeFailure('error', 'ReferenceError: require is not defined')).toContain('await import(');
    expect(codeFailure('error', 'ReferenceError: require is not defined')).toContain('ERZA_READ_PATHS');
  });

  it('names the real gitdir of a mounted worktree when git fails', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-'));
    fs.writeFileSync(path.join(dir, '.git'), 'gitdir: /repo/.git/worktrees/feature\n');
    const message = codeFailure('error', 'fatal: not a git repository', [dir]);
    expect(message).toContain('/repo/.git/worktrees/feature');
    fs.rmSync(dir, { recursive: true, force: true });
    expect(codeFailure('error', 'fatal: not a git repository', [dir])).not.toContain('worktree');
  });
});

describe('an approval inside a loop', () => {
  const ctx = (task: unknown, chars = 20) => ({
    node: { id: 'ok', type: 'human.approval', config: { message: 'Approve this task?' } },
    vars: { each: { loop: { items: [], next: 1 } }, values: { task } },
    graph: { node: () => ({ config: { item: 'task' } }) },
    run: { item: null },
    bindings: { dynamic: { limits: { itemLabelChars: chars } } },
  }) as never;

  it('names the current item by its title', async () => {
    const { step } = await import('../../server/src/features/workflows/nodes/human/approval/step.ts');
    const out = await step.run(ctx({ id: 7, title: 'Rotate the keys', body: 'long text' }));
    expect(out.park?.interrupt.question).toBe('Approve this task? (Rotate the keys)');
  });

  it('clips a long text item and leaves a step outside any loop alone', async () => {
    const { step } = await import('../../server/src/features/workflows/nodes/human/approval/step.ts');
    const long = await step.run(ctx('a very long task that goes on and on'));
    expect(long.park?.interrupt.question).toBe('Approve this task? (a very long task tha...)');
    const plain = await step.run({ ...(ctx(null) as object), vars: { each: {}, values: {} } } as never);
    expect(plain.park?.interrupt.question).toBe('Approve this task?');
  });
});
