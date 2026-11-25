import { describe, expect, it } from 'vitest';
import type { NodeInfo } from '../../contracts/workflows.ts';
import { NODE_SPECS } from '../../server/src/features/workflows/registry.ts';
import { addNode, addStart, connect, removeNode, renameNode, between, spliceEdge, toggleOff, setConfig, stepName, syncState, upstreamValues, type Doc } from '../../web/src/features/workflows/model.ts';
import { SAMPLE } from '../support/workflow-sample.ts';

const info = (type: string, ports: NodeInfo['ports'], config: NodeInfo['config'] = {}): NodeInfo => ({ type, category: 'flow', ports, help: { summary: '', example: '' }, config });
const infos = new Map([
  ['trigger.manual', info('trigger.manual', { in: [], out: ['next'] })],
  ['agent.persona', info('agent.persona', { in: ['in'], out: ['next'] }, { type: 'object', properties: { output: { type: 'string' } }, required: ['output'] })],
  ['human.approval', info('human.approval', { in: ['in'], out: ['approved', 'rejected'] })],
  ['board.card', info('board.card', { in: ['in'], out: ['next'] })],
  ['flow.end', info('flow.end', { in: ['in'], out: [] })],
]);
const doc = (): Doc => ({ def: structuredClone(SAMPLE), layout: { nodes: {} } });

describe('upstreamValues', () => {
  it('lists what the write step keeps for the review step, and nothing for the write step itself', () => {
    expect(upstreamValues(SAMPLE, 'review')).toEqual([{ key: 'draft', type: 'text', from: 'write' }]);
    expect(upstreamValues(SAMPLE, 'write')).toEqual([]);
  });
  it('offers the exact values a writer declares', () => {
    const def = structuredClone(SAMPLE);
    def.state.draft = { schema: { type: 'string', enum: ['yes', 'no'] }, reducer: 'last' };
    expect(upstreamValues(def, 'review')[0].values).toEqual(['yes', 'no']);
  });
});

describe('editing', () => {
  it('refuses a wrong connection with the reason, and accepts a right one', () => {
    const d = doc();
    expect(connect(d, infos, 'write', 'next', 'start', 'in')).toMatchObject({ ok: false, reason: 'Nothing leads into a start step.' });
    expect(connect(d, infos, 'write', 'next', 'write', 'in')).toMatchObject({ ok: false });
    expect(connect(d, infos, 'write', 'next', 'approve', 'in')).toMatchObject({ ok: false, reason: expect.stringContaining('already connected') });
    expect(connect(d, infos, 'write', 'nope', 'done', 'in')).toMatchObject({ ok: false });
    expect(connect(d, infos, 'write', 'next', 'done', 'in')).toMatchObject({ ok: true });
  });
  it('keeps the declared state equal to what the steps write', () => {
    const d = setConfig(doc(), 'write', { personaId: 'writer', prompt: 'x', output: 'story' });
    expect(Object.keys(d.def.state).sort()).toEqual(['review', 'story']);
  });
  it('renames a step everywhere and removes a step with its connections', () => {
    const r = renameNode(doc(), 'write', 'draft-it');
    expect(r.ok && r.doc.def.edges.some((e) => e.to === 'draft-it') && r.doc.def.edges.every((e) => e.to !== 'write')).toBe(true);
    expect(renameNode(doc(), 'write', 'review')).toMatchObject({ ok: false });
    const gone = removeNode(doc(), 'approve');
    expect(gone.def.edges.every((e) => e.from !== 'approve' && e.to !== 'approve')).toBe(true);
  });
  it('adds a step with a fresh name and a position', () => {
    const { doc: d, id } = addNode(doc(), infos.get('agent.persona')!, { x: 5, y: 6 });
    expect(id).toBe('persona');
    expect(d.layout.nodes[id]).toEqual({ x: 5, y: 6 });
  });
});

describe('stepName', () => {
  it('names every step type the registry offers in plain words', () => {
    for (const s of NODE_SPECS) expect(stepName(s.type), s.type).not.toBe(s.type);
  });
});

