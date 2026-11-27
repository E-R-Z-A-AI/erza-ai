import type { TaskKind } from '../../../../../contracts/api.ts';
import type { BrowserActStep } from '../../../../../contracts/browser.ts';
import type { AgentTool, AnswerFormat, Guard, Knowledge } from '../../../../../contracts/workflow-agent.ts';
import type { ValidationIssue, WorkflowDefinition, WorkflowVersion } from '../../../../../contracts/workflows.ts';
import type { CodeLimits, CodeRunResult, CodeStepSpec } from '../../executor/index.ts';
import type { DecisionAnswer, DecisionQuestion } from '../../models/index.ts';
import type { Actor, Scope } from '../../access/index.ts';
import type { ExpressionLanguage } from '../expression/port.ts';
import type { RuleLimits } from '../agent/guard-rules.ts';
import type { DynamicBindings } from './dynamic-port.ts';
import type { ProjectBindings } from './project-port.ts';
import type { FlowBindings } from './flow-port.ts';
import type { ModelPart, WorkflowFiles } from '../../files/index.ts';
import type { FileRef } from '../../../../../contracts/files.ts';
import type { ModelPolicy } from '../agent/fallback.ts';

export interface EngineLimits { leaseMs: number; stepLimit: number; stepTimeoutMs: number; approvalWaitMs?: number; approvalWaitMaxMs?: number; expressionSteps: number; eventPage: number; templateChars?: number; tokenFlushMs?: number; tokenFlushChars?: number; expectsScan?: number; keepOutputChars?: number; stateSteps?: number; maxDrivers?: number; errorChars?: number }
export type RunId = string;
export type RunStatus = 'pending' | 'running' | 'waiting' | 'finished' | 'failed' | 'cancelled';
export const TERMINAL: readonly RunStatus[] = ['finished', 'failed', 'cancelled'];

export interface TriggerRef { kind: 'manual' | 'schedule' | 'webhook' | 'event' | 'form'; id: string | null }
// What a child run started for one item of a map knows of its item.
// rootRunId: set on a run nested under an item, the item's own run, whose copy and branch it shares.
export interface RunItemFacts { index: number; label: string | null; parallel: boolean; cardId?: string; writes?: string[]; rootRunId?: string }
// attended is decided by RunService.start alone, never by a definition, an input or an agent.
// singleKey: set on a root run of a singleRun workflow; one open run per key is held by a unique index.
export interface RunOptions { scope: Scope; runAs: Actor['id']; trigger: TriggerRef | null; idempotencyKey?: string; projectId?: string; reserveUsd?: number; parentRunId?: RunId; parentNodeId?: string; stopAfter?: string; attended?: boolean; item?: RunItemFacts; singleKey?: string }

export type InterruptAnswer = 'approve' | 'reject' | 'edit' | 'answer';
export interface InterruptDecision { interruptId: string; kind: InterruptAnswer; value?: unknown; by: string }
// A system wait: nobody answers it. The run goes on when the time comes or the run it started has ended.
export type Waits = { kind: 'timer' } | { kind: 'run'; runId: RunId } | { kind: 'children' } | { kind: 'event' };
export interface Interrupt {
  id: string;
  question: string;
  allowed: InterruptAnswer[];
  timeoutMs: number | null;
  timeoutDecision: InterruptDecision | null;
  waits?: Waits;
  // An approval of agent tools the author lets the person approve for a while: the hours, set by the step's own policy.
  remember?: { hours: number; key?: string };
  // Set when approving makes something happen outside ERZA: the sentence that says what.
  risk?: string;
}

export type EngineEventBody =
  | { kind: 'run-started' } | { kind: 'run-finished'; output: unknown } | { kind: 'run-failed'; reason: string } | { kind: 'run-cancelled'; reason: string }
  | { kind: 'node-started'; nodeId: string } | { kind: 'node-finished'; nodeId: string; costUsd: number | null; ms: number; unsure?: string }
  | { kind: 'node-failed'; nodeId: string; reason: string }
  | { kind: 'expects'; nodeId: string; checks: { what: string; ok: boolean }[] }
  | { kind: 'done-when'; nodeId: string; doneWhen: string; result: DoneWhenVerdict['result']; reason: string; costUsd: number | null; output?: string }
  | { kind: 'token'; nodeId: string; text: string } | { kind: 'tool'; nodeId: string; name: string; phase: 'start' | 'end' }
  | { kind: 'route'; nodeId: string; visit: number; case: string; reason: string; costUsd: number | null }
  | { kind: 'guard'; nodeId: string; guardId: string; on: 'input' | 'output' | 'check'; outcome: 'passed' | 'sanitized' | 'failed' | 'retried'; reason: string; costUsd: number | null }
  | { kind: 'interrupt'; nodeId: string; interrupt: Interrupt }
  | { kind: 'model-attempt'; nodeId: string; profileId: string; ok: boolean; skipped?: 'policy'; reason: string };
