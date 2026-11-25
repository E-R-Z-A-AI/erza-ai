import { roleLine } from '../../../../../contracts/personas.ts';
import type { TeamPattern, WorkflowDefinition, WorkflowEdge, WorkflowNode } from '../../../../../contracts/workflows.ts';

export interface TeamMember { id: string; name: string; instructions: string }
export interface TeamSpec { pattern: TeamPattern; members: TeamMember[]; rounds: number; projectId?: string }

// The gallery entries; maxPersonas null is the members limit.
export const TEAM_TEMPLATES: { pattern: TeamPattern; title: string; summary: string; minPersonas: number; maxPersonas: number | null }[] = [
  { pattern: 'review-loop', title: 'Doer and reviewer', summary: 'One persona does the work and another reviews it, sending it back until it is approved. If the rounds run out first, you decide whether the last version is accepted.', minPersonas: 2, maxPersonas: 2 },
  { pattern: 'pipeline', title: 'Hand-over line', summary: 'Each persona does its part, then hands its work to the next.', minPersonas: 2, maxPersonas: null },
  { pattern: 'manager', title: 'Manager and workers (one at a time)', summary: 'The first persona decides, each turn, which of the others works next, until the task is done.', minPersonas: 2, maxPersonas: null },
  { pattern: 'dispatch', title: 'Manager and workers (in parallel)', summary: 'A lead persona hands parts of the task to the others, each on its own branch. Each member may change any file in the project unless you narrow its files in the members list. In a git project each works in its own copy, so they run at the same time; elsewhere members whose files overlap take turns. You review and merge what you accept.', minPersonas: 2, maxPersonas: null },
  { pattern: 'escalation', title: 'Decision escalation', summary: 'A worker carries on until it needs a decision; a decider persona makes it, or hands it to you when it should be yours.', minPersonas: 2, maxPersonas: 2 },
];

const TASK = '{{ inputs.task }}';
const text = { type: 'string' };
const edge = (from: string, to: string, fromPort = 'next', toPort = 'in'): WorkflowEdge => ({ from, fromPort, to, toPort });
const persona = (id: string, m: TeamMember, prompt: string, output: string, more: Record<string, unknown> = {}): WorkflowNode => ({ id, type: 'agent.persona', config: { personaId: m.id, prompt, output, ...more } });
const role = (m: TeamMember) => `${m.name}${roleLine(m.instructions) ? `: ${roleLine(m.instructions)}` : ''}`.slice(0, 300);

const pipeline = (members: TeamMember[]) => {
  const nodes = members.map((m, i) => persona(`step${i + 1}`, m, [
    `You are step ${i + 1} of ${members.length} in a team working on this task: ${TASK}`,
    i === 0 ? 'Do your part of the work.' : 'You are handed the work of the persona before you. Build on it.',
    i === members.length - 1 ? 'You are the last: finish the work and report the result.' : 'Write down what the next persona needs.',
  ].join('\n'), `step${i + 1}`, { receives: i === 0 ? [] : [`step${i}`] }));
  const ids = ['start', ...nodes.map((n) => n.id), 'end'];
  return { nodes, edges: ids.slice(1).map((to, i) => edge(ids[i], to)), keys: nodes.map((n) => n.id) };
};

// The reviewer's exit only routes; rounds used up go to a person, never to the end as if approved.
const reviewLoop = ([doer, reviewer]: TeamMember[], rounds: number) => ({
  nodes: [
    { id: 'rounds', type: 'flow.loop', config: { max: rounds } },
    persona('doer', doer, `Do this task: ${TASK}\nIf you are handed the reviewer's notes, fix every point in your last version first. Write the full result.`, 'work', { receives: ['work', 'notes'] }),
    persona('reviewer', reviewer, `Review the work you are handed against this task: ${TASK}\nList what must change, if anything.`, 'notes', {
      receives: ['work'], cases: [{ name: 'approved', description: 'the work is good enough as it is' }, { name: 'changes', description: 'something must change; your notes say what' }],
    }),
    { id: 'accept', type: 'human.approval', config: { message: 'The rounds ran out before the reviewer approved. Accept the last version of the work?' } },
  ] satisfies WorkflowNode[],
  edges: [
    edge('start', 'rounds'), edge('rounds', 'doer', 'body'), edge('doer', 'reviewer'), edge('reviewer', 'end', 'approved'),
    edge('reviewer', 'rounds', 'changes', 'again'), edge('reviewer', 'rounds', 'default', 'again'),
    edge('rounds', 'accept', 'done'), edge('accept', 'end', 'approved'), edge('accept', 'end', 'rejected'),
  ],
  keys: ['work', 'notes'],
});

