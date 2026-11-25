import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { SAMPLE } from '../support/workflow-sample.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { nodeInfo } from '../../server/src/features/workflows/registry.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';

const cel = celLanguage(2_000);
const str = { type: 'string' };

const clone = (): WorkflowDefinition => ({ ...structuredClone(SAMPLE), settings: { projectId: 'p1' } });
const errors = (def: unknown) => validateWorkflow(def, cel).issues.filter((i) => i.level === 'error');

describe('workflow validation', () => {
  it('AC-1: the sample four-step workflow, set to a project, has no issue', () => {
    expect(validateWorkflow(clone(), cel).issues).toEqual([]);
  });

  it('AC-2: an unknown field is refused with a pointer to it, at every level', () => {
    expect(errors({ ...clone(), extra: 1 })).toEqual([expect.objectContaining({ pointer: '/extra' })]);
    const node = clone(); (node.nodes[1] as Record<string, unknown>).colour = 'red';
    expect(errors(node)[0].pointer).toBe('/nodes/1/colour');
    const config = clone(); (config.nodes[1].config as Record<string, unknown>).temperature = 2;
    expect(errors(config)).toEqual([expect.objectContaining({ nodeId: 'write', pointer: '/nodes/1/config/temperature' })]);
  });

  it('a missing setting is said in plain words with its name', () => {
    const def = clone(); delete (def.nodes[1].config as Record<string, unknown>).prompt;
    expect(errors(def)).toEqual([expect.objectContaining({ nodeId: 'write', pointer: '/nodes/1/config/prompt', message: '"prompt" is required.' })]);
  });

  it('AC-5: finds an unreachable node, a node with no way to an end, a cycle not through a loop, a router with no default, and a read of a state key nothing writes', () => {
    const unreachable = clone(); unreachable.nodes.push({ id: 'orphan', type: 'flow.end', config: {} });
    expect(errors(unreachable)).toEqual([expect.objectContaining({ nodeId: 'orphan', message: 'No path from the entry reaches this node.' })]);

    const deadEnd = clone(); deadEnd.edges = deadEnd.edges.filter((e) => !(e.from === 'done'));
    expect(errors(deadEnd).map((i) => i.nodeId).sort()).toEqual(['done', 'review']);

    const cycle = clone(); cycle.edges.push({ from: 'review', fromPort: 'next', to: 'write', toPort: 'in' });
    expect(errors(cycle).filter((i) => i.message.includes('cycle')).map((i) => i.nodeId).sort()).toEqual(['approve', 'review', 'write']);

    const looped = clone();
    looped.nodes.push({ id: 'again', type: 'flow.loop', config: { max: 3 } });
    looped.edges = looped.edges.filter((e) => !(e.from === 'review'));
    looped.edges.push({ from: 'review', fromPort: 'next', to: 'again', toPort: 'in' }, { from: 'again', fromPort: 'body', to: 'write', toPort: 'in' }, { from: 'again', fromPort: 'done', to: 'done', toPort: 'in' });
    expect(errors(looped)).toEqual([]);

    const routed = clone();
    routed.nodes.push({ id: 'gate', type: 'flow.router', config: { cases: ['good'] } });
    routed.edges = routed.edges.filter((e) => e.from !== 'review');
    routed.edges.push({ from: 'review', fromPort: 'next', to: 'gate', toPort: 'in' }, { from: 'gate', fromPort: 'good', to: 'done', toPort: 'in', when: { lang: 'cel', src: 'state.verdict == "good" && size(state.review) > 0' } });
    const found = errors(routed);
    expect(found).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeId: 'gate', message: 'A router needs a default edge, taken when no case holds.' }),
      expect.objectContaining({ nodeId: 'gate', edgeIndex: 6, message: 'The condition reads state "verdict", which no node writes.' }),
    ]));
    expect(found.some((i) => i.message.includes('"review"'))).toBe(false);
  });

  it('a router case with no edge leaving it is refused, since a run taking it would dead-end', () => {
    const routed = clone();
    routed.nodes.push({ id: 'gate', type: 'flow.router', config: { cases: ['good', 'bad'] } });
    routed.edges = routed.edges.filter((e) => e.from !== 'review');
    routed.edges.push({ from: 'review', fromPort: 'next', to: 'gate', toPort: 'in' }, { from: 'gate', fromPort: 'good', to: 'done', toPort: 'in', when: { lang: 'cel', src: 'inputs.n > 1' } }, { from: 'gate', fromPort: 'default', to: 'done', toPort: 'in' });
    expect(errors(routed)).toEqual([expect.objectContaining({ nodeId: 'gate', pointer: `/nodes/${routed.nodes.length - 1}`, message: 'The case "bad" has no edge leaving it.' })]);
  });

  it('checks the expressions inside a node as it does a condition', () => {
    const def = clone();
    def.nodes.push({ id: 'calc', type: 'data.set', config: { key: 'verdict', value: { lang: 'cel', src: 'size(' } } });
    expect(errors(def)).toEqual(expect.arrayContaining([expect.objectContaining({ nodeId: 'calc', message: expect.stringMatching(/does not read/) })]));
    (def.nodes[def.nodes.length - 1].config as { value: { src: string } }).value.src = 'state.nothing + 1';
    expect(errors(def)).toEqual(expect.arrayContaining([expect.objectContaining({ nodeId: 'calc', message: 'The expression reads state "nothing", which no node writes.' })]));
  });

  it('keeps routing on the router edges, checks ports, and turns an unreadable condition into an issue', () => {
    const def = clone();
    def.edges[0] = { ...def.edges[0], when: { lang: 'cel', src: 'true' } };
    def.edges[1] = { ...def.edges[1], fromPort: 'nope' };
    const found = errors(def);
    expect(found.map((i) => i.message)).toEqual(expect.arrayContaining(["Only a router case carries a condition; routing lives on the router's edges.", '"write" has no out port "nope"; it has next.']));
    const bad = clone();
    bad.nodes.push({ id: 'gate', type: 'flow.router', config: { cases: ['good'] } });
    bad.edges = bad.edges.filter((e) => e.from !== 'review');
    bad.edges.push({ from: 'review', fromPort: 'next', to: 'gate', toPort: 'in' }, { from: 'gate', fromPort: 'good', to: 'done', toPort: 'in', when: { lang: 'cel', src: 'state.review >= ' } }, { from: 'gate', fromPort: 'default', to: 'end', toPort: 'in' });
    expect(errors(bad)).toEqual([expect.objectContaining({ edgeIndex: 6, pointer: '/edges/6/when/src', message: expect.stringMatching(/does not read: The condition ends too early/) })]);
  });

  it('warns, without blocking, about a one-branch join and a state key nothing writes', () => {
    const def = clone();
    def.state.unused = { schema: str, reducer: 'last' };
    expect(validateWorkflow(def, cel).issues).toEqual([expect.objectContaining({ level: 'warning', pointer: '/state/unused' })]);
  });

  it('gives every node type a JSON Schema for its form, from the same zod schema', () => {
    const info = nodeInfo();
    expect(info.map((n) => n.type)).toEqual(expect.arrayContaining(['trigger.manual', 'agent.persona', 'human.approval', 'flow.router', 'flow.join', 'flow.loop', 'data.set', 'board.card', 'flow.end']));
    expect(info.find((n) => n.type === 'agent.persona')!.config).toMatchObject({ type: 'object', additionalProperties: false, required: ['personaId', 'prompt', 'output'] });
  });
});

