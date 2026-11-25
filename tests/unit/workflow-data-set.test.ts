import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { cel, straight, text } from '../../server/src/features/workflows/nodes/sample.ts';
import { step } from '../../server/src/features/workflows/nodes/data/set/step.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';
import type { NodeContext } from '../../server/src/features/workflows/engine/steps.ts';
import { renameKey } from '../../web/src/features/workflows/keys.ts';
import { setKeys, writtenKeys } from '../../web/src/features/workflows/model.ts';

const LANG = celLanguage(2_000);
const node = (config: unknown) => ({ id: 'set', type: 'data.set', config });
const def = (config: unknown, state: WorkflowDefinition['state'] = { a: text(), b: text() }) => straight(node(config) as WorkflowDefinition['nodes'][number], state);

function runStep(config: unknown, values: Record<string, unknown>) {
  const evaluate = (x: { src: string }) => { const r = LANG.compile(x.src); if (!r.ok) throw new Error(r.error); return r.compiled.evaluate({ state: values, inputs: {} }, 1_000); };
  return step.run({ node: node(config), evaluate } as unknown as NodeContext);
}

describe('data.set with several keys', () => {
  it('evaluates every value against the state from before the step, then writes them together', async () => {
    const out = await runStep({ sets: [{ key: 'a', value: cel('"new"') }, { key: 'b', value: cel('state.a') }] }, { a: 'old', b: null });
    expect(out).toMatchObject({ port: 'next', writes: { a: 'new', b: 'old' } });
  });

  it('a stored { key, value } step still runs and validates unchanged', async () => {
    expect(await runStep({ key: 'a', value: cel('"x"') }, {})).toMatchObject({ writes: { a: 'x' } });
    expect(validateWorkflow(def({ key: 'a', value: cel('"x"') }, { a: text() }), LANG).issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('validation: both keys count as written; a duplicate key and an undeclared key fail', () => {
    expect(validateWorkflow(def({ sets: [{ key: 'a', value: cel('1') }, { key: 'b', value: cel('2') }] }), LANG).issues).toEqual([]);
    const dup = validateWorkflow(def({ sets: [{ key: 'a', value: cel('1') }, { key: 'a', value: cel('2') }] }), LANG);
    expect(dup.issues).toContainEqual(expect.objectContaining({ level: 'error', message: expect.stringContaining('sets the key two times') }));
    const undeclared = validateWorkflow(def({ sets: [{ key: 'a', value: cel('1') }, { key: 'c', value: cel('2') }] }), LANG);
    expect(undeclared.issues).toContainEqual(expect.objectContaining({ level: 'error', message: 'Writes state "c", which the workflow does not declare.' }));
    expect(validateWorkflow(def({ sets: [] }), LANG).issues.some((i) => i.level === 'error')).toBe(true);
  });

  it('the builder reads the keys from sets and renames one of them', () => {
    expect(setKeys({ sets: [{ key: 'a' }, { key: 'b' }] })).toEqual(['a', 'b']);
    expect(setKeys({ key: 'old' })).toEqual(['old']);
    expect(writtenKeys(node({ sets: [{ key: 'a', value: cel('1') }, { key: 'b', value: cel('2') }] })).map((k) => k.key)).toEqual(['a', 'b']);
    const renamed = renameKey(def({ sets: [{ key: 'a', value: cel('1') }, { key: 'b', value: cel('state.a') }] }), 'set', 'a', 'first');
    expect(renamed.nodes.find((n) => n.id === 'set')!.config).toEqual({ sets: [{ key: 'first', value: cel('1') }, { key: 'b', value: cel('state.first') }] });
    expect(Object.keys(renamed.state)).toContain('first');
  });
});
