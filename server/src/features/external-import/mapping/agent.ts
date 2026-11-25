import { schemaProblem, type AgentTool } from '../../../../../contracts/workflow-agent.ts';
import type { ExternalNode } from '../source/schema.ts';
import { param, type NodeMapping, type TranslateContext, type Translation } from './types.ts';

const PROFILE = '{{profile}}';
// The window the other tool's buffer memory keeps when the file does not say.
const SOURCE_WINDOW_DEFAULT = 5;
const short = (type: string) => type.slice(type.lastIndexOf('.') + 1);

function modelNote(models: ExternalNode[]): string[] {
  if (!models.length) return ['it had no model connected; choose a model profile'];
  const m = models[0]!;
  const raw = param(m.parameters, 'model|modelName|options.model');
  const name = typeof raw === 'string' ? raw.slice(0, 100) : 'a model';
  return [`it used ${name} through ${short(m.type)}; choose a model profile for it`];
}

const schemaOfExample = (v: unknown): Record<string, unknown> => {
  if (Array.isArray(v)) return { type: 'array', items: v.length ? schemaOfExample(v[0]) : {} };
  if (v && typeof v === 'object') return { type: 'object', properties: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, schemaOfExample(x)])) };
  return { type: typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : 'string' };
};

function formatOf(parsers: ExternalNode[], notes: string[]): { kind: 'structured'; schema: Record<string, unknown> } | undefined {
  const p = parsers[0];
  if (!p) return undefined;
  if (short(p.type) !== 'outputParserStructured') { notes.push(`its ${short(p.type)} answer reader has no counterpart; the answer stays text`); return undefined; }
  let schema: unknown;
  try {
    const manual = param(p.parameters, 'inputSchema');
    schema = typeof manual === 'string' && param(p.parameters, 'schemaType') === 'manual' ? JSON.parse(manual) : schemaOfExample(JSON.parse(String(param(p.parameters, 'jsonSchemaExample') ?? '')));
  } catch { notes.push('its answer schema could not be read; the answer stays text'); return undefined; }
  const problem = schemaProblem(schema);
  if (problem) { notes.push(`its answer schema was left out: ${problem}`); return undefined; }
  return { kind: 'structured', schema: schema as Record<string, unknown> };
}

// The system message and the request become one prompt; with neither, a marked place.
function promptOf(n: ExternalNode, cx: TranslateContext): string {
  const system = param(n.parameters, 'options.systemMessage|systemMessage');
  const asked = param(n.parameters, 'promptType') === 'define' || param(n.parameters, 'text') !== undefined ? param(n.parameters, 'text') : '={{ $json.chatInput }}';
  const parts = [system === undefined ? '' : cx.text(system, 'systemMessage'), asked === undefined ? '' : cx.text(asked, 'text')].filter((s) => s.trim());
  return parts.length ? parts.join('\n\n') : `{{ ${cx.todo('it has no prompt')} }}`;
}

function translate(n: ExternalNode, cx: TranslateContext): Translation {
  const notes: string[] = [];
  const checklist: string[] = [];
  const models = cx.sub('ai_languageModel');
  const parsers = cx.sub('ai_outputParser');
  const memories = cx.sub('ai_memory');
  const stores = [...cx.sub('ai_vectorStore'), ...cx.sub('ai_retriever')];
  const used = [...models, ...parsers, ...memories, ...stores, ...cx.sub('ai_embedding'), ...cx.sub('ai_document'), ...cx.sub('ai_textSplitter')].map((s) => s.name);
  notes.push(...modelNote(models));
  const tools: AgentTool[] = [];
  for (const t of cx.sub('ai_tool')) {
    if (short(t.type) === 'toolWorkflow') { tools.push({ id: `tool${tools.length + 1}`, approval: 'always', kind: 'workflow', workflowId: '{{workflow}}' }); used.push(t.name); checklist.push(`Pick the ERZA workflow the tool "${t.name}" of "${cx.name}" runs.`); }
    else notes.push(`its tool "${t.name}" (${short(t.type)}) has no counterpart yet and was left out; add an ERZA tool in its place`);
  }
  const knowledge = stores.length ? [{ kind: 'vector' as const, storeId: '{{store}}' }] : [];
  if (stores.length) checklist.push(`Pick the vector store "${cx.name}" searches.`);
  const prompt = promptOf(n, cx);
  const format = formatOf(parsers, notes);
  if (tools.length || knowledge.length) {
    const memory = memories[0];
    const window = memory ? Math.max(1, Math.round(Number(param(memory.parameters, 'contextWindowLength') ?? SOURCE_WINDOW_DEFAULT) || SOURCE_WINDOW_DEFAULT)) : null;
    if (memory && short(memory.type) !== 'memoryBufferWindow') notes.push(`its ${short(memory.type)} memory became a window of recent turns`);
    notes.push('it asks before every tool call until you lower that');
    return {
      node: { type: 'agent.loop', config: { v: 2, profileId: PROFILE, prompt, output: cx.key, tools, knowledge, memory: { conversationWindow: window, erza: { read: false, write: 'off' } }, guards: [], limits: {}, authority: { defaultApproval: 'always', remember: null }, ...(format ? { format } : {}) } },
      changed: true, notes, checklist, uses: used,
    };
  }
  if (memories.length) notes.push('its conversation memory has no counterpart in a model step and was left out');
  return { node: { type: 'model.call', config: { profileId: PROFILE, prompt, output: cx.key, ...(format ? { format } : {}) } }, changed: true, notes, checklist, uses: used };
}

export const AGENT: readonly NodeMapping[] = [
  { sourceType: 'ai.agent', erza: 'agent.loop', requires: ['agent.loop', 'model.call'], produces: 'one', data: { root: 'state', alias: { output: '' } }, limits: ['tools the action catalogue lacks are left out'], translate },
  { sourceType: 'ai.chainLlm', erza: 'model.call', requires: ['model.call'], produces: 'one', data: { root: 'state', alias: { text: '', output: '' } }, limits: ['a single prompt'], translate },
];