describe('template placeholder model', () => {
  it('blocks publishing, with a needs message, while a step still holds {{profile}}', () => {
    const def = clone(); def.nodes[1] = { id: 'write', type: 'model.call', config: { profileId: '{{profile}}', prompt: 'x', output: 'draft' } };
    const issues = validateWorkflow(def, cel).issues;
    expect(issues).toEqual([expect.objectContaining({ level: 'error', nodeId: 'write', message: expect.stringMatching(/^needs: /), pointer: '/nodes/1/config/profileId' })]);
  });
});

describe('a step that needs a project', () => {
  const event = (type: string, config: unknown, trigger: { type: string; config: unknown } = { type: 'trigger.webhook', config: { secret: 'HOOK' } }) => {
    const { settings: _none, ...rest } = clone();
    const def: WorkflowDefinition = rest;
    def.nodes = [{ id: def.entry, ...trigger }, { id: 'needs', type, config }, { id: 'end', type: 'flow.end', config: {} }];
    def.edges = [{ from: def.entry, fromPort: 'next', to: 'needs', toPort: 'in' }, { from: 'needs', fromPort: 'next', to: 'end', toPort: 'in' }];
    def.state = { draft: { schema: str, reducer: 'last' } };
    return def;
  };
  const project = (def: WorkflowDefinition) => validateWorkflow(def, cel).issues.filter((i) => /Runs in project/.test(i.message));
  const persona = { personaId: 'writer', prompt: 'x', output: 'draft' };

  it('warns before publish when the workflow has no project setting and its start brings none', () => {
    expect(project(event('agent.persona', persona))).toEqual([expect.objectContaining({ level: 'warning', nodeId: 'needs' })]);
    expect(project(event('agent.persona', persona, { type: 'trigger.manual', config: {} }))).toEqual([expect.objectContaining({ level: 'warning', nodeId: 'needs' })]);
    expect(project(event('knowledge.search', { query: 'x', output: 'draft', sources: [{ kind: 'project' }] }, { type: 'trigger.chat', config: { reply: 'draft' } }))).toHaveLength(1);
    expect(project(event('tool.mcp', { connection: 'erza-tools', tool: 'knowledge_search', output: 'draft' }))).toHaveLength(1);
  });

  it('is quiet with the setting, with a file or schedule trigger, or a named project source', () => {
    const set = event('agent.persona', persona); set.settings = { projectId: 'p1' };
    expect(project(set)).toEqual([]);
    expect(project(event('agent.persona', persona, { type: 'trigger.file', config: { projectId: 'p1' } }))).toEqual([]);
    expect(project(event('knowledge.search', { query: 'x', output: 'draft', sources: [{ kind: 'project', projectId: 'p1' }] }))).toEqual([]);
    expect(project(event('agent.persona', persona, { type: 'trigger.schedule', config: {} }))).toEqual([]);
  });
});