// The manager names the next worker by its exit; an answer that names none ends the run.
const manager = ([lead, ...workers]: TeamMember[], turns: number) => {
  const work = workers.map((_, i) => `work${i + 1}`);
  const nodes: WorkflowNode[] = [
    { id: 'turns', type: 'flow.loop', config: { max: turns } },
    persona('manager', lead, `You manage a team working on this task: ${TASK}\nLook at the work you are handed, then decide who acts next and say in a line or two what they should do.`, 'decision', {
      cases: [...workers.map((w, i) => ({ name: `worker${i + 1}`, description: role(w) })), { name: 'done', description: 'the task is complete' }],
    }),
    ...workers.map((w, i) => persona(`worker${i + 1}`, w, `The manager chose you for this turn of the team task: ${TASK}\nYou are handed the manager's instruction and the work so far. Do your part and report what you did.`, work[i], { receives: ['decision', ...work] })),
  ];
  return {
    nodes,
    edges: [
      edge('start', 'turns'), edge('turns', 'manager', 'body'), edge('manager', 'end', 'done'), edge('manager', 'end', 'default'), edge('turns', 'end', 'done'),
      ...workers.flatMap((_, i) => [edge('manager', `worker${i + 1}`, `worker${i + 1}`), edge(`worker${i + 1}`, 'turns', 'next', 'again')]),
    ],
    keys: ['decision', ...work],
  };
};

// A decision the decider will not take, or an unclear answer from it, goes to the person.
const escalation = ([worker, decider]: TeamMember[], rounds: number) => ({
  nodes: [
    { id: 'rounds', type: 'flow.loop', config: { max: rounds } },
    persona('worker', worker, `Work on this task: ${TASK}\nYou may be handed your last work, a decision and the person's answer; follow them. When you need a decision to go on, say exactly what must be decided.`, 'work', {
      receives: ['work', 'decision', 'answer'], cases: [{ name: 'done', description: 'the task is finished' }, { name: 'needs-decision', description: 'you cannot go on without a decision' }],
    }),
    persona('decider', decider, `The worker on this task needs a decision: ${TASK}\nDecide it and say why, or hand it to the person when it is theirs to make.`, 'decision', {
      receives: ['work'], cases: [{ name: 'decided', description: 'you made the decision' }, { name: 'ask-the-person', description: 'the person should decide this' }],
    }),
    { id: 'ask', type: 'human.approval', config: { message: 'The decider hands this decision to you. Approve to let the worker go on with your answer, or reject to stop.', output: 'answer' } },
  ] satisfies WorkflowNode[],
  edges: [
    edge('start', 'rounds'), edge('rounds', 'worker', 'body'), edge('worker', 'end', 'done'), edge('worker', 'decider', 'needs-decision'), edge('worker', 'rounds', 'default', 'again'),
    edge('decider', 'rounds', 'decided', 'again'), edge('decider', 'ask', 'ask-the-person'), edge('decider', 'ask', 'default'),
    edge('ask', 'rounds', 'approved', 'again'), edge('ask', 'end', 'rejected'), edge('rounds', 'end', 'done'),
  ],
  keys: ['work', 'decision', 'answer'],
});

// Members may change the whole project, shown in the manifest at publish; narrowing it, or an empty list, is the person's choice.
const dispatch = ([lead, ...members]: TeamMember[]) => ({
  nodes: [
    { id: 'lead', type: 'agent.dispatch', config: { personaId: lead.id, prompt: `Lead the team on this task: ${TASK}\nPlan it, hand independent parts to the members, check their results and report what was done.`, output: 'report', members: members.map((m) => ({ personaId: m.id, writes: ['**'] })) } },
    { id: 'merge', type: 'human.approval', config: { message: 'The members worked on their own branches. Review their changes and merge what you accept, then approve to finish.' } },
  ] satisfies WorkflowNode[],
  edges: [edge('start', 'lead'), edge('lead', 'merge'), edge('merge', 'end', 'approved'), edge('merge', 'end', 'rejected')],
  keys: ['report'],
});

const BODIES: Record<TeamPattern, (members: TeamMember[], rounds: number) => { nodes: WorkflowNode[]; edges: WorkflowEdge[]; keys: string[] }> = {
  pipeline, 'review-loop': reviewLoop, manager, escalation, dispatch,
};

export function teamDefinition({ pattern, members, rounds, projectId }: TeamSpec): WorkflowDefinition {
  const body = BODIES[pattern](members, rounds);
  return {
    schemaVersion: 1,
    inputs: { type: 'object', properties: { task: { ...text, description: 'What the team should do.' } } },
    outputs: { type: 'object', properties: {} },
    state: Object.fromEntries(body.keys.map((k) => [k, { schema: text, reducer: 'last' as const }])),
    entry: 'start',
    nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, ...body.nodes, { id: 'end', type: 'flow.end', config: {} }],
    edges: body.edges,
    settings: { team: pattern, ...(projectId ? { projectId } : {}) },
  };
}
