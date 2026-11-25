import { z } from 'zod';
import { defineSpec, portName, stateKey, through } from '../../shared.ts';

const projectPath = z.string().min(1).max(500).refine((p) => !/^([a-zA-Z]:)?[\/]/.test(p) && !p.split(/[\/]/).includes('..'), 'a project-relative path or glob');

export const spec = defineSpec({
  type: 'agent.dispatch', category: 'agent',
  config: z.strictObject({
    personaId: z.string().min(1), prompt: z.string().min(1).max(20_000), output: stateKey,
    members: z.array(z.strictObject({ personaId: z.string().min(1), writes: z.array(projectPath).max(50).optional(), ownLimits: z.boolean().optional() })).min(1).max(20)
      .refine((m) => new Set(m.map((x) => x.personaId)).size === m.length, 'each persona once'),
    maxParallel: z.int().min(1).optional(), maxTasks: z.int().min(1).optional(), isolate: z.boolean().optional(),
    receives: z.array(stateKey).max(50).optional(),
    asks: z.array(z.string().min(1)).max(8).refine((a) => new Set(a).size === a.length, 'each persona once').optional(),
    cases: z.array(z.strictObject({ name: portName, description: z.string().min(1).max(300) })).min(2).max(20).refine((c) => new Set(c.map((x) => x.name)).size === c.length, 'each exit once').optional(),
  }),
  ports: (c) => (c.cases ? { in: ['in'], out: [...c.cases.map((x) => x.name), 'default'] } : through), writes: (c) => [c.output],
  help: { summary: 'A lead persona hands parts of the task to the member personas you list, several at once, and reports. Each member works under its own limits and also the lead\'s refusals, unless you mark it "uses its own limits", which you approve when you publish. Writing, running commands and sending data out always ask you. Only in a run you start by hand.', example: 'The Planner splits the change between the Builder (src/**) and the Tester (tests/**).' },
});
