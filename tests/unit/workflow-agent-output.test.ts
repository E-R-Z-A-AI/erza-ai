import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowNode } from '../../contracts/workflows.ts';
import { PRESETS, fieldsOf, schemaOf, structured } from '../../web/src/features/workflows/details/agent/answerFormat.ts';
import { pickable } from '../../web/src/features/workflows/details/valuePicker.ts';
import { portsOf, syncState, upstreamValues } from '../../web/src/features/workflows/model.ts';
import { fold, runLook } from '../../web/src/features/workflows/runView.ts';
import { agentConfig } from '../../contracts/workflow-agent.ts';

const agent = (config: Record<string, unknown>): WorkflowNode => ({ id: 'ag', type: 'agent.loop', config });

describe('the answer fields of an agent step', () => {
  it('every preset becomes a schema the server accepts, and reads back as the same fields', () => {
    for (const p of PRESETS) {
      const schema = schemaOf(p.fields);
      expect(fieldsOf(schema)).toEqual(p.fields);
      expect(() => agentConfig({ v: 2, profileId: 'p', prompt: 'x', output: 'out', tools: [], knowledge: [{ kind: 'project' }], memory: { conversationWindow: null, erza: { read: false, write: 'off' } }, guards: [], limits: {}, authority: { defaultApproval: 'risky', remember: null }, format: structured(p.fields) })).not.toThrow();
    }
  });

  it('a schema with more than simple fields is not offered to the field editor', () => {
    expect(fieldsOf({ type: 'object', properties: { a: { type: 'object', properties: {} } } })).toBeNull();
    expect(fieldsOf({ type: 'object', properties: { a: { type: 'string', pattern: 'x' } } })).toBeNull();
  });
});

describe('the unsure exit and the picked fields', () => {
  it('shows the unsure exit only when the step allows it', () => {
    expect(portsOf(agent({}), undefined).out).toEqual(['next']);
    expect(portsOf(agent({ unsure: true }), undefined).out).toEqual(['next', 'unsure']);
  });

  const verdict = structured(PRESETS[0].fields);
  const def: WorkflowDefinition = {
    schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, entry: 'start', state: {},
    nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, agent({ output: 'verdict', format: verdict, unsure: true, reason: 'why' }), { id: 'after', type: 'data.set', config: { key: 'x', value: { lang: 'cel', src: '1' } } }],
    edges: [{ from: 'start', fromPort: 'next', to: 'ag', toPort: 'in' }, { from: 'ag', fromPort: 'next', to: 'after', toPort: 'in' }],
  };

  it('declares the schema as the answer state and lists each field for the value picker', () => {
    const synced = syncState(def);
    expect(synced.state.verdict.schema).toEqual((verdict as { schema: object }).schema);
    expect(synced.state.why).toBeDefined();
    const up = upstreamValues(synced, 'after');
    expect(up.map((u) => u.key)).toEqual(['verdict', 'verdict.decision', 'verdict.reason', 'why']);
    expect(up[1]).toMatchObject({ values: ['approve', 'reject'] });
    const run = { input: {}, values: { verdict: { decision: 'approve', reason: 'ok' } } };
    expect(pickable(up, {}, run).find((p) => p.ref === 'state.verdict.decision')?.sample).toBe('approve');
  });
});

describe('the run view of an unsure step', () => {
  it('marks a finished step Unsure with its reason, and a sure one Done', () => {
    const folded = fold([
      { seq: 1, at: '', kind: 'node-started', nodeId: 'a' }, { seq: 2, at: '', kind: 'node-finished', nodeId: 'a', ms: 5, costUsd: 0, unsure: 'saw 6 of 10 rows' },
      { seq: 3, at: '', kind: 'node-started', nodeId: 'b' }, { seq: 4, at: '', kind: 'node-finished', nodeId: 'b', ms: 5, costUsd: 0 },
    ]);
    expect(folded.a.unsure).toBe('saw 6 of 10 rows');
    expect(runLook(folded.a)).toMatchObject({ label: 'Unsure', tone: 'warn' });
    expect(runLook(folded.b)).toMatchObject({ label: 'Done' });
  });
});
