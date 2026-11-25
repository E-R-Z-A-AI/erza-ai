import { z } from 'zod';

const stateKey = z.string().regex(/^[a-z][\w]{0,63}$/, 'a state key: lowercase letter first');
const name = z.string().regex(/^[A-Za-z][\w-]{0,31}$/, 'an id: a letter, then letters, digits, _ or -, at most 32');
const ref = z.string().min(1).max(128);

export const APPROVALS = ['inherit', 'risky', 'always', 'never'] as const;
export type Approval = (typeof APPROVALS)[number];
const approval = z.enum(APPROVALS);

const CodeSnippet = z.strictObject({
  language: z.enum(['javascript', 'python']), code: z.string().min(1).max(100_000), minLevel: z.int().min(1).max(3),
  description: z.string().max(500).optional(), inputSchema: z.record(z.string(), z.unknown()).optional(),
  egressHosts: z.array(z.string().min(1).max(253)).max(50).optional(), readPaths: z.array(z.string().min(1).max(1_000)).max(20).optional(), secrets: z.array(z.string().min(1).max(64)).max(20).optional(),
});

const tool = <K extends string, S extends z.ZodRawShape>(kind: K, shape: S) => z.strictObject({ id: name, approval, kind: z.literal(kind), ...shape });

export const AgentToolSchema = z.discriminatedUnion('kind', [
  tool('mcp', { connectionId: ref, tool: ref }),
  tool('http', { presetId: ref, connectionId: ref.optional() }),
  tool('workflow', { workflowId: ref }),
  tool('code', { codeId: name, code: CodeSnippet }),
  tool('kit', { kitId: ref }),
  // One entry of the action catalogue: service:<connectionId>/<action>, workflow:<id>, mcp:<connectionId>/<tool> or preset:<id>.
  // One method and one address pattern; the login comes from a vault secret, never from the model.
  tool('request', {
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
    urlPattern: z.string().min(8).max(500),
    connectionId: ref.optional(),
    secret: z.strictObject({ name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/), header: z.string().regex(/^[A-Za-z0-9-]{1,64}$/), prefix: z.string().max(32).optional() }).optional(),
    description: z.string().max(300).optional(),
  }),
  tool('action', { actionId: z.string().regex(/^(service|workflow|mcp|preset):[\w./:-]{1,200}$/, 'an action id from the catalogue') }),
]);
export type AgentTool = z.infer<typeof AgentToolSchema>;

export const KnowledgeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('project'), projectId: ref.optional() }),
  z.strictObject({ kind: z.literal('documents'), ids: z.array(ref).max(50).optional() }),
  z.strictObject({ kind: z.literal('vector'), storeId: ref }),
]);
export type Knowledge = z.infer<typeof KnowledgeSchema>;

export const RULE_KINDS = ['pii', 'secrets', 'keywords', 'regex', 'topics', 'urls', 'schema'] as const;
export type RuleKind = (typeof RULE_KINDS)[number];
const words = z.array(z.string().min(1).max(200)).min(1).max(200);
const lists = z.strictObject({ allow: words.optional(), deny: words.optional() }).refine((v) => v.allow || v.deny, 'name allow, deny or both');

export const GuardRuleSchema = z.strictObject({ kind: z.enum(RULE_KINDS), value: z.unknown().optional() }).superRefine((r, ctx) => {
  const bad = (message: string) => ctx.addIssue({ code: 'custom', message, path: ['value'] });
  if (r.kind === 'pii' || r.kind === 'secrets') { if (r.value !== undefined) bad(`${r.kind} takes no value`); return; }
  if (r.kind === 'keywords') { if (!words.safeParse(r.value).success) bad('keywords: a list of words'); return; }
  if (r.kind === 'regex') {
    if (typeof r.value !== 'string' || !r.value) return bad('regex: a pattern');
    try { new RegExp(r.value, 'iu'); } catch (e) { bad(`regex: ${e instanceof Error ? e.message : 'not a valid pattern'}`); }
    return;
  }
  if (r.kind === 'schema') {
    if (!r.value || typeof r.value !== 'object' || Array.isArray(r.value)) return bad('schema: a JSON Schema');
    try { z.fromJSONSchema(r.value as never); } catch (e) { bad(`schema: ${e instanceof Error ? e.message : 'not a valid JSON Schema'}`); }
    return;
  }
  if (!lists.safeParse(r.value).success) bad(`${r.kind}: an object with allow and/or deny lists`);
});
export type GuardRule = z.infer<typeof GuardRuleSchema>;

