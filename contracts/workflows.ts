import { z } from 'zod';
import type { ManifestDiff, PermissionManifest, PublishApproval } from './permissions.ts';

// ERZA's own workflow format. Every object refuses unknown fields: a field the engine would ignore is never saved.
export const ExpressionSchema = z.strictObject({ lang: z.literal('cel'), src: z.string().min(1) });
export type Expression = z.infer<typeof ExpressionSchema>;

const id = z.string().regex(/^[A-Za-z][\w-]{0,63}$/, 'an id: a letter, then letters, digits, _ or -, at most 64');
const port = z.string().regex(/^[a-z][\w-]{0,31}$/, 'a port name: lowercase letter first, at most 32');
const jsonSchema = z.record(z.string(), z.unknown());

const expectedPath = z.string().min(1).max(260).superRefine((v, ctx) => {
  if (/^([\\/]|[a-zA-Z]:)/.test(v) || v.includes('\0')) ctx.addIssue({ code: 'custom', message: 'a path inside the project, not an absolute one' });
  else if (v.split(/[\\/]/).includes('..')) ctx.addIssue({ code: 'custom', message: 'a path inside the project, without ".."' });
});
const stateKey = z.string().regex(/^[a-z]\w{0,63}$/, 'a state name');
// The reason a request that nobody answered in time stops its session; the item of that run then ends blocked.
export const WAITED_FOR_ANSWER = 'Waited for your answer';
export const EXPECTS_MAX = 20;
export const DONE_WHEN_MAX = 1_000;
export const StepExpectsSchema = z.strictObject({
  files: z.array(expectedPath).max(EXPECTS_MAX).optional(),
  fresh: z.boolean().optional(),
  state: z.array(stateKey).max(EXPECTS_MAX).optional(),
});
export type StepExpects = z.infer<typeof StepExpectsSchema>;

export const WorkflowNodeSchema = z.strictObject({
  id,
  type: z.string().min(1),
  config: z.unknown(),
  retry: z.strictObject({ max: z.int().min(0).max(20), backoffMs: z.int().min(0), onlyIdempotent: z.boolean() }).optional(),
  timeoutMs: z.int().positive().optional(),
  disabled: z.boolean().optional(),
  expects: StepExpectsSchema.optional(),
  doneWhen: z.string().trim().min(1).max(DONE_WHEN_MAX).optional(),
  onError: z.union([z.literal('fail'), z.literal('continue'), z.strictObject({ route: port })]).optional(),
});

// Routing lives on edges only: a router's cases are its out ports, and each case edge carries the condition.
export const WorkflowEdgeSchema = z.strictObject({ from: id, fromPort: port, to: id, toPort: port, when: ExpressionSchema.optional() });

// How a team's personas work together. Set when the team builder makes the workflow, so the team stays findable after edits.
export const TEAM_PATTERNS = ['pipeline', 'review-loop', 'manager', 'escalation', 'dispatch'] as const;
export type TeamPattern = (typeof TEAM_PATTERNS)[number];

export const WorkflowDefinitionSchema = z.strictObject({
  schemaVersion: z.literal(1),
  inputs: jsonSchema,
  outputs: jsonSchema,
  state: z.record(z.string().regex(/^[a-z][\w]{0,63}$/), z.strictObject({ schema: jsonSchema, reducer: z.enum(['last', 'append', 'merge']) })),
  entry: id,
  nodes: z.array(WorkflowNodeSchema).min(1),
  edges: z.array(WorkflowEdgeSchema),
  settings: z.strictObject({ threeWayOff: z.boolean().optional(), errorWorkflowId: z.string().min(1).max(100).optional(), projectId: z.string().min(1).max(100).optional(), team: z.enum(TEAM_PATTERNS).optional(), budgetUsd: z.number().positive().optional(), singleRun: z.boolean().optional(), chatStart: z.boolean().optional(), approvalWaitMinutes: z.number().int().min(1).optional() }).optional(),
});

export type WorkflowNode = z.infer<typeof WorkflowNodeSchema>;
export type WorkflowEdge = z.infer<typeof WorkflowEdgeSchema>;
export type WorkflowDefinition = z.infer<typeof WorkflowDefinitionSchema>;
export type JsonSchema = Record<string, unknown>;

// Builder layout only; the engine never reads it.
export interface CanvasNote { id: string; x: number; y: number; w: number; h: number; text: string; color: string }
export interface CanvasLayout { nodes: Record<string, { x: number; y: number }>; viewport?: { x: number; y: number; zoom: number }; notes?: CanvasNote[] }

