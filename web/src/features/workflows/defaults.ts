import type { NodeInfo, WorkflowDefinition } from '../../../../contracts/workflows.ts';
import { tunables } from '../../shared/builderTunables.ts';
import { newAgentConfig } from './details/agent/agentModel.ts';
import { defaultKey, uniqueKey } from './keys.ts';

type Config = Record<string, unknown>;
const expr = (src: string) => ({ lang: 'cel', src });

// What a new step of these types starts with, because the generic starting point (the first choice of each choice) is not a usable one.
const BY_TYPE: Record<string, (def: Pick<WorkflowDefinition, 'state'>, key: string) => Config> = {
  'agent.loop': (_, key) => newAgentConfig(key) as unknown as Config,
  'flow.guard': () => ({ value: expr('""'), mode: 'rules', rules: [{ kind: 'pii' }], action: 'check' }),
  'model.ask_typed': () => ({ state: '', question: '', kind: 'yes_no' }),
  'flow.ai_router': () => ({ profileId: '', cases: [{ name: 'case1', description: '' }] }),
  'flow.map': () => ({ items: expr('[]'), workflowId: '', input: {}, concurrency: tunables().mapConcurrency, onItemError: 'fail-fast' }),
  'project.files': () => ({ folder: '' }),
  'board.card.create': () => ({ cards: expr('[]') }),
  'git.integrate': () => ({ branch: expr('item.runId') }),
  'project.accept': () => ({ card: expr('state.current.cardId') }),
  'flow.until': () => ({ condition: expr('true'), max: tunables().untilMax, onMax: 'fail' }),
  'flow.wait_event': (def, key) => ({ secret: '', urlOutput: uniqueKey({ state: { ...def.state, [key]: def.state[key] ?? { schema: {}, reducer: 'last' } } }, `${key}_url`) }),
  'chat.reply': () => ({ message: '', history: 'chat' }),
  'chat.reply_wait': () => ({ message: '', history: 'chat' }),
  'chat.handoff': () => ({ history: 'chat' }),
  'knowledge.answer': () => ({ question: '', profileId: '' }),
  'trigger.chat': (def) => ({ reply: uniqueKey(def, 'reply') }),
  'trigger.workflow_finished': () => ({ workflowId: '' }),
  'trigger.inbox': () => ({ kinds: ['note'] }),
  'trigger.file': () => ({ projectId: '' }),
};

// The step's saved-answer name comes from the step's name, so a person never has to invent one.
export function startWith(info: NodeInfo, id: string, def: Pick<WorkflowDefinition, 'state'>, base: Config): Config {
  const props = (info.config.properties ?? {}) as Record<string, unknown>;
  if (info.type === 'data.set') return { ...base, sets: [{ key: defaultKey(def, id, info.type), value: { lang: 'cel', src: '' } }] };
  const key = 'output' in props ? defaultKey(def, id, info.type) : '';
  const own = BY_TYPE[info.type]?.(def, key) ?? {};
  return { ...base, ...(key ? { output: key } : {}), ...own };
}