export type EngineEvent = { seq: number; at: string } & EngineEventBody;
export type StepEmitted = Extract<EngineEventBody, { kind: 'token' | 'tool' | 'guard' | 'route' | 'model-attempt' }>;

export interface RunState {
  id: RunId;
  workflowId: string;
  versionId: string;
  adapter: string;
  status: RunStatus;
  input: unknown;
  output: unknown;
  failure: string | null;
  values: Record<string, unknown>;
  openInterrupts: (Interrupt & { nodeId: string })[];
  steps: { nodeId: string; attempt: number; state: string; costUsd: number | null; ms: number | null; error: string | null }[];
  // Who the run acts as and under which limits, for the badge on the run and its steps.
  runsAs?: { actor: string; scope: { kind: string; id: string }; policyTier: PolicyTier };
  // Sum of the priced steps; null while none is priced.
  costUsd: number | null;
  // Finished steps whose price is unknown, so costUsd is at least that much.
  unpricedSteps?: number;
  stepsTotal?: number;
  lastSeq: number;
  startedAt: string;
  finishedAt: string | null;
}

// The external handle a runtime step keeps, so a restart can reattach or report it.
export interface DoneWhenVerdict { result: 'met' | 'unmet' | 'unchecked'; reason: string; costUsd: number | null }
export interface GuardSettings { limits: RuleLimits; threshold: number; checkPrompt: string; retryPrompt: string }
export type PolicyTier = 'open' | 'restricted' | 'local-only';
// received: the keys a persona step was handed and who wrote them, never their text.
// capUsd: the most this step's session was granted, counted while it runs. earlier: sessions this step's auto-retry replaced.
export interface RuntimeStepHandle { sessionId: string; profileId: string; worktree: string | null; personaId: string | null; exitReason: string | null; transcriptRef: string; received?: { key: string; from: string[]; truncated: boolean }[]; capUsd?: number; earlier?: string[]; resumed?: boolean }

