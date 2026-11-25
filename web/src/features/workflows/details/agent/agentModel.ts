import type { AgentLoopConfigV2, AgentTool, Approval, Knowledge } from '../../../../../../contracts/workflow-agent.ts';
import { tunables } from '../../../../shared/builderTunables.ts';

export type AgentConfig = AgentLoopConfigV2;
export type ToolDraft = { [K in AgentTool['kind']]: Omit<Extract<AgentTool, { kind: K }>, 'id' | 'approval'> }[AgentTool['kind']];

export const APPROVAL_CHOICES: { value: Approval; label: string }[] = [
  { value: 'inherit', label: 'Inherit' }, { value: 'risky', label: 'Ask when risky' }, { value: 'always', label: 'Always ask' }, { value: 'never', label: 'Never ask' },
];
export const DEFAULT_APPROVAL_CHOICES = APPROVAL_CHOICES.filter((c) => c.value !== 'inherit') as { value: Exclude<Approval, 'inherit'>; label: string }[];

export const AGENT_TABS = ['model', 'prompt', 'tools', 'knowledge', 'memory', 'guards', 'authority', 'limits'] as const;
export type AgentTab = (typeof AGENT_TABS)[number];
export const TAB_LABEL: Record<AgentTab, string> = { model: 'Model', prompt: 'Prompt', tools: 'Tools', knowledge: 'Knowledge', memory: 'Memory', guards: 'Guards', authority: 'Authority', limits: 'Limits' };

export const newAgentConfig = (output: string): AgentConfig => ({
  v: 2, profileId: '', prompt: '', output, tools: [], knowledge: [],
  memory: { conversationWindow: null, erza: { read: false, write: 'off' } }, guards: [],
  limits: { maxTurns: tunables().agentTurns }, authority: { defaultApproval: 'risky', remember: null },
});

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// A config as saved: an older one (MCP tools and maxTurns) reads as the current shape, and a missing part reads as its default.
export function readAgent(raw: unknown): AgentConfig {
  const c = isObject(raw) ? raw : {};
  const base = newAgentConfig(typeof c.output === 'string' ? c.output : '');
  if (!('v' in c)) {
    const tools = Array.isArray(c.tools) ? c.tools.map((t, i) => ({ id: `mcp${i + 1}`, approval: 'inherit', kind: 'mcp', ...(t as object) })) : [];
    return { ...base, profileId: typeof c.profileId === 'string' ? c.profileId : '', prompt: typeof c.prompt === 'string' ? c.prompt : '', tools: tools as AgentTool[], limits: typeof c.maxTurns === 'number' ? { maxTurns: c.maxTurns } : {} };
  }
  return {
    ...base, ...(c as Partial<AgentConfig>),
    memory: { ...base.memory, ...(isObject(c.memory) ? c.memory : {}), erza: { ...base.memory.erza, ...(isObject(c.memory) && isObject(c.memory.erza) ? c.memory.erza : {}) } } as AgentConfig['memory'],
    authority: { ...base.authority, ...(isObject(c.authority) ? c.authority : {}) } as AgentConfig['authority'],
    limits: isObject(c.limits) ? c.limits as AgentConfig['limits'] : {},
    tools: Array.isArray(c.tools) ? c.tools as AgentTool[] : [], knowledge: Array.isArray(c.knowledge) ? c.knowledge as Knowledge[] : [], guards: Array.isArray(c.guards) ? c.guards as AgentConfig['guards'] : [],
  };
}

const ID_STEM: Record<AgentTool['kind'], (t: ToolDraft) => string> = {
  mcp: (t) => (t as { tool: string }).tool, http: (t) => (t as { presetId: string }).presetId, workflow: () => 'workflow', code: () => 'code', kit: () => 'kit',
  action: (t) => (t as { actionId: string }).actionId.split(/[:/]/).pop() ?? 'action',
  request: () => 'request',
};
const idStem = (t: ToolDraft): string => {
  const s = ID_STEM[t.kind](t).replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^[^A-Za-z]+/, '').slice(0, 28);
  return s || t.kind;
};

