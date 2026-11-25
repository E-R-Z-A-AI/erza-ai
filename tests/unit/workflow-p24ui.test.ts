import { describe, expect, it } from 'vitest';
import { AgentLoopConfigV2Schema, APPROVALS, GuardSchema, RULE_KINDS } from '../../contracts/workflow-agent.ts';
import type { NodeInfo, WorkflowDefinition } from '../../contracts/workflows.ts';
import { NODE_SPECS, nodeInfo } from '../../server/src/features/workflows/registry.ts';
import { agentChips } from '../../web/src/features/workflows/details/agent/agentChips.ts';
import { addKnowledge, addTool, APPROVAL_CHOICES, newAgentConfig, readAgent, removeTool, setApproval, setLimit, setMemory, toolId } from '../../web/src/features/workflows/details/agent/agentModel.ts';
import { addRule, fieldsOf, moveGuard, newGuard, removeRule, RULES, ruleProblem, schemaOf, setMode, setModelPart, setRule, summary } from '../../web/src/features/workflows/details/guards/guardModel.ts';
import { edgeLabel, humanise } from '../../web/src/features/workflows/edgeLabel.ts';
import { defaultKey, followingKey, keyFor, renameKey } from '../../web/src/features/workflows/keys.ts';
import { addNode, portsOf, type Doc } from '../../web/src/features/workflows/model.ts';
import { isTemplate, render } from '../../web/src/features/workflows/details/templateText.ts';
import { fold, guardLine } from '../../web/src/features/workflows/runView.ts';

const ok = (c: unknown) => AgentLoopConfigV2Schema.safeParse(c).success;

describe('edge labels', () => {
  it('puts a condition in words', () => {
    expect(humanise('state.kind.contains("bug")')).toBe('kind contains bug');
    expect(humanise('state.review.score >= 8')).toBe('review.score is at least 8');
    expect(humanise('state.kind == "bug" && state.urgent == true')).toBe('kind is bug and urgent is true');
    expect(humanise('!state.done')).toBe('not done');
    expect(humanise('state.items.size() > 0')).toBe('items is not empty');
    expect(humanise('inputs.name != "x"')).toBe('name is not x');
  });
  it('shows a router case by name and keeps the expression in the tooltip', () => {
    const l = edgeLabel({ fromPort: 'good', when: { src: 'state.review.score >= 8' } }, 'flow.router', 40)!;
    expect(l.text).toBe('good');
    expect(l.tip).toContain('state.review.score >= 8');
    expect(edgeLabel({ fromPort: 'default' }, 'flow.router', 40)!.text).toBe('otherwise');
    expect(edgeLabel({ fromPort: 'refund' }, 'flow.ai_router', 40)!.text).toBe('refund');
    expect(edgeLabel({ fromPort: 'next' }, 'data.set', 40)).toBeNull();
    const plain = edgeLabel({ fromPort: 'next', when: { src: 'state.kind.contains("bug")' } }, 'data.set', 40)!;
    expect(plain.text).toBe('kind contains bug');
    expect(plain.tip).toContain('contains("bug")');
  });
  it('shortens a long label', () => {
    expect(edgeLabel({ fromPort: 'next', when: { src: `state.${'a'.repeat(80)} == 1` } }, 'data.set', 20)!.text).toHaveLength(20);
  });
});