describe('addStart', () => {
  const webhook: NodeInfo = { type: 'trigger.webhook', category: 'trigger', ports: { in: [], out: ['next'] }, help: { summary: '', example: '' }, config: {} };
  const manual = infos.get('trigger.manual')!;
  it('brings a deleted start back as the entry', () => {
    const gone = removeNode(doc(), SAMPLE.entry);
    expect(gone.def.nodes.some((n) => n.id === SAMPLE.entry)).toBe(false);
    const back = addStart(gone, manual, { x: 0, y: 0 });
    expect(back.doc.def.entry).toBe(back.id);
    expect(back.doc.def.nodes.find((n) => n.id === back.id)?.type).toBe('trigger.manual');
  });
  it('changes the current start\'s type under the same name, place and connections', () => {
    const d = doc();
    d.layout.nodes[SAMPLE.entry] = { x: 40, y: 80 };
    const led = d.def.edges.filter((e) => e.from === SAMPLE.entry);
    const r = addStart(d, webhook, { x: 0, y: 0 });
    expect(r.id).toBe(SAMPLE.entry);
    expect(r.doc.def.entry).toBe(SAMPLE.entry);
    expect(r.doc.def.nodes.filter((n) => n.type.startsWith('trigger.')).map((n) => [n.id, n.type])).toEqual([[SAMPLE.entry, 'trigger.webhook']]);
    expect(r.doc.def.edges.filter((e) => e.from === SAMPLE.entry)).toEqual(led);
    expect(r.doc.layout.nodes[SAMPLE.entry]).toEqual({ x: 40, y: 80 });
  });
  it('switches back to Manual start, and the earlier doc is untouched so undo restores it', () => {
    const d = doc();
    const before = structuredClone(d);
    const there = addStart(d, webhook, { x: 0, y: 0 }).doc;
    expect(d).toEqual(before);
    const back = addStart(there, manual, { x: 0, y: 0 });
    expect(back.id).toBe(SAMPLE.entry);
    expect(back.doc.def.nodes.find((n) => n.id === SAMPLE.entry)?.type).toBe('trigger.manual');
    expect(back.doc.def.edges).toEqual(d.def.edges);
  });
  it('gives the new type its own starting settings and leaves the doc alone when the type is the same', () => {
    const chat: NodeInfo = { type: 'trigger.chat', category: 'trigger', ports: { in: [], out: ['next'] }, help: { summary: '', example: '' }, config: { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] } };
    const r = addStart(doc(), chat, { x: 0, y: 0 });
    expect(r.doc.def.nodes.find((n) => n.id === SAMPLE.entry)?.config).toEqual({ reply: 'reply' });
    expect(addStart(r.doc, chat, { x: 0, y: 0 }).doc).toBe(r.doc);
  });
  it('never replaces an entry that is not a start step', () => {
    const d = doc();
    d.def.entry = 'write';
    const r = addStart(d, manual, { x: 0, y: 0 });
    expect(r.doc.def.nodes.some((n) => n.id === 'write')).toBe(true);
    expect(r.doc.def.entry).toBe(r.id);
    expect(r.doc.def.edges).toContainEqual(expect.objectContaining({ from: r.id, to: 'write' }));
  });
});

describe('syncState keeps the secondary keys', () => {
  it('declares a map\'s errors, a router\'s reason, a wait\'s address and a loop\'s counter next to the result', () => {
    const node = (id: string, type: string, config: Record<string, unknown>) => ({ id, type, config });
    const def = { ...SAMPLE, state: {}, nodes: [
      node('m', 'flow.map', { output: 'results', errors: 'failed' }), node('r', 'flow.ai_router', { reason: 'why' }),
      node('w', 'flow.wait_event', { output: 'payload', urlOutput: 'url' }), node('u', 'flow.until', { index: 'round' }), node('f', 'flow.foreach', { item: 'row', index: 'pos' }),
    ] };
    expect(Object.keys(syncState(def as never).state).sort()).toEqual(['failed', 'payload', 'pos', 'results', 'round', 'row', 'url', 'why']);
  });
});

describe('node controls', () => {
  const linear = (): Doc => ({
    def: { ...structuredClone(SAMPLE), entry: 'start', nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'a', type: 'board.card', config: { status: 'doing' } }, { id: 'end', type: 'flow.end', config: {} }], edges: [{ from: 'start', fromPort: 'next', to: 'a', toPort: 'in' }, { from: 'a', fromPort: 'next', to: 'end', toPort: 'in' }], state: {} },
    layout: { nodes: { start: { x: 0, y: 0 }, a: { x: 100, y: 40 }, end: { x: 300, y: 0 } } },
  });

  it('puts a step on an edge: from, the step, then to, with the rest of the edges untouched', () => {
    const base = linear();
    const placed = addNode(base, infos.get('board.card')!, { x: 0, y: 0 });
    const r = spliceEdge(placed.doc, infos, 1, placed.id);
    expect(r.ok && r.doc.def.edges).toEqual([
      { from: 'start', fromPort: 'next', to: 'a', toPort: 'in' },
      { from: 'a', fromPort: 'next', to: placed.id, toPort: 'in' },
      { from: placed.id, fromPort: 'next', to: 'end', toPort: 'in' },
    ]);
  });

  it('keeps a router case condition on the first half, and refuses a step with no exit', () => {
    const base = linear();
    base.def.edges[0] = { ...base.def.edges[0], when: { lang: 'cel', src: 'true' } };
    const placed = addNode(base, infos.get('board.card')!, { x: 0, y: 0 });
    const r = spliceEdge(placed.doc, infos, 0, placed.id);
    expect(r.ok && r.doc.def.edges[0]).toMatchObject({ from: 'start', to: placed.id, when: { src: 'true' } });
    const ended = addNode(base, infos.get('flow.end')!, { x: 0, y: 0 });
    expect(spliceEdge(ended.doc, infos, 0, ended.id)).toMatchObject({ ok: false });
    expect(spliceEdge(base, infos, 9, 'a')).toMatchObject({ ok: false });
  });

  it('places the new step between the two it joins', () => {
    expect(between(linear(), 1)).toEqual({ x: 200, y: 20 });
  });

  it('switches steps off and on together, and never switches a start step off', () => {
    const base = linear();
    const off = toggleOff(base, ['a', 'start']);
    expect(off.def.nodes.map((n) => !!n.disabled)).toEqual([false, true, false]);
    const on = toggleOff(off, ['a']);
    expect(on.def.nodes.find((n) => n.id === 'a')).not.toHaveProperty('disabled');
    expect(toggleOff(base, ['start'])).toBe(base);
  });
});
