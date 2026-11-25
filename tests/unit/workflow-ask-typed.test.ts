import { describe, expect, it } from 'vitest';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { mainExit } from '../../server/src/features/workflows/engine/disabled.ts';
import { questionOf, verdictOf, type AskTypedConfig } from '../../server/src/features/workflows/nodes/model/ask-typed/decide.ts';
import { around, edge } from '../../server/src/features/workflows/nodes/sample.ts';
import { nodeInfo, nodeSpec } from '../../server/src/features/workflows/registry.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';

const lang = celLanguage(2_000);
const base = { state: 'x', question: 'Is it polite?', output: 'verdict' };
const spec = nodeSpec('model.ask_typed')!;
const parse = (c: Record<string, unknown>) => spec.config.safeParse({ ...base, ...c });
const cfg = (c: Partial<AskTypedConfig>): AskTypedConfig => ({ ...base, kind: 'yes_no', ...c });

describe('the typed question step: spec', () => {
  it('has ports by kind', () => {
    expect(spec.ports({ ...base, kind: 'yes_no' }).out).toEqual(['yes', 'no', 'unsure']);
    expect(spec.ports({ ...base, kind: 'choice', choices: ['a', 'b'] }).out).toEqual(['a', 'b', 'unsure']);
    expect(spec.ports({ ...base, kind: 'score', levels: ['lo', 'hi'] }).out).toEqual(['next']);
  });

  it('refuses a choice or score question without its list, a repeated choice and the reserved name', () => {
    expect(parse({ kind: 'choice' }).success).toBe(false);
    expect(parse({ kind: 'choice', choices: ['a', 'a'] }).success).toBe(false);
    expect(parse({ kind: 'choice', choices: ['a', 'unsure'] }).success).toBe(false);
    expect(parse({ kind: 'score' }).success).toBe(false);
    expect(parse({ kind: 'score', levels: ['lo', 'hi'] }).success).toBe(true);
    expect(parse({ kind: 'yes_no', threshold: 0.2 }).success).toBe(false);
    expect(parse({ kind: 'yes_no' }).success).toBe(true);
  });

  it('is listed under the model group, last of it, and a switched-off step passes by its first exit', () => {
    expect(nodeInfo().filter((n) => n.category === 'model').at(-1)).toMatchObject({ type: 'model.ask_typed', category: 'model' });
    expect(mainExit({ id: 'a', type: 'model.ask_typed', config: { kind: 'yes_no' } })).toBe('yes');
    expect(mainExit({ id: 'a', type: 'model.ask_typed', config: { kind: 'choice', choices: ['b', 'c'] } })).toBe('b');
  });

  it('warns while no decisions model is ready, and not once one is', () => {
    const def = around([{ id: 'ask', type: 'model.ask_typed', config: { ...base, kind: 'yes_no' } }], [edge('start', 'ask'), edge('ask', 'end', 'yes'), edge('ask', 'end', 'no'), edge('ask', 'end', 'unsure')]);
    const warn = (ready: boolean) => validateWorkflow(def, lang, { decisions: () => ready }).issues.filter((i) => /decisions model/.test(i.message));
    expect(warn(false)).toEqual([expect.objectContaining({ level: 'warning', nodeId: 'ask' })]);
    expect(warn(true)).toEqual([]);
  });
});

describe('the typed question step: questions and ports by answer', () => {
  it('asks the question type the kind names', () => {
    expect(questionOf(cfg({}))).toEqual({ q: { type: 'noul', instructions: 'Is it polite?' } });
    expect(questionOf(cfg({ kind: 'choice', choices: ['a', 'b'] })).q).toMatchObject({ type: 'choice', criteria: { a: 'a', b: 'b' } });
    expect(questionOf(cfg({ kind: 'score', levels: ['lo', 'hi'] })).q).toMatchObject({ type: 'score', criteria: ['lo', 'hi'] });
  });

  it('yes and no need the threshold on their own side, the band between is unsure', () => {
    const at = (noul: number, t = 0.7) => verdictOf(cfg({}), { type: 'noul', noul }, t).port;
    expect([at(0.95), at(0.7), at(0.5), at(0.3), at(0.05)]).toEqual(['yes', 'yes', 'unsure', 'no', 'no']);
    expect(at(0.8, 0.9)).toBe('unsure');
    expect(verdictOf(cfg({}), { type: 'noul', noul: 0.1 }, 0.7).value).toEqual({ answer: 'no', probability: 0.9 });
  });

  it('a choice needs its own probability over the threshold and a name that was offered', () => {
    const c = cfg({ kind: 'choice', choices: ['a', 'b'] });
    expect(verdictOf(c, { type: 'choice', choice: 'a', probabilities: { a: 0.8, b: 0.2 } }, 0.7).port).toBe('a');
    expect(verdictOf(c, { type: 'choice', choice: 'a', probabilities: { a: 0.6, b: 0.4 } }, 0.7).port).toBe('unsure');
    expect(verdictOf(c, { type: 'choice', choice: 'z', probabilities: { z: 1 } }, 0.7).port).toBe('unsure');
  });

  it('a score always goes on; an answer of the wrong type is an error', () => {
    expect(verdictOf(cfg({ kind: 'score', levels: ['a', 'b'] }), { type: 'score', score: 1, probabilities: { 0: 0.3, 1: 0.7 } }, 0.7)).toEqual({ port: 'next', value: { answer: 1, probability: 0.7 } });
    expect(() => verdictOf(cfg({}), { type: 'score', score: 1, probabilities: {} }, 0.7)).toThrow(/decisions model answered a score/);
  });
});