export const GuardModelSchema = z.strictObject({ profileId: ref, prompt: z.string().min(1).max(2_000).optional(), threshold: z.number().min(0).max(1).optional() });
export const GUARD_MODES = ['rules', 'model', 'both'] as const;

export const checkShape = { mode: z.enum(GUARD_MODES), rules: z.array(GuardRuleSchema).max(20).optional(), model: GuardModelSchema.optional() };
interface Check { mode: (typeof GUARD_MODES)[number]; rules?: unknown[]; model?: unknown }
export const checkComplete = (g: Check, ctx: z.RefinementCtx) => {
  if (g.mode !== 'model' && !g.rules?.length) ctx.addIssue({ code: 'custom', message: `A ${g.mode} guard needs at least one rule.`, path: ['rules'] });
  if (g.mode !== 'rules' && !g.model) ctx.addIssue({ code: 'custom', message: `A ${g.mode} guard needs a model check (a cheap profile).`, path: ['model'] });
  if (g.mode === 'model' && g.rules?.length) ctx.addIssue({ code: 'custom', message: 'A model guard takes no rules; use both to combine them.', path: ['rules'] });
  if (g.mode === 'rules' && g.model) ctx.addIssue({ code: 'custom', message: 'A rules guard takes no model check; use both to combine them.', path: ['model'] });
};

export const GuardSchema = z.strictObject({ id: name, on: z.enum(['input', 'output']), ...checkShape, action: z.enum(['block', 'sanitize', 'retry']) })
  .superRefine((g, ctx) => {
    checkComplete(g, ctx);
    if (g.on === 'input' && g.action === 'retry') ctx.addIssue({ code: 'custom', message: 'An input guard cannot retry: nothing was answered yet. Use block or sanitize.', path: ['action'] });
    if (g.on === 'input' && g.rules?.some((r) => r.kind === 'schema')) ctx.addIssue({ code: 'custom', message: 'A schema rule checks an answer, so it belongs on an output guard.', path: ['rules'] });
  });
export type Guard = z.infer<typeof GuardSchema>;

export const CheckSchema = z.strictObject(checkShape).superRefine(checkComplete);
export type GuardCheck = z.infer<typeof CheckSchema>;

const AnswerSchema = z.strictObject({ type: z.literal('object'), properties: z.record(z.string(), z.unknown()) }).catchall(z.unknown());
export const AnswerFormatSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('text') }),
  z.strictObject({ kind: z.literal('structured'), schema: z.record(z.string(), z.unknown()) }),
]);
export type AnswerFormat = z.infer<typeof AnswerFormatSchema>;

export function schemaProblem(schema: unknown): string | null {
  if (!AnswerSchema.safeParse(schema).success) return 'The answer schema must describe an object with properties.';
  if (JSON.stringify(schema).length > 20_000) return 'The answer schema is too long (20,000 characters at most).';
  try { z.fromJSONSchema(schema as never); } catch (e) { return `The answer schema is not a valid JSON Schema: ${e instanceof Error ? e.message : 'unreadable'}.`; }
  return null;
}

