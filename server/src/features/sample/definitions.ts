import type { NewCard } from '../../../../contracts/board.ts';
import type { WorkflowDefinition } from '../../../../contracts/workflows.ts';

export const DONE_CARD = 'Add order totals with tax';

export const SAMPLE_CARDS: NewCard[] = [
  { title: 'Add order totals with tax', status: 'todo', priority: 'high', description: 'Sum the items, add tax, round once.' },
  { title: 'Fix the rounding on split bills', status: 'in_review', priority: 'high', description: 'Shares must add up to the order total.' },
  { title: 'Draft the weekly menu notes', status: 'todo', priority: 'medium' },
  { title: 'Loyalty stamps', status: 'backlog', priority: 'low', description: 'Every tenth coffee is free.' },
];

export const SAMPLE_NOTE = { title: 'Sample: welcome', message: 'This note and everything else marked Sample came with the sample project. Remove the sample project from Projects when you are done.' };

export const SAMPLE_WORKFLOW: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: {}, entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    { id: 'tell', type: 'notify', config: { title: 'Sample: order digest', message: 'Three orders today.' } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [
    { from: 'start', fromPort: 'next', to: 'tell', toPort: 'in' },
    { from: 'tell', fromPort: 'next', to: 'end', toPort: 'in' },
  ],
};

export const SAMPLE_STEPS = ['start', 'tell', 'end'];
