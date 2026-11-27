import type { Audit } from '../../../shared/audit.ts';
import type { Config } from '../../../shared/config.ts';
import { egressFetch } from '../../../shared/net-guard/index.ts';
import { WORKFLOW_ENGINES } from '../../../shared/config/workflow-engine.ts';
import type { DatabaseProviders } from '../../../shared/infrastructure/database/index.ts';
import type { PolicyStore, SecretVault } from '../../access/index.ts';
import { CodeReceipts, DockerCodeSandbox, runCodeStep, type CodeSandbox } from '../../executor/index.ts';
import type { AppEvent } from '../../events/index.ts';
import { sendNote } from '../../inbox/index.ts';
import { loadCatalog, priceOf, type DecisionService } from '../../models/index.ts';
import type { KnowledgeSource } from '../../knowledge/index.ts';
import { offerMemory, type MemoryStore, type ProposalQueue } from '../../memory/index.ts';
import type { McpConnections } from '../../mcp/index.ts';
import { triggerRefusal, type ProjectRecord } from '../../projects/index.ts';
import type { ResolvedProfile, SessionManager } from '../../sessions/index.ts';
import type { MemoryKind } from '../../../../../contracts/api.ts';
import { closeTransforms, workflowCel } from '../expression/configured.ts';
import type { WorkflowStore } from '../store.ts';
import type { Scope } from '../../access/index.ts';
import { TERMINAL, type EnginePort, type FileBindings, type RuntimeBindings, type StepRequest } from './port.ts';
import { KitStore } from '../agent/kit-store.ts';
import { schemaRule } from '../agent/guard-schema.ts';
import { checkDoneWhen } from '../agent/done-when.ts';
import { agentStep, type AgentStepDeps } from './agent-step.ts';
import { GrantStore } from './grant-store.ts';
import type { ProfileModels } from './model-provider.ts';
import { dynamicBindings } from './dynamic-wiring.ts';
import { flowBindings } from './flow-wiring.ts';
import { projectBindings, type ProjectSources } from './project-wiring.ts';
import { runBranchName } from './run-branch.ts';
import { itemCopy } from './item-copy.ts';
import type { Isolation } from '../../isolation/index.ts';
import { browserStep } from './browser-step.ts';
import { egressRefusal, httpStep } from './http-step.ts';
import { hostOf } from '../../../shared/place.ts';
import { mcpStep, type McpStepDeps } from './mcp-step.ts';
import { decideStep } from './decide-step.ts';
import { modelStep } from './model-step.ts';
import { OwnRunner } from './own/runner.ts';
import { policyAsk, policyGate, policyTier, spendStop } from './policy-gate.ts';
import { ManifestGuard } from '../permissions/guard.ts';
import { taintStore } from '../permissions/taint.ts';
import { runBudget } from './run-budget.ts';
import { itemRetry } from './item-retry.ts';
import { RunStore } from './run-store.ts';
import { WorkflowTriggers } from '../triggers/index.ts';
import { runProcess } from '../../../shared/process.ts';
import { RunService } from './service.ts';
import { serviceStep, signedRequestStep } from './service-step.ts';
import { sessionStep, type SessionStepDeps } from './session-step.ts';
import type { ServiceCalls } from '../../connections/index.ts';
import type { ToolDeps } from '../agent/tools/index.ts';

// knowledge: filled by the app once the knowledge sources exist.
export interface WorkflowRuns { serviceCall?: NonNullable<RuntimeBindings['service']>; service: RunService; runs: RunStore; kits: KitStore; grants: GrantStore; triggers: WorkflowTriggers; engine: EnginePort; gate: RuntimeBindings['gate']; model: RuntimeBindings['model']; knowledge: { sources: () => KnowledgeSource[] }; retryItem: ReturnType<typeof itemRetry>; close: () => Promise<void>; reap: () => Promise<void> }

