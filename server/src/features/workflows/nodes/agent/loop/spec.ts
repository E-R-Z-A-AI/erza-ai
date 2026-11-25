import { AgentLoopConfigV2Schema, migrateAgentConfig } from '../../../../../../../contracts/workflow-agent.ts';
import { defineSpec, through } from '../../shared.ts';

export const spec = defineSpec({
  type: 'agent.loop', category: 'agent',
  config: AgentLoopConfigV2Schema, migrate: migrateAgentConfig,
  ports: (c) => (c.unsure ? { in: ['in'], out: ['next', 'unsure'] } : through), writes: (c) => [c.output, ...(c.reason ? [c.reason] : [])],
  help: { summary: 'A model works on its own with the tools you give it (MCP, HTTP services, other workflows, saved code, tool kits), your knowledge and ERZA memory, until it answers; the answer is kept in a state key. Guards check what goes in and what comes out, and a tool that needs approval waits in the Inbox. The answer is text, or typed fields you define; the agent can say it is unsure and leave through an unsure exit.', example: 'Look up an order with the shop tools and write the reply into state.reply.' },
});
