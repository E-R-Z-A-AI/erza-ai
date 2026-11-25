import type { AgentProfile } from '../../contracts/agents.ts';

const modes = [{ value: 'default', label: 'Normal', note: '' }];
const make = (id: string, label: string, runtime: string, model: string | null, extra: Partial<AgentProfile> = {}): AgentProfile =>
  ({ id, label, runtime: runtime as AgentProfile['runtime'], model, local: false, service: null, description: '', modes, available: true, problem: null, builtin: true, ...extra });

const claude = (alias: string, name: string, older = false) => make(`claude:${alias}`, `Claude Code · ${name}`, 'claude', alias, older ? { older: true } : {});

export const LIVE_PROFILES: AgentProfile[] = [
  make('claude', 'Claude Code', 'claude', null),
  claude('default', 'Default (recommended)'), claude('opus', 'Opus 5.5'), claude('fable', 'Fable 5.2'), claude('sonnet', 'Sonnet 5.5'), claude('haiku', 'Haiku 5.5'),
  claude('claude-fable-5-1', 'Fable 5.1', true), claude('claude-opus-4-8', 'Opus 4.8', true), claude('claude-haiku-4-5-20251001', 'Haiku 4.5', true),
  make('codex', 'Codex', 'codex', null), make('codex:gpt-a', 'Codex · GPT A', 'codex', 'gpt-a'), make('codex:gpt-b', 'Codex · GPT B', 'codex', 'gpt-b'),
  make('grok', 'Grok', 'grok', null), make('grok:grok-4', 'Grok · Grok 4', 'grok', 'grok-4'),
  make('local:provider-1:qwen', 'Qwen on this computer', 'codex', 'qwen', { builtin: false, local: true }),
  make('local:provider-1:llama', 'Llama on this computer', 'codex', 'llama', { builtin: false, local: true, available: false, problem: 'The model server is not running.' }),
  make('agent-haiku-api', 'Claude Haiku (API)', 'claude', 'haiku', { builtin: false }),
];