export interface WiringDeps {
  config: Config;
  scope: Scope;
  databases: DatabaseProviders;
  workflows: WorkflowStore;
  policies: Pick<PolicyStore, 'effective'>;
  sessions: Pick<SessionManager, 'create' | 'get' | 'cancel'>;
  projects: { get(id: string): ProjectRecord | undefined };
  personas: SessionStepDeps['personas'];
  retry?: SessionStepDeps['retry'];
  browser?: RuntimeBindings['browser'];
  // Absent while ACC_WORKFLOW_PROJECT_NODES is off.
  project?: ProjectSources;
  pick?: SessionStepDeps['pick'];
  team?: SessionStepDeps['team'];
  // Phase 2: item copies and the write-scope check; absent, parallel writing items are refused.
  isolation?: Pick<Isolation, 'prepare' | 'release' | 'runCopy' | 'throwaway' | 'ofRuns'>;
  scopeHolds?: SessionStepDeps['scopeHolds'];
  copyOnly?: SessionStepDeps['copyOnly'];
  routeProfile?: AgentStepDeps['routeProfile'];
  profiles: { resolve(id: string): ResolvedProfile | null };
  emit: (event: AppEvent) => void;
  on: (listener: (event: AppEvent) => void) => () => void;
  memory: MemoryStore;
  proposals: ProposalQueue;
  env: NodeJS.ProcessEnv;
  notes: { add(note: { title: string; message: string; projectId?: string | null }): void };
  providerKey: ProfileModels['providerKey'];
  authFailed?: ProfileModels['authFailed'];
  decisions: () => DecisionService | null;
  audit: Audit;
  connections: Pick<McpConnections, 'specs' | 'openTools'>;
  secrets: Pick<SecretVault, 'resolve'>;
  screen: McpStepDeps['screen'];
  services?: { calls: Pick<ServiceCalls, 'describe' | 'execute'> & Partial<Pick<ServiceCalls, 'signRequest'>>; placed?: (connectionId: string, projectId: string | null) => string | null; action?: ToolDeps['serviceAction'] };
  // Sandbox adapters by level; the Docker one when left out.
  sandboxes?: readonly CodeSandbox[];
  // Present only while ACC_WORKFLOW_FILES is on.
  files?: FileBindings & { removeRuns(runIds: string[]): Promise<number> };
}