export interface StepRequest {
  runId: RunId;
  nodeId: string;
  attempt: number;
  scope: Scope;
  runAs: string;
  projectId: string | null;
  // A person started this run by hand, so a step may ask them; any other trigger runs with nobody to ask.
  attended?: boolean;
  parentRunId?: RunId;
  item?: RunItemFacts;
  // How long an agent's request in this step waits for the person (approvalWaitMinutes, held to the configured maximum).
  approvalWaitMs?: number;
  signal: AbortSignal;
  emit: (event: StepEmitted) => void;
}
// from: the nodes that write the key; text is cut at the binding's handoffChars.
export interface Handoff { key: string; from: string[]; text: string; truncated: boolean }
// The binding writes input and handoff into the prompt, fenced as data.
// asks: personas the step's session may ask for an opinion, as read-only advisors. dispatch: member personas the lead may hand work to, as configured; the binding holds it to ERZA's limits.
export interface DispatchRequest { members: { personaId: string; writes?: string[]; ownLimits?: boolean }[]; maxParallel?: number; maxTasks?: number; isolate?: boolean }
export interface RuntimeStepRequest extends StepRequest { personaId: string; prompt: string; input?: unknown; handoff?: Handoff[]; asks?: string[]; dispatch?: DispatchRequest; continueFrom?: string; onHandle: (handle: RuntimeStepHandle) => void }
// parts: attached files as model content; json: ask the provider for JSON mode, the step still checks the answer itself.
export interface ModelStepRequest extends StepRequest { profileId: string; prompt: string; system?: string; parts?: ModelPart[]; json?: true }
export interface DecideStepRequest extends StepRequest { state: unknown; questions: Record<string, DecisionQuestion> }
export interface AgentApproval { approvalId: string; connection: string; tool: string; args: unknown; grantKey?: string }
// What a paused agent loop keeps in the run so it can continue, here or after a restart: plain data only.
export interface AgentState { messages: unknown[]; turns: number; pending: AgentApproval[]; spentUsd?: number | null }
export interface AgentResume { state: AgentState; decision: InterruptDecision }
export interface AgentUsage { inputTokens: number; outputTokens: number }
// What an agent step is given besides model, prompt and tools; each part is optional so a step that sets none runs as it always did.
export interface AgentSettings {
  knowledge?: Knowledge[];
  memory?: { conversationWindow: number | null; erza: { read: boolean; write: 'off' | 'offer' } };
  guards?: Guard[];
  maxUsd?: number;
  defaultApproval?: 'risky' | 'always' | 'never';
  remember?: { ttlHours: number } | null;
  // Off only when the step says so: the read-document tool goes with any knowledge source.
  readDocuments?: boolean;
  answer?: AnswerFormat;
  unsure?: boolean;
}
// executor: a node that lets routing pick among profileIds, which must be the profiles the version's manifest already lists; it never adds one.
export interface AgentExecutor { mode: 'fixed' | 'auto'; kind?: TaskKind; minTier?: string; profileIds: string[] }
export interface AgentStepRequest extends StepRequest { workflowId: string; profileId: string; executor?: AgentExecutor; prompt: string; tools: AgentTool[]; maxTurns?: number; settings?: AgentSettings; resume?: AgentResume }
export type AgentStepOutput = (StepOutput & { value?: unknown; unsure?: string } | { park: { state: AgentState; question: string; risk?: string; remember?: { hours: number } }; costUsd: number | null }) & { usage: AgentUsage[] };
export interface CodeStepRequest extends StepRequest { spec: Omit<CodeStepSpec, 'limits'> & { limits: Partial<CodeLimits> }; inputs: unknown }
export interface CardRequest extends StepRequest { status: 'todo' | 'doing' | 'done'; title?: string }
export interface StepOutput { text: string; costUsd: number | null; tokens?: AgentUsage }
// A literal is text from the definition, where {{secret.NAME}} resolves; a value was computed from run state and is never read for secrets.
export type Field = { literal: string } | { value: unknown };
// save: the answer is stored as a file and body is its FileRef; upload: a stored file is the request body.
export interface HttpStepRequest extends StepRequest { method: string; url: Field; headers: Record<string, Field>; body?: Field; timeoutMs?: number; save?: { maxBytes?: number; name?: string }; upload?: { file: FileRef; as: 'raw' | 'multipart'; field?: string } }
export interface HttpStepResult { status: number; ok: boolean; headers: Record<string, string>; body: unknown }
export interface ToolStepRequest extends StepRequest { connectionId: string; tool: string; arguments: Record<string, Field>; approved: boolean }
export type ToolStepResult = { kind: 'done'; result: unknown } | { kind: 'needs-approval'; question: string; remember?: { hours: number; key: string }; risk?: string };
export interface ServiceStepRequest extends StepRequest { workflowId: string; connectionId: string; service: string; action: string; input: Record<string, Field>; approved: boolean }
// scope is for the policy check the engine makes before the browser opens; the runner may ignore it.
// profile, actions, approved: a Browser actions step; approved is the one action the person allowed when it waited.
export interface BrowserStepRequest { scope: Scope; projectId: string | null; runId: string; nodeId: string; url: string; waitFor?: string; extract: 'text' | 'links' | 'snapshot'; screenshot: boolean; timeoutMs?: number; profile?: string; actions?: BrowserActStep[]; approved?: { index: number; summary: string; profile?: boolean } }
// needs: an action that waits for the person; the step parks on it.
export interface BrowserStepResult { url: string; title: string; status: number | null; content: string; screenshot?: Buffer; needs?: { index: number; summary: string; profile?: boolean } }
export type BrowserRun = (request: BrowserStepRequest, signal: AbortSignal) => Promise<BrowserStepResult>;
export type StepKind = 'runtime' | 'model' | 'card' | 'code' | 'tool' | 'http' | 'service' | 'notify' | 'agent' | 'workflow' | 'knowledge' | 'file' | 'browser' | 'project';
// The file store and what reads and writes through it; absent unless ACC_WORKFLOW_FILES is on, and never in the exported runner.
export type FileBindings = WorkflowFiles;
export interface GateRequest { kind: StepKind; tool?: string; toolKey?: string; runId: RunId; nodeId: string; scope: Scope; projectId: string | null; personaId?: string; profileId?: string }

