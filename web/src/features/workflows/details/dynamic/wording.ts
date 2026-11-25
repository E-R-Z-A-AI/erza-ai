const LABELS: Record<string, string> = {
  personaId: 'Persona', profileId: 'Model', output: 'Keep the answer as', key: 'Keep it as', cases: 'Branches', max: 'At most', wait: 'Wait for', status: 'Move the card to', message: 'Ask', prompt: 'Instructions', title: 'Card title', value: 'Value',
  timeoutMs: 'Give up after (milliseconds)', allowErrors: 'Carry on when the server answers with an error',
  instruction: 'Extra guidance', reason: 'Keep the reason as', items: 'List to go through', workflowId: 'Workflow', input: 'What each run receives', inputs: 'What the workflow receives', concurrency: 'At the same time',
  onItemError: 'When one item fails', errors: 'Keep the failures as', condition: 'Repeat until', onMax: 'When it runs out of rounds', index: 'Keep the round number as', secret: 'Secret that signs the call',
  urlOutput: 'Keep the address as', timeout: 'Give up after', duration: 'Wait for', until: 'Wait until', kinds: 'Kinds of item', projectId: 'Project', folder: 'Only this folder', extensions: 'Only these file types', on: 'Starts when a file is', reply: 'The reply is kept in', question: 'Question', topK: 'Passages to read', minScore: 'Lowest match score', history: 'Keep the conversation as', citations: 'Sources to show',
};

const BY_TYPE: Record<string, Record<string, string>> = {
  'model.ask_typed': { state: 'What to ask about', question: 'Question', kind: 'Kind of answer', choices: 'Choices', levels: 'Levels, lowest first', threshold: 'How sure it must be (0.5 to 1)', output: 'Keep the answer as' },
  'chat.reply': { message: 'Say' },
  'chat.handoff': { history: 'Conversation', timeout: 'Wait for a person to take it' },
  'data.set': { sets: 'Values to keep' },
  'chat.reply_wait': { message: 'Say', output: 'Keep their reply as', secret: 'Secret that signs their messages', timeout: 'Stop waiting after' },
  'knowledge.answer': { profileId: 'Model', output: 'Keep the answer as', sources: 'Look in', format: 'Answer' },
  'trigger.workflow_finished': { status: 'Only when it ended as', workflowId: 'When this workflow ends' },
  'flow.ai_router': { cases: 'Cases', profileId: 'Model that chooses' },
  'flow.map': { workflowId: 'Workflow to run for each item', output: 'Keep the results as', label: 'Name of each item', itemsKey: 'Keep the progress of each item as', card: 'Board card of each item', writes: 'Files each item may change', refill: 'Take more ready cards as places free' },
  'flow.until': { max: 'Most rounds' },
  'service.action': { connection: 'Account', input: 'What to send' },
  'board.card': { card: 'Card', reason: 'Why it is blocked', comment: 'Comment' },
  'trigger.service': { connection: 'Account', trigger: 'Starts when' },
};

// Fields a step shows first and in this order, ahead of the schema's own order.
const FIRST: Record<string, string[]> = { 'board.card': ['card', 'status'], 'model.ask_typed': ['state', 'question', 'kind', 'choices', 'levels', 'threshold'], 'service.action': ['service', 'action', 'connection', 'input'], 'trigger.service': ['service', 'trigger', 'connection'] };
export const firstFields = (type: string): string[] => FIRST[type] ?? [];

export const labelFor = (type: string, key: string): string => BY_TYPE[type]?.[key] ?? LABELS[key] ?? key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());

const OPTIONS: Record<string, string> = {
  all: 'All branches', any: 'The first branch', backlog: 'Backlog', todo: 'To do', doing: 'Doing', blocked: 'Blocked', in_review: 'In review', done: 'Done',
  'flow.map.onItemError.fail-fast': 'Stop at the first failure', 'flow.map.onItemError.collect-errors': 'Keep going and list the failures',
  'flow.until.onMax.done': 'Carry on as done', 'flow.until.onMax.fail': 'Fail the run',
  'trigger.workflow_finished.status.finished': 'Finished well', 'trigger.workflow_finished.status.failed': 'Failed', 'trigger.workflow_finished.status.cancelled': 'Was cancelled',
  'model.ask_typed.kind.yes_no': 'Yes or no', 'model.ask_typed.kind.choice': 'One of a list', 'model.ask_typed.kind.score': 'A score',
  'trigger.file.on.created': 'Created', 'trigger.file.on.changed': 'Changed', 'trigger.file.on.any': 'Created or changed',
};
export const optionLabel = (type: string, key: string, option: string): string => OPTIONS[`${type}.${key}.${option}`] ?? OPTIONS[option] ?? option;

