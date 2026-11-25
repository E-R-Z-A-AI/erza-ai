import { afterEach, describe, expect, it } from 'vitest';
import { cel, dynamicWorld, edge, flowDef, model, obj, set, state, str, type DynamicWorld } from '../support/dynamic-world.ts';

const worlds: DynamicWorld[] = [];
const world = async (...args: Parameters<typeof dynamicWorld>) => { const w = await dynamicWorld(...args); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const echoChild = () => flowDef([model('m', 'out', 'work')], [edge('start', 'm'), edge('m', 'end')], state('out'));

describe('flow.until', () => {
  const loop = (until: Record<string, unknown>) => flowDef(
    [set('init', 'n', '0'), { id: 'u', type: 'flow.until', config: until }, set('bump', 'n', 'int(state.n) + 1')],
    [edge('start', 'init'), edge('init', 'u'), edge('u', 'bump', 'body'), edge('bump', 'u', 'next', 'again'), edge('u', 'end', 'done')],
    { n: { schema: { type: 'integer' }, reducer: 'last' } },
  );

  it('repeats the body until the condition holds', async () => {
    const w = await world();
    const id = await w.run(w.publish(loop({ condition: cel('state.n >= 3'), max: 10 })));
    expect((await w.until(id, 'finished')).values.n).toBe(3);
  }, 60_000);

  it('fails the run when max rounds pass without the condition, or goes on with onMax done', async () => {
    const w = await world();
    const failed = await w.until(await w.run(w.publish(loop({ condition: cel('state.n >= 99'), max: 2 }))), 'failed');
    expect(failed.failure).toContain('did not hold after 2 rounds');
    const done = await w.until(await w.run(w.publish(loop({ condition: cel('state.n >= 99'), max: 2, onMax: 'done' }))), 'finished');
    expect(done.values.n).toBe(2);
  }, 60_000);
});

describe('templates in step settings', () => {
  it('renders {{ expressions }} in any string setting at run time, and leaves secret references alone', async () => {
    const w = await world();
    const def = flowDef(
      [set('s', 'who', 'inputs.name'), model('m', 'out', 'Hello {{ state.who }}, key {{secret.KEY}}, sum {{ 1 + 2 }}')],
      [edge('start', 's'), edge('s', 'm'), edge('m', 'end')], state('who', 'out'),
    );
    await w.until(await w.run(w.publish(def), { name: 'Sam' }), 'finished');
    expect(w.calls.model[0].prompt).toContain('Hello Sam, key {{secret.KEY}}, sum 3');
  }, 60_000);

  it('never lets run data become a secret reference', async () => {
    const w = await world();
    const def = flowDef([model('m', 'out', 'v={{ inputs.evil }}')], [edge('start', 'm'), edge('m', 'end')], state('out'));
    await w.until(await w.run(w.publish(def), { evil: '{{secret.TOKEN}}' }), 'finished');
    expect(w.calls.model[0].prompt).toContain('v={ {secret.TOKEN}}');
  }, 60_000);

  it('fails the step when a rendered value is longer than the limit', async () => {
    const w = await world();
    const def = flowDef([model('m', 'out', '{{ inputs.big }}')], [edge('start', 'm'), edge('m', 'end')], state('out'));
    const failed = await w.until(await w.run(w.publish(def), { big: 'x'.repeat(600) }), 'failed');
    expect(failed.failure).toContain('at most 500');
  }, 60_000);
});

describe('flow.ai_router', () => {
  const router = (more: Record<string, unknown> = {}) => flowDef(
    [
      { id: 'r', type: 'flow.ai_router', config: { profileId: 'p', cases: [{ name: 'refund', description: 'asks for money back' }, { name: 'question', description: 'asks how something works' }], reason: 'why', ...more } },
      set('a', 'path', '"refund-path"'), set('b', 'path', '"question-path"'), set('c', 'path', '"default-path"'),
    ],
    [edge('start', 'r'), edge('r', 'a', 'refund'), edge('r', 'b', 'question'), edge('r', 'c', 'default'), edge('a', 'end'), edge('b', 'end'), edge('c', 'end')],
    state('path', 'why'),
  );

  it('goes down the case the model picks, records the choice with its reason and prices the step', async () => {
    const w = await world(() => '{"case": "question", "reason": "they ask how"}');
    const id = await w.run(w.publish(router()), { message: 'how do I export?' });
    const done = await w.until(id, 'finished');
    expect(done.values).toMatchObject({ path: 'question-path', why: 'they ask how' });
    expect(w.calls.model[0].prompt).toContain('refund: asks for money back');
    expect(w.calls.model[0].prompt).toContain('how do I export?');
    const route = (await w.events(id)).find((e) => e.kind === 'route');
    expect(route).toMatchObject({ kind: 'route', nodeId: 'r', case: 'question', reason: 'they ask how', costUsd: 0.01 });
    expect(done.costUsd).toBe(0.01);
  }, 60_000);

  it('inside a loop, shows the current item first so a long list cannot push it out of the context', async () => {
    const w = await world(() => '{"case": "refund", "reason": "r"}');
    const items = Array.from({ length: 3 }, (_, i) => ({ title: `job-${i}`, body: 'x'.repeat(1_500) }));
    const def = flowDef(
      [
        set('init', 'items', 'inputs.items'),
        { id: 'loop', type: 'flow.foreach', config: { items: cel('state.items'), item: 'task' } },
        { id: 'r', type: 'flow.ai_router', config: { profileId: 'p', cases: [{ name: 'refund', description: 'money' }] } },
      ],
      [edge('start', 'init'), edge('init', 'loop'), edge('loop', 'r', 'body'), edge('r', 'loop', 'refund', 'again'), edge('r', 'loop', 'default', 'again'), edge('loop', 'end', 'done')],
      { items: { schema: { type: 'array' }, reducer: 'last' }, task: { schema: obj, reducer: 'last' } },
    );
    const done = await w.until(await w.run(w.publish(def), { items }), 'finished');
    expect(done.status).toBe('finished');
    const prompts = w.calls.model.filter((c) => c.nodeId === 'r').map((c) => c.prompt);
    expect(prompts).toHaveLength(3);
    prompts.forEach((p, i) => { const st = p.slice(p.indexOf('State: ')); expect(st).toContain('State: {"task":'); expect(st).toContain(`"title":"job-${i}"`); expect(st.indexOf(`"title":"job-${i}"`)).toBeLessThan(st.indexOf('"items"')); });
  }, 60_000);

  it('takes default on an invalid answer or an unknown case', async () => {
    for (const answer of ['I cannot decide', '{"case": "nope"}', '{not json']) {
      const w = await world(() => answer);
      const done = await w.until(await w.run(w.publish(router())), 'finished');
      expect(done.values.path).toBe('default-path');
    }
  }, 60_000);

  it('reads a recorded choice again instead of asking the model: the record is found by run, node and visit', async () => {
    const w = await world(() => '{"case": "refund", "reason": "money"}');
    const id = await w.run(w.publish(router()));
    await w.until(id, 'finished');
    const visit = (await w.runs.steps(id)).find((s) => s.nodeId === 'r')!.visit;
    expect(await w.runs.routeChoice(id, 'r', visit)).toEqual({ case: 'refund', reason: 'money', costUsd: 0.01 });
    expect(await w.runs.routeChoice(id, 'r', visit + 7)).toBeNull();
    const { step } = await import('../../server/src/features/workflows/nodes/flow/ai_router/step.ts');
    let asked = 0;
    const outcome = await step.run({
      run: { id, input: {} }, node: { id: 'r', type: 'flow.ai_router', config: { profileId: 'p', cases: [{ name: 'refund', description: 'd' }] } }, vars: { values: {}, visits: visit },
      request: { emit: () => {} }, bindings: {
        model: async () => { asked += 1; return { text: '', costUsd: null }; },
        dynamic: { limits: { routerContextChars: 100, itemLabelChars: 80 }, recordedRoute: (r: string, n: string, v: number) => w.runs.routeChoice(r, n, v) },
      },
    } as never);
    expect(asked).toBe(0);
    expect(outcome).toMatchObject({ port: 'refund', costUsd: 0.01 });
  }, 60_000);

  it('a router without a default edge does not validate', async () => {
    const { validateWorkflow } = await import('../../server/src/features/workflows/validate.ts');
    const { LANG } = await import('../support/dynamic-world.ts');
    const def = router();
    def.edges = def.edges.filter((e) => e.fromPort !== 'default');
    expect(validateWorkflow(def, LANG).issues.map((i) => i.message).join(' ')).toContain('default edge');
  });
});

describe('flow.subworkflow with a workflow chosen at run time', () => {
  it('takes the workflow id from an expression, so a router or state can pick it', async () => {
    const w = await world((req) => (req.prompt.includes('Inputs: {"v":"a"') ? 'from-a' : 'other'));
    const a = w.publish(flowDef([model('m', 'out', 'work')], [edge('start', 'm'), edge('m', 'end')], state('out')), 'a');
    const b = w.publish(flowDef([set('s', 'out', '"from-b"')], [edge('start', 's'), edge('s', 'end')], state('out')), 'b');
    const caller = flowDef(
      [set('pick', 'which', 'inputs.use == "a" ? "' + a + '" : "' + b + '"'), { id: 'sub', type: 'flow.subworkflow', config: { workflowId: cel('state.which'), inputs: { v: cel('inputs.use') }, output: 'result' } }],
      [edge('start', 'pick'), edge('pick', 'sub'), edge('sub', 'end')], { which: { schema: str, reducer: 'last' }, result: { schema: obj, reducer: 'last' } },
    );
    const id = w.publish(caller, 'caller');
    expect((await w.until(await w.run(id, { use: 'b' }), 'finished')).values.result).toEqual({ out: 'from-b' });
    expect((await w.until(await w.run(id, { use: 'a' }), 'finished')).values.result).toEqual({ out: 'from-a' });
  }, 60_000);

  it('still refuses a workflow outside the parent scope', async () => {
    const w = await world();
    const other = w.publish(echoChild(), 'theirs', { kind: 'organisation', id: 'someone-else' });
    const caller = flowDef([{ id: 'sub', type: 'flow.subworkflow', config: { workflowId: cel('inputs.id'), output: 'result' } }], [edge('start', 'sub'), edge('sub', 'end')], { result: { schema: obj, reducer: 'last' } });
    const failed = await w.until(await w.run(w.publish(caller), { id: other }), 'failed');
    expect(failed.failure).toContain('No such workflow');
  }, 60_000);
});
