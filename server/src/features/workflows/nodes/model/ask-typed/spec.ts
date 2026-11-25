import { z } from 'zod';
import { TYPED_KINDS, UNSURE, typedPorts } from '../../../../../../../contracts/workflow-typed-question.ts';
import { defineSpec, longWords, portName, stateKey } from '../../shared.ts';

const choice = portName.refine((p) => p !== UNSURE, 'unsure is the step\'s own port');

export const spec = defineSpec({
  type: 'model.ask_typed', category: 'model',
  config: z.strictObject({
    state: longWords,
    question: z.string().min(1).max(500),
    kind: z.enum(TYPED_KINDS),
    choices: z.array(choice).min(2).max(12).optional(),
    levels: z.array(z.string().min(1).max(200)).min(2).max(10).optional(),
    threshold: z.number().min(0.5).max(1).optional(),
    output: stateKey,
  }).superRefine((c, ctx) => {
    if (c.kind === 'choice' && (!c.choices || new Set(c.choices).size !== c.choices.length)) ctx.addIssue({ code: 'custom', path: ['choices'], message: 'a choice question needs at least two different choices' });
    if (c.kind === 'score' && !c.levels) ctx.addIssue({ code: 'custom', path: ['levels'], message: 'a score question needs its levels, lowest first' });
  }),
  ports: typedPorts, writes: (c) => [c.output],
  help: {
    summary: 'Asks the decisions model one typed question about a state you give it, and goes down the exit that fits the answer. It keeps the answer and how sure the model was; when it is not sure enough, the unsure exit is taken. It needs a decisions model under Models.',
    example: 'State: the customer message. Question: Is the customer asking for a refund? Yes goes to the refund path, no to support, unsure to a person.',
  },
});
