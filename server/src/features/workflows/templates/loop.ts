import type { WorkflowDefinition, WorkflowEdge, WorkflowNode } from '../../../../../contracts/workflows.ts';

export interface LoopPersonas { reviewer: string; planner: string; qa: string }
export interface LoopSpec { personas: LoopPersonas; projectId: string; specsFolder: string; specsExclude?: string[]; reviewWorkflowId: string }

export const LOOP_TEMPLATE = {
  id: 'project-loop', title: 'Project review loop',
  summary: 'Reads every spec of a project, reviews each one as its own item, turns the findings into tasks on the board and tells you where the project stands. One run at a time per project, and it can also start from the project chat.',
};

const text = { type: 'string' };
const edge = (from: string, to: string, fromPort = 'next'): WorkflowEdge => ({ from, fromPort, to, toPort: 'in' });
const definition = (nodes: WorkflowNode[], edges: WorkflowEdge[], keys: Record<string, Record<string, unknown>>, inputs: Record<string, unknown>, settings: WorkflowDefinition['settings']): WorkflowDefinition => ({
  schemaVersion: 1,
  inputs: { type: 'object', properties: inputs },
  outputs: { type: 'object', properties: {} },
  state: Object.fromEntries(Object.entries(keys).map(([k, schema]) => [k, { schema, reducer: 'last' as const }])),
  entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, ...nodes, { id: 'end', type: 'flow.end', config: {} }],
  edges,
  ...(settings ? { settings } : {}),
});

// The item workflow: one run per spec, started by the loop's map step.
export function reviewDefinition({ personas, specsFolder }: Pick<LoopSpec, 'personas' | 'specsFolder'>): WorkflowDefinition {
  return definition(
    [{
      id: 'review', type: 'agent.persona',
      config: {
        personaId: personas.reviewer, output: 'review',
        prompt: `Review the spec file {{ inputs.spec }} of this project, one of the specs in ${specsFolder}. Check that it is clear, complete, testable and consistent with the rest of the project. Write the findings as short points, the most serious first. Leave by "clear" when there is nothing to fix, by "findings" when something must change.`,
        cases: [{ name: 'clear', description: 'nothing needs to change in the spec' }, { name: 'findings', description: 'something must change; your notes say what' }],
      },
    }],
    [edge('start', 'review'), edge('review', 'end', 'clear'), edge('review', 'end', 'findings'), edge('review', 'end', 'default')],
    { review: text },
    { spec: { ...text, description: 'The path of the spec file to review.' } },
    undefined,
  );
}

// The project loop: read the specs, review each as its own item, plan tasks from the reviews, make cards, check, report.
export function loopDefinition({ personas, projectId, specsFolder, specsExclude, reviewWorkflowId }: LoopSpec): WorkflowDefinition {
  const handed = (...keys: string[]) => ({ receives: keys });
  const nodes: WorkflowNode[] = [
    { id: 'files', type: 'project.files', config: { folder: specsFolder, pattern: '*.md', ...(specsExclude?.length ? { exclude: specsExclude } : {}), output: 'specs' } },
    {
      id: 'each', type: 'flow.map',
      config: {
        items: { lang: 'cel', src: 'state.specs' }, workflowId: reviewWorkflowId, input: { spec: { lang: 'cel', src: 'item.path' } },
        output: 'reviews', errors: 'failed', itemsKey: 'items', concurrency: 1, onItemError: 'collect-errors', label: { lang: 'cel', src: 'item.path' },
      },
    },
    {
      id: 'plan', type: 'agent.persona',
      config: {
        personaId: personas.planner, output: 'tasks', ...handed('reviews'),
        prompt: 'From the spec reviews you are handed, extract the tasks that must be done. Answer only with a JSON list of objects, each with "key" (a short id that stays the same for the same task, such as the spec file name and a slug of the title), "title" (short), "description", "criteria" (a list of checks that show it is done) and "spec" (the spec file it comes from). Answer [] when there is nothing to do. Do not add any other text, and no code fence.',
      },
    },
    { id: 'cards', type: 'board.card.create', config: { cards: { lang: 'cel', src: 'json.parse(state.tasks)' }, status: 'backlog', output: 'made' }, onError: { route: 'unreadable' } },
    { id: 'badplan', type: 'notify', config: { title: 'Project review: the plan could not be read', message: "The planner's answer was not a plain JSON list, so no cards were made. Its answer: {{ state.tasks }}" } },
    {
      id: 'qa', type: 'agent.persona',
      config: {
        personaId: personas.qa, output: 'qa', ...handed('reviews', 'made'),
        prompt: 'Read the spec reviews and the cards that were made from them. Check that every serious finding became a task and that no card is unclear or duplicated. Write a short summary of the state of the project for the person.',
      },
    },
    { id: 'note', type: 'notify', config: { title: 'Project review finished', message: '{{ state.qa }}' } },
  ];
  const chain = ['start', ...nodes.filter((n) => n.id !== 'badplan').map((n) => n.id), 'end'];
  return definition(
    nodes, [...chain.slice(1).map((to, i) => edge(chain[i], to)), edge('cards', 'badplan', 'unreadable'), edge('badplan', 'end')],
    { specs: { type: 'array' }, reviews: { type: 'array' }, failed: { type: 'array' }, items: { type: 'array' }, tasks: text, made: { type: 'array' }, qa: text },
    { message: { ...text, description: 'What to focus on, from the project chat.' } },
    { projectId, singleRun: true, chatStart: true },
  );
}