describe('step expects', () => {
  const withExpects = (expects: unknown) => { const def = clone(); (def.nodes[1] as Record<string, unknown>).expects = expects; return def; };

  it('accepts project-relative files and declared state keys', () => {
    expect(errors(withExpects({ files: ['docs/ai/PRD.md', 'out/**/*.md'], fresh: true, state: ['draft'] }))).toEqual([]);
  });

  it('refuses absolute paths, parent folders and unknown state keys', () => {
    for (const bad of ['/etc/passwd', String.raw`C:\x.md`, '../x.md', 'a/../../x.md', String.raw`a\..\x.md`, '']) expect(errors(withExpects({ files: [bad] }))).not.toEqual([]);
    expect(errors(withExpects({ state: ['nothing'] }))).toEqual([expect.objectContaining({ nodeId: 'write', pointer: '/nodes/1/expects/state' })]);
    expect(errors(withExpects({ files: ['a'], extra: 1 }))).not.toEqual([]);
  });
});

describe('persona steps in a team', () => {
  const withExits = (wireDefault: boolean) => {
    const def = clone();
    (def.nodes[3].config as Record<string, unknown>).cases = [{ name: 'approved', description: 'good' }, { name: 'changes', description: 'needs work' }];
    def.edges = def.edges.filter((e) => e.from !== 'review');
    def.edges.push({ from: 'review', fromPort: 'approved', to: 'done', toPort: 'in' }, { from: 'review', fromPort: 'changes', to: 'end', toPort: 'in' });
    if (wireDefault) def.edges.push({ from: 'review', fromPort: 'default', to: 'end', toPort: 'in' });
    return def;
  };

  it('a persona step with exits leaves by each exit and needs its default wired', () => {
    expect(errors(withExits(true))).toEqual([]);
    expect(errors(withExits(false))).toEqual([expect.objectContaining({ nodeId: 'review', message: 'A persona step with exits needs a default edge, taken when the persona names none of them.' })]);
    const one = withExits(true); (one.nodes[3].config as Record<string, unknown>).cases = [{ name: 'approved', description: 'good' }];
    expect(errors(one)).not.toEqual([]);
  });

  it('receives names declared state only', () => {
    const def = clone(); (def.nodes[3].config as Record<string, unknown>).receives = ['draft', 'nothing'];
    expect(errors(def)).toEqual([expect.objectContaining({ nodeId: 'review', pointer: '/nodes/3/config/receives' })]);
  });

  it('holds a loop to the round ceiling only where a persona step runs', () => {
    const looped = (persona: boolean): WorkflowDefinition => ({
      ...clone(), state: { out: { schema: str, reducer: 'last' } },
      nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'loop', type: 'flow.loop', config: { max: 12 } }, persona ? { id: 'p', type: 'agent.persona', config: { personaId: 'w', prompt: 'go', output: 'out' } } : { id: 'p', type: 'data.set', config: { key: 'out', value: { lang: 'cel', src: '"x"' } } }, { id: 'end', type: 'flow.end', config: {} }],
      edges: [{ from: 'start', fromPort: 'next', to: 'loop', toPort: 'in' }, { from: 'loop', fromPort: 'body', to: 'p', toPort: 'in' }, { from: 'p', fromPort: 'next', to: 'loop', toPort: 'again' }, { from: 'loop', fromPort: 'done', to: 'end', toPort: 'in' }],
    });
    const capped = (def: WorkflowDefinition) => validateWorkflow(def, cel, { roundsMax: 10 }).issues.filter((i) => i.level === 'error');
    expect(capped(looped(true))).toEqual([expect.objectContaining({ nodeId: 'loop', pointer: '/nodes/1/config/max' })]);
    expect(capped(looped(false))).toEqual([]);
    expect(errors(looped(true))).toEqual([]);
  });
});
