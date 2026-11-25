import { z, type ZodType } from 'zod';
import type { NodeCategory, NodeInfo } from '../../../../contracts/workflows.ts';
import { ALL_MODULES } from './nodes/index.ts';

// One registry entry is the palette item, the inspector form, the validator rules and the types of a node.
export interface NodeSpec<C> {
  type: string;
  category: NodeCategory;
  config: ZodType<C>;
  // Reads a config saved in an older shape as the current one; the stored node is never rewritten.
  migrate?: (raw: unknown) => unknown;
  ports: (config: C) => { in: string[]; out: string[] };
  writes: (config: C) => string[];
  // A loop node is the only way back to an earlier node.
  loop?: true;
  // Names besides state and inputs that the node's own expressions may read.
  roots?: string[];
  help: { summary: string; example: string };
}

// The palette and the steps menu keep the order they had before nodes became modules; a new type goes last.
const PALETTE_ORDER = [
  'trigger.manual', 'agent.persona', 'model.call', 'agent.loop', 'code.run', 'human.approval', 'flow.router', 'flow.join', 'flow.loop', 'data.set', 'board.card',
  'trigger.webhook', 'tool.mcp', 'service.action', 'trigger.service', 'http.request', 'flow.end', 'trigger.schedule', 'knowledge.search', 'memory.search',
  'memory.write', 'notify', 'flow.wait', 'flow.foreach', 'flow.subworkflow', 'flow.guard', 'flow.ai_router', 'flow.map', 'flow.until', 'flow.wait_event',
  'trigger.workflow_finished', 'trigger.inbox', 'trigger.file', 'trigger.chat', 'chat.reply', 'chat.reply_wait', 'knowledge.answer',
  'model.ask_typed', 'webhook.respond', 'trigger.form', 'form.page', 'agent.dispatch',
];
const rank = (type: string) => { const i = PALETTE_ORDER.indexOf(type); return i < 0 ? PALETTE_ORDER.length : i; };

export const NODE_SPECS: readonly NodeSpec<unknown>[] = ALL_MODULES.map((m) => m.spec).sort((a, b) => rank(a.type) - rank(b.type));

const BY_TYPE = new Map(NODE_SPECS.map((s) => [s.type, s]));
export const nodeSpec = (type: string) => BY_TYPE.get(type);

// The palette and the forms read this: one JSON Schema per config, emitted from the same zod schema the validator uses.
// files, browser or project false: steps that need that feature are left out, as while ACC_WORKFLOW_FILES, ACC_BROWSER_ENABLED or ACC_WORKFLOW_PROJECT_NODES is off.
export function nodeInfo(files = true, browser = true, project = true): NodeInfo[] {
  return [...ALL_MODULES].filter((m) => (files || !m.traits.fileStore) && (browser || !m.traits.browser) && (project || !m.traits.project)).sort((a, b) => rank(a.spec.type) - rank(b.spec.type)).map(({ spec: s, sample }) => {
    const config = sample.definition.nodes.find((n) => n.type === s.type)?.config;
    const ports = (() => { try { return s.ports(config as never); } catch { return { in: ['in'], out: ['next'] }; } })();
    return { type: s.type, category: s.category, ports, help: s.help, config: z.toJSONSchema(s.config, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown> };
  });
}
