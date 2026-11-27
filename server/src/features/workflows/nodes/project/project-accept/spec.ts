import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey, through } from '../../shared.ts';

export const spec = defineSpec({
  type: 'project.accept', category: 'project',
  config: z.strictObject({ card: z.union([z.string(), ExpressionSchema]).optional(), output: stateKey }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: "Checks a merged card's kit task on this computer, outside the agent sandbox: with host checks on for the project it runs the task's committed acceptance commands in a throwaway copy of the run's branch, then sends the card to In review (they pass), back to To do with the failing output (they fail) or to Blocked (the agents changed what is run). With host checks off it only notes on the card that the commands were not run here. Your own checkout is never touched.", example: 'After merging an item, run its task\'s acceptance commands on this computer.' },
});