export const toolId = (c: AgentConfig, t: ToolDraft): string => {
  const stem = idStem(t);
  for (let i = 1; ; i++) { const id = i === 1 ? stem : `${stem}${i}`; if (!c.tools.some((x) => x.id === id)) return id; }
};

export const addTool = (c: AgentConfig, t: ToolDraft): AgentConfig => ({ ...c, tools: [...c.tools, { ...t, id: toolId(c, t), approval: 'inherit' } as AgentTool] });
export const removeTool = (c: AgentConfig, id: string): AgentConfig => ({ ...c, tools: c.tools.filter((t) => t.id !== id) });
export const setApproval = (c: AgentConfig, id: string, approval: Approval): AgentConfig => ({ ...c, tools: c.tools.map((t) => (t.id === id ? { ...t, approval } : t)) });
export const patchTool = (c: AgentConfig, id: string, patch: Record<string, unknown>): AgentConfig => ({ ...c, tools: c.tools.map((t) => (t.id === id ? { ...t, ...patch } as AgentTool : t)) });

export const hasTool = (c: AgentConfig, t: ToolDraft): boolean => c.tools.some((x) => x.kind === t.kind && JSON.stringify(Object.entries(x).filter(([k]) => k !== 'id' && k !== 'approval' && k !== 'code')) === JSON.stringify(Object.entries(t).filter(([k]) => k !== 'code')));

export const addKnowledge = (c: AgentConfig, k: Knowledge): AgentConfig => ({ ...c, knowledge: [...c.knowledge, k] });
export const setKnowledge = (c: AgentConfig, i: number, k: Knowledge): AgentConfig => ({ ...c, knowledge: c.knowledge.map((x, j) => (j === i ? k : x)) });
export const removeKnowledge = (c: AgentConfig, i: number): AgentConfig => ({ ...c, knowledge: c.knowledge.filter((_, j) => j !== i) });

export const setMemory = (c: AgentConfig, patch: Partial<{ conversationWindow: number | null; read: boolean; write: 'off' | 'offer' }>): AgentConfig => ({
  ...c, memory: { conversationWindow: patch.conversationWindow === undefined ? c.memory.conversationWindow : patch.conversationWindow, erza: { read: patch.read ?? c.memory.erza.read, write: patch.write ?? c.memory.erza.write } },
});

export const setLimit = (c: AgentConfig, key: 'maxTurns' | 'maxUsd', value: number | undefined): AgentConfig => {
  const { [key]: _gone, ...rest } = c.limits;
  return { ...c, limits: value === undefined ? rest : { ...rest, [key]: value } };
};

export const setAuthority = (c: AgentConfig, patch: Partial<AgentConfig['authority']>): AgentConfig => ({ ...c, authority: { ...c.authority, ...patch } });

export const toolWord = (t: AgentTool, names: { connection: (id: string) => string; preset: (id: string) => string; workflow: (id: string) => string; kit: (id: string) => string; action?: (id: string) => string }): { title: string; sub: string } => {
  if (t.kind === 'mcp') return { title: t.tool, sub: `MCP: ${names.connection(t.connectionId)}` };
  if (t.kind === 'http') return { title: names.preset(t.presetId), sub: 'Web service' };
  if (t.kind === 'workflow') return { title: names.workflow(t.workflowId), sub: 'Workflow' };
  if (t.kind === 'code') return { title: t.codeId, sub: `Code (${t.code.language})` };
  if (t.kind === 'action') return { title: names.action?.(t.actionId) ?? t.actionId, sub: 'Connected app action' };
  if (t.kind === 'request') return { title: `${t.method} ${t.urlPattern}`, sub: 'Web request' };
  return { title: names.kit(t.kitId), sub: 'Tool kit' };
};
