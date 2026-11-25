import { describe, expect, it } from 'vitest';
import { NODE_SPECS, nodeInfo } from '../../server/src/features/workflows/registry.ts';

const BEFORE_MODULES = ['trigger.manual', 'agent.persona', 'model.call', 'agent.loop', 'code.run', 'human.approval', 'flow.router', 'flow.join', 'flow.loop', 'data.set', 'board.card',
  'trigger.webhook', 'tool.mcp', 'service.action', 'trigger.service', 'http.request', 'flow.end', 'trigger.schedule', 'knowledge.search', 'memory.search',
  'memory.write', 'notify', 'flow.wait', 'flow.foreach', 'flow.subworkflow', 'flow.guard', 'flow.ai_router', 'flow.map', 'flow.until', 'flow.wait_event',
  'trigger.workflow_finished', 'trigger.inbox', 'trigger.file', 'trigger.chat', 'chat.reply', 'chat.reply_wait', 'knowledge.answer'];

describe('the steps menu keeps the order it had before nodes became modules', () => {
  it('lists node specs and node info in the same order as before', () => {
    expect(NODE_SPECS.map((s) => s.type).slice(0, BEFORE_MODULES.length)).toEqual(BEFORE_MODULES);
    expect(nodeInfo().map((n) => n.type).slice(0, BEFORE_MODULES.length)).toEqual(BEFORE_MODULES);
  });
});