// The one place the engine meets the rest of ERZA: sessions, agent profiles, policy and the event bus.
export function createWorkflowRuns(d: WiringDeps): WorkflowRuns {
  const { config } = d;
  const runs = new RunStore({ databases: d.databases, notify: d.emit, stateMaxBytes: config.workflowStateMaxBytes, removed: (ids) => void d.files?.removeRuns(ids).catch((e) => console.warn(`Files of removed runs were not all deleted: ${e instanceof Error ? e.message : String(e)}`)) });
  const lang = workflowCel(config);
  const limits = { leaseMs: config.workflowLeaseMs, stepLimit: config.workflowStepLimit, stepTimeoutMs: config.workflowStepTimeoutMs, approvalWaitMs: config.workflowApprovalWaitMs, approvalWaitMaxMs: config.workflowApprovalWaitMaxMs, expressionSteps: config.workflowExpressionSteps, eventPage: config.workflowEventPage, templateChars: config.workflowTemplateChars, tokenFlushMs: config.workflowTokenFlushMs, tokenFlushChars: config.workflowTokenFlushChars, expectsScan: config.workflowExpectsScan, keepOutputChars: config.workflowDoneWhenOutputChars, stateSteps: config.workflowStateSteps, maxDrivers: config.workflowMaxDrivers, errorChars: config.workflowErrorChars };
  const engine = new OwnRunner({ runs, lang, limits, projectPath: (id) => d.projects.get(id)?.path ?? null });
  const price = (model: string | null | undefined) => priceOf(loadCatalog(config).entries, model);
  const manifestGuard = new ManifestGuard({
    runOf: async (id) => { const r = await runs.get(id); return r ? { workflowId: r.workflowId, versionId: r.versionId, parentRunId: r.parentRunId } : null; },
    taint: taintStore(() => runs.database()), depth: config.workflowManifestDepth,
    view: (workflowId, versionId) => d.workflows.manifestOfVersion(workflowId, versionId), audit: d.audit, timeoutMs: config.workflowGuardTimeoutMs, privateHosts: config.egressPrivateHosts,
    projectHosts: (id) => d.projects.get(id)?.privateHosts ?? [],
  });
  const budget = runBudget({ runs, definition: async (workflowId, versionId) => (await d.workflows.version(workflowId, versionId)).definition, ceilingUsd: config.workflowTeamRunUsd, loopUsd: config.workflowLoopRunUsd, stepUsd: config.workflowTeamStepUsd, audit: d.audit });
  const asked = policyAsk({ policies: d.policies });
  const threeWay: NonNullable<RuntimeBindings['threeWay']> = async (r) => (await asked(r)) ?? manifestGuard.threeWay(r);
  const gate = policyGate({ policies: d.policies, runs, modelOf: (id) => d.profiles.resolve(id)?.model ?? null, guard: manifestGuard, notifyUrl: config.notifyUrl, budget: budget.refusal });
  const sandboxes = d.sandboxes ?? (config.codeSandboxLevels.includes(2) ? [new DockerCodeSandbox(config)] : []);
  const receipts = new CodeReceipts(config, d.audit);
  const knowledge = { sources: (): KnowledgeSource[] => [] };
  const grants = new GrantStore(() => runs.database());
  const kits = new KitStore({ databases: d.databases, nameChars: config.workflowNameChars, maxTools: config.workflowKitMaxTools });
  const providerEgress = async (r: StepRequest) => {
    const policy = await baseOf(r);
    return (url: string) => {
      const why = egressRefusal(url, policy);
      if (why) d.audit({ actor: 'app', area: 'workflows', action: 'egress refused', detail: `${r.runId}: ${r.nodeId} ${hostOf(url) ?? 'unreadable address'}`, outcome: 'refused' });
      return why && `A model call was refused: ${why}`;
    };
  };
  const modelBinding = modelStep({ profiles: d.profiles, env: d.env, providerKey: d.providerKey, authFailed: d.authFailed, ollamaTimeoutMs: config.probeTimeoutMs, price, maxTokens: config.workflowModelMaxTokens, egress: providerEgress });
  const baseOf = (r: { scope: Scope; projectId: string | null }) => d.policies.effective({ scope: r.scope, ...(r.projectId ? { projectId: r.projectId } : {}) });
  const policyOf = async (r: { scope: Scope; projectId: string | null; runId: string; nodeId: string }) => manifestGuard.policy(r, await baseOf(r));
  const secretFor = async (name: string, r: StepRequest) => { await manifestGuard.secret(name, r); return d.secrets.resolve(name, r.scope); };
  const guarded = egressFetch(config);
  const projectHosts = (id: string | null) => (id ? d.projects.get(id)?.privateHosts ?? [] : []);
  const httpBinding = httpStep({
    secret: secretFor, policy: policyOf,
    timeoutMs: config.workflowHttpTimeoutMs, maxTimeoutMs: config.workflowHttpMaxTimeoutMs, responseChars: config.workflowHttpResponseChars, fetchFn: guarded, fetchFor: (req) => egressFetch(config, projectHosts(req.projectId)),
    ...(d.files ? { files: d.files, maxFileBytes: config.filesMaxBytes } : {}),
  });
  const codeBinding: NonNullable<RuntimeBindings['code']> = async (r) => {
    const outside = await manifestGuard.codeRefusal(r, r.spec.grants);
    if (outside) throw new Error(outside);
    return runCodeStep(
    { sandboxes, receipts, policy: () => policyOf(r), secret: () => null, config, projectRoot: (id) => d.projects.get(id)?.path ?? null, privateHosts: projectHosts },
    { runId: r.runId, nodeId: r.nodeId, projectId: r.projectId },
    { ...r.spec, limits: { wallMs: config.codeSandboxWallMs, memoryMb: config.codeSandboxMemoryMb, outputBytes: config.codeSandboxOutputBytes, processes: config.codeSandboxProcesses, ...r.spec.limits } },
    r.inputs,
    );
  };
  const flow = flowBindings({
    limits: { foreachMax: config.workflowForeachMax, searchLimit: config.workflowSearchLimit, ragTopK: config.workflowRagTopK, ragMinScore: config.workflowRagMinScore, ragSnippetChars: config.workflowRagSnippetChars, ragQueryChars: config.workflowRagQueryChars, ragContextTurns: config.workflowRagContextTurns, ragNotFound: config.workflowRagNotFoundText, ragPrompt: config.workflowRagPrompt }, maxDepth: config.workflowSubworkflowDepth, runs, service: () => service,
    sources: () => knowledge.sources(), memory: d.memory, offer: (o) => offerMemory({ config, memory: d.memory, queue: d.proposals }, { ...o, kind: o.kind as MemoryKind }),
    notify: async (note: { title: string; message: string; projectId?: string | null }) => { if (config.notifyUrl) await sendNote({ url: config.notifyUrl, format: config.notifyFormat, timeoutMs: config.notifyTimeoutMs }, { title: note.title, message: note.message }, guarded); else d.notes.add(note); },
  });
  const serviceBinding = d.services ? serviceStep({ calls: d.services.calls, policy: policyOf, grants, rememberHours: config.workflowRememberMaxHours, ...(d.services.placed ? { placed: d.services.placed } : {}) }) : undefined;
  const signRequest = d.services?.calls.signRequest?.bind(d.services.calls);
  const signedBinding = signRequest ? signedRequestStep({ calls: { signRequest }, policy: policyOf, ...(d.services?.placed ? { placed: d.services.placed } : {}) }) : undefined;
  const guard = { limits: { regexChars: config.workflowGuardRegexChars, textChars: config.workflowGuardTextChars, schema: schemaRule }, threshold: config.workflowGuardThreshold, checkPrompt: config.workflowGuardCheckPrompt, retryPrompt: config.workflowGuardRetryPrompt };
  const asTool = {
    async describe(workflowId: string, scope: Scope) {
      const found = await d.workflows.get(workflowId).catch(() => null);
      if (!found?.workflow.publishedVersionId || found.workflow.scope.kind !== scope.kind || found.workflow.scope.id !== scope.id) return null;
      return { name: found.workflow.name, inputs: (await d.workflows.version(workflowId, found.workflow.publishedVersionId)).definition.inputs };
    },
    async runChild({ workflowId, input, req, signal }: { workflowId: string; input: Record<string, unknown>; req: StepRequest; signal: AbortSignal }) {
      const child = await flow.startChild({ workflowId, input, parent: { id: req.runId, scope: req.scope, runAs: req.runAs, projectId: req.projectId, nodeId: req.nodeId }, from: 'tool' });
      const until = Date.now() + config.workflowAgentChildTimeoutMs;
      for (;;) {
        const run = await runs.get(child);
        if (run && TERMINAL.includes(run.status)) {
          if (run.status !== 'finished') throw new Error(`The workflow ${run.status}${run.failure ? `: ${run.failure}` : '.'}`);
          return run.output;
        }
        if (signal.aborted || Date.now() > until) {
          await service.cancel(child, req.scope, 'The agent stopped waiting for it.').catch(() => {});
          throw new Error(signal.aborted ? 'Cancelled.' : `The workflow did not finish within ${Math.round(config.workflowAgentChildTimeoutMs / 1000)} seconds, so it was stopped; it may be waiting for an approval.`);
        }
        await new Promise((r) => setTimeout(r, config.workflowSessionPollMs));
      }
    },
  };
  const project = d.project ? projectBindings({ ...d.project, db: () => runs.database(), audit: d.audit, children: async (id) => (await runs.childrenOf(id)).map((c) => c.id), cardOf: async (id) => (await runs.get(id))?.item?.cardId ?? null, rootOf: async (id) => (await runs.get(id))?.item?.rootRunId ?? id, runBranch: (id) => runBranchName(config.boardBranchPrefix, config.workflowRunBranchSegment, id) }) : undefined;
  const copy = d.isolation ? itemCopy({ runs, isolation: d.isolation, prefix: config.boardBranchPrefix, segment: config.workflowRunBranchSegment, audit: d.audit }) : undefined;
  const iso = d.isolation;
  const runCopy = iso ? ({ runId, project, discard }: { runId: string; project: ProjectRecord; discard?: boolean }) => iso.runCopy(project, runBranchName(config.boardBranchPrefix, config.workflowRunBranchSegment, runId), discard) : undefined;
  const throwaway = iso ? async ({ runId, project, item }: { runId: string; project: ProjectRecord; item: boolean }) => iso.throwaway(project, item ? (await runs.get(runId))?.item?.rootRunId ?? runId : undefined) : undefined;
  const service: RunService = new RunService({
    runs, engine, grants, audit: d.audit, eventPage: config.workflowEventPage, engines: WORKFLOW_ENGINES, retention: { days: config.workflowRunRetentionDays, batch: config.workflowRetentionBatch, everyMs: config.workflowRetentionEveryMs },
    versions: { workflow: async (id) => (await d.workflows.get(id)).workflow, version: (workflowId, versionId) => d.workflows.version(workflowId, versionId) },
    mayRunAs: (actor, runAs) => runAs === actor.id,
    policyTier: async (r) => policyTier(await baseOf(r).catch(() => null)),
    bindings: {
      lang,
      ...(d.files ? { files: d.files } : {}),
      transformRefused: (r) => d.audit({ actor: 'app', area: 'workflows', action: 'transform.refused', detail: `run ${r.runId}, step ${r.nodeId}: ${r.failure}, ${r.ms} ms, ${r.inputBytes} bytes in`, outcome: 'refused' }),
      runtime: sessionStep({ sessions: d.sessions, projects: d.projects, personas: d.personas, pollMs: config.workflowSessionPollMs, slotWaitMs: config.workflowSessionSlotWaitMs, answerNudges: config.workflowAnswerNudges, labelChars: config.untrustedLabelChars, audit: d.audit, spend: { budget: budget.grant, release: budget.release, attended: config.attendedCeiling, unattended: config.unattendedCeiling }, ...(d.retry ? { retry: d.retry } : {}), ...(d.pick ? { pick: d.pick } : {}), ...(d.team ? { team: d.team } : {}), ...(copy ? { copy } : {}), ...(runCopy ? { runCopy } : {}), ...(throwaway ? { throwaway } : {}), ...(d.copyOnly ? { copyOnly: d.copyOnly } : {}), ...(d.scopeHolds ? { scopeHolds: d.scopeHolds } : {}), ...(config.workflowContinueSteps ? { earlier: (runId: string, nodeId: string) => runs.stepSession(runId, nodeId) } : {}), ...(project?.working ? { working: async (p, c, s, runId) => project.working!(p, c, s, await runs.sessionIds(runId)) } : {}) }),
      model: modelBinding,
      doneWhen: (r) => checkDoneWhen({ doneWhen: r.doneWhen, output: r.output, req: r.request, deps: { model: modelBinding, gate, profileId: config.workflowDoneWhenProfile || r.profileId || '', prompt: config.workflowDoneWhenPrompt, maxUsd: config.workflowDoneWhenMaxUsd, timeoutMs: config.workflowDoneWhenTimeoutMs, outputChars: config.workflowDoneWhenOutputChars } }),
      decide: decideStep({ service: d.decisions, threshold: config.workflowDecideThreshold }),
      ...(project ? { project } : {}),
      code: codeBinding,
      agent: agentStep({
        ...(d.routeProfile ? { routeProfile: d.routeProfile } : {}), profiles: d.profiles, env: d.env, providerKey: d.providerKey, authFailed: d.authFailed, ollamaTimeoutMs: config.probeTimeoutMs, price, mcp: d.connections, screen: d.screen, gate, egress: providerEgress, threeWay, taint: (r, tool) => manifestGuard.taint(r, tool),
        stop: spendStop({ policies: d.policies, runs, turnUsd: config.workflowAgentTurnUsd }), maxTokens: config.workflowModelMaxTokens, maxTurns: config.workflowAgentMaxTurns, lastTurnPrompt: config.workflowAgentLastTurnPrompt, repairPrompt: config.workflowAgentRepairPrompt, readChars: config.workflowAgentReadChars, argChars: config.eventSummaryChars,
        http: httpBinding, code: codeBinding, flow, kits, workflows: asTool, labelChars: config.untrustedLabelChars, request: { schemes: config.workflowRequestSchemes, bodyChars: config.workflowRequestBodyChars, patternChars: config.workflowRequestPatternChars }, ...(serviceBinding ? { service: serviceBinding } : {}), ...(d.services?.action ? { serviceAction: d.services.action } : {}), ...(signedBinding ? { signedRequest: signedBinding } : {}), outputChars: config.workflowToolOutputChars, maxUsd: config.workflowAgentMaxUsd, model: modelBinding, guard, grants, rememberMaxHours: config.workflowRememberMaxHours,
      }),
      tool: mcpStep({
        connections: d.connections, secret: secretFor, screen: d.screen, clientName: config.mcpClientName,
        policy: policyOf, outputChars: config.workflowToolOutputChars, previewChars: config.workflowApprovalPreviewChars, fetchFn: guarded,
      }),
      http: httpBinding,
      ...(d.browser ? { browser: browserStep({ run: d.browser, policy: policyOf }) } : {}),
      ...(serviceBinding ? { service: serviceBinding } : {}),
      gate,
      threeWay,
      taint: (r, tool) => manifestGuard.taint(r, tool),
      parkRefusal: (r) => manifestGuard.parkRefusal(r),
      flow,
      guard,
      replyBytes: config.workflowWebhookReplyBodyBytes,
      handoffChars: config.agentToolTextChars,
      modelPolicy: { repairPrompt: config.workflowAgentRepairPrompt, fallbackMax: config.workflowModelFallbackMax, fallbackStatus: config.workflowModelFallbackStatus, reasonChars: config.workflowAttemptReasonChars },
      dynamic: dynamicBindings({
        limits: { mapMax: config.workflowMapMax, mapConcurrency: config.workflowMapConcurrency, mapConcurrencyMax: config.workflowMapConcurrencyMax, routerContextChars: config.workflowRouterContextChars, itemLabelChars: config.workflowItemLabelChars, mapRolling: config.workflowMapRolling, chatReplyTimeoutMs: config.workflowChatReplyTimeoutMs, chatHistoryMax: config.workflowChatHistoryMax }, runs, service: () => service, flow, budgetLeft: budget.left,
      }),
    },
  });
  d.on((e) => { if (e.name === 'workflow-run-finished') void service.childEnded(e.runId).catch(() => {}); });
  const ended = project?.ended;
  if (ended) d.on((e) => {
    if (e.name !== 'workflow-run-finished') return;
    void runs.get(e.runId).then(async (run) => (run?.item?.cardId && run.projectId ? ended({ runId: run.id, projectId: run.projectId, cardId: run.item.cardId, outcome: e.outcome, reason: run.failure, sessions: await runs.sessionIds(run.id) }) : undefined)).catch(() => {});
  });
  const triggers = new WorkflowTriggers({
    scope: d.scope, runs, service: () => service, workflows: d.workflows, on: d.on, warn: (line) => console.warn(line),
    settings: { chainDepth: config.workflowTriggerChainDepth, inputChars: config.workflowTriggerInputChars, inboxMs: config.workflowInboxTriggerMs, inboxIdleMs: config.workflowInboxIdleMs, fileDebounceMs: config.workflowFileDebounceMs, fileBatchMs: config.workflowFileBatchMs, fileBatchMax: config.workflowFileBatchMax, fileIgnore: config.workflowFileIgnore, chatWaitMs: config.workflowChatWaitMs, chatPollMs: config.workflowSessionPollMs },
    projectPath: (id) => d.projects.get(id)?.path ?? null,
    changesRefused: (id) => triggerRefusal(config, 'changes', d.projects.get(id)),
    gitIgnored: async (root, relative) => (await runProcess(config.git, ['check-ignore', '-q', '--', relative], { cwd: root, timeoutMs: config.probeTimeoutMs, outputLimitChars: config.outputLimitChars })).exitCode === 0,
  });
  const retryItem = itemRetry({ runs, dynamic: { startChild: (r) => flow.startChild(r), budgetLeft: budget.left }, childEnded: (id) => service.childEnded(id), nudge: (id) => service.nudge(id), cancel: (id, scope, why) => service.cancel(id, scope, why), audit: d.audit });
  return { ...(serviceBinding ? { serviceCall: serviceBinding } : {}), service, runs, kits, grants, engine, gate, model: modelBinding, knowledge, triggers, retryItem, close: async () => {
    triggers.stop(); await Promise.all([...sandboxes.map((s) => s.close?.()), closeTransforms()]); }, reap: async () => { await Promise.all(sandboxes.map((s) => s.reap?.())); } };
}