describe('guard editor model', () => {
  it('keeps exactly the parts a mode names', () => {
    const g = newGuard([], 'output');
    expect(GuardSchema.safeParse(g).success).toBe(true);
    const both = setMode(g, 'both');
    expect(both.model).toBeDefined();
    expect(both.rules?.length).toBeGreaterThan(0);
    const model = setModelPart(setMode(g, 'model'), { profileId: 'p', prompt: 'x' });
    expect(model.rules).toBeUndefined();
    expect(GuardSchema.safeParse(model).success).toBe(true);
    expect(setMode(model, 'rules').model).toBeUndefined();
    expect(GuardSchema.safeParse(setMode(model, 'both')).success).toBe(true);
  });
  it('edits rules and reports a rule that would be refused', () => {
    let g = newGuard([], 'output');
    g = addRule(g, 'keywords');
    expect(ruleProblem(g.rules![1])).toMatch(/word/);
    g = setRule(g, 1, ['refund']);
    expect(ruleProblem(g.rules![1])).toBeNull();
    g = addRule(g, 'regex');
    expect(ruleProblem(g.rules![2])).toMatch(/pattern/);
    g = setRule(g, 2, '(');
    expect(ruleProblem(g.rules![2])).not.toBeNull();
    g = setRule(g, 2, '\\bpassword\\b');
    expect(GuardSchema.safeParse(g).success).toBe(true);
    expect(removeRule(g, 0).rules).toHaveLength(2);
  });
  it('turns a shape into JSON Schema and back, and keeps a hand-written one', () => {
    const fields = [{ name: 'title', type: 'text' as const }, { name: 'score', type: 'number' as const }];
    const schema = schemaOf(fields);
    expect(fieldsOf(schema)).toEqual(fields);
    expect(fieldsOf({ type: 'object', properties: { a: { type: 'string', minLength: 3 } } })).toBeNull();
    const g = setRule(addRule(newGuard([], 'output'), 'schema'), 1, schema);
    expect(GuardSchema.safeParse(g).success).toBe(true);
  });
  it('moves a guard to the input side without a retry or a schema rule', () => {
    let g = addRule(newGuard([], 'output'), 'schema');
    g = { ...g, action: 'retry' };
    const moved = moveGuard(g, 'input');
    expect(moved.action).toBe('block');
    expect(moved.rules?.some((r) => r.kind === 'schema')).toBe(false);
    expect(GuardSchema.safeParse(moved).success).toBe(true);
  });
  it('offers every rule the contract has, and summarises as the chip does', () => {
    expect(RULES.map((r) => r.kind).sort()).toEqual([...RULE_KINDS].sort());
    const a = newGuard([], 'input');
    const b = { ...addRule(newGuard([a], 'output'), 'schema'), rules: [{ kind: 'schema' as const, value: schemaOf([]) }] };
    expect(summary([a, b])).toBe('in: PII · out: JSON');
    expect(summary([])).toBe('None');
  });
});

describe('agent config editing', () => {
  const base = () => ({ ...newAgentConfig('answer'), profileId: 'p', prompt: 'Help' });
  it('starts as a config the editor can complete, and fails the contract until it has a tool, knowledge or memory', () => {
    expect(ok(base())).toBe(false);
    expect(ok(addTool(base(), { kind: 'mcp', connectionId: 'c', tool: 'search' }))).toBe(true);
    expect(ok(addKnowledge(base(), { kind: 'project' }))).toBe(true);
    expect(ok(setMemory(base(), { read: true }))).toBe(true);
  });
  it('adds tools of every kind with unique ids and the approval left to inherit', () => {
    let c = base();
    c = addTool(c, { kind: 'mcp', connectionId: 'c', tool: 'search' });
    c = addTool(c, { kind: 'mcp', connectionId: 'd', tool: 'search' });
    c = addTool(c, { kind: 'http', presetId: 'slack.post-message' });
    c = addTool(c, { kind: 'workflow', workflowId: 'w1' });
    c = addTool(c, { kind: 'kit', kitId: 'k1' });
    c = addTool(c, { kind: 'code', codeId: 'snippet', code: { language: 'javascript', code: 'return 1;', minLevel: 1 } });
    expect(c.tools.map((t) => t.id)).toEqual(['search', 'search2', 'slack_post-message', 'workflow', 'kit', 'code']);
    expect(c.tools.every((t) => t.approval === 'inherit')).toBe(true);
    expect(ok(c)).toBe(true);
    expect(toolId(c, { kind: 'workflow', workflowId: 'w2' })).toBe('workflow2');
  });
  it('sets and removes approvals, limits, memory', () => {
    let c = addTool(base(), { kind: 'mcp', connectionId: 'c', tool: 'send' });
    c = setApproval(c, 'send', 'always');
    expect(c.tools[0].approval).toBe('always');
    c = setLimit(setLimit(c, 'maxUsd', 0.5), 'maxTurns', undefined);
    expect(c.limits).toEqual({ maxUsd: 0.5 });
    expect(removeTool(c, 'send').tools).toHaveLength(0);
    expect(setMemory(c, { conversationWindow: 5, write: 'offer' }).memory).toEqual({ conversationWindow: 5, erza: { read: false, write: 'offer' } });
    expect(ok(c)).toBe(true);
  });
  it('lists the approvals the contract has, with plain labels', () => {
    expect(APPROVAL_CHOICES.map((a) => a.value)).toEqual([...APPROVALS]);
    expect(APPROVAL_CHOICES.map((a) => a.label)).toEqual(['Inherit', 'Ask when risky', 'Always ask', 'Never ask']);
  });
  it('reads a config saved before v2 as the current shape', () => {
    const c = readAgent({ profileId: 'p', prompt: 'x', output: 'r', maxTurns: 4, tools: [{ connectionId: 'c', tool: 't' }] });
    expect(c.v).toBe(2);
    expect(c.tools[0]).toMatchObject({ kind: 'mcp', approval: 'inherit', connectionId: 'c' });
    expect(c.limits).toEqual({ maxTurns: 4 });
    expect(ok(c)).toBe(true);
  });
  it('shows a short state on each chip', () => {
    let c = addTool(base(), { kind: 'mcp', connectionId: 'c', tool: 'a' });
    c = addTool(c, { kind: 'mcp', connectionId: 'c', tool: 'b' });
    c = addTool(c, { kind: 'mcp', connectionId: 'c', tool: 'c' });
    c = addKnowledge(addKnowledge(c, { kind: 'project' }), { kind: 'documents', ids: ['a.pdf', 'b.pdf'] });
    c = { ...c, guards: [newGuard([], 'input')], authority: { defaultApproval: 'risky', remember: null } };
    const chips = Object.fromEntries(agentChips(c, (id) => (id === 'p' ? 'Claude Haiku' : null)).map((x) => [x.tab, x.value]));
    expect(chips).toEqual({ model: 'Claude Haiku', tools: '3 tools', knowledge: 'Project + 2 docs', memory: 'Off', guards: 'in: PII', authority: 'Ask on risky' });
    expect(agentChips(newAgentConfig('a'), () => null)[0]).toMatchObject({ value: 'Choose one', warn: true });
  });
});