export const AgentLoopConfigV2Schema = z.strictObject({
  v: z.literal(2),
  profileId: z.string().min(1),
  // Tried in order only when a provider fails before any tool ran; each passes the policy gate on its own.
  fallbackProfileIds: z.array(z.string().min(1)).max(10).optional(),
  prompt: z.string().min(1).max(20_000),
  output: stateKey,
  tools: z.array(AgentToolSchema).max(50),
  knowledge: z.array(KnowledgeSchema).max(20),
  memory: z.strictObject({ conversationWindow: z.int().min(1).max(100).nullable(), erza: z.strictObject({ read: z.boolean(), write: z.enum(['off', 'offer']) }) }),
  guards: z.array(GuardSchema).max(20),
  limits: z.strictObject({ maxTurns: z.int().min(1).max(100).optional(), maxUsd: z.number().positive().optional() }),
  authority: z.strictObject({ defaultApproval: z.enum(['risky', 'always', 'never']), remember: z.strictObject({ ttlHours: z.int().min(1).max(8_760) }).nullable() }),
  readDocuments: z.boolean().optional(),
  format: AnswerFormatSchema.optional(),
  unsure: z.boolean().optional(),
  reason: stateKey.optional(),
}).superRefine((c, ctx) => {
  if (c.format?.kind === 'structured') { const problem = schemaProblem(c.format.schema); if (problem) ctx.addIssue({ code: 'custom', message: problem, path: ['format', 'schema'] }); }
  if (c.reason && !c.unsure) ctx.addIssue({ code: 'custom', message: 'A reason is kept only when the agent may say it is unsure.', path: ['reason'] });
  if (c.reason && c.reason === c.output) ctx.addIssue({ code: 'custom', message: 'Keep the reason under another name than the answer.', path: ['reason'] });
  const seen = new Set<string>();
  c.tools.forEach((t, i) => { if (seen.has(t.id)) ctx.addIssue({ code: 'custom', message: `Two tools share the id "${t.id}".`, path: ['tools', i, 'id'] }); seen.add(t.id); if (t.kind === 'request' && t.connectionId && t.secret) ctx.addIssue({ code: 'custom', message: 'Use a connection or a secret for the login, not both.', path: ['tools', i] }); });
  const guards = new Set<string>();
  c.guards.forEach((g, i) => { if (guards.has(g.id)) ctx.addIssue({ code: 'custom', message: `Two guards share the id "${g.id}".`, path: ['guards', i, 'id'] }); guards.add(g.id); });
  if (!c.tools.length && !c.knowledge.length && !c.memory.erza.read && c.memory.erza.write === 'off') ctx.addIssue({ code: 'custom', message: 'An agent needs at least one tool, knowledge source or memory access; otherwise use "Ask a model".', path: ['tools'] });
});
export type AgentLoopConfigV2 = z.infer<typeof AgentLoopConfigV2Schema>;

export const DEFAULT_AUTHORITY: AgentLoopConfigV2['authority'] = { defaultApproval: 'risky', remember: null };

// The config of a node saved before v2: MCP tools by connection and name, and maxTurns. Read, never rewritten, so published versions stay as they were hashed.
export function migrateAgentConfig(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || 'v' in raw) return raw;
  const { tools, maxTurns, ...rest } = raw as Record<string, unknown>;
  return {
    v: 2, ...rest,
    tools: Array.isArray(tools) ? tools.map((t, i) => ({ id: `mcp${i + 1}`, approval: 'inherit', kind: 'mcp', ...(t as object) })) : tools,
    knowledge: [], memory: { conversationWindow: null, erza: { read: false, write: 'off' } }, guards: [],
    limits: maxTurns === undefined ? {} : { maxTurns }, authority: DEFAULT_AUTHORITY,
  };
}

export const AgentLoopConfigSchema = z.preprocess(migrateAgentConfig, AgentLoopConfigV2Schema);

export function agentConfig(raw: unknown): AgentLoopConfigV2 { return AgentLoopConfigV2Schema.parse(migrateAgentConfig(raw)); }

export const KitToolsSchema = z.array(AgentToolSchema.refine((t) => t.kind !== 'kit', 'A kit cannot hold another kit.')).min(1).max(200);
export interface KitSummary { id: string; name: string; tools: AgentTool[]; updatedAt: string }

export interface KnowledgeProjectOption { id: string; name: string }
export interface KnowledgeDocumentOption { id: string; projectId: string; path: string }
export interface KnowledgeSourcesResponse { projects: KnowledgeProjectOption[]; documents: KnowledgeDocumentOption[]; stores: { id: string; name: string }[]; storesNote: string }
