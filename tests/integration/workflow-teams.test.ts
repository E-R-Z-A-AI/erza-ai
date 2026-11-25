import { afterEach, describe, expect, it } from 'vitest';
import { teamDefinition, type TeamMember } from '../../server/src/features/workflows/templates/team.ts';
import { dynamicWorld, type DynamicWorld } from '../support/dynamic-world.ts';

const worlds: DynamicWorld[] = [];
const world = async (...args: Parameters<typeof dynamicWorld>) => { const w = await dynamicWorld(...args); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const m = (id: string, name: string): TeamMember => ({ id, name, instructions: `## Role\n${name} of the team.` });
const personas = (w: DynamicWorld) => w.calls.runtime.map((c) => c.personaId);

describe('a team review loop', () => {
  const def = (rounds: number) => teamDefinition({ pattern: 'review-loop', members: [m('doer', 'Doer'), m('reviewer', 'Reviewer')], rounds });

  it('returns the work on changes and on any other answer, and ends as soon as the reviewer approves', async () => {
    const answers = ['Too thin.\nEXIT: changes', 'Still thin, no marker', 'Good.\nEXIT: approved'];
    let turn = 0;
    const w = await world(undefined, { runtime: (r, call) => (r.personaId === 'doer' ? `draft ${call}` : answers[turn++]) });
    const id = await w.run(w.publish(def(5)), { task: 'write the notes' });
    const done = await w.until(id, 'finished');
    expect(personas(w)).toEqual(['doer', 'reviewer', 'doer', 'reviewer', 'doer', 'reviewer']);
    expect(done.values).toMatchObject({ work: 'draft 5', notes: 'Good.' });
    expect(done.openInterrupts).toEqual([]);
    expect(w.calls.runtime[0].prompt).toContain('write the notes');
    expect(w.calls.runtime[2].prompt).toContain('Too thin.');
    expect(w.calls.runtime[2].prompt).not.toContain('EXIT: changes');
    expect((await w.events(id)).filter((e) => e.kind === 'route').map((e) => (e as { case: string }).case)).toEqual(['changes', 'default', 'approved']);
  }, 60_000);

  it('after the last round waits in an approval instead of ending as approved', async () => {
    const w = await world(undefined, { runtime: (r) => (r.personaId === 'doer' ? 'draft' : 'No.\nEXIT: changes') });
    const waiting = await w.until(await w.run(w.publish(def(2)), { task: 't' }), 'waiting');
    expect(personas(w)).toEqual(['doer', 'reviewer', 'doer', 'reviewer']);
    expect(waiting.openInterrupts).toEqual([expect.objectContaining({ nodeId: 'accept' })]);
    expect(def(2).nodes.some((n) => n.type === 'flow.until')).toBe(false);
    expect(JSON.stringify(def(2))).not.toContain('contains(');
  }, 60_000);

  it('a review loop stored before the change still runs as it did', async () => {
    const cel = (src: string) => ({ lang: 'cel' as const, src });
    const persona = (id: string, personaId: string, prompt: string, output: string) => ({ id, type: 'agent.persona', config: { personaId, prompt, output } });
    const stored = {
      ...def(2),
      nodes: [
        { id: 'start', type: 'trigger.manual', config: {} },
        { id: 'rounds', type: 'flow.until', config: { condition: cel('contains(state.verdict, "VERDICT: APPROVED")'), max: 3, onMax: 'done' } },
        persona('maker', 'maker', 'Do this task: {{ inputs.task }}', 'work'), persona('checker', 'checker', 'Check state.work.', 'verdict'),
        { id: 'end', type: 'flow.end', config: {} },
      ],
      edges: [{ from: 'start', fromPort: 'next', to: 'rounds', toPort: 'in' }, { from: 'rounds', fromPort: 'body', to: 'maker', toPort: 'in' }, { from: 'maker', fromPort: 'next', to: 'checker', toPort: 'in' }, { from: 'checker', fromPort: 'next', to: 'rounds', toPort: 'again' }, { from: 'rounds', fromPort: 'done', to: 'end', toPort: 'in' }],
      state: { work: { schema: { type: 'string' }, reducer: 'last' as const }, verdict: { schema: { type: 'string' }, reducer: 'last' as const } },
    };
    const w = await world(undefined, { runtime: (r, call) => (r.personaId === 'maker' ? `draft ${call}` : call < 4 ? 'VERDICT: CHANGES' : 'VERDICT: APPROVED') });
    const done = await w.until(await w.run(w.publish(stored), { task: 't' }), 'finished');
    expect(personas(w)).toEqual(['maker', 'checker', 'maker', 'checker']);
    expect(done.values.verdict).toBe('VERDICT: APPROVED');
  }, 60_000);
});

describe('a team manager', () => {
  const def = (turns: number) => teamDefinition({ pattern: 'manager', members: [m('boss', 'Boss'), m('writer', 'Writer'), m('critic', 'Critic')], rounds: turns });

  it('gives each turn to the worker its exit names, hands it the instruction, and stops on done', async () => {
    const plan = ['Draft it.\nEXIT: worker1', 'Check it.\nEXIT: worker2', 'All good.\nEXIT: done'];
    let turn = 0;
    const w = await world(undefined, { runtime: (r) => (r.personaId === 'boss' ? plan[turn++] : `${r.personaId} did it`) });
    const done = await w.until(await w.run(w.publish(def(8)), { task: 'ship' }), 'finished');
    expect(personas(w)).toEqual(['boss', 'writer', 'boss', 'critic', 'boss']);
    expect(done.values).toMatchObject({ work1: 'writer did it', work2: 'critic did it', decision: 'All good.' });
    expect(w.calls.runtime[3].prompt).toContain('Check it.');
  }, 60_000);

  it('stops at the turn limit, and ends when the manager names no worker', async () => {
    const w = await world(undefined, { runtime: (r) => (r.personaId === 'boss' ? 'EXIT: worker1' : 'more') });
    await w.until(await w.run(w.publish(def(2)), { task: 'ship' }), 'finished');
    expect(personas(w)).toEqual(['boss', 'writer', 'boss', 'writer']);
    const v = await world(undefined, { runtime: () => 'NEXT: [1]' });
    await v.until(await v.run(v.publish(def(4)), { task: 'ship' }), 'finished');
    expect(personas(v)).toEqual(['boss']);
  }, 60_000);
});

describe('a decision escalation', () => {
  const def = () => teamDefinition({ pattern: 'escalation', members: [m('worker', 'Worker'), m('decider', 'Decider')], rounds: 4 });

  it('takes the decision of the decider back to the worker, and hands a decision it will not take to the person', async () => {
    const worker = ['Which database?\nEXIT: needs-decision', 'Used it.\nEXIT: done'];
    let turn = 0;
    const w = await world(undefined, { runtime: (r) => (r.personaId === 'worker' ? worker[turn++] : 'Postgres.\nEXIT: decided') });
    const done = await w.until(await w.run(w.publish(def()), { task: 't' }), 'finished');
    expect(personas(w)).toEqual(['worker', 'decider', 'worker']);
    expect(w.calls.runtime[2].prompt).toContain('Postgres.');
    expect(done.values.work).toBe('Used it.');

    const x = await world(undefined, { runtime: (r) => (r.personaId === 'worker' ? 'Spend money?\nEXIT: needs-decision' : 'Yours to decide.\nEXIT: ask-the-person') });
    const waiting = await x.until(await x.run(x.publish(def()), { task: 't' }), 'waiting');
    expect(waiting.openInterrupts).toEqual([expect.objectContaining({ nodeId: 'ask' })]);
  }, 60_000);
});

describe('a team pipeline', () => {
  it('passes each persona work to the next', async () => {
    const w = await world(undefined, { runtime: (r) => `${r.personaId} output` });
    const def = teamDefinition({ pattern: 'pipeline', members: [m('one', 'One'), m('two', 'Two'), m('three', 'Three')], rounds: 3 });
    const done = await w.until(await w.run(w.publish(def), { task: 'go' }), 'finished');
    expect(personas(w)).toEqual(['one', 'two', 'three']);
    expect(w.calls.runtime[2].prompt).toContain('two output');
    expect(done.values.step3).toBe('three output');
  }, 60_000);
});