describe('saved-answer names', () => {
  it('come from the step name, with a word for a step still called by its type', () => {
    expect(keyFor('triage', 'agent.loop')).toBe('triage');
    expect(keyFor('Fetch Orders', 'http.request')).toBe('fetch_orders');
    expect(keyFor('agent', 'agent.loop')).toBe('answer');
    expect(keyFor('agent2', 'agent.loop')).toBe('answer');
  });
  it('are unique', () => {
    const def = { state: { answer: {}, answer2: {} } } as unknown as WorkflowDefinition;
    expect(defaultKey(def, 'agent', 'agent.loop')).toBe('answer3');
  });
  it('are offered a rename only while they still carry the old name, and the rename follows into expressions', () => {
    const def = { state: { triage: {} } } as unknown as WorkflowDefinition;
    expect(followingKey(def, 'triage', 'classify', 'agent.loop', 'triage')).toBe('classify');
    expect(followingKey(def, 'triage', 'classify', 'agent.loop', 'custom')).toBeNull();
    const full: WorkflowDefinition = {
      schemaVersion: 1, inputs: {}, outputs: {}, entry: 'start', state: { triage: { schema: {}, reducer: 'last' } },
      nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'a', type: 'agent.loop', config: { output: 'triage' } }, { id: 'n', type: 'notify', config: { message: { lang: 'cel', src: 'state.triage' }, title: 'See {{ state.triage }}' } }],
      edges: [{ from: 'a', fromPort: 'next', to: 'n', toPort: 'in', when: { lang: 'cel', src: 'state.triage == "x"' } }],
    };
    const next = renameKey(full, 'a', 'triage', 'classify');
    expect(Object.keys(next.state)).toEqual(['classify']);
    expect(next.nodes[1].config).toEqual({ output: 'classify' });
    expect(next.nodes[2].config).toEqual({ message: { lang: 'cel', src: 'state.classify' }, title: 'See {{ state.classify }}' });
    expect(next.edges[0].when?.src).toBe('state.classify == "x"');
  });
});