// What the engine runs a step with. ERZA supplies it, so a step is the same on every adapter.
export interface RuntimeBindings {
  runtime(request: RuntimeStepRequest): Promise<StepOutput>;
  model(request: ModelStepRequest): Promise<StepOutput>;
  // Absent where no decisions model can be reached: a typed-question step then fails with that reason. threshold is the default belief a yes or a choice needs.
  decide?: { ask(request: DecideStepRequest): Promise<Record<string, DecisionAnswer>>; threshold: number };
  // Absent where no MCP connections are reachable: an agent step then fails with that reason.
  agent?(request: AgentStepRequest): Promise<AgentStepOutput>;
  // No step calls it; optional so older adapters still type-check.
  card?(request: CardRequest): Promise<void>;
  // Absent where no sandbox is configured: a code step then fails with that reason.
  code?(request: CodeStepRequest): Promise<CodeRunResult>;
  // Absent where no MCP connections or vault exist: the step then fails with that reason.
  tool?(request: ToolStepRequest): Promise<ToolStepResult>;
  http?(request: HttpStepRequest): Promise<HttpStepResult>;
  // Absent where the agent browser is off: a browser.page step then fails with that reason.
  browser?: BrowserRun;
  // Absent where no service connections exist: the step then fails with that reason.
  service?(request: ServiceStepRequest): Promise<ToolStepResult>;
  // before_step of the policy middleware: a reason refuses the step, and a refusal ends the run.
  gate(request: GateRequest): Promise<string | null>;
  // Absent in an engine that has no manifest: a question for a person before a step or tool can send data out after untrusted text was read; null when it may go on.
  threeWay?(request: GateRequest): Promise<string | null>;
  // Absent in an engine that has no manifest: records that untrusted text entered the run, after a step with untrusted output, or before an agent tool that reads from outside.
  // Absent in an engine that has no manifest: why a step may not ask a person, when its version was not approved to.
  parkRefusal?(ref: { runId: string; nodeId: string }): Promise<string | null>;
  taint?(ref: { runId: string; nodeId: string }, tool?: StepKind): Promise<void>;
  // Absent where no checker can run: a step with a done-when line then fails as unchecked.
  doneWhen?(request: { doneWhen: string; output: string; request: StepRequest; profileId?: string }): Promise<DoneWhenVerdict>;
  flow?: FlowBindings;
  // Absent while ACC_WORKFLOW_PROJECT_NODES is off and in the exported runner: the project, kit and board steps then fail.
  project?: ProjectBindings;
  dynamic?: DynamicBindings;
  // The limits and prompts the guards of an agent and the guard step read, from settings.
  guard?: GuardSettings;
  files?: FileBindings;
  // Records a transform refused by a hard limit: ids, the kind of refusal and sizes, never source, input or result.
  transformRefused?(r: { runId: string; nodeId: string; failure: string; ms: number; inputBytes: number }): void;
  // Absent where no webhook caller can wait: a reply step then fails. The largest reply body, in bytes.
  replyBytes?: number;
  // The longest state value a persona step is handed; absent, nothing is cut.
  handoffChars?: number;
  // Absent where the engine has no model settings: a model step then tries one profile and cannot ask for a structured answer.
  modelPolicy?: ModelPolicy;
  lang: ExpressionLanguage;
}

export interface CompiledWorkflow { workflowId: string; versionId: string; adapter: string; definition: WorkflowDefinition; bindings: RuntimeBindings }

export interface EnginePort {
  readonly id: string;
  validate(def: WorkflowDefinition): ValidationIssue[];
  compile(version: WorkflowVersion, bindings: RuntimeBindings): Promise<CompiledWorkflow>;
  start(compiled: CompiledWorkflow, input: unknown, opts: RunOptions): Promise<RunId>;
  // The decision was already claimed by ERZA; an adapter only continues the run with it.
  resume(runId: RunId, decision: InterruptDecision): Promise<void>;
  cancel(runId: RunId, reason: string): Promise<void>;
  // Continues a run whose process died, from the stored rows alone; the version must be compiled first.
  recover(runId: RunId): Promise<void>;
  state(runId: RunId): Promise<RunState>;
  // The events after fromSeq (0 for all), in order.
  events(runId: RunId, fromSeq: number): AsyncIterable<EngineEvent>;
}
