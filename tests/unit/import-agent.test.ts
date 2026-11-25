import { describe, expect, it } from 'vitest';
import { AgentLoopConfigV2Schema } from '../../contracts/workflow-agent.ts';
import { convert, fixture, nodeOf } from './import-support.ts';

describe('AI steps in an imported workflow file', () => {
  const { definition, report } = convert(fixture('agent'));

  it('turns an agent with its model, tool, memory and answer shape into one agent step that asks before every tool call', () => {
    const helper = nodeOf(definition, 'Helper');
    expect(helper.type).toBe('agent.loop');
    const config = AgentLoopConfigV2Schema.parse(helper.config);
    expect(config.profileId).toBe('{{profile}}');
    expect(config.tools).toEqual([{ id: 'tool1', approval: 'always', kind: 'workflow', workflowId: '{{workflow}}' }]);
    expect(config.authority.defaultApproval).toBe('always');
    expect(config.memory.conversationWindow).toBe(8);
    expect(config.format).toEqual({ kind: 'structured', schema: { type: 'object', properties: { answer: { type: 'string' }, urgent: { type: 'boolean' } } } });
    expect(config.prompt).toBe('You answer support questions politely.\n\n{{ inputs.message }}');
  });

  it('leaves out a tool it cannot give a counterpart, so the import never grants more than it can show', () => {
    const helper = report.nodes.find((n) => n.sourceName === 'Helper')!;
    expect(helper.notes.some((x) => x.includes('"Send mail"') && x.includes('left out'))).toBe(true);
    expect(JSON.stringify(nodeOf(definition, 'Helper').config)).not.toMatch(/gmail|send-email/i);
    expect(report.nodes.find((n) => n.sourceName === 'Send mail')).toMatchObject({ nodeId: null, notes: [expect.stringContaining('dropped')] });
  });

  it('makes an agent with no tools a model step, answering the chat', () => {
    expect(nodeOf(definition, 'Summarise')).toMatchObject({ type: 'model.call', config: { profileId: '{{profile}}', prompt: 'Summarise: {{ state.helper }}', output: 'summarise' } });
    expect(nodeOf(definition, 'Chat')).toMatchObject({ type: 'trigger.chat', config: { reply: 'summarise' } });
  });

  it('reports each slot as taken in, and drops a memory wired to nothing', () => {
    expect(report.nodes.find((n) => n.sourceName === 'Model')).toMatchObject({ outcome: 'converted', nodeId: 'Helper', notes: ['taken into "Helper"'] });
    expect(report.nodes.find((n) => n.sourceName === 'Loose memory')).toMatchObject({ nodeId: null, notes: [expect.stringContaining('dropped')] });
    expect(report.counts.dropped).toBe(2);
    expect(report.nodes.find((n) => n.sourceName === 'Helper')!.notes).toEqual(expect.arrayContaining([expect.stringContaining('some-model-mini')]));
    expect(report.checklist.some((l) => l.includes('gmail'))).toBe(false);
    expect(report.checklist).toEqual(expect.arrayContaining(['Choose a model profile for "Helper".', 'Pick the ERZA workflow the tool "Look up order" of "Helper" runs.']));
  });
});