const finite = z.number();
export const canvasLayoutSchema = (limits: { notes: number; noteChars: number }) => z.looseObject({
  nodes: z.record(z.string(), z.looseObject({ x: finite, y: finite })),
  viewport: z.looseObject({ x: finite, y: finite, zoom: finite }).optional(),
  notes: z.array(z.strictObject({ id: z.string().min(1).max(64), x: finite, y: finite, w: finite.positive(), h: finite.positive(), text: z.string().max(limits.noteChars), color: z.string().min(1).max(32) })).max(limits.notes).refine((n) => new Set(n.map((x) => x.id)).size === n.length, 'each note id once').optional(),
});
export interface ValidationIssue { level: 'error' | 'warning'; nodeId?: string; edgeIndex?: number; pointer: string; message: string }

// The palette groups by this field; a category it does not know gets its own group, so new step types need no UI change.
export type NodeCategory = 'agent' | 'model' | 'human' | 'flow' | 'data' | 'trigger' | 'code' | 'tool' | 'knowledge' | 'time' | 'project';
export interface NodeInfo { type: string; category: NodeCategory; ports: { in: string[]; out: string[] }; help: { summary: string; example: string }; config: JsonSchema }

export interface WorkflowPreset {
  id: string; service: string; brand?: string; category?: string; title: string; summary: string;
  type: 'tool.mcp' | 'http.request' | 'service.action' | 'trigger.service';
  connectionHint?: string;
  // A service preset: whether the person has connected an account for it, so the palette can offer Connect when not.
  connect?: { service: string; connected: boolean };
  config: Record<string, unknown>;
  fields: { path: string; label: string }[];
  // A service action's inputs, required ones first, so the step can show one labelled field each.
  inputs?: { key: string; label: string; required: boolean; hint: string | null }[];
}
export interface WorkflowToolsResponse {
  // source: where the MCP connection is configured, so two with one name can be told apart.
  connections: { id: string; name: string; source: string; tools: { name: string; description: string }[] }[];
  // The sign-ins made on the Connections screen, which service steps and service triggers use.
  services: { id: string; service: string; name: string }[];
  presets: WorkflowPreset[];
}

export type WorkflowScopeKind = 'personal' | 'organisation' | 'client' | 'system';
export interface WorkflowSummary { id: string; name: string; scope: { kind: WorkflowScopeKind; id: string }; clientName?: string; ownerId: string; visibility: 'private' | 'scope' | 'shared'; publishedVersionId: string | null; active: boolean; updatedAt: string; team?: TeamPattern; projectId?: string }
export interface WorkflowDraft { workflowId: string; revision: number; definition: unknown; layout: CanvasLayout; updatedAt: string }
export interface WorkflowPin { kind: 'workflow' | 'persona' | 'spec' | 'rule' | 'tool'; id: string; versionOrHash: string }
export interface WorkflowVersion { id: string; workflowId: string; number: number; contentHash: string; definition: WorkflowDefinition; pins: WorkflowPin[]; publishedAt: string; publishedBy: string }

export interface WorkflowClient { id: string; name: string }
export interface WorkflowClientsResponse { clients: WorkflowClient[] }
export interface WorkflowsResponse { workflows: WorkflowSummary[] }
export interface WorkflowResponse { workflow: WorkflowSummary; draft: WorkflowDraft; issues: ValidationIssue[] }
export interface WorkflowVersionsResponse { versions: Omit<WorkflowVersion, 'definition'>[] }
export interface WorkflowPublishResponse { version: Omit<WorkflowVersion, 'definition'>; issues: ValidationIssue[]; manifest: PermissionManifest; manifestHash: string; diff: ManifestDiff; approval: PublishApproval }
export interface NodeRegistryResponse { nodes: NodeInfo[] }

export type RunTrigger = 'manual' | 'webhook' | 'schedule' | 'sub-workflow' | 'event' | 'form';
export interface WorkflowRunListItem { id: string; status: string; startedAt: string; finishedAt: string | null; costUsd: number | null; failure: string | null; versionId: string; versionNumber: number | null; trigger: RunTrigger }
export interface WorkflowRunsResponse { runs: WorkflowRunListItem[]; nextCursor: string | null }

// tokens and costUsd: null where nothing recorded them; a persona step's come from its session.
export interface TraceStep { nodeId: string; visit: number; attempt: number; state: string; startedAt: string; ms: number | null; costUsd: number | null; tokens: { input: number; output: number } | null; error: string | null; sessionId: string | null; personaId?: string; exit?: string; received?: { key: string; from: string[]; truncated: boolean }[]; resumed?: boolean }
export interface TraceTotals { ms: number; costUsd: number | null; tokens: { input: number; output: number } | null }
// children: the runs this one started (a map's items or a sub-workflow), each with its own steps.
export interface RunTraceNode { runId: string; parentNodeId: string | null; workflowId: string; status: string; startedAt: string; finishedAt: string | null; steps: TraceStep[]; stepsMore: boolean; children: RunTraceNode[]; totals: TraceTotals; cut: boolean }
export interface RunTraceResponse { trace: RunTraceNode }
export interface RunTraceStepsResponse { steps: TraceStep[]; more: boolean }

