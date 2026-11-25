import { z } from 'zod';
import { defineSpec, trigger } from '../../shared.ts';

export const spec = defineSpec({
  type: 'trigger.workflow_finished', category: 'trigger',
  config: z.strictObject({ workflowId: z.string().min(1).max(100), status: z.enum(['finished', 'failed', 'cancelled']).optional() }),
  ports: () => trigger, writes: () => [],
  help: { summary: 'Starts this workflow when another one ends. The input is runId, workflowId, status, output and failure. Leave status empty to start on any ending.', example: 'Start the report when "Nightly review" finishes.' },
});