const HELP: Record<string, string> = {
  connection: 'One of your MCP connections.', tool: 'A tool of that connection; test the connection to list its tools.', arguments: 'What the tool receives. Tick From state to read a value from an earlier step.',
  headers: 'Write a key as {{secret.NAME}} to read it from the vault.', output: 'A name later steps use to find this result.', key: 'A name later steps use to find this value.',
  tools: 'The tools the agent may call. One you have not allowed in MCP waits for your approval in the Inbox.', cases: 'Each branch becomes an exit on the step. Give each one a condition on its connection.',
  instruction: 'Optional. Anything the model should know when it chooses.', condition: 'Checked after each round. The step goes on when it holds.', concurrency: 'How many items run at once. The results stay in item order.',
  secret: 'The name of a secret in the vault. A call to the resume address must be signed with it.', timeout: 'Optional. When the time passes the run goes down the timeout exit.', history: 'Every step of one conversation uses the same name; the run view shows it as a transcript.', topK: 'Empty: the default number of passages.', minScore: 'Empty: the default. Weaker matches are left out, and with none left the step says it found nothing.', citations: 'Optional. Pick the sources of an Answer from knowledge step to show them under the message.', items: 'A list kept by an earlier step.',
};
const HELP_BY_TYPE: Record<string, string> = {
  'model.ask_typed.state': 'The text or values the question is about: a message, a draft, a record. The model sees only this.',
  'model.ask_typed.question': 'One thing a person could judge at a glance. Ask about one thing, not two.',
  'model.ask_typed.kind': 'Yes or no gives three exits: yes, no and unsure. One of a list gives an exit per choice and unsure. A score keeps the level and goes on.',
  'model.ask_typed.choices': 'Each choice becomes an exit of the step. Name them for what they mean, in lowercase.',
  'model.ask_typed.levels': 'Describe each level as a situation, from the lowest to the highest.',
  'model.ask_typed.threshold': 'Empty: the usual level. Below it the answer is unsure and the unsure exit is taken. It needs a decisions model under Models.',
  'service.action.connection': 'The account this step acts as. Accounts are connected on Apps.',
  'trigger.service.connection': 'The account whose events start the workflow. Accounts are connected on Apps.',
  'service.action.input': 'What the action needs. Tick From state to use a value from an earlier step.',
  'flow.map.items': 'A list kept by an earlier step. The workflow runs once for each item in it.',
  'flow.map.input': 'What each run receives. Write item for the item, and index for its place in the list, counting from 0.',
  'flow.map.onItemError': 'Stop at the first failure cancels the items still going. Keep going lists the failure and runs the rest.',
  'flow.map.label': 'Optional. What each item is called in its approvals, sessions and the items table, such as its file name.',
  'flow.map.itemsKey': 'Optional. A name for the list of items with where each one stands, what it cost and why it failed.',
  'flow.map.card': 'Optional. The card each item works on. The card moves by itself, and one card never runs twice at once.',
  'flow.map.writes': 'Optional. The files each item may change. A change to any other file asks you first.',
  'flow.map.refill': 'Optional. When an item ends and a place is free, the next ready card of the board joins this run, by the same rules as picking ready cards. Works only on a computer where rolling items are switched on.',
};
export const helpFor = (key: string, type?: string): string | undefined => (type ? HELP_BY_TYPE[`${type}.${key}`] : undefined) ?? HELP[key];

// A field that holds a state key or an id, not prose: never offered as a template.
const PLAIN = new Set(['output', 'key', 'errors', 'reason', 'index', 'item', 'urlOutput', 'reply', 'history', 'secret', 'connection', 'tool', 'code', 'folder', 'language']);
export const templated = (key: string, schema: { pattern?: unknown; enum?: unknown }): boolean => !PLAIN.has(key) && !schema.pattern && !Array.isArray(schema.enum);

// Which fields of a typed question apply to the kind of answer chosen.
export const shownField = (type: string, key: string, config: Record<string, unknown>): boolean =>
  type !== 'model.ask_typed' || (key === 'choices' ? config.kind === 'choice' : key === 'levels' ? config.kind === 'score' : key === 'threshold' ? config.kind !== 'score' : true);

export const EXPRESSION_ONLY = new Set(['flow.until.condition', 'flow.map.items', 'flow.guard.value', 'flow.foreach.items']);