export interface ExportChatSummary {
  documents: { id: string; title: string; chunks: number }[];
  guards: string[];
  retrieval: { cases: number; hits: number; hitRate: number | null; failing: string[] } | null;
  evalCases: number;
  abuseCases: number;
  modelHosts: string[];
  disclosure: boolean;
  scan: { secrets: string[]; personal: string[] };
  problems: string[];
  // The bundle also answers on the client's own Telegram bot.
  telegram?: boolean;
}
export interface ExportSummary {
  version: { id: string; number: number; contentHash: string; published: boolean };
  steps: { id: string; type: string }[];
  secrets: { name: string; usedBy: string[] }[];
  env: { name: string }[];
  hosts: string[];
  evals: { included: boolean; cases: number };
  notIncluded: string[];
  audience: string;
  release: number;
  keyId: string | null;
  deploy: { files: boolean; note: string | null };
  chat: ExportChatSummary | null;
}
export interface WorkflowExportResponse { exportId: string; path: string; files: string[]; summary: ExportSummary; publicKey: string }
export interface WorkflowImportResponse { importId: string; workflowId: string; created: { kind: string; id: string }[]; skipped: { kind: string; id: string }[]; draft: true; needs: WorkflowNeed[] }

export type TemplateCategory = 'business-ops' | 'software-delivery' | 'content-research' | 'ops-monitoring' | 'persona-team';
// team: a team template, used through POST /api/workflows/from-team with the personas the person picks.
export interface WorkflowTemplateInfo { id: string; title: string; summary: string; category: TemplateCategory; steps: number; needs: string[]; team?: { pattern: TeamPattern; minPersonas: number; maxPersonas: number }; loop?: true; sdlc?: true }
export interface WorkflowTemplatesResponse { templates: WorkflowTemplateInfo[] }

// review: a marked place an import could not convert, todo.nN, which the person replaces.
// persona: a step names a persona this computer does not have; service is its id.
export interface WorkflowNeed { kind: 'profile' | 'connection' | 'secret' | 'review' | 'persona'; label: string; service?: string; nodeId?: string; pointer: string }
export interface WorkflowDraftCost { calls: number; promptChars: number; replyChars: number; cloud: boolean }
export interface DraftFromPromptResponse extends WorkflowResponse { needs: WorkflowNeed[]; explanation: string; attempts: number; cost: WorkflowDraftCost }
// starts: a message to it starts a run of a project loop instead of a conversation.
export interface WorkflowChatTarget { id: string; name: string; starts?: boolean }
export interface WorkflowChatTargetsResponse { workflows: WorkflowChatTarget[] }

export interface WorkflowRemovalPreview { runs: number; running: number }
// personaIds in order: the pipeline's order, the maker then the checker, or the manager then its workers.
// rounds: the review loop's rounds, or the manager's turns; the server's default when left out.
export interface WorkflowFromTeamRequest { name: string; pattern: TeamPattern; personaIds: string[]; rounds?: number; projectId?: string }
export interface WorkflowTeam { id: string; name: string; pattern: TeamPattern; personaIds: string[]; projectId: string | null; published: boolean; active: boolean; updatedAt: string }
export interface WorkflowTeamsResponse { teams: WorkflowTeam[]; limits: { members: number; rounds: number; turns: number } }

// One thing an agent, the MCP server or the CLI can call; unavailable says why it cannot be used now.
export interface ActionDescriptorDto { id: string; title: string; summary: string; inputSchema: Record<string, unknown>; needs: readonly string[]; risk: 'send' | 'delete' | 'share' | 'pay' | 'publish' | null; untrusted?: true; unavailable?: string; exposed?: boolean }
// exposeEnabled: whether actions may be offered to ERZA's MCP tool server at all (ACC_ACTION_EXPOSE_ENABLED).
export interface ActionsResponse { actions: ActionDescriptorDto[]; exposeEnabled?: boolean }

// cards: goes over the board's ready cards; items: goes over other items; per-item: started by a loop for each item; once: one run.
export type ProjectWorkflowRole = 'cards' | 'items' | 'per-item' | 'once';
export interface ProjectWorkflow { id: string; name: string; chatStart: boolean; openRunId: string | null; role: ProjectWorkflowRole; partOf: string | null; steps: string[]; lastRun: { status: string; at: string } | null }
export interface ProjectWorkflowsResponse { workflows: ProjectWorkflow[] }
export type RunItemStatus = 'done' | 'failed' | 'cancelled' | 'blocked' | 'skipped' | 'running';
export interface RunItem { index: number; label: string | null; status: RunItemStatus; runId: string | null; costUsd: number | null; error: string | null; cardId: string | null; attempts?: number }
export interface RunItemsResponse { items: RunItem[]; next: string | null }