describe('new steps start usable', () => {
  const doc = (): Doc => ({ def: { schemaVersion: 1, inputs: {}, outputs: {}, entry: 'start', state: {}, nodes: [{ id: 'start', type: 'trigger.manual', config: {} }], edges: [] }, layout: { nodes: {} } });
  const info = (type: string): NodeInfo => nodeInfo().find((n) => n.type === type)!;
  it('gives an agent its slots, a saved-answer name and a model-less config the contract can finish', () => {
    const { doc: d, id } = addNode(doc(), info('agent.loop'), { x: 0, y: 0 });
    const c = d.def.nodes.find((n) => n.id === id)!.config as { v: number; output: string; tools: unknown[] };
    expect(c.v).toBe(2);
    expect(c.output).toBe('answer');
    expect(d.def.state.answer).toBeDefined();
  });
  it('gives every dynamic step a config its own schema accepts apart from what a person must choose', () => {
    for (const type of ['flow.guard', 'flow.ai_router', 'flow.map', 'flow.until', 'flow.wait_event', 'trigger.chat', 'trigger.inbox', 'trigger.file', 'trigger.workflow_finished']) {
      const { doc: d, id } = addNode(doc(), info(type), { x: 0, y: 0 });
      const spec = NODE_SPECS.find((s) => s.type === type)!;
      const r = spec.config.safeParse(d.def.nodes.find((n) => n.id === id)!.config);
      const left = r.success ? [] : r.error.issues.map((i) => String(i.path[0]));
      expect(left.every((p) => ['profileId', 'prompt', 'workflowId', 'secret', 'projectId', 'cases', 'tools', 'description'].includes(p)), `${type}: ${left.join(',')}`).toBe(true);
    }
  });
  it('shows an AI router case as an exit', () => {
    const { doc: d, id } = addNode(doc(), info('flow.ai_router'), { x: 0, y: 0 });
    const n = d.def.nodes.find((x) => x.id === id)!;
    expect(portsOf({ ...n, config: { cases: [{ name: 'refund', description: 'x' }, { name: 'question', description: 'y' }] } }, info('flow.ai_router')).out).toEqual(['refund', 'question', 'default']);
  });
});

describe('ports of the dynamic steps', () => {
  const info = (type: string) => nodeInfo().find((n) => n.type === type)!;
  const out = (type: string, config: unknown, onError?: unknown) => portsOf({ id: 'n', type, config, ...(onError ? { onError } : {}) } as never, info(type)).out;
  it('reads each step the way the engine does', () => {
    expect(out('flow.ai_router', { cases: [{ name: 'refund', description: 'x' }, { name: 'question', description: 'y' }] })).toEqual(['refund', 'question', 'default']);
    expect(out('flow.router', { cases: ['a', 'b'] })).toEqual(['a', 'b', 'default']);
    expect(out('flow.guard', {})).toEqual(['pass', 'fail']);
    expect(out('flow.until', {})).toEqual(['body', 'done']);
    expect(portsOf({ id: 'n', type: 'flow.until', config: {} }, info('flow.until')).in).toEqual(['in', 'again']);
    expect(out('flow.wait_event', {})).toEqual(['next', 'timeout']);
    expect(out('flow.map', {})).toEqual(['next']);
    expect(out('flow.map', {}, { route: 'error' })).toEqual(['next', 'error']);
    expect(out('flow.ai_router', { cases: [{ name: 'a', description: 'x' }] }, { route: 'error' })).toEqual(['a', 'default', 'error']);
  });
  it('matches the ports the server validates', () => {
    for (const type of ['flow.guard', 'flow.until', 'flow.wait_event', 'flow.map']) expect(info(type).ports.out).toEqual(NODE_SPECS.find((s) => s.type === type)!.ports({} as never).out);
  });
});

describe('templates and run events', () => {
  it('knows a template from a bare placeholder', () => {
    expect(isTemplate('Hi {{ state.name }}')).toBe(true);
    expect(isTemplate('Hi {{name}}')).toBe(false);
    expect(isTemplate('plain')).toBe(false);
  });
  it('renders slots from a run and says so when it cannot', () => {
    const run = { input: { who: 'Sam' }, values: { kind: 'bug' } };
    expect(render('A {{ state.kind }} for {{ inputs.who }} {{word}}', run)).toBe('A bug for Sam {{word}}');
    expect(render('A {{ state.kind }}', null)).toBeNull();
  });
  it('keeps the router choice and the guard results on the node', () => {
    const nodes = fold([
      { seq: 1, at: '', kind: 'node-started', nodeId: 'r' },
      { seq: 2, at: '', kind: 'route', nodeId: 'r', case: 'refund', reason: 'asks for money back' },
      { seq: 3, at: '', kind: 'guard', nodeId: 'r', guardId: 'g1', on: 'output', outcome: 'failed', reason: 'email found' },
      { seq: 4, at: '', kind: 'node-finished', nodeId: 'r', ms: 5, costUsd: 0.002 },
    ]);
    expect(nodes.r.route).toEqual({ case: 'refund', reason: 'asks for money back' });
    expect(nodes.r.guards).toHaveLength(1);
    expect(nodes.r.costUsd).toBe(0.002);
    expect(guardLine(nodes.r.guards[0])).toBe('Output guard failed: email found');
  });
});
