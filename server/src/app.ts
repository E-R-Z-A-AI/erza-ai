import path from 'node:path';
import { readText } from './shared/paths.ts';
import fs from 'node:fs';
import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { DocumentIndex, documentRoutes, documentsSource } from './features/documents/index.ts';
import { CostLedger, DocDrafts, KitJobs, KitNumbersService, kitNumbersRoutes, SessionPlaces, waitingProposals, WeeklyReports } from './features/kit-numbers/index.ts';
import { UsageCounter, usageCounterRoutes } from './features/usage-counter/index.ts';
import { AgentSandbox, loadMxc, sandboxRoutes } from './features/sandbox/index.ts';
import { AgentProfiles, agentRoutes, LOCAL_PREFIX, RUNTIME_ENDPOINT } from './features/agents/index.ts';
import { PersonaDirectory, PersonaPlacements, personaModel, personaRoutes, placementRoutes, PersonaStore, PersonaTestStore, testRoutes, tryRoutes } from './features/personas/index.ts';
import { ApiProviders, detectLocal, providerRoutes } from './features/api-providers/index.ts';
import { agentToolRoutes, denyToolRules, erzaToolsSpec } from './features/agent-tools/index.ts';
import { BROWSER_ASK_TOOL, createBrowser, type BrowserFeature } from './features/browser/index.ts';
import { assistantRoutes } from './features/assistant/index.ts';
import { ArtifactIndex, artifactRoutes, isSensitiveOnDisk, ReviewStore } from './features/artifacts/index.ts';
import { changesRoutes } from './features/changes/index.ts';
import { dashboardRoutes } from './features/dashboard/index.ts';
import { ApprovalStore, commandVerdict, evidenceReader, evidenceRoutes, sessionFiles, wentWrong } from './features/evidence/index.ts';
import { AuditLog, auditRoutes } from './features/audit/index.ts';
import { ActivityReader, createApprovalChannels, type ApprovalChannels } from './features/approval-channels/index.ts';
import { createOwnerChat } from './features/owner-chat/index.ts';
import { detectHarness, GATE_COMMAND_RULES, harnessRoutes, kitUpdates, OperationRunner, runInstallCommand, runWorkflowArgs, watchReportRefresh } from './features/harness/index.ts';
import { guideRoutes } from './features/guide/index.ts';
import { homeRoutes } from './features/home/index.ts';
import { readHeadSha } from './shared/git-head.ts';
import { EventBus, HeadWatcher, eventRoutes } from './features/events/index.ts';
import { InboxMarks, InboxNotes, inboxReader, inboxRoutes, type InboxRouteDeps } from './features/inbox/index.ts';
import { changedSinceBase, copyFinished, copyLimitItems, keepEvidence, gitRunner, integratedIn, integrator, Isolation, isolationRoutes, withIsolation } from './features/isolation/index.ts';
import { StagedOpener } from './features/staged-tasks/index.ts';
import { ScopeApprovals, scopeApprovalRoutes, scopeInboxItems } from './features/scope-approval/index.ts';
import { dataGuardRoutes } from './features/data-guard/index.ts';
import { EXECUTOR_RUNTIME, Executor, checkMcpCall, checkReadPaths, codeReadAllowed, executorRoutes, mcpProxyRoutes, proxySpecs, withExecutor } from './features/executor/index.ts';
import { sandboxProblem } from './shared/docker.ts';
import { folderWatch } from './shared/folder-watch.ts';
import { busyMessage, dataBoundary, installHint, lifecycleRoutes, machineProbes, runChecks, type BoundaryProvider, REPO_ROOT, targetOf, Updater, type VersionWatch } from './features/lifecycle/index.ts';
import { CheckRuns, evaluationRoutes, forgetKnowledgeIndex, IndexQueue, knowledgeIndexSource, KnowledgeEverything, knowledgeCardRoutes, knowledgeEverythingRoutes, knowledgeQueueRoutes, KnowledgeMap, ProjectCards, KnowledgeRetrieval, KnowledgeSearch, knowledgeRoutes, knowledgeSearchRoutes, readWorkspace } from './features/knowledge/index.ts';
import { openTerminal, setupRoutes, systemUntar } from './features/setup/index.ts';
import { egressFetch } from './shared/net-guard/index.ts';
import { connectionRoutes, createConnections, deliveryVerifier, serviceHookRoutes, servicePresets, type Connections } from './features/connections/index.ts';
import { McpBridge, McpCatalog, McpConnections, McpSignIn, mcpBridgeRoutes, mcpRoutes, projectMcp } from './features/mcp/index.ts';
import { MemoryImporter, MemoryProposer, MemoryStore, memoryRoutes, ProposalQueue } from './features/memory/index.ts';
import { AUTO_AGENT, isActiveSession, isRunningSession, MODEL_CATEGORIES, workPrefix, type SessionStatus } from '../../contracts/api.ts';
import { CliSessions, Ladder, LadderState, ladderRoutes } from './features/ladder/index.ts';
import { isLocal, loadCatalog, modelRoutes, ModelServices, priceOf, vendorModels } from './features/models/index.ts';
import { overviewRoutes, projectSummary } from './features/overview/index.ts';
import { PackService, packRoutes } from './features/packs/index.ts';
import { RestorePoints, restoreRoutes } from './features/restore/index.ts';
import { runCli, UserHarness, userHarnessRoutes } from './features/user-harness/index.ts';
import { AnswerRecords, answerQuestion, loadRouteRules, PersonalHandoffs, routeQuestion, type AnswerDeps, overviewBlock, personalAnswerRoutes, personalRoutes, personalToolRoutes, personalTools, projectFacts, type PersonalSources } from './features/personal/index.ts';
import { canonicalFolder, isPersonal, listProjectFiles, projectRoutes, triggerGate, scopeRoutes, scopeView, ProjectRegistry, readGitState, type ProjectRecord } from './features/projects/index.ts';
import { inboundRateGate, RateLimiter } from './shared/rate-limit.ts';
import { publicGate } from './shared/public-gate.ts';
import { ensureOwnJob, machineZone, scheduleRoutes, scheduleViews, Scheduler, type ScheduleEnv, classifyFailure } from './features/schedules/index.ts';
import { AccountCache, agentChoices, assistantPicker, autoEscalation, RoutingProposals, tierOfModel, personaPicker, planPicker, scheduleModel, profileRouter, cardSignals, AutoDecisions, autoOrders, classifyDomain, createWorkRouter, loadTaxonomy, RoutingPolicyStore, policyRoutes, routingRoutes, startStamper, TaskLog, type RouterDeps, type WorkRouter } from './features/routing/index.ts';
import { SessionSearch, sessionSearchRoutes, sessionSearchSource } from './features/session-search/index.ts';
import { newChatDefaults, SettingsService, settingsRoutes, projectValuesRoutes, type ModesOf } from './features/settings/index.ts';
import { runtimeRoutes, type Toolchain } from './features/runtimes/index.ts';
import { LaunchReview, runsRoutes } from './features/what-runs/index.ts';
import { autoHandoff, copyEnforced, enforcementOf, CommandRules, commandRuleRoutes, permissionsOf, permissionsRoutes, isProtected, personaMode, personaRefusal, screenRequest, sessionRoutes, SessionManager, startSession, StartGuard, type ProviderAdapter, HandoffRecords, renderRecord } from './features/sessions/index.ts';
import { MergeDrafts, reviseSkill, SavedSkillSets, skillChangeRefusal, SkillGrowDismissed, SkillIntent, SkillLibrary, SkillPins, SkillSources, projectSkills, skillHealth, skillRoutes, skillText } from './features/skills/index.ts';
import { kitSource, readTaskDetails, TaskInstructions, taskRoutes } from './features/tasks/index.ts';
import { streamRoutes, streamsAfterSession } from './features/streams/index.ts';
import { planProblem, planRoutes, PlanRuns } from './features/plans/index.ts';
import { ADVISOR_DENIES, TEAM_REFUSAL, teamRoutes, TeamRuns, withTeam, type TeamDeps, type TeamProfile } from './features/team/index.ts';
import { SpeechSetup, speechModels, voiceOptions, voiceRoutes } from './features/voice/index.ts';
import { createFileServices, fileRoutes, type FileServices } from './features/files/index.ts';
import { workspaceRoutes, Workspaces } from './features/workspace/index.ts';
import type { AssistantRouteResponse, PersonaDeniable, SessionRecord, SkillOrigin } from '../../contracts/api.ts';
import type { Config } from './shared/config.ts';
import { triggerSwitchedOff } from './shared/config/workflow-triggers.ts';
import { refreshPath, registryPaths, resolveExecutable } from './shared/executables.ts';
import { BODY_LIMIT_KEY, HttpError } from './shared/http.ts';
import { byPersonHere, cookieAuthed, guard, TOKEN_HEADER } from './shared/security.ts';
import { KeyVault } from './shared/vault.ts';
import { authorise, capabilityRoutes, limitsRoutes, LocalIdentity, localOwner, OwnerAuthoriser, PERSONAL_SCOPE, SecretVault, PolicyStore } from './features/access/index.ts';
import { routeAccess } from './route-access.ts';
import { Store } from './shared/store.ts';
import { authRoutes, BrowserAuth } from './features/auth/index.ts';
import { openBrowser } from './shared/open-browser.ts';
import { assistantDeps } from './assistant-context.ts';
import { sessionExtras } from './session-context.ts';
import { projectValuesOf, scopeRows } from './scope-rows.ts';
import { webShell } from './web-shell.ts';
import { DAY_MS } from './shared/time.ts';
import { DatabaseProviders } from './shared/infrastructure/database/index.ts';
import { BackgroundService, BackgroundStore, backgroundRoutes } from './features/background/index.ts';
import { GraphReader, graphMapRoutes, graphSource, graphToolRoutes, GraphService } from './features/graph/index.ts';
import { Board, boardRoutes, proposalInboxItems, SmartWatch, type SmartDeps, type SmartRole, CardStarts, KitAuto, KitImport, legacyItemRoutes, workExchangePort, readyReport } from './features/board/index.ts';
import { agileRoutes, cardChecker, createAgile, createRituals, chartRoutes, ChartsService, estimateRoutes, exchangeRoutes, GateService, guardStopsOf, iterationRoutes, ritualRoutes, SpecFiles, type Agile, type EstimateModel, type Rituals } from './features/agile/index.ts';
import { SampleWorkspace, sampleRoutes } from './features/sample/index.ts';
import { improvementDataOf, ImprovementService, ImprovementStore, improvementRoutes } from './features/improvement/index.ts';
import { TrialMarks, trialRoutes } from './features/trial/index.ts';
import { ExportService, Importer, exportRoutes, workflowExportOf } from './features/export/index.ts';
import { externalImportOf, externalImportRoutes, type ExternalImports } from './features/external-import/index.ts';
import { DeliveryService, DeliveryStore, deliveryRoutes } from './features/delivery/index.ts';
import { TERMINAL, heldVersionItems, type SessionStepTeam, approvalCards, approvalItems, workflowCel, chatHookRoutes, chatRoutes, draftRoutes, knowledgeSourceRoutes, resumeRoutes, createWorkflowRuns, runRoutes, projectWorkflowRoutes, toolRoutes, webhookRoutes, workflowAgentRoutes, workflowRoutes, workflowTeamRoutes, workflowLoopRoutes, workflowSdlcRoutes, checkDoneWhen, KitStore, Manifests, modelProblem, PublishGate, workflowTestRoutes, WorkflowRemoval, WorkflowStore, WorkflowTestStore, type ApprovalLook, type WorkflowRuns } from './features/workflows/index.ts';
import { actionRoutes, settlesAtEnd, catalogueDeps, egressRefusal, ExposureStore, formRoutesFor, inboundV2, workflowExposure, placementRefusal, placementSentence, runTrace, traceStepPage } from './features/workflows/index.ts';
import { scopeHolds, sessionUse } from './features/sessions/index.ts';

export interface AppDeps {
  config: Config;
  speech: SpeechSetup;
  teamDoneWhen?: TeamDeps['doneWhen'];
  token: string;
  openBrowser?: (url: string) => void;
  sandboxProblem?: () => Promise<string | null>;
  auth: BrowserAuth;
  workspaces: Workspaces;
  registry: ProjectRegistry;
  operations: OperationRunner;
  sessions: SessionManager;
  launchReview: LaunchReview;
  sessionSearch: SessionSearch;
  library: SkillLibrary;
  pins: SkillPins;
  skillSets: SavedSkillSets;
  sources: SkillSources;
  merges: MergeDrafts;
  dismissed: SkillGrowDismissed;
  connections: McpConnections;
  workflowSecrets: SecretVault;
  serviceConnections: Connections;
  mcpSignIn: McpSignIn;
  mcpBridge: McpBridge;
  catalog: McpCatalog;
  artifacts: ArtifactIndex;
  reviews: ReviewStore;
  memory: MemoryStore;
  proposals: ProposalQueue;
  proposer: MemoryProposer;
  importer: MemoryImporter;
  models: ModelServices;
  intent: SkillIntent;
  apiProviders: ApiProviders;
  audit: AuditLog;
  schedules: Scheduler;
  isolation: Isolation;
  restore: RestorePoints;
  packs: PackService;
  agents: AgentProfiles;
  personas: PersonaStore;
  personaDirectory: PersonaDirectory;
  personaTests: PersonaTestStore;
  accounts: AccountCache;
  router: WorkRouter;
  routerDeps: RouterDeps;
  personaPick: ReturnType<typeof personaPicker>;
  planPick: ReturnType<typeof planPicker>;
  routingProposals: RoutingProposals;
  assistantPick: ReturnType<typeof assistantPicker>;
  decisions: AutoDecisions;
  taskLog: TaskLog;
  inboxMarks: InboxMarks;
  inboxNotes: InboxNotes;
  approvals: ApprovalStore;
  handoffRecords: HandoffRecords;
  // Set by createApp, which owns the sources a chat's extras read; scheduled runs use the same ones.
  chatExtras: { current: ScheduleEnv['extras'] | null };
  databases: DatabaseProviders;
  // Null while ACC_WORKFLOW_FILES is off.
  files?: FileServices | null;
  policies: PolicyStore;
  graph: GraphService;
  background: BackgroundService;
  improvement: ImprovementService;
  board: Board;
  kitAuto: KitAuto;
  agile: Agile;
  rituals: Rituals;
  workflows: WorkflowStore;
  workflowRuns: WorkflowRuns;
  browser: BrowserFeature;
  // Filled by createApp, where sessions start with their extras: how a workflow step starts a team lead.
  stepTeam: { start?: NonNullable<SessionStepTeam>['start']; spent?: NonNullable<SessionStepTeam>['spent'] };
  approvalLook: () => Promise<ApprovalLook>;
  approvalChannels: ApprovalChannels;
  workflowExport: { service: ExportService; importer: Importer };
  externalImports: ExternalImports;
  delivery: DeliveryService;
  events: EventBus;
  heads: HeadWatcher;
  settings: SettingsService;
  handoffs: PersonalHandoffs;
  userHarness: UserHarness;
  ladder: Ladder;
  kit: { numbers: KitNumbersService; drafts: DocDrafts; weekly: WeeklyReports; jobs: KitJobs };
  usage: UsageCounter;
  sandbox: AgentSandbox;
  documents: DocumentIndex;
  toolchain: () => Promise<Toolchain>;
  // The bridge's own stop, for the stop route; tests leave it out.
  shutdown?: (reason: string) => void;
  // What the bridge started from, compared with its folder; with shutdown, it makes update and restart possible.
  version?: VersionWatch;
  // Set when the desktop app started this server: it, not the restart helper, starts the next one.
  shellRestart?: () => void;
}

// An agent's modes are its runtime's; no agent named means the first runtime, as a new chat picks it.
function runtimesInUse(config: Config, sessions: SessionManager, agents: AgentProfiles, personas: PersonaStore): Set<string> {
  const since = Date.now() - config.railRuntimeDays * DAY_MS;
  const chosen = [config.defaultAgent, ...personas.list().map((p) => p.profileId)].map((id) => (id ? agents.runtimeOf(id) : null));
  const recent = sessions.list().filter((s) => Date.parse(s.updatedAt) >= since).map((s) => s.provider);
  return new Set([...chosen, ...agents.ownRuntimes(), ...recent].filter((r): r is string => !!r));
}

const modesOf = (sessions: SessionManager, agents: AgentProfiles): ModesOf => (agent) => {
  const id = agent ?? sessions.adapters().find((a) => !a.profileOnly)?.descriptor.id;
  const runtime = id ? agents.resolve(id)?.runtime : undefined;
  return runtime ? sessions.descriptor(runtime)?.modes ?? null : null;
};

// Everything that holds state, built once over one store. The bridge and the tests share this wiring.
// environment: what config was loaded from, before saved settings; mirror: the live environment kept in step with them.
export function createServices(config: Config, store: Store, providers: ProviderAdapter[], environment: NodeJS.ProcessEnv, mirror?: NodeJS.ProcessEnv, fetchFn?: typeof fetch): Omit<AppDeps, 'token' | 'toolchain'> {
  const workspaces = new Workspaces(store);
  const registry = new ProjectRegistry(store, workspaces, config);
  const projects = () => registry.list();
  const audit = new AuditLog(config);
  const apiProviders = new ApiProviders(config, store);
  const outbound = fetchFn ?? egressFetch(config);
  const deliveryVault = new SecretVault(new KeyVault(config, store, undefined, undefined, 'delivery-secret-keys.json'));
  const mcpSignIn = new McpSignIn(config, store, new KeyVault(config, store, undefined, undefined, 'mcp-oauth-keys.json'), outbound);
  const agents = new AgentProfiles(config, store, providers, (id) => apiProviders.registry.get(id), (id) => apiProviders.registry.consent(id),
    async () => (config.agentDiscoverLocal ? detectLocal(apiProviders.registry.list(), apiProviders.presets, RUNTIME_ENDPOINT.codex!.protocols, config) : []), apiProviders.presets, (id) => apiProviders.keyOf(id));
  const sources = new SkillSources(store);
  let originOf: (file: string) => SkillOrigin | null = () => null;
  const library = new SkillLibrary(config, projects, () => sources.list(), (file) => originOf(file));
  // Sources are kept by real path; a pack folder that is already gone is removed by the path it was added under.
  const real = (dir: string) => { try { return canonicalFolder(dir); } catch { return dir; } };
  const packs = new PackService(config, store, {
    registerSkillRoot: (dir) => {
      const all = sources.list();
      if (!all.includes(real(dir)) && all.length >= config.skillSourceLimit) throw new HttpError(`At most ${config.skillSourceLimit} skill folders can be added; remove one under Skill folders first.`, 409);
      sources.add(dir);
      library.refresh();
    },
    unregisterSkillRoot: (dir) => { if (sources.remove(real(dir)) || sources.remove(dir)) library.refresh(); },
  }, audit.record);
  originOf = (file) => packs.originOf(file);
  const commandRules = new CommandRules(config, store, (projectId) => audit.snapshot({ projectId, area: 'approvals' }).rows, audit.record);
  audit.onRecord((row) => commandRules.note(row));
  const sessions = new SessionManager(config, store, providers, audit.record, (id) => registry.get(id)?.approvalPolicy, (id) => agents.resolve(id), commandRules, (id) => registry.get(id)?.trustedScripts === true);
  const sandbox = new AgentSandbox(config, {
    dataDir: config.dataDir, appRoot: path.resolve(import.meta.dirname, '..', '..'), load: loadMxc,
    codex: async () => (await providers.find((p) => p.descriptor.id === 'codex')?.sandboxReadiness?.()) ?? { available: false, backend: null, reason: 'Codex is not installed.' },
    projects: () => registry.list(),
  });
  sessions.setSandbox(sandbox.prepare);
  sessions.setProviderKey((id) => apiProviders.keyOf(id));
  const launchReview = new LaunchReview(config, registry, audit.record);
  sessions.setLaunchGate((projectId, study) => launchReview.gate(projectId, study));
  sessions.setSettingsReviewed((projectId) => { const p = registry.get(projectId); return p !== undefined && launchReview.state(p).state === 'reviewed'; });
  sessions.setFullAccess((projectId) => registry.get(projectId)?.fullAccess === true);
  sessions.setRunUnreadable((projectId) => registry.get(projectId)?.runUnreadable === true);
  sessions.setUnattendedAllow((projectId) => registry.get(projectId)?.unattendedAllow ?? []);
  sessions.setAutonomy((projectId) => registry.get(projectId)?.autonomy);
  sessions.setUnattendedWait((projectId) => config.workflowUnattendedWait && registry.get(projectId)?.unattendedWait === true);
  const personas = new PersonaStore(store, config);
  const personaDirectory = new PersonaDirectory(personas, config, new PersonaPlacements(store));
  if (personas.migrated) audit.record({ actor: 'app', area: 'agents', action: 'persona migrated', detail: `${personas.migrated} personas`, outcome: 'persona migrated' });
  sessions.setPersonaCap((id) => personas.get(id)?.budgetUsdPerMonth ?? null);
  const events = new EventBus();
  const databases = new DatabaseProviders(config);
  const policies = new PolicyStore({ config, databases, emit: (e) => events.emit(e), personaDenies: (id) => personas.get(id)?.denies });
  sessions.usePolicy(async (r) => {
    const p = await policies.effective({ scope: PERSONAL_SCOPE, projectId: r.projectId, personaId: r.persona?.id });
    // The tiers recorded on the session stay denied even when its persona is later edited or removed.
    return { deniedTiers: [...new Set([...p.deniedTiers, ...(r.persona?.denies ?? [])])], dataGuard: p.dataGuard, approvalRequired: p.approvalRequired, egressHosts: p.egressHosts };
  });
  // A turn's start is synchronous, so each project's cap is resolved ahead and kept; a stored policy change resolves it again.
  const stored = new Map<string, { cap: number | null; own: boolean; models: string[] | null }>();
  const resolveCaps = async () => { for (const p of registry.list()) { const s = await policies.storedOnly({ scope: PERSONAL_SCOPE, projectId: p.id }); stored.set(p.id, { cap: s.monthlyUsdCap, own: (await policies.get('project', p.id))?.monthlyUsdCap != null, models: s.allowedModels }); } };
  events.on((e) => { if (e.name === 'policy-changed' || e.name === 'project-added') void resolveCaps().catch((err: Error) => console.warn(`Monthly caps could not be resolved: ${err.message}`)); });
  void resolveCaps().catch(() => {});
  // A model the runtime picks itself cannot be checked against a list, so a list makes the choice explicit.
  sessions.useModelGate((id, model) => {
    const models = stored.get(id)?.models ?? null;
    if (models === null) return null;
    if (!models.length) return 'This project\'s policy allows no model, so no session can start here.';
    if (!model) return `This project's policy allows only ${models.join(', ')}; choose one of them for this session.`;
    return models.includes(model) ? null : `This project's policy does not allow ${model}; it allows ${models.join(', ')}.`;
  });
  // The setting is the default read live; a project's own value replaces it, and the ceiling above clamps either.
  sessions.setProjectCap((id) => { const setting = config.projectBudgetUsdPerMonth || null; const s = stored.get(id); const held = s?.cap ?? null; if (s?.own) return held; return setting === null ? held : held === null ? setting : Math.min(setting, held); });
  const heads = new HeadWatcher({ projects: () => registry.list(), head: async (folder) => readHeadSha(folder), intervalMs: config.headWatchMs }, events);
  sessions.onTurnStarting(async (r) => { events.emit({ name: 'session-started', projectId: r.projectId, sessionId: r.id }); });
  sessions.onTurnSettled((record, unattended) => {
    events.emit({ name: 'session-settled', projectId: record.projectId, sessionId: record.id, status: record.status, unattended, ...(record.scheduleId ? { scheduleId: record.scheduleId } : {}) });
    if (unattended) events.emit({ name: 'inbox-changed', projectId: record.projectId, ...(record.scheduleId ? { scheduleId: record.scheduleId } : {}) });
    void heads.check();
  });
  const operations = new OperationRunner(config);
  watchReportRefresh({ debounceMs: config.reportRefreshDebounceMs, on: (l) => events.on(l), project: (id) => registry.get(id), read: (id, root) => { operations.start(id, root, 'report'); } });
  const memory = new MemoryStore(config, () => events.emit({ name: 'memory-changed' }));
  const models = new ModelServices(config, store, audit.record, apiProviders);
  const speech = new SpeechSetup({ config, audit: audit.record, models: speechModels(config, models) });
  const proposals = new ProposalQueue(config);
  folderWatch.configure({ enabled: config.artifactWatch, max: config.artifactWatchMax, skip: config.artifactSkipDirs });
  const artifacts = new ArtifactIndex(config);
  const proposer = new MemoryProposer({ config, memory, queue: proposals, chat: () => models.chat(), chatCloud: () => models.status('chat').cloud, audit: audit.record, forAll: (id) => isPersonal(registry.get(id)), learner: (id) => { const p = personas.get(id); return p?.knowledge.learn ? p.identity.name : null; }, budget: async (id) => !(await background.chargeChat(id, 'memory proposal', models.status('chat').settings.model || null)) });
  const importer = new MemoryImporter({ config, queue: proposals, proposer, audit: audit.record });
  proposer.withdrawUnquoted();
  sessions.onTurnSettled((record, unattended) => { proposer.propose(record, unattended).catch(() => {}); });
  const board = new Board({
    config, databases, emit: (e) => events.emit(e), on: (l) => events.on(l), audit: audit.record,
    legacy: { projects: () => registry.list().map((p) => ({ id: p.id, items: p.items, itemCounter: p.itemCounter, adopted: p.boardAdopted === true })), backup: () => registry.backupBeforeBoard(), adopt: (id) => registry.adopt(id), expected: (id) => registry.rawItemCount(id) },
    active: (id) => { const s = sessions.get(id); return s !== undefined && isActiveSession(s.status); },
    session: (id) => sessions.list().find((s) => s.id === id), mirror: (id, items) => registry.setItems(id, items),
  });
  const settle = (id: string, status: SessionStatus, sweep = false) => { void board.settled(id, status, sweep).catch(() => {}); };
  new SmartWatch({ board, scope: PERSONAL_SCOPE, config, on: (l) => events.on(l), active: (id) => { const s = sessions.get(id); return s !== undefined && isActiveSession(s.status); }, session: (id) => sessions.list().find((s) => s.id === id), ready: () => databases.exists() }).start();
  sessions.onTurnSettled((record) => settle(record.id, record.status));
  // Sessions marked interrupted at load settled before the hook above existed, so their cards are settled here once.
  for (const s of sessions.list()) if (!isActiveSession(s.status)) settle(s.id, s.status, true);
  const sessionSearch = new SessionSearch(config, { list: () => sessions.list(), get: (id) => sessions.get(id) });
  sessions.onTurnSettled(() => { sessionSearch.sync().catch(() => {}); });
  const taskLog = new TaskLog(config);
  taskLog.limitWith((text) => classifyFailure(text)?.kind === 'limit');
  sessions.onTurnSettled((record) => taskLog.record(record));
  const accounts = new AccountCache(() => providers.filter((a) => !a.profileOnly), config.autoAccountCacheMs);
  models.subscriptionReady = (runtime) => accounts.get(runtime)?.signedIn === true;
  const routingPolicy = new RoutingPolicyStore(config);
  const routerDeps: RouterDeps = {
    config, policy: routingPolicy,
    choices: agentChoices({ config, profiles: () => agents.list(), sessions: () => sessions.list(), accounts, isLimit: (text) => classifyFailure(text)?.kind === 'limit' }),
    catalog: () => loadCatalog(config).entries,
    limits: (projectId) => ({ allowedModels: stored.get(projectId)?.models ?? null, monthlyUsdLeft: sessions.monthLeft(projectId), dayUsdLeft: sessions.dayLeft(projectId) }),
    personaRefusal: (personaId, profileId, mode) => {
      const d = sessions.descriptorFor(profileId);
      const denies = personas.get(personaId)?.denies ?? [];
      if (!d) return 'No such agent profile.';
      try { personaMode(d, mode, denies); } catch (e) { return (e as Error).message; }
      return personaRefusal(d, denies);
    },
    personaBudgetLeft: () => null,
    personaPlaced: (personaId, projectId) => personaDirectory.placements.placed(personaId, projectId),
    descriptor: (runtime) => sessions.descriptor(runtime),
    study: (projectId) => registry.get(projectId)?.study === true,
    consent: (profileId) => agents.resolve(profileId)?.refused ?? null,
    protects: (projectId, file) => { const root = registry.get(projectId)?.path; return root ? isProtected(file, root, config.protectedPaths) : false; },
    decisions: () => models.decisions(),
    chat: () => models.chat(),
    personaNames: (projectId) => personas.list().filter((p) => !projectId || personaDirectory.placements.placed(p.id, projectId)).map((p) => ({ id: p.id, name: p.name })),
    domain: (projectId, text) => { const kind = registry.get(projectId)?.kind; return kind ? classifyDomain(text, kind, loadTaxonomy(config).domains)?.id ?? null : null; },
    history: () => taskLog.read(true),
    audit: audit.record,
  };
  const router = createWorkRouter(routerDeps, taskLog);
  const routingProposals = new RoutingProposals(routerDeps, taskLog, (n) => { inboxNotes.add(n); });
  sessions.onTurnSettled(() => { try { routingProposals.check(); } catch { /* proposals are advice only */ } });
  const routeStep = profileRouter(router);
  const pickPersona = personaPicker(routerDeps, router);
  const pickPlan = planPicker(routerDeps, router);
  const autoRetry = autoEscalation({ deps: routerDeps, router, session: (id) => sessions.get(id), isLimit: (text) => classifyFailure(text)?.kind === 'limit', note: (n) => { inboxNotes.add(n); } });
  const onCard = cardSignals((sid, signal) => router.note(sid, signal), async (projectId, cardId) => (await board.cards.get(PERSONAL_SCOPE, projectId, cardId))?.sessionIds.at(-1));
  events.on((e) => { if (e.name === 'board-card-changed') onCard(e); });
  sessions.useRoutingStamp(({ project, profileId, model, text, extras }) => router.record({
    source: extras.routingSource ?? (extras.scheduleId ? 'schedule' : extras.origin === 'workflow' ? 'workflow-step' : extras.parentId ? 'team-task' : extras.handoffFrom ? 'handoff' : 'assistant'),
    projectId: project.id, attended: !extras.unattended && !extras.parentId, text, trusted: true, doneGate: Boolean(extras.doneWhen), ...(extras.teamWrites ? { writes: extras.teamWrites } : {}), ...(extras.persona ? { personaId: extras.persona.id } : {}),
    pinned: { by: 'definition', profileId, ...(model ? { model } : {}) }, legacy: { profileId, model },
  }));
  const restore = new RestorePoints({ config, audit: audit.record, activity: (id) => sessions.activity(id), busy: (id) => sessions.activeCount(id) > 0 });
  sessions.onTurnStarting(async (r) => { const project = registry.get(r.projectId); if (project) await restore.take(project, r); });
  const kitNumbers = new KitNumbersService(config, () => registry.list(), new CostLedger(config), new SessionPlaces(config));
  const cliRung = new CliSessions(config, sessions, (id) => registry.get(id));
  const ladder = new Ladder(config, new LadderState(store), audit.record, { local: () => models.chat(), api: () => models.chatFrom(config.ladderApi), cli: (projectId) => cliRung.gate(projectId) });
  const docDrafts = new DocDrafts(config, store, () => models.chat(), ladder);
  const weekly = new WeeklyReports(config, store, () => models.chat(), kitNumbers);
  const modes = modesOf(sessions, agents);
  const settings = new SettingsService({
    config, store, environment, mirror, audit: audit.record,
    bypassed: (c) => newChatDefaults(c, modes).dangerous,
    options: {
      ...voiceOptions,
      ACC_DEFAULT_AGENT: () => [{ value: AUTO_AGENT, label: 'Auto', note: 'Picks the agent from the request and what is ready, and shows its pick before sending.' },
        ...agents.snapshot().filter((p) => p.available).map((p) => ({ value: p.id, label: p.label, note: p.description }))],
      ACC_AUTO_ORDER: () => autoOrders(sessions.adapters().filter((a) => !a.profileOnly).map((a) => ({ id: a.descriptor.id, name: a.descriptor.name }))),
      ACC_DEFAULT_MODE: (env) => (modes(env.ACC_DEFAULT_AGENT || null) ?? []).map((m) => ({ value: m.value, label: m.label, note: m.note, ...(m.dangerous ? { dangerous: true } : {}) })),
    },
  });
  const documents = new DocumentIndex(config, (root) => artifacts.files(root, true).files, () => models.chat(), (call, work) => models.meter.run(call, work));
  const documentExists = (id: string) => {
    const at = id.indexOf(':');
    const project = at > 0 ? registry.get(id.slice(0, at)) : undefined;
    return !!project && documents.indexedFiles(project).includes(id.slice(at + 1));
  };
  const serviceConnections = createConnections({ config, store, secrets: new SecretVault(new KeyVault(config, store, undefined, undefined, 'connection-secret-keys.json')), fetchFn: outbound, warn: (m) => console.warn(m), files: () => files?.store ?? null, audit: audit.record });
  const kitsForManifest = new KitStore({ databases, nameChars: config.workflowNameChars, maxTools: config.workflowKitMaxTools });
  const manifests = new Manifests({
    audit: audit.record, backfill: config.workflowManifestBackfill, limits: { maxEntries: config.workflowManifestMaxEntries, depth: config.workflowManifestDepth },
    resolvers: {
      mcp: async (id) => { const found = (await connections.specs([id])).specs[0]?.spec; return found ? { hosts: found.transport === 'stdio' ? [] : [new URL(found.url).hostname.toLowerCase()] } : null; },
      service: (c) => { const f = serviceConnections.calls.reach(c.connection, c.service, c.action); return { host: f.host, risk: f.risk, scopes: f.scopes }; },
      kit: async (id) => (await kitsForManifest.get(id).catch(() => null))?.tools ?? null,
      doneWhenProfile: config.workflowDoneWhenProfile || undefined,
    },
  });
  const workflows = new WorkflowStore({ manifests, databases, lang: workflowCel(config), nameChars: config.workflowNameChars, errorsShown: config.workflowPublishErrorsShown, published: (workflowId, versionId) => events.emit({ name: 'workflow-published', workflowId, versionId }), refs: { profile: (id) => agents.resolve(id) !== null, model: (id) => modelProblem(agents, id), document: documentExists, service: (c) => serviceConnections.calls.problem(c.connection, c.service, c.action), decisions: () => models.decisions() !== null, triggers: triggerGate(config, registry), formMaxFields: config.formMaxFields, approvalWaitMaxMs: config.workflowApprovalWaitMaxMs, mapRolling: config.workflowMapRolling, roundsMax: config.workflowTeamRoundsMax, mapConcurrency: { default: config.workflowMapConcurrency, max: config.workflowMapConcurrencyMax }, advisor: (id) => { const p = personas.get(id); const d = p ? sessions.descriptorFor(p.profileId) : null; if (!p || !d) return `There is no persona "${id}" on an agent ERZA knows, so it cannot be asked.`; const why = personaRefusal(d, [...new Set([...p.denies, ...ADVISOR_DENIES])]); return why && `${p.name} cannot be asked: an asked persona only reads, and ${why}`; }, persona: (id) => { const p = personas.get(id); if (!p) return null; const d = sessions.descriptorFor(p.profileId); return { name: p.name, denies: p.denies, enforcedBy: d ? enforcementOf(d, p.denies) : null }; }, member: (id, denies) => { const p = personas.get(id); const d = p ? sessions.descriptorFor(p.profileId) : null; return d ? personaRefusal(d, denies) : 'its agent is not known.'; }, readPaths: (paths, projectId) => { const r = checkReadPaths(config, paths, projectId ? codeReadAllowed(config, registry.get(projectId)?.path ?? null) : null); return 'refusal' in r ? r.refusal : null; } } });
  const connections = new McpConnections(config, store, projects, () => resolveExecutable(config.codexPath, 'codex'), erzaToolsSpec(config, (id) => isPersonal(registry.get(id))), mcpSignIn, new SecretVault(new KeyVault(config, store, undefined, undefined, 'mcp-secret-keys.json')), outbound);
  const workflowSecrets = new SecretVault(new KeyVault(config, store, undefined, undefined, 'workflow-secret-keys.json'));
  const screenMcp = (call: { projectId: string | null; server: string; tool: string; arguments: unknown }) => {
    const root = (call.projectId ? registry.get(call.projectId)?.path : undefined) ?? config.dataDir;
    return checkMcpCall(call, { config, rules: { [call.tool]: 'allow' }, guard: { screen: () => null }, danger: (text) => screenRequest('command', text, undefined, root, config, { strict: true }), isProtected: (target) => isProtected(target, root, config.protectedPaths) });
  };
  const inboxNotes = new InboxNotes(store, { max: config.inboxNotesMax, chars: config.inboxNoteChars }, () => events.emit({ name: 'inbox-changed' }), (id) => registry.get(id)?.name);
  const files = config.workflowFiles ? createFileServices({ protects: (root, file) => isProtected(file, root, config.protectedPaths), config, databases, audit: audit.record, projects: { get: (id) => registry.get(id) }, documents: { index: (p) => documents.index(p) }, ocr: () => models.ocr(), transcriber: () => models.transcriber(), modelTarget: (profileId) => { const model = agents.resolve(profileId)?.model; const entry = loadCatalog(config).entries.find((e) => e.id === model); return { vision: entry?.vision ?? null, local: entry?.local ?? false }; } }) : null;
  const stepTeam: AppDeps['stepTeam'] = {};
  const browser = createBrowser({
    config, databases, audit: audit.record, projectExists: (id) => registry.get(id) !== undefined,
    changed: (projectId, sessionId) => events.emit({ name: 'browser-session-changed', projectId, sessionId }),
    privateHosts: (id) => registry.get(id)?.privateHosts ?? [],
    policy: async (projectId) => {
      const p = await policies.effective({ scope: PERSONAL_SCOPE, projectId });
      const tier = p.deniedTiers.find((t) => t === 'network' || t === 'external');
      return { refusal: tier ? `This project's policy denies the ${tier} tier, and the browser reaches over the network.` : null, refuse: (u) => egressRefusal(u.href, p, 'the agent browser never opens it') };
    },
    ask: (owner, summary, signal, grant, preview) => (owner.kind === 'session' ? sessions.askForSession(owner.id, BROWSER_ASK_TOOL, summary, signal, grant, preview) : { approvalId: null, decision: Promise.resolve({ allow: false, reason: 'Nobody is there to ask for this browser.' }) }),
    vaults: { profiles: new KeyVault(config, store, undefined, undefined, config.browserProfileKeysFile), signIns: new KeyVault(config, store, undefined, undefined, config.browserSignInKeysFile) },
    files: () => (files ? { store: files.store, scope: PERSONAL_SCOPE } : null),
  });
  // A session that stopped, failed or ran unattended has no further use for its browser.
  events.on((e) => { if (e.name === 'session-settled' && (e.unattended || e.status === 'cancelled' || e.status === 'failed' || e.status === 'limited')) void browser.sessions.ownerEnded({ kind: 'session', id: e.sessionId }); });
  const isolation = new Isolation(config, store, audit.record, () => registry.list());
  const projectKit = kitSource(config, registry, new TaskInstructions(store));
  const integrate = integrator(config);
  // Its own instance: a person's Start-anyway pass never lets a workflow past a limit.
  let workStarts: CardStarts | undefined;
  const starts = () => (workStarts ??= new CardStarts({ board, config, kit: projectKit, prefix: (id) => workPrefix(registry.require(id).name), uncommitted: (id) => isolation.uncommitted(registry.require(id)), capacity: agile.capacity, audit: audit.record, passMs: config.agileOverrideSeconds * 1_000 }));
  const kitAuto = new KitAuto({ board, scope: PERSONAL_SCOPE, config, kit: projectKit, audit: audit.record, imports: new KitImport(board.cards, board.db, projectKit, config), generation: (id) => folderWatch.generation(registry.require(id).path) });
  const stagedTasks = new StagedOpener({ config, git: gitRunner(config), refresh: (id) => kitAuto.refresh(id), kit: (cwd, args, ms) => runWorkflowArgs(config, cwd, args, ms), project: (id) => registry.get(id), task: projectKit.find, note: (n) => { inboxNotes.add(n); }, audit: audit.record });
  const reportReady = readyReport((n) => { inboxNotes.add(n); });
  const workflowRuns = createWorkflowRuns({
    scope: PERSONAL_SCOPE,
    isolation, scopeHolds: (profileId) => scopeHolds(sessions.descriptorFor(profileId), undefined),
    copyOnly: (profileId, denies) => { const d = sessions.descriptorFor(profileId); return d !== null && copyEnforced(d, denies); },
    browser: (req, signal) => browser.readPage(req, signal),
    team: {
      start: (...a) => { if (!stepTeam.start) throw new Error('Team steps are not ready yet.'); return stepTeam.start(...a); },
      spent: (id) => stepTeam.spent?.(id) ?? 0, asksPerStep: config.workflowAsksPerStep, maxParallel: config.teamMaxParallel, maxTasks: config.teamMaxTasks,
      git: (project) => fs.existsSync(path.join(project.path, '.git')),
    },
    ...(files ? { files: { ...files.workflow, removeRuns: (ids: string[]) => files.store.removeRuns(ids) } } : {}),
    retry: (failed) => autoRetry(failed), pick: (w) => pickPersona({ ...w, source: 'workflow-step' }), routeProfile: (req) => routeStep({ projectId: req.projectId, prompt: req.prompt, profileId: req.profileId, ...(req.executor ? { executor: req.executor } : {}) }), notes: inboxNotes, config, databases, workflows, policies, sessions, personas: personaDirectory, env: environment, providerKey: (id) => apiProviders.keyOf(id), authFailed: (id, f) => agents.authFailed(id, f), audit: audit.record, emit: (e) => events.emit(e), connections, on: (l) => events.on(l), memory, proposals, secrets: workflowSecrets, screen: screenMcp, services: { calls: serviceConnections.calls, action: (cid, aid) => { const rec = serviceConnections.store.get(cid); const def = rec && serviceConnections.catalog.get(rec.service); const a = def?.actions.find((x) => x.id === aid); if (!rec || !def || !a) return null; const why = serviceConnections.calls.problem(cid, rec.service, aid); return { serviceId: def.id, serviceName: def.name, title: a.title, summary: a.summary, input: a.input, risky: a.risky ?? null, ...(why ? { unavailable: why } : {}) }; }, placed: (connectionId, projectId) => { if (serviceConnections.placements.placed(connectionId, projectId)) return null; const why = placementSentence(connectionId, projectId); audit.record({ actor: 'app', area: 'connections', action: 'app account refused in a step', ...(projectId ? { projectId } : {}), detail: `${connectionId}: not usable here`, outcome: 'denied' }); return why; } },
    projects: { get: (id) => registry.get(id) }, profiles: { resolve: (id) => agents.resolve(id) }, decisions: () => models.decisions(),
    ...(config.workflowProjectNodes ? { project: {
      limits: { filesMax: config.workflowProjectFilesMax, hashBytes: config.workflowProjectFileHashBytes, cardsPerStep: config.workflowCardsPerStep, cardsPerRun: config.workflowCardsPerRun, commentChars: config.boardCommentChars, commentsMax: config.boardCommentsMax },
      root: (id: string) => registry.get(id)?.path ?? null,
      listFiles: (root: string, q: { folder: string; pattern?: string; exclude?: string[]; changedSince?: string }) => listProjectFiles(root, q, { filesMax: config.workflowProjectFilesMax, hashBytes: config.workflowProjectFileHashBytes, ignore: config.workflowFileIgnore, sensitive: isSensitiveOnDisk, git: { command: config.git, timeoutMs: config.probeTimeoutMs, outputLimitChars: config.outputLimitChars } }),
      hostCheck: {
        enabled: (id: string) => registry.get(id)?.hostChecks === true,
        copy: (id: string, branch: string) => isolation.runCopy(registry.require(id), branch, true),
        changed: (id: string, branch: string, paths: string[]) => changedSinceBase(config)(registry.require(id).path, branch, paths),
        kit: (cwd: string, args: string[], timeoutMs: number) => runWorkflowArgs(config, cwd, args, timeoutMs),
        read: (cwd: string, file: string) => readText(cwd, path.join(cwd, file), config.fileLimitChars),
        install: (cwd: string, command: string, dir: string, timeoutMs: number) => runInstallCommand(config, path.join(cwd, dir), command, timeoutMs),
        keep: (id: string, copy: string, branch: string, files: string[], message: string) => keepEvidence(config)(registry.require(id).path, copy, branch, files, message),
        timeoutMs: config.workflowHostCheckTimeoutMs, installTimeoutMs: config.workflowHostCheckInstallTimeoutMs, evidenceChars: config.workflowHostCheckEvidenceChars,
      },
      kit: projectKit, board: workExchangePort(board, config), label: (id: string, n: number) => `${workPrefix(registry.require(id).name)}-${n}`,
      work: {
        ready: async (id: string, met?: (blockerId: string) => Promise<boolean>, inRun?: { ids: ReadonlySet<string>; running: ReadonlySet<string> }) => { await stagedTasks.open(id); let plan = await starts().ready(id, true, met, inRun); if (!plan.start.length && !plan.skipped.length) { await kitAuto.refresh(id); plan = await starts().ready(id, true, met, inRun); } reportReady(id, plan); return plan.start; },
        admit: async (projectId: string, cardId: string) => {
          const card = await board.cards.get(PERSONAL_SCOPE, projectId, cardId);
          if (card && !['backlog', 'todo', 'blocked'].includes(card.status)) throw new HttpError('That card is already being worked on or finished.', 409);
          await starts().admit(projectId, cardId);
        },
        working: async (projectId: string, cardId: string, sessionId: string, own: string[]) => {
          const card = await board.cards.get(PERSONAL_SCOPE, projectId, cardId);
          const last = card?.sessionIds.at(-1);
          const ours = !!card && ['in_progress', 'in_review'].includes(card.status) && !!last && own.includes(last);
          if (!card || !(['backlog', 'todo', 'blocked'].includes(card.status) || ours)) throw new HttpError('The person has this card.', 409);
          await board.attach(projectId, cardId, sessionId, null);
        },
        ended: async (projectId: string, cardId: string, to: 'in_review' | 'blocked' | 'todo', reason: string | null, own: string[]) => {
          const card = await board.cards.get(PERSONAL_SCOPE, projectId, cardId);
          if (!card || !settlesAtEnd(card, to, own)) return false;
          await board.cards.settle(PERSONAL_SCOPE, projectId, cardId, to, reason, card.status);
          return true;
        },
        freeSlots: () => Math.max(0, config.maxRunningSessions - sessions.activeCount()),
        freeCopies: () => Math.max(0, config.isolationWorktreeLimit - isolation.active().length),
        dropEmpty: async (runId: string) => {
          let dropped = 0;
          for (const copy of isolation.ofRuns([runId]).filter((c) => c.state === 'active')) if (await isolation.untouched(copy)) { await isolation.discard(copy.sessionId, 'app'); dropped++; }
          return dropped;
        },
        releaseMerged: (runId: string, into: string) => isolation.releaseMerged(runId, into),
        undeclared: config.workflowUndeclaredWrites, copies: (runIds: string[]) => isolation.ofRuns(runIds), integrate, merged: integratedIn(config), lockMs: config.workflowIntegrateLockMs,
      },
    } } : {}),
  });
  const agileModel: EstimateModel = {
    ask: async (prompt, { signal, projectId }) => {
      const profileId = config.agileEstimateProfile;
      if (!profileId) throw new Error('no agent profile is set for estimates (ACC_AGILE_ESTIMATE_PROFILE).');
      const refusal = await workflowRuns.gate({ kind: 'model', runId: '', nodeId: 'card-estimate', scope: PERSONAL_SCOPE, projectId, profileId });
      if (refusal) throw new Error(refusal);
      return workflowRuns.model({ runId: '', nodeId: 'card-estimate', attempt: 1, scope: PERSONAL_SCOPE, runAs: 'agent', projectId, signal, emit: () => {}, profileId, prompt });
    },
  };
  const agile = createAgile({
    board, databases, config, audit: audit.record, events, projectAgile: (id) => registry.get(id)?.agile,
    waitingSince: (id) => { const s = sessions.get(id); return s?.status === 'awaiting-approval' ? s.updatedAt : null; },
    project: (id) => ({ name: registry.require(id).name, prefix: workPrefix(registry.require(id).name) }), services: serviceConnections.calls, exchangeBoard: workExchangePort(board, config),
    card: (projectId, cardId) => board.cards.get(PERSONAL_SCOPE, projectId, cardId),
    setBudget: async (c, usd) => { await board.cards.update(PERSONAL_SCOPE, c.projectId, c.id, { version: c.version, budgetUsd: usd }, { kind: 'person' }); },
    model: agileModel,
  });
  serviceConnections.link({ deliver: (e) => workflowRuns.triggers.services.deliver(e), listening: (c, t) => workflowRuns.triggers.services.listening(c, t) });
  const graph = new GraphService({
    settings: config, databases, warn: (m) => console.warn(m), on: (l) => events.on(l),
    projects: () => registry.list().map((p) => ({ id: p.id, name: p.name, path: p.path })),
    memories: { titleChars: config.graphMemoryTitleChars, list: () => {
      const { paused, excludedProjects } = memory.settings();
      if (paused) return [];
      return memory.current().flatMap((e) => {
        const p = e.projectId ? registry.get(e.projectId) : undefined;
        if (e.projectId && (!p || excludedProjects.includes(e.projectId))) return [];
        return [{ id: e.id, kind: e.kind, text: e.text, projectId: p && !isPersonal(p) ? p.id : null }];
      });
    } },
    project: (id) => { const p = registry.get(id); return p ? { id: p.id, name: p.name, path: p.path } : undefined; },
    session: (id) => {
      const r = sessions.get(id);
      if (!r) return undefined;
      const root = registry.get(r.projectId)?.path ?? r.root;
      const written = (sessions.activity(r.projectId).find((s) => s.id === id)?.writes ?? []).map((w) => path.relative(root, w.path)).filter((p) => p && !p.startsWith('..') && !path.isAbsolute(p)).map((p) => p.split(path.sep).join('/'));
      return { id: r.id, projectId: r.projectId, title: r.title, at: r.updatedAt, written };
    },
  });

  const background = new BackgroundService({
    config, store: new BackgroundStore(databases), workflows, runs: workflowRuns.service, gate: workflowRuns.gate, policies,
    graph: { digest: (id, limit) => graph.digest(id, limit), putModelSummary: (id, label, conf) => graph.putModelSummary(id, label, conf), idle: () => graph.idle(), summaries: (ids) => graph.summaries(ids), putModelLinks: (id, links) => graph.putModelLinks(id, links), putSessionDigest: (id, day, label, conf, keep) => graph.putSessionDigest(id, day, label, conf, keep) },
    projectName: (id) => registry.get(id)?.name, price: (model) => priceOf(loadCatalog(config).entries, model),
    profile: (id) => { const p = agents.resolve(id); return p ? { ...p, local: id.startsWith(LOCAL_PREFIX) } : null; },
    sessions: (id) => sessions.records().filter((r) => r.projectId === id),
    on: (l) => events.on(l), emit: (e) => events.emit(e), warn: (m) => console.warn(m),
  });
  const trialMarks = new TrialMarks(store, config.trialNoteChars);
  const improvementData = improvementDataOf({
    config, workflows, background, scope: PERSONAL_SCOPE, runs: () => workflowRuns.runs.database(), sessions: () => sessions.records(), audit: audit.record,
    accounts: () => serviceConnections.store.list().flatMap((c) => {
      const def = serviceConnections.catalog.get(c.service);
      return def ? [{ connectionId: c.id, name: c.name, service: c.service, actions: def.actions.map((a) => ({ id: a.id, title: a.title, risky: Boolean(a.risky), unavailable: serviceConnections.calls.problem(c.id, c.service, a.id) !== null })) }] : [];
    }),
    improvement: () => improvement, on: (l) => events.on(l), warn: (m) => console.warn(m),
  });
  const improvement = new ImprovementService({
    config, store: new ImprovementStore(databases), background, session: (id) => sessions.get(id), mark: (id) => trialMarks.of(id), data: improvementData,
    targets: {
      read: (t) => {
        if (t.kind === 'skill') return skillText(library, t.skillId);
        const persona = t.kind === 'persona-instructions' ? personas.get(t.personaId) : undefined;
        return persona ? { name: persona.name, text: persona.instructions } : null;
      },
      apply: (t, after) => {
        if (t.kind === 'skill') reviseSkill(library, t.skillId, after);
        else if (t.kind === 'persona-instructions') {
          try { personas.applyChange(t.personaId, { field: 'personality', set: { freeText: after } }); } catch (e) {
            audit.record({ actor: 'person', area: 'agents', action: 'persona proposal refused', outcome: 'denied', detail: `persona ${t.personaId}: freeText` });
            throw e;
          }
          audit.record({ actor: 'person', area: 'agents', action: 'persona proposal applied', outcome: 'applied', detail: `persona ${t.personaId}: freeText` });
        }
      },
      refusal: (t, before, after) => (t.kind === 'skill' ? skillChangeRefusal(before, after) : null),
    },
    on: (l) => events.on(l), emit: (e) => events.emit(e), audit: audit.record, warn: (m) => console.warn(m),
  });
  const approvalLook = async (): Promise<ApprovalLook> => {
    const names = new Map((await workflows.list()).map((w) => [w.id, w.name]));
    const versions = new Map<string, Promise<Map<string, string>>>();
    const types = (id: string, versionId: string) => {
      const key = `${id}:${versionId}`;
      if (!versions.has(key)) versions.set(key, workflows.version(id, versionId).then((v) => new Map(v.definition.nodes.map((n) => [n.id, n.type]))));
      return versions.get(key)!;
    };
    return { workflowName: (id) => names.get(id) ?? null, previous: (runId, nodeId) => workflowRuns.runs.previousOutput(runId, nodeId), previewChars: config.workflowApprovalItemChars,
      stepType: async (id, versionId, nodeId) => (await types(id, versionId)).get(nodeId) ?? null };
  };
  const approvalChannels = createApprovalChannels({
    config, store, vault: new SecretVault(new KeyVault(config, store, undefined, undefined, 'approval-channel-keys.json')), fetchFn: outbound, audit: audit.record, warn: (m) => console.warn(m),
    open: async () => approvalCards(await workflowRuns.runs.openIn(PERSONAL_SCOPE, { limit: config.workflowInboxPage }), await approvalLook()),
    decide: (runId, interruptId, decision, by) => workflowRuns.service.answer(runId, PERSONAL_SCOPE, interruptId, decision, undefined, { ...localOwner(), id: by }),
    outcome: async (runId, interruptId) => {
      const row = await workflowRuns.runs.interrupt(interruptId);
      return row ? { state: row.state, ...(row.decision ? { decision: row.decision.kind === 'reject' ? 'reject' as const : 'approve' as const, by: row.decision.by } : {}) } : null;
    },
    on: (l) => events.on(l),
    sessions: {
      records: () => sessions.list().filter((s) => s.status === 'awaiting-approval').flatMap((s) => sessions.get(s.id) ?? []),
      get: (id) => sessions.get(id), decide: (sid, aid, decision) => sessions.decide(sid, aid, decision), waitMs: (id) => sessions.approvalWaitMs(id),
    },
    projectOf: async (workflowId) => ((await workflows.get(workflowId)).draft.definition as { settings?: { projectId?: string } } | null)?.settings?.projectId ?? null,
    riskWords: config.riskWords,
    shellUnasked: (projectId) => registry.get(projectId)?.approvalPolicy?.shell === 'allow-logged',
    here: (c) => byPersonHere(c, config),
  });
  const activity = new ActivityReader({
    session: (id) => { const s = sessions.get(id); return s ? { title: s.title, projectName: s.projectName } : null; },
    projectName: (id) => registry.get(id)?.name ?? null,
    workflow: async (id) => { const w = await workflows.get(id); return { name: w.workflow.name, projectId: (w.draft.definition as { settings?: { projectId?: string } } | null)?.settings?.projectId ?? null }; },
    cardTitle: async (projectId, cardId) => (await board.reader.cards(projectId)).find((c) => c.id === cardId)?.title ?? null,
  });
  // A session's request for approval is no app event, so each live session is watched for one while it runs.
  const watched = new Map<string, () => void>();
  events.on((e) => {
    if (e.name === 'session-started' && !watched.has(e.sessionId)) {
      try { watched.set(e.sessionId, sessions.subscribe(e.sessionId, (ev) => { if (ev.kind === 'approval') void approvalChannels.sync(); })); } catch { /* the session already ended */ }
    }
    if (e.name === 'session-settled') { watched.get(e.sessionId)?.(); watched.delete(e.sessionId); }
    void activity.of(e).then((a) => (a ? approvalChannels.tell(a) : undefined)).catch((err: Error) => console.warn(`Telegram notices: ${err.message}`));
  });
  const schedules = new Scheduler(config, store, audit.record);
  const rituals = createRituals({
    config, agile, db: agile.db, reader: board.reader, events,
    delivery: { notes: inboxNotes, chat: { ready: async () => config.approvalChannelsOn && approvalChannels.channel.ready(), notice: (text) => approvalChannels.channel.notice(text) } },
    projects: () => registry.list().map((p) => ({ id: p.id, name: p.name })),
    project: (id) => { const p = registry.get(id); return p && { id: p.id, name: p.name }; },
    auditRows: () => audit.kept(),
    asks: async (projectId) => [
      ...(await improvement.inboxItems()).filter((i) => i.projectId === projectId).map((i) => i.title),
      ...(await approvalItems(await workflowRuns.runs.openIn(PERSONAL_SCOPE, { limit: config.workflowInboxPage }), await approvalLook())).filter((i) => i.projectId === projectId).map((i) => i.title),
    ],
    lessons: (projectId) => memory.current().filter((e) => e.kind === 'lesson' && e.projectId === projectId).map((e) => e.text),
    improvement: { proposeText: (input) => improvement.proposeText(input) },
    schedules: { ensureDigest: (projectId, hour, enabled) => ensureOwnJob(schedules.store, { projectId, job: 'agile-digest', title: 'Daily digest', hour, enabled }) },
    model: config.agileEstimateProfile ? agileModel : null,
    warn: (m) => console.warn(m),
  });
  return {
    auth: new BrowserAuth(store, config.pairingTtlMs, config.browserSessionMs),
    settings,
    ladder,
    kit: { numbers: kitNumbers, drafts: docDrafts, weekly, jobs: new KitJobs(config, docDrafts, weekly) },
    usage: new UsageCounter(config, store),
    sandbox,
    documents,
    config, workspaces, registry, audit, sources, library, packs, agents, personas, personaDirectory, personaTests: new PersonaTestStore(store), pins: new SkillPins(store), skillSets: new SavedSkillSets(store), merges: new MergeDrafts(store, config.skillMergeDraftMs), dismissed: new SkillGrowDismissed(store, config),
    operations,
    sessions, launchReview, sessionSearch, memory, proposals, proposer, importer, models, apiProviders, speech, intent: new SkillIntent(library, models, (root) => artifacts.files(root).files),
    mcpSignIn,
    connections,
    mcpBridge: new McpBridge(config, connections, outbound),
    workflowSecrets,
    serviceConnections,
    handoffs: new PersonalHandoffs(store, config.personalHandoffLimit),
    userHarness: new UserHarness(config, runCli(config.userHarnessTimeoutMs), audit.record, () => registry.list()),
    catalog: new McpCatalog(config, store),
    artifacts,
    reviews: new ReviewStore(store, config),
    schedules,
    isolation,
    restore,
    approvals: new ApprovalStore(store),
    handoffRecords: new HandoffRecords(store, config),
    inboxNotes,
    inboxMarks: new InboxMarks(store, config.inboxDismissedMax, () => events.emit({ name: 'inbox-changed' })),
    events, heads,
    accounts,
    router,
    routerDeps,
    personaPick: pickPersona,
    planPick: pickPlan,
    routingProposals,
    assistantPick: assistantPicker(router),
    decisions: new AutoDecisions(config.autoDecisionTtlMs),
    taskLog,
    chatExtras: { current: null },
    databases,
    files,
    policies,
    workflows,
    workflowRuns,
    browser,
    stepTeam,
    approvalLook,
    approvalChannels,
    externalImports: externalImportOf({ config, databases, workflows, audit: audit.record, scope: PERSONAL_SCOPE, actions: (service) => serviceConnections.catalog.get(service)?.actions.map((a) => a.id) ?? null }),
    workflowExport: workflowExportOf({ config, databases, workflows, personas, agents, audit: audit.record, vault: deliveryVault, documents: { chunks: async (ids) => (await Promise.all(ids.map(async (id) => { const at = id.indexOf(':'); const project = at > 0 ? registry.get(id.slice(0, at)) : undefined; if (!project) return []; const file = id.slice(at + 1); const rows = await documents.chunks(project, [file]); return rows.length ? [{ id, path: file, title: rows[0]!.title, chunks: rows.map((r) => ({ section: r.section, page: r.page, text: r.text, ...(r.vector.length ? { vector: r.vector } : {}) })) }] : []; }))).flat() } }),
    delivery: new DeliveryService({
      store: new DeliveryStore(databases), audit: audit.record, fetch: outbound, plainHttpHosts: config.egressPrivateHosts,
      vault: { put: (ref, value) => deliveryVault.put(ref, value, PERSONAL_SCOPE), resolve: (ref) => deliveryVault.resolve(ref, PERSONAL_SCOPE), remove: (ref) => deliveryVault.remove(ref, PERSONAL_SCOPE) },
      priceOf: (model) => priceOf(loadCatalog(config).entries, model),
      pull: { timeoutMs: config.deliveryUsagePullTimeoutMs, bytes: config.deliveryUsagePullBytes },
      feedback: { maxItems: config.deliveryFeedbackMaxItems, chars: config.deliveryFeedbackChars }, nameChars: config.deliveryNameChars,
    }),
    graph,
    background,
    improvement,
    board,
    kitAuto,
    agile,
    rituals,
  };
}

// What a scheduled run needs to start an ordinary session; the bridge's timer and the routes share it.
export function scheduleEnv({ router, routerDeps, config, workflows, workflowRuns, registry, sessions, library, connections, memory, intent, kit, events, isolation, chatExtras, agile, rituals }: Omit<AppDeps, 'token' | 'toolchain'>): ScheduleEnv {
  const fallback = withExecutor(config, withIsolation(isolation, sessionExtras({ config, library, connections, memory, narrow: (root, ids, prompt, stage) => intent.narrow(root, ids, prompt, stage) })));
  return {
    registry, sessions, events, route: scheduleModel(routerDeps, router), onTick: async () => { await agile.tick(); await rituals.service.tick(); },
    workflowSpend: (since) => workflowRuns.service.scheduledSpend(PERSONAL_SCOPE, since),
    jobs: async (job, project, schedule) => {
      if (job === 'agile-digest' || job === 'agile-review' || job === 'agile-retro') return rituals.service.run(job, project.id);
      if (job !== 'workflow') return kit.jobs.run(job, project);
      const target = await workflows.get(schedule.workflowId ?? '').catch(() => null);
      if (target && !target.workflow.active) return { ok: false, skipped: true, text: 'Skipped: this workflow is switched off. Switch it on to let the schedule start it again.' };
      if (schedule.event && target?.workflow.publishedVersionId && !(await workflows.version(target.workflow.id, target.workflow.publishedVersionId)).definition.settings?.singleRun) return { ok: false, skipped: true, text: 'Skipped: a workflow started by a change needs "One run at a time", so its own run cannot start it again.' };
      const runId = await workflowRuns.service.start({ workflowId: schedule.workflowId ?? '', input: {}, scope: PERSONAL_SCOPE, actor: localOwner(), projectId: project.id, trigger: { kind: 'schedule', id: schedule.id } }).catch((e: unknown) => { if (e instanceof HttpError && e.code === 'run-open') return null; throw e; });
      if (!runId) return { ok: false, skipped: 'busy' as const, text: 'Skipped: the last run of this workflow in this project is still going.' };
      return { ok: true, text: `Started workflow run ${runId}.` };
    },
    writes: (providerId) => config.executorUnattended && config.executorSandbox === 'docker' && providerId === EXECUTOR_RUNTIME,
    sandboxProblem: () => sandboxProblem(config),
    extras: (project, provider, choice) => (chatExtras.current ?? fallback)(project, provider, choice) };
}

// The composition root: each feature brings its own routes; only here do features meet.
export function createApp(deps: AppDeps): Hono {
  const { config, workspaces, registry, operations, sessions, library, connections, mcpSignIn, catalog, artifacts, memory } = deps;
  const overview = { config, operations, sessions };
  const audit = deps.audit.record;
  const workflowRemoval = new WorkflowRemoval({ workflows: deps.workflows, runs: deps.workflowRuns.runs, removed: (id) => deps.schedules.forgetWorkflow(id) });
  const sample = new SampleWorkspace({
    config, store: new Store(config.dataDir), registry, sessions, board: deps.board, workflows: deps.workflows, runs: deps.workflowRuns.runs, removeWorkflow: (id) => workflowRemoval.remove(id),
    notes: deps.inboxNotes, home: () => workspaces.projectsHome(config.projectsHome), forgetProject: (id) => forgetProject(id), announce: (projectId) => deps.events.emit({ name: 'project-added', projectId, kind: 'software' }), audit,
  });
  const counted = (item: { sample?: true }) => sample.counts(item);
  const app = new Hono();
  app.use('*', guard(config, deps.token, audit, {
    leadsTeam: (id) => sessions.get(id)?.team != null,
    flaggedApproval: (id, approvalId) => !!sessions.get(id)?.events.some((e) => e.kind === 'approval' && e.approvalId === approvalId && e.state === 'pending' && !!e.danger),
  }, sessions.tokens, deps.auth, publicGate({ hosts: config.publicHosts, audit, exposed: workflowExposure({ gate: triggerGate(config, registry), workflows: deps.workflows, runs: deps.workflowRuns.runs }) })));
  app.use('/api/*', async (c: Context, next) => { c.set(BODY_LIMIT_KEY, { bytes: config.apiBodyBytes, timeoutMs: config.apiBodyTimeoutMs }); await next(); });
  const authoriser = new OwnerAuthoriser();
  app.use('*', authorise(routeAccess, new LocalIdentity(), authoriser, audit));
  app.use('/api/projects/:id/tools/*', denyToolRules((projectId, tool) => connections.toolDenied(projectId, tool), sessions.tokens, audit));
  const errorReply = (error: Error, c: Context) => {
    if (error instanceof HttpError) return c.json({ ...error.details, error: error.message, ...(error.code ? { code: error.code } : {}) }, error.status as ContentfulStatusCode);
    console.error(`Unhandled error on ${c.req.method} ${c.req.path}: ${error.stack ?? error.message}`);
    return c.json({ error: 'Bridge error: something went wrong. The details are in the ERZA log.' }, 500);
  };
  app.onError(errorReply);

  const modes = modesOf(sessions, deps.agents);
  app.route('/', authRoutes(deps.auth, config, deps.openBrowser ?? openBrowser, audit));
  app.route('/', capabilityRoutes({ authoriser, actions: () => [...new Set(Object.values(routeAccess).flatMap((a) => (a === 'public' ? [] : [a.action])))] }));
  app.route('/', limitsRoutes({ policies: deps.policies, scope: PERSONAL_SCOPE, known: (id) => { registry.known(id); }, defaultBudgetUsd: () => config.projectBudgetUsdPerMonth || null, audit }));
  app.route('/', runtimeRoutes({ config, toolchain: deps.toolchain, adapters: () => sessions.adapters().filter((a) => !a.profileOnly), newChat: () => newChatDefaults(config, modes), inUse: () => runtimesInUse(config, sessions, deps.agents, deps.personas) }));
  app.route('/', settingsRoutes({ settings: deps.settings, config }));
  app.route('/', projectValuesRoutes({ read: projectValuesOf({ registry, policies: deps.policies }) }));
  app.route('/', agentRoutes({ config, profiles: deps.agents, audit, usedBy: (id) => deps.personas.list().find((p) => p.profileId === id)?.name ?? null }));
  const personaChat = personaModel({ chat: () => deps.models.chat(), decisions: () => deps.models.decisions(), config });
  app.route('/', tryRoutes({ config, personas: deps.personas, directory: deps.personaDirectory, model: personaChat, audit }));
  app.route('/', testRoutes({ config, personas: deps.personas, directory: deps.personaDirectory, tests: deps.personaTests, model: personaChat, audit }));
  const refusal = (profileId: string, denies: PersonaDeniable[]) => { const d = sessions.descriptorFor(profileId); return d ? personaRefusal(d, denies, true) : 'No such agent profile.'; };
  const enforcement = (profileId: string, denies: PersonaDeniable[]) => { const d = sessions.descriptorFor(profileId); return d ? enforcementOf(d, denies) : null; };
  app.route('/', personaRoutes({
    config, personas: deps.personas, directory: deps.personaDirectory, tests: deps.personaTests, placements: deps.personaDirectory.placements, known: (id) => { registry.known(id); }, audit, spend: (id) => sessions.personaSpend(id),
    refusal, enforcement,
  }));
  app.route('/', placementRoutes({ config, personas: deps.personas, placements: deps.personaDirectory.placements, known: (id) => { registry.known(id); }, refusal, emit: (e) => deps.events.emit(e), audit }));
  app.route('/', routingRoutes({
    config, profiles: () => deps.agents.list(), sessions: () => sessions.list(), accounts: deps.accounts, decisions: deps.decisions, router: deps.router,
    isLimit: (text) => classifyFailure(text)?.kind === 'limit',
    mcp: async (id) => {
      const p = registry.get(id);
      if (!p) return [];
      return (await projectMcp(connections, p)).connections.map((c) => ({ id: c.id, name: c.name, builtin: c.builtin === true, text: c.health.tools.map((t) => `${t.name} ${t.description}`).join(' ') }));
    },
    project: (id) => {
      const p = registry.get(id);
      return p ? { kind: p.kind, skills: projectSkills(library, p).skills, card: cards.peek(id) } : undefined;
    },
  }));
  app.route('/', policyRoutes(deps.routerDeps, deps.router, deps.taskLog, { session: (id) => sessions.get(id), isLimit: (text) => classifyFailure(text)?.kind === 'limit' }, deps.routingProposals));
  app.route('/', workspaceRoutes({ config, workspaces }));
  app.route('/', homeRoutes({ ...overview, counted, workspaces, registry, reports: operations, library, connections, scheduleAttention: () => deps.schedules.attention(registry) }));
  const openApprovals = async (page: { limit?: number; after?: { createdAt: string; id: string } } = { limit: config.workflowInboxPage }) => approvalCards(await deps.workflowRuns.runs.openIn(PERSONAL_SCOPE, page), await deps.approvalLook());
  deps.isolation.reclaimWhen(copyFinished({
    runEnded: async (id) => { const run = await deps.workflowRuns.runs.get(id); return !run || TERMINAL.includes(run.status); },
    sessionEnded: (id) => { const s = sessions.get(id); return s !== undefined && !isActiveSession(s.status); },
  }));
  const inboxDeps: InboxRouteDeps = {
    config, marks: deps.inboxMarks, reports: operations, connections,
    projects: () => registry.list(),
    sessions: () => sessions.list(),
    events: (id) => sessions.get(id)?.events ?? [],
    approvalWaitMs: (id, asking) => sessions.approvalWaitMs(id, asking),
    proposals: () => deps.proposals.list(),
    drafts: () => deps.merges.list(),
    schedules: () => scheduleViews(deps.schedules),
    worktrees: () => deps.isolation.active(),
    untouched: (w) => deps.isolation.untouched(w),
    kitUpdates: () => kitUpdates(config, registry.list()),
    unreviewed: () => registry.list().flatMap((p) => { const r = deps.launchReview.state(p, true); return r.state === 'not-reviewed' ? [{ id: p.id, name: p.name, addedAt: p.addedAt, pending: r.pending }] : []; }),
    kitProposals: () => registry.list().flatMap((p) => waitingProposals(p.id, p.path, config.fileLimitChars)),
    docDrafts: () => deps.kit.drafts.list(),
    backgroundConsents: () => deps.background.inboxItems(),
    improvementProposals: () => deps.improvement.inboxItems(),
    copyLimit: () => copyLimitItems(deps.isolation, config.evidenceShown),
    heldVersions: async () => (deps.databases.exists() ? heldVersionItems(await deps.workflows.heldVersions()) : []),
    boardProposals: async () => (deps.databases.exists() ? [...await proposalInboxItems(deps.board, (id) => registry.get(id)?.name ?? null), ...await scopeInboxItems(scopeApprovals, (id) => registry.get(id)?.name ?? null)] : []),
    storeRecoveries: () => deps.databases.recovery(),
    notes: () => deps.inboxNotes.items(),
    workflowApprovals: async () => approvalItems(await deps.workflowRuns.runs.openIn(PERSONAL_SCOPE, { limit: config.workflowInboxPage }), await deps.approvalLook()),
  };
  const readInbox = inboxReader(inboxDeps);
  app.route('/', inboxRoutes(inboxDeps, readInbox));
  const personalStatus = async () => {
    const limit = config.personalStatusLimit;
    const inbox = await readInbox();
    const name = (id: string) => registry.get(id)?.name ?? null;
    const all = sessions.list();
    return {
      waiting: inbox.items.slice(0, limit).map((i) => ({ title: i.title, project: i.projectId ? name(i.projectId) : null })),
      waitingTotal: inbox.total,
      running: all.filter((s) => isRunningSession(s)).slice(0, limit).map((s) => ({ title: s.title, project: name(s.projectId), projectId: s.projectId, status: s.status, sessionId: s.id, at: s.updatedAt })),
      finished: all.filter((s) => !isActiveSession(s.status)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit).map((s) => ({ title: s.title, project: name(s.projectId), projectId: s.projectId, status: s.status, sessionId: s.id, at: s.updatedAt, ...(s.unanswered && { unanswered: true }) })),
    };
  };
  const visible = () => projectFacts(personal, config).projects.map((p) => p.id);
  const answerRecords = new AnswerRecords(deps.databases, config);
  const answerer = { actorId: localOwner().id, scopeId: PERSONAL_SCOPE.id };
  const personalAnswers: AnswerDeps = {
    rules: loadRouteRules(config.personalRouterRules), limits: config, status: personalStatus, chat: () => deps.models.chat(),
    keep: (question, a) => answerRecords.record(question, { route: a.route, latencyMs: a.latencyMs, tokens: null, sources: [...new Set(a.sources.map((x) => x.kind))] }, answerer),
    usedBy: async (term) => {
      if (!config.graph) return [];
      const repo = await deps.graph.repository();
      const scope = visible();
      const named = (await repo.find(term, config.graphToolLimit, scope)).filter((n) => (n.kind === 'library' || n.kind === 'service') && n.label.toLowerCase().split(/[/@:.]/).includes(term.toLowerCase()));
      return Promise.all(named.map(async (n) => ({ id: n.id, label: n.label, kind: n.kind, projects: (await repo.neighbours(n.id, config.graphToolLimit, scope)).filter((x) => x.node.kind === 'project' && x.node.projectId).map((x) => ({ id: x.node.projectId!, name: x.node.label })) })));
    },
    recall: { sources: () => [sessionSearchSource(deps.sessionSearch)], scope: () => ({ projects: visible() }), label: (id) => (id ? registry.get(id)?.name ?? null : null) },
  };
  app.route('/', personalAnswerRoutes({ ...personalAnswers, questionChars: config.personalQuestionChars, records: answerRecords, who: answerer }));
  app.route('/', usageCounterRoutes({ counter: deps.usage }));
  app.route('/', sandboxRoutes({ status: () => deps.sandbox.status(), config, audit }));
  app.route('/', documentRoutes({ config, registry, index: deps.documents }));
  const inScope = (ids: string[] | null) => registry.projects().filter((p) => !ids || ids.includes(p.id));
  const knowledgeSources = () => [
    knowledgeIndexSource({ retrieval, search, projects: inScope, activity: (id) => sessions.activity(id) }),
    documentsSource(deps.documents, inScope),
    sessionSearchSource(deps.sessionSearch),
    ...(config.graph ? [graphSource(() => deps.graph.repository(), config.graphToolLimit)] : []),
  ];
  deps.workflowRuns.knowledge.sources = knowledgeSources;
  app.route('/', evaluationRoutes({
    config,
    sources: knowledgeSources,
    material: () => {
      const projects = inScope(visible()).map((p) => ({ id: p.id, name: p.name, root: p.path }));
      const titles = new Map(sessions.list().map((s) => [s.id, s.title]));
      return { projects, sessions: projects.flatMap((p) => sessions.activity(p.id).flatMap((a) => (titles.has(a.id) && a.writes.length ? [{ id: a.id, title: titles.get(a.id)!, files: [path.basename(a.writes[0].path)] }] : []))) };
    },
    route: (question) => routeQuestion(question, personalAnswers.rules)?.kind ?? 'reasoning',
    runs: new CheckRuns(deps.databases, config.evalRecordDays),
    who: answerer,
  }));
  // Every ERZA tool reaches the bridge as /api/projects/:id/tools/<name>; a call that answered counts as a use.
  app.use('/api/projects/:id/tools/*', async (c, next) => { await next(); if (c.res.ok) deps.usage.tool(c.req.path.split('/tools/')[1] ?? ''); });
  app.route('/', ladderRoutes(deps.ladder));
  app.route('/', kitNumbersRoutes({ config, registry, numbers: deps.kit.numbers, drafts: deps.kit.drafts, weekly: deps.kit.weekly, audit }));
  const taskInstructions = new TaskInstructions(new Store(config.dataDir));
  const forgetProject = (id: string) => { taskInstructions.forgetProject(id); queue.forget(id); cards.forget(id); deps.handoffs.forgetProject(id); forgetKnowledgeIndex(config.dataDir, id); void deps.restore.forgetProject(id).catch(() => {}); deps.pins.forgetProject(id); deps.skillSets.forgetProject(id); deps.schedules.forgetProject(id); connections.policy.forgetProject(id); memory.forgetProject(id); deps.personaDirectory.placements.forgetProject(id); deps.serviceConnections.placements.forgetProject(id); void deps.policies.remove('project', id).catch(() => {}); sessions.rules.forgetProject(id); deps.reviews.forgetProject(id); deps.kit.drafts.forgetProject(id); deps.kit.weekly.forgetProject(id); deps.documents.forget(id); deps.events.emit({ name: 'project-removed', projectId: id }); folderWatch.keepOnly(registry.list().map((p) => p.path)); };
  app.route('/', projectRoutes({
    config, registry,
    summarize: (p, exists) => projectSummary(overview, p, exists),
    removalBlocker: (id) => (sessions.activeCount(id) > 0 ? 'Cancel the running sessions of this project first.' : null),
    onAdded: (project) => { if (config.knowledgeAutoIndex) queue.enqueue(project); deps.events.emit({ name: 'project-added', projectId: project.id, kind: project.kind }); },
    onRemoved: forgetProject,
    onTriggersChanged: () => deps.workflowRuns.triggers.syncFiles(),
    audit,
  }));
  app.route('/', scopeRoutes({ known: (id) => { registry.known(id); }, view: scopeView(scopeRows({ config, registry, memory, policies: deps.policies, scope: PERSONAL_SCOPE, agile: deps.agile.settings, permissions: (p) => permissionsOf(p, { config, rules: sessions.rules, personas: { list: () => deps.personas.list() } }), background: { decisionFor: (pid) => deps.background.decisionFor(pid) }, personas: { list: () => deps.personas.list(), placed: (pid, id) => deps.personaDirectory.placements.placed(pid, id), placement: (pid) => deps.personaDirectory.placements.placement(pid) } })) }));
  app.route('/', sampleRoutes(sample));
  const specs = new SpecFiles({ config, root: (id) => registry.require(id).path, protects: (root, file) => isProtected(file, root, config.protectedPaths) });
  const capacity = deps.agile.capacity;
  const known = (id: string) => { registry.known(id); };
  app.route('/', agileRoutes({ reader: deps.board.reader, specs, capacity, settings: deps.agile.settings, known }));
  app.route('/', estimateRoutes({ estimates: deps.agile.estimates, audit, known, basisChars: config.agileEstimateTextChars }));
  app.route('/', iterationRoutes({ iterations: deps.agile.iterations, known }));
  const charts = new ChartsService({
    trail: (id) => deps.board.reader.estimateTrail(id), records: (id, only) => deps.board.reader.work(id, only), worked: (id) => deps.agile.estimates.worked(id),
    iterations: deps.agile.iterations, review: (id, iid) => deps.rituals.service.reviewOf(id, iid), queue: (id) => capacity.queue(id), config, zone: machineZone,
  });
  app.route('/', chartRoutes({ charts, known, maxPeriods: config.agileReportPeriods }));
  app.route('/', ritualRoutes({ rituals: deps.rituals.service, iterationsOn: (id) => deps.agile.settings(id).iterations, known, audit }));
  app.route('/', exchangeRoutes({ exchange: deps.agile.exchange, push: deps.agile.push, known, maxBytes: config.agileImportMaxBytes }));
  const kit = kitSource(config, registry, taskInstructions);
  const scopeApprovals = new ScopeApprovals({
    config, store: new Store(config.dataDir), git: gitRunner(config), audit,
    kit: (cwd, args, timeoutMs) => runWorkflowArgs(config, cwd, args, timeoutMs),
    project: (id) => registry.require(id), projects: () => registry.list(),
    board: workExchangePort(deps.board, config), task: kit.find,
    sessionBranches: (ids) => deps.isolation.branchesOf(ids),
  });
  const starts = new CardStarts({ board: deps.board, config, route: (req) => deps.router.decide(req), kit, prefix: (id) => workPrefix(registry.require(id).name), uncommitted: (id) => deps.isolation.uncommitted(registry.require(id)), capacity, audit, passMs: config.agileOverrideSeconds * 1_000 });
  const boardProfile = (role: SmartRole) => (role === 'writer' ? config.boardWriterProfile : config.boardBreakdownProfile);
  const smart: SmartDeps = {
    profile: boardProfile, timeoutMs: config.boardSmartTimeoutMs, labelChars: config.untrustedLabelChars,
    model: { ask: async (role, prompt, { signal, projectId }) => {
      const profileId = boardProfile(role);
      const refusal = await deps.workflowRuns.gate({ kind: 'model', runId: '', nodeId: `board-${role}`, scope: PERSONAL_SCOPE, projectId, profileId });
      if (refusal) throw new Error(refusal);
      return deps.workflowRuns.model({ runId: '', nodeId: `board-${role}`, attempt: 1, scope: PERSONAL_SCOPE, runAs: 'agent', projectId, signal, emit: () => {}, profileId, prompt });
    } },
  };
  const stepProblem = (projectId: string, step: { title: string; files: string[]; check: string }) => planProblem({ goal: '', steps: [step], checks: [] }, { root: registry.require(projectId).path, maxSteps: 1, protects: (f) => isProtected(f, registry.require(projectId).path, config.protectedPaths) });
  app.route('/', boardRoutes({ board: deps.board, config, audit, kit, starts, smart: { smart, stepProblem }, checkSpec: (id, file) => specs.check(id, file), known: (id) => { registry.known(id); },
    auto: deps.kitAuto,
    specGaps: (id) => {
      const root = registry.require(id).path;
      return readWorkspace(root, readTaskDetails(root, config.fileLimitChars), new Map(), config.fileLimitChars, config.harnessRecordLimit).specs.filter((s) => !s.tasks.length).map((s) => ({ file: s.path, number: s.number, title: s.title }));
    } }));
  app.route('/', scopeApprovalRoutes({ approvals: scopeApprovals, config, known: (id) => { registry.known(id); }, card: (projectId, cardId) => workExchangePort(deps.board, config).get(projectId, cardId) }));
  app.route('/', legacyItemRoutes({ board: deps.board, config, audit, view: (id) => registry.known(id) }));
  app.route('/', runsRoutes({ registry, review: deps.launchReview }));
  app.route('/', overviewRoutes({ ...overview, registry }));
  app.route('/', harnessRoutes({ config, registry, operations, audit, allowGateCommands: (id, root) => { for (const rule of GATE_COMMAND_RULES) sessions.rules.add(id, rule, root, 'app'); } }));
  const streamRecords = (p: { path: string }) => {
    const tasks = readTaskDetails(p.path, config.fileLimitChars);
    const ws = readWorkspace(p.path, tasks, new Map(), config.fileLimitChars, config.harnessRecordLimit);
    return { streams: ws.handoffs, decisions: ws.decisions, tasks };
  };
  app.route('/', streamRoutes({
    config, registry, audit, records: streamRecords,
    sessionEnded: (projectId, agent) => { const s = sessions.records().find((r) => r.projectId === projectId && (r.id === agent || r.title === agent)); return s ? !isActiveSession(s.status) : null; },
    ownerEvents: async (projectId) => [
      ...deps.audit.snapshot({ projectId }).rows.filter((r) => r.actor === 'person').map((r) => ({ kind: (r.area === 'approvals' ? 'approval' : 'answer') as 'approval' | 'answer', at: r.at, text: `${r.action} ${r.detail}`, label: r.area === 'approvals' ? 'You decided an approval' : `You acted: ${r.action}` })),
      ...(await deps.board.reader.cards(projectId)).filter((c) => c.status === 'done' && c.doneAt).map((c) => ({ kind: 'card' as const, at: c.doneAt!, text: `${c.title} ${c.description}`, label: `Board card done: ${c.title}` })),
    ],
  }));
  const afterSession = streamsAfterSession({
    config,
    streams: (projectId) => { const p = registry.get(projectId); return p && detectHarness(p.path).layout !== 'none' ? streamRecords(p).streams.map((h) => ({ id: h.id, paths: h.paths })) : []; },
    written: (projectId, sessionId, root) => (sessions.activity(projectId).find((a) => a.id === sessionId)?.writes ?? []).map((w) => path.relative(root, w.path).split(path.sep).join('/')).filter((r) => r && !r.startsWith('..') && !path.isAbsolute(r)),
    note: (n) => { deps.inboxNotes.add({ ...n, open: { label: 'Open Handoffs', view: 'harness', path: '' } }); },
  });
  sessions.onTurnSettled((record) => { if (!isActiveSession(record.status)) { try { afterSession(record); } catch { /* a reminder only */ } } });
  app.route('/', taskRoutes({
    config, registry, reports: operations, audit, instructions: taskInstructions,
    check: async (id, root) => {
      if (detectHarness(root).layout === 'none') return null;
      const r = await operations.start(id, root, 'tasks-check').done;
      return { status: r.status, message: r.message };
    },
  }));
  app.route('/', knowledgeRoutes({ config, registry, reports: operations }));
  const search = new KnowledgeSearch(config, artifacts, deps.models, (projectId) => deps.events.emit({ name: 'index-synced', projectId }));
  const map = new KnowledgeMap(config, search);
  const retrieval = new KnowledgeRetrieval(config, search, map);
  const cards = new ProjectCards(config, search, new Store(config.dataDir));
  // Cards follow the code: rebuilt and saved when the head moves or the index syncs, not on a timer.
  deps.events.on((e) => { if (e.name !== 'git-head-moved' && e.name !== 'index-synced') return; const p = registry.get(e.projectId); if (p) void cards.card(p).catch(() => null); });
  cards.setLive((projectId) => {
    const since = new Date(Date.now() - config.knowledgeCardCostDays * DAY_MS).toISOString();
    const list = sessions.list(projectId);
    const costs = list.filter((x) => x.updatedAt >= since).map((x) => x.lastResult?.running?.costUsd ?? x.lastResult?.costUsd).filter((c): c is number => typeof c === "number");
    return {
      openItems: registry.get(projectId)?.items.filter((i) => !i.done).length ?? 0,
      activeSessions: list.filter(isRunningSession).length,
      pendingApprovals: list.reduce((n, x) => n + x.pendingApprovals, 0),
      costUsd: costs.length ? Math.round(costs.reduce((a, c) => a + c, 0) * 100) / 100 : null,
    };
  });
  const queue = new IndexQueue(search);
  if (config.knowledgeWarmDelayMs > 0) setTimeout(() => void queue.warm(registry.projects().filter((p) => fs.existsSync(p.path) && search.indexedFiles(p.id).length > 0)), config.knowledgeWarmDelayMs).unref();
  const everything = new KnowledgeEverything(config, retrieval, (p) => { queue.enqueue(p); });
  app.route('/', knowledgeCardRoutes({ registry, cards }));
  app.route('/', knowledgeEverythingRoutes({ registry, everything, sessionActivity: (projectId) => sessions.activity(projectId) }));
  app.route('/', knowledgeQueueRoutes({ registry, queue }));
  app.route('/', knowledgeSearchRoutes({ config, registry, artifacts, models: deps.models, search, map, retrieval, sessionActivity: (projectId) => sessions.activity(projectId) }));
  if (config.executorUnattended) app.route('/', executorRoutes(new Executor({ config, audit, session: (id) => { const record = sessions.get(id); const guard = sessions.dataGuard(id); const written = sessions.writtenPaths(id); return record && guard && written ? { record, guard, written } : undefined; }, sandbox: (id) => deps.isolation.active().find((w) => w.sessionId === id)?.path ?? null, git: (id) => deps.isolation.worktreeGit(id), sandboxProblem: deps.sandboxProblem, unattendedAllow: (id) => registry.get(id)?.unattendedAllow ?? [] })));
  app.route('/', deps.browser.routes());
  app.route('/', deps.browser.toolRoutes());
  app.route('/', deps.browser.savedRoutes());
  app.route('/', agentToolRoutes({ config, registry, artifacts, memory, models: deps.models, retrieval, map, search, sessionActivity: (projectId) => sessions.activity(projectId), sessionRoot: (id) => sessions.get(id)?.root }));
  if (config.mcpProxy) sessions.useMcpProxy((servers, session) => proxySpecs(config, servers, session));
  app.route('/', mcpProxyRoutes({ config, audit, facts: (id) => sessions.proxyFacts(id), danger: (root, text, written) => screenRequest('command', text, undefined, root, config, { strict: true, ...(written ? { gate: { written } } : {}) }), isProtected: (root, target) => isProtected(target, root, config.protectedPaths) }));
  const { intent } = deps;
  app.route('/', skillRoutes({ library, registry, pins: deps.pins, sets: deps.skillSets, sources: deps.sources, merges: deps.merges, dismissed: deps.dismissed, models: deps.models, intent, audit, session: (id) => sessions.get(id), cloudAllowed: () => memory.settings().cloudProposals, sourceOwner: (dir) => deps.packs.owner(dir),
    recent: () => sessions.records(),
    failing: (skillId) => sessions.list().filter((s) => s.skillsOpened.includes(skillId)).flatMap((s) => { const r = sessions.get(s.id); return r && wentWrong(r.status, commandVerdict(r.events)) ? [r] : []; }) }));
  app.route('/', packRoutes({ config, skills: () => library.all(), packs: deps.packs, audit }));
  app.route('/', memoryRoutes({ config, memory, queue: deps.proposals, proposer: deps.proposer, importer: deps.importer, registry, chatCloud: () => { const s = deps.models.status('chat'); return s.cloud ? s.host : null; }, audit,
    personaNote: (personaId, text, proposalId) => {
      try { deps.personas.applyChange(personaId, { field: 'notes', add: [text] }, proposalId); } catch (e) {
        audit({ actor: 'person', area: 'agents', action: 'persona proposal refused', outcome: 'denied', detail: `persona ${personaId}: notes, proposal ${proposalId}` });
        throw e;
      }
      audit({ actor: 'person', area: 'agents', action: 'persona proposal applied', outcome: 'applied', detail: `persona ${personaId}: notes, proposal ${proposalId}` });
    } }));
  app.route('/', mcpBridgeRoutes({ bridge: deps.mcpBridge, tokens: sessions.tokens }));
  app.route('/', mcpRoutes({ connections, signIn: mcpSignIn, catalog, registry, audit, firstUse: (id) => { const p = registry.get(id); if (p) withTools(p); } }));
  app.route('/', modelRoutes({ config, models: deps.models, audit, discovered: () => [...vendorModels.cached(), ...deps.apiProviders.registry.list().flatMap((p) => (deps.apiProviders.discovery.cached(p.id)?.models ?? []).map((id) => ({ provider: p.id, id, local: isLocal(p.baseUrl) })))] }));
  app.route('/', providerRoutes({ config, providers: deps.apiProviders, references: () => [...deps.models.references(), ...deps.agents.references()], audit }));
  app.route('/', artifactRoutes({
    config, registry, index: artifacts, reviews: deps.reviews, audit,
    sessionActivity: (projectId) => sessions.activity(projectId),
    sessionRecords: (projectId) => sessions.list(projectId).flatMap((s) => sessions.get(s.id) ?? []),
    turnChanges: (project, turns) => deps.restore.turnChanges(project, turns),
    fileChange: (project, pointId, file, context) => deps.restore.fileChange(project, pointId, file, context),
  }));
  const attributed = (projectId: string, root: string, sessionId: string) => artifacts.list(root, sessions.activity(projectId), { origin: 'agent' }).artifacts.filter((a) => a.origin.session?.id === sessionId);
  const written = (projectId: string, sessionId: string) => sessions.activity(projectId).find((s) => s.id === sessionId)?.writes.map((w) => w.path) ?? [];
  const changedFiles = (r: SessionRecord) => {
    const root = fs.existsSync(r.root) ? r.root : registry.get(r.projectId)?.path ?? r.root;
    return sessionFiles(root, r.root, attributed(r.projectId, root, r.id), written(r.projectId, r.id)).map((f) => f.path);
  };
  const profiles = (): TeamProfile[] => deps.agents.snapshot().map((p) => ({ ...p, tier: tierOfModel(deps.routerDeps.catalog(), p.model) }));
  // ERZA's own tools are on for a project from its first use; after that they are the person's to switch off.
  const withTools = (project: ProjectRecord): ProjectRecord => {
    const id = config.erzaToolsDefault ? connections.seedBuiltin(project.id, isPersonal(project) ? [...config.erzaToolsAllowed, ...config.personalToolsAllowed] : config.erzaToolsAllowed) : null;
    return id ? registry.setEnabled(project.id, 'enabledMcp', id, true) : project;
  };
  for (const project of registry.list()) withTools(project);
  const personal: PersonalSources = { projects: () => registry.projects(), withheld: (id) => memory.withheld(id), sessions: () => sessions.list().filter((s) => counted(s)), card: (id) => cards.peek(id) };
  const listed = () => projectFacts(personal, config).projects.map((p) => ({ id: p.id, name: p.name }));
  const portfolio = async () => {
    if (!config.graph) return null;
    try { return await new GraphReader(() => deps.graph.repository(), config).portfolio(listed()); } catch { return null; }
  };
  const extras = withExecutor(config, withTeam({ config, profiles, toolsSpec: erzaToolsSpec(config) }, withIsolation(deps.isolation, sessionExtras({ config, library, connections, memory, prepare: withTools, overview: async () => overviewBlock(personal, config, await portfolio()), narrow: (root, ids, prompt, stage) => intent.narrow(root, ids, prompt, stage) }))));
  deps.chatExtras.current = extras;
  const record = (sessionId: string) => { const held = deps.handoffRecords.get(sessionId); return held ? renderRecord(held, config.untrustedLabelChars) : null; };
  sessions.useRecordText(record);
  // Before the auto handoff below reads it, so a continued run carries this turn's state.
  sessions.onTurnSettled((r) => { try { deps.handoffRecords.afterTurn(r, changedFiles(r)); } catch (e) { console.warn(`The handoff record of ${r.id} was not written: ${(e as Error).message}`); } });
  sessions.onTurnSettled(autoHandoff({ config, sessions, registry, audit, extras, changedFiles, record }));
  app.route('/', personalRoutes({
    config, audit, registry, handoffs: deps.handoffs, summarize: (p, exists) => projectSummary(overview, p, exists), session: (id) => sessions.get(id),
    start: (project, from, prompt, title) => {
      const provider = from?.provider ?? sessions.adapters().find((a) => !a.profileOnly)?.descriptor.id;
      if (!provider) throw new HttpError('No runtime is available to start a session.', 409);
      return startSession(sessions, extras, project, provider, prompt, undefined, {}, { title, ...(from?.profileId ? { profileId: from.profileId } : {}) });
    },
  }));
  app.route('/', graphToolRoutes({ config, registry, graph: deps.graph, listed }));
  app.route('/', graphMapRoutes({ config, registry, graph: deps.graph, visible: () => projectFacts(personal, config).projects.map((p) => ({ id: p.id, name: p.name, kind: p.kind, openCount: p.openCount, lastWorked: p.lastWorked, addedAt: registry.get(p.id)?.addedAt ?? '', path: registry.get(p.id)?.path ?? '' })) }));
  app.route('/', improvementRoutes(deps.improvement, config));
  const personalTool = personalTools({ config, audit, registry, sources: personal, handoffs: deps.handoffs, ask: (p, query, limit) => retrieval.ask(p, query, limit, sessions.activity(p.id)),
    everything: (projects, query) => everything.search(projects, query, (id) => sessions.activity(id)),
    warm: async () => { await Promise.all(registry.projects().map((p) => cards.card(p).catch(() => null))); },
  });
  app.route('/', personalToolRoutes(personalTool));
  app.route('/', userHarnessRoutes({ harness: deps.userHarness, tool: personalTool, personalId: () => registry.personalId() }));
  app.route('/', sessionSearchRoutes({ config, search: deps.sessionSearch, registry, withheld: (id) => memory.withheld(id), audit }));
  // A deleted conversation leaves the index at once, not at the next search.
  app.use('/api/sessions/:sid', async (c, next) => { await next(); if (c.req.method === 'DELETE' && c.res.ok) deps.sessionSearch.sync().catch((e: Error) => console.warn(`Past conversations could not be indexed: ${e.message}`)); });
  const startGuard = new StartGuard(config.sessionDedupeMs, Math.max(config.sessionDedupeMs, config.autoConfirmWaitMs));
  app.route('/', sessionRoutes({ audit, teamRefusal: TEAM_REFUSAL, guard: startGuard, config, registry, sessions, changedFiles, extras, records: deps.handoffRecords, record, isolation: (runtime, input) => deps.sandbox.check(runtime, input), autoStamp: (projectId, chosen) => deps.decisions.take(projectId, chosen), routing: startStamper(deps.router, (id) => deps.agents.resolve(id)?.model ?? null), personaPick: (w) => deps.personaPick(w), personas: deps.personaDirectory, card: { check: (projectId, cardId) => starts.admit(projectId, cardId), link: async (projectId, cardId, sessionId) => { await deps.board.attach(projectId, cardId, sessionId, null); } } }));
  app.route('/', commandRuleRoutes({ registry, rules: sessions.rules }));
  app.route('/', permissionsRoutes({ config, registry, rules: sessions.rules, personas: { list: () => deps.personas.list(), limits: (id) => deps.personas.get(id)?.limits }, session: (id) => sessions.get(id), audit, sandbox: () => deps.sandbox.status() }));
  const teamRuns = new TeamRuns({
    persona: (id, projectId) => deps.personaDirectory.open(id, { projectId }),
    config, audit, profiles, written, route: (req) => deps.router.decide(req),
    session: (id) => sessions.get(id),
    sessions: (projectId) => sessions.list(projectId),
    scopeHolds: (provider, mode) => scopeHolds(sessions.descriptor(provider), mode),
    dangerousMode: (provider, mode) => { const d = sessions.descriptor(provider); return d?.modes.find((m) => m.value === (mode ?? d.defaultMode))?.dangerous === true; },
    start: (projectId, provider, prompt, mode, isolate, more) => startSession(sessions, extras, registry.require(projectId), provider, prompt, mode, isolate === null ? {} : { isolate: { name: isolate } }, more),
    held: (id) => sessions.dataGuard(id)?.sources() ?? [],
    hold: (id, label, source) => sessions.dataGuard(id)?.hold(label, source),
    cancel: (id) => sessions.cancel(id, 'agent'),
    watch: (id, listener) => sessions.subscribe(id, listener),
    review: (id, settled) => deps.isolation.view(id, settled),
    doneWhen: deps.teamDoneWhen ?? ((c) => checkDoneWhen({
      doneWhen: c.doneWhen, output: c.output,
      req: { runId: '', nodeId: 'team-done-when', attempt: 1, scope: PERSONAL_SCOPE, runAs: 'agent', projectId: c.projectId, signal: c.signal, emit: () => {} },
      deps: { model: deps.workflowRuns.model, gate: deps.workflowRuns.gate, profileId: config.workflowDoneWhenProfile || c.profileId, prompt: config.workflowDoneWhenPrompt, maxUsd: config.workflowDoneWhenMaxUsd, timeoutMs: config.workflowDoneWhenTimeoutMs, outputChars: config.workflowDoneWhenOutputChars },
    })),
  });
  app.route('/', teamRoutes(teamRuns));
  deps.stepTeam.spent = (id) => teamRuns.spent(id);
  deps.stepTeam.start = (project, profileId, prompt, more, team) => startSession(sessions, extras, project, profileId, prompt, undefined, { team, teamBuilt: true }, more);
  const planRuntime = () => {
    const adapter = sessions.adapters().find((a) => !a.profileOnly);
    if (!adapter) throw new HttpError('No runtime is available to start a session.', 409);
    return adapter.descriptor;
  };
  app.route('/', planRoutes(new PlanRuns({
    config, audit, store: new Store(config.dataDir),
    cancel: (id) => sessions.cancel(id),
    root: (projectId) => registry.require(projectId).path,
    modeKnown: (mode) => planRuntime().modes.some((m) => m.value === mode),
    protects: (root, file) => isProtected(file, root, config.protectedPaths),
    start: async (projectId, prompt, mode, more) => {
      const picked = await deps.planPick({ projectId, runtimeId: planRuntime().id, text: prompt, step: more.title?.startsWith('Plan step') === true }).catch(() => null);
      return startSession(sessions, extras, registry.require(projectId), planRuntime().id, prompt, mode, {}, { ...more, routingSource: 'plan-step', ...(picked ? { model: picked.model, routing: picked.routing, ...(picked.effort ? { effort: { profile: picked.effort } } : {}) } : {}) });
    },
    session: (id) => sessions.get(id),
    watch: (id, listener) => sessions.subscribe(id, listener),
    log: (row) => deps.taskLog.recordPlan(row),
  })));
  // Home's box and the Personal screen share one answering path for what ERZA's own records can answer.
  const ownAnswer = async (text: string) => { const r = routeQuestion(text, personalAnswers.rules); return r && r.kind !== 'reasoning' ? answerQuestion(text, personalAnswers) : null; };
  const assistant = assistantRoutes({ startedByHand: (projectId, prompt, ms) => startGuard.startedWithin(projectId, prompt, ms), ...assistantDeps({ config, registry, library, schedules: deps.schedules, memory, models: deps.models, retrieval, cards, everything, sessions, audit, extras, pick: deps.assistantPick }), personal: ownAnswer, workflow: (id, text, conversationId, projectId, here) => deps.workflowRuns.triggers.chat(id, text, undefined, conversationId, projectId, here) });
  assistant.onError(errorReply);
  app.route('/', assistant);
  // Telegram text takes the Home chat's own path in process: no route of its own, no more than the page may do.
  const inProcess = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
    const r = await assistant.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const json = (await r.json().catch(() => ({}))) as T & { error?: string };
    if (!r.ok) throw new Error(json.error ?? `status ${r.status}`);
    return json;
  };
  const ownerChat = createOwnerChat({
    config, store: new Store(config.dataDir), audit,
    ask: (text, history) => inProcess<AssistantRouteResponse>('/api/assistant/route', { text, history, manualStart: true }),
    confirm: async (id) => { await inProcess(`/api/assistant/proposals/${encodeURIComponent(id)}/confirm`, {}); },
    reject: async (id) => { await inProcess(`/api/assistant/proposals/${encodeURIComponent(id)}/reject`, {}); },
  });
  deps.approvalChannels.attach({ on: () => config.ownerChatOn, handler: ownerChat.handle, proposals: ownerChat.proposals });
  app.route('/', voiceRoutes({ config, transcriber: () => deps.models.transcriber(), transcriptionUrl: () => deps.models.status('transcription').settings.url, speech: deps.speech, audit }));
  const fileStore = deps.files?.store;
  if (fileStore) {
    app.route('/', fileRoutes({ store: fileStore, maxBytes: config.filesMaxBytes, scope: PERSONAL_SCOPE }));
    setInterval(() => void fileStore.sweep(new Date()).catch((e: Error) => console.warn(`Expired files could not be swept: ${e.message}`)), config.filesSweepMinutes * 60_000).unref();
  }
  const evidenceDeps = { config, registry, approvals: deps.approvals, reports: operations, session: (id: string) => sessions.get(id), attributed, written, fromRestorePoint: (projectId: string, sessionId: string, files: string[]) => deps.restore.sessionDiff(registry.require(projectId), sessionId, files) };
  app.route('/', evidenceRoutes(evidenceDeps));
  const readEvidence = evidenceReader(evidenceDeps);
  const gate = new GateService({
    reader: deps.board.reader, config,
    evidence: (id) => readEvidence(id).catch(() => null),
    guardStops: (id) => { const r = sessions.get(id); return r ? guardStopsOf(r) : []; },
    checker: cardChecker({
      session: (id) => sessions.get(id),
      verdict: (c) => checkDoneWhen({
        doneWhen: c.doneWhen, output: c.output,
        req: { runId: '', nodeId: 'card-done-when', attempt: 1, scope: PERSONAL_SCOPE, runAs: 'agent', projectId: c.projectId, signal: c.signal, emit: () => {} },
        deps: { model: deps.workflowRuns.model, gate: deps.workflowRuns.gate, profileId: config.agileCheckerProfile || c.profileId, prompt: config.workflowDoneWhenPrompt, maxUsd: config.agileCheckerMaxUsd, timeoutMs: config.agileCheckerTimeoutMs, outputChars: config.workflowDoneWhenOutputChars },
      }),
    }),
  });
  deps.board.gates.attach(gate);
  deps.rituals.useFlags((projectId, cardId) => gate.flags(projectId, cardId));
  app.route('/', restoreRoutes({ registry, restore: deps.restore }));
  app.route('/', isolationRoutes({ isolation: deps.isolation, session: (id) => sessions.get(id), projects: () => registry.list(), busy: (root) => sessions.list().some((s) => s.root === root && isActiveSession(s.status)) }));
  app.route('/', auditRoutes({ audit: deps.audit }));
  app.route('/', changesRoutes({ config, registry }));
  app.route('/', dashboardRoutes({
    config, connections, audit: deps.audit, reports: operations, knowledge: (id) => search.state(id), harness: detectHarness,
    sessions: { records: () => sessions.records().filter((r) => counted(r)) },
    memory: { identity: () => memory.identity(), identityChangedAt: () => memory.identityChangedAt(), settings: () => memory.settings(), list: () => memory.current(), proposals: () => deps.proposals.list() },
    projects: () => registry.projects().filter((p) => counted(p)),
    skills: () => skillHealth(library, deps.pins, registry.list()),
    models: () => MODEL_CATEGORIES.map((category) => ({ category, problem: deps.models.status(category).problem, health: deps.models.meter.health(category) })),
    schedules: () => scheduleViews(deps.schedules),
  }));
  app.route('/', scheduleRoutes({ config, scheduler: deps.schedules, env: scheduleEnv(deps), audit }));
  if (config.trialEnabled) app.route('/', trialRoutes({
    config, store: new Store(config.dataDir), projects: () => registry.list().filter((p) => counted(p)), sessions: () => sessions.records().filter((r) => counted(r)),
    audit: () => deps.audit.kept(), restorePoints: () => deps.restore.kept(), schedules: () => scheduleViews(deps.schedules),
  }));
  const boundaryModels = () => MODEL_CATEGORIES.map((c) => targetOf(c, deps.models.status(c).settings));
  const boundaryProviders = (): BoundaryProvider[] => deps.apiProviders.registry.list().map((p) => ({ id: p.id, label: p.label, baseUrl: p.baseUrl, keyPresent: ['env-set', 'stored'].includes(deps.apiProviders.keyState(p)) }));
  app.route('/', dataGuardRoutes({ boundary: () => dataBoundary(config, boundaryModels(), boundaryProviders()), session: (id) => { const record = sessions.get(id); const guard = sessions.dataGuard(id); return record && guard ? { record, guard } : undefined; }, audit }));
  const active = () => sessions.list().filter((s) => isActiveSession(s.status));
  const workflowTests = new WorkflowTestStore(deps.databases);
  const publishGate = new PublishGate({ tests: workflowTests, lang: workflowCel(config), limits: { timeoutMs: config.workflowTestTimeoutMs, stepLimit: config.workflowStepLimit, expressionSteps: config.workflowExpressionSteps } });
  app.route('/', workflowTestRoutes({ store: deps.workflows, tests: workflowTests, gate: publishGate, maxCases: config.workflowTestMaxCases, audit }));
  app.route('/', workflowRoutes({ projectExists: (id) => registry.get(id) !== undefined, files: config.workflowFiles, browser: config.browserEnabled, projectNodes: config.workflowProjectNodes, teamMembers: config.workflowTeamMembers, gate: publishGate, audit, store: deps.workflows, removal: workflowRemoval, notes: config.workflowNotesMax, noteChars: config.workflowNoteChars, placement: (definition) => placementRefusal(definition, (id, projectId) => deps.serviceConnections.placements.placed(id, projectId)) }));
  app.route('/', workflowTeamRoutes({
    store: deps.workflows, personas: { get: (id) => { const p = deps.personas.get(id); return p && { id: p.id, name: p.name, instructions: p.instructions }; } },
    projectExists: (id) => registry.get(id) !== undefined,
    limits: { members: config.workflowTeamMembers, rounds: config.workflowTeamRounds, turns: config.workflowTeamTurns, roundsMax: config.workflowTeamRoundsMax, nameChars: config.workflowNameChars },
  }));
  app.route('/', workflowLoopRoutes({
    scope: PERSONAL_SCOPE,
    store: deps.workflows, personas: { get: (id) => deps.personas.get(id) },
    projectExists: (id) => registry.get(id) !== undefined, specsFolder: config.workflowSpecsFolder, specsExclude: config.workflowSpecsExclude, nameChars: config.workflowNameChars,
  }));
  app.route('/', workflowSdlcRoutes({
    scope: PERSONAL_SCOPE,
    store: deps.workflows, personas: { get: (id) => deps.personas.get(id) },
    projectExists: (id) => registry.get(id) !== undefined, parallel: config.workflowSdlcParallel, nameChars: config.workflowNameChars, notesChars: config.workflowSdlcNotesChars,
  }));
  app.route('/', workflowAgentRoutes({ kits: deps.workflowRuns.kits, grants: deps.workflowRuns.grants, workflowExists: (id) => deps.workflows.get(id) }));
  app.route('/', connectionRoutes({ connections: deps.serviceConnections, config, audit, fetchFn: egressFetch(config), known: (id) => { registry.known(id); }, emit: (e) => deps.events.emit(e) }));
  app.use('/hooks/*', inboundRateGate({ perMinute: config.workflowWebhookRatePerMin, burst: config.workflowWebhookRateBurst, maxKeys: config.workflowWebhookRateKeys, pathMultiple: config.workflowWebhookPathMultiple }));
  app.use('/forms/*', inboundRateGate({ perMinute: config.workflowWebhookRatePerMin, burst: config.workflowWebhookRateBurst, maxKeys: config.workflowWebhookRateKeys, pathMultiple: config.workflowWebhookPathMultiple }));
  app.route('/', serviceHookRoutes({ config, catalog: deps.serviceConnections.catalog, store: deps.serviceConnections.store, deliver: (e) => deps.workflowRuns.triggers.services.deliver(e), audit: (detail, outcome) => audit({ actor: 'app', area: 'connections', action: 'service delivery', detail, outcome }) }));
  app.route('/', actionRoutes({
    catalogue: catalogueDeps({
      services: { list: () => deps.serviceConnections.store.list(), definition: (id) => deps.serviceConnections.catalog.get(id), problem: (cid, sid, aid) => deps.serviceConnections.calls.problem(cid, sid, aid) },
      workflows: deps.workflows, mcp: async () => (await connections.list()).connections, max: config.actionListMax, warn: (line) => console.warn(line),
    }),
    enabled: config.actionExposeEnabled, scope: PERSONAL_SCOPE, store: new ExposureStore(() => deps.workflowRuns.runs.database()), ...(deps.workflowRuns.serviceCall ? { service: deps.workflowRuns.serviceCall } : {}),
    limiter: new RateLimiter({ perMinute: config.actionCallsPerMinute, burst: config.actionCallsPerMinute, maxKeys: config.workflowWebhookRateKeys }), audit,
    limits: { timeoutMs: config.actionCallTimeoutMs, argChars: config.actionArgChars, outputChars: config.workflowToolOutputChars, labelChars: config.untrustedLabelChars },
  }));
  app.route('/', toolRoutes({ connections, servicePresets: () => servicePresets(deps.serviceConnections.catalog, deps.serviceConnections.store), serviceConnections: () => deps.serviceConnections.manager.list(), projectName: (id) => registry.get(id)?.name ?? null, secrets: deps.workflowSecrets, valueChars: config.fileLimitChars }));
  app.route('/', webhookRoutes({
    workflows: deps.workflows, runs: deps.workflowRuns.service, secret: (name, scope) => deps.workflowSecrets.resolve(name, scope), scope: PERSONAL_SCOPE, windowMs: config.workflowWebhookWindowMs, bodyBytes: config.workflowWebhookBodyBytes, bodyTimeoutMs: config.workflowWebhookBodyTimeoutMs,
    audit: (detail, outcome, action = 'webhook delivery') => audit({ actor: 'app', area: 'workflows', action, detail, outcome }),
    v2: inboundV2(config, { runs: deps.workflowRuns.runs, workflows: deps.workflows, verifyService: deliveryVerifier({ catalog: deps.serviceConnections.catalog, store: deps.serviceConnections.store, windowMs: config.workflowWebhookWindowMs }) }),
    switchedOff: () => triggerSwitchedOff(config, 'webhooks'), gate: (projectId) => triggerGate(config, registry)('webhooks', projectId),
  }));
  app.route('/', formRoutesFor(config, {
    workflows: deps.workflows, runs: deps.workflowRuns.service, store: deps.workflowRuns.runs, vault: deps.workflowSecrets, scope: PERSONAL_SCOPE,
    audit: (detail, outcome, action) => audit({ actor: 'app', area: 'workflows', action, detail, outcome }),
  }));
  app.route('/', resumeRoutes({
    workflows: deps.workflows, runs: deps.workflowRuns.runs, service: deps.workflowRuns.service, secret: (name, scope) => deps.workflowSecrets.resolve(name, scope), windowMs: config.workflowWebhookWindowMs, bodyBytes: config.workflowWebhookBodyBytes, bodyTimeoutMs: config.workflowWebhookBodyTimeoutMs,
    audit: (detail, outcome) => audit({ actor: 'app', area: 'workflows', action: 'event resume', detail, outcome }),
  }));
  app.route('/', chatRoutes({ triggers: deps.workflowRuns.triggers, messageChars: config.personalQuestionChars, here: (c) => byPersonHere(c, config) }));
  app.route('/', chatHookRoutes({
    workflows: deps.workflows, runs: deps.workflowRuns.runs, triggers: deps.workflowRuns.triggers, secret: (name, scope) => deps.workflowSecrets.resolve(name, scope), windowMs: config.workflowWebhookWindowMs, bodyBytes: config.workflowWebhookBodyBytes, bodyTimeoutMs: config.workflowWebhookBodyTimeoutMs, messageChars: config.personalQuestionChars,
    audit: (detail, outcome) => audit({ actor: 'app', area: 'workflows', action: 'chat message', detail, outcome }),
  }));
  app.route('/', knowledgeSourceRoutes({ projects: (id) => (id ? [registry.require(id)] : registry.list()), documents: (id) => deps.documents.indexedFiles(registry.require(id)), listLimit: config.workflowKnowledgeListLimit }));
  app.route('/', draftRoutes({
    store: deps.workflows, lang: workflowCel(config),
    chat: () => ({ service: deps.models.chat(), cloud: deps.models.status('chat').cloud, problem: deps.models.status('chat').problem }),
    settings: { attempts: config.workflowDraftAttempts, timeoutMs: config.workflowDraftTimeoutMs, maxTokens: config.workflowDraftMaxTokens, schemaDepth: config.workflowDraftSchemaDepth, promptChars: config.workflowDraftPromptChars, nameChars: config.workflowNameChars },
  }));
  app.route('/', deliveryRoutes({ service: deps.delivery, feedbackBytes: config.deliveryFeedbackBytes, feedbackTimeoutMs: config.workflowWebhookBodyTimeoutMs }));
  app.route('/', exportRoutes({ ...deps.workflowExport, nameChars: config.workflowNameChars, zipBytes: config.workflowImportZipBytes, maxDocuments: config.deliveryPackMaxDocuments, maxEvals: config.deliveryEvalMaxCases, hasPersona: (id) => deps.personas.get(id) !== undefined }));
  app.route('/', externalImportRoutes({ imports: deps.externalImports, enabled: config.externalImport, bytes: config.externalImportBytes, ms: config.externalImportMs }));
  app.route('/', backgroundRoutes(deps.background));
  app.route('/', eventRoutes({ events: deps.events, pingMs: config.streamPingMs }));
  app.route('/', deps.approvalChannels.routes);
  const traceDeps = { runs: deps.workflowRuns.runs, depth: config.workflowTraceDepth, children: config.workflowTraceChildren, stepsPage: config.workflowTraceStepsPage, session: (id: string) => { const r = sessions.get(id); return r ? sessionUse(r) : null; } };
  app.route('/', runRoutes({
    service: deps.workflowRuns.service, audit, listLimit: config.workflowEventPage, textChars: config.agentFieldChars, runsPage: config.workflowRunsPage, runsPageMax: config.workflowRunsPageMax,
    versionNumbers: async (wid) => new Map((await deps.workflows.versions(wid)).map((v) => [v.id, v.number])),
    approvals: openApprovals, approvalsPage: config.workflowInboxPage,
    traceSteps: (rid, after) => traceStepPage(traceDeps, rid, after),
    trace: (rid) => runTrace(traceDeps, rid),
    sessionCost: (id) => traceDeps.session(id)?.costUsd ?? null,
  }));
  app.route('/', projectWorkflowRoutes({ scope: PERSONAL_SCOPE, service: deps.workflowRuns.service, runs: deps.workflowRuns.runs, workflows: deps.workflows, itemsPage: config.workflowItemsPage, itemsMax: config.workflowMapMax, here: (c) => byPersonHere(c, config), retry: deps.workflowRuns.retryItem, audit }));
  app.route('/', lifecycleRoutes({
    config, audit, shutdown: deps.shutdown, version: deps.version, structuredDump: () => deps.databases.dump(),
    updater: deps.version && deps.shutdown ? new Updater({ config, root: REPO_ROOT, audit, status: (fresh) => deps.version!.status(fresh), shutdown: deps.shutdown, busy: () => busyMessage(active()), structured: () => deps.databases.dump(), helper: deps.shellRestart && (() => deps.shellRestart!()), shell: deps.version.release ?? undefined }) : undefined,
    running: active,
    models: boundaryModels,
    providers: boundaryProviders,
    steps: () => ({
      profile: memory.identity().trim() !== '',
      project: registry.projects().length > 0,
      models: MODEL_CATEGORIES.some((c) => { const s = deps.models.status(c); return s.settings.adapter !== null && s.problem === null; }),
      chat: sessions.list().length > 0,
    }),
    bridge: { audit: () => deps.audit.snapshot({ limit: 1 }).chain, scheduleProblems: () => deps.schedules.attention(registry).map((a) => a.text) },
  }));
  app.route('/', setupRoutes({
    config, audit, store: new Store(config.dataDir), launch: openTerminal, hint: installHint, root: REPO_ROOT, download: { fetch, untar: systemUntar },
    checks: () => runChecks({ config, root: REPO_ROOT, ...machineProbes(config), models: boundaryModels(), providers: boundaryProviders(), bridge: null, running: true }),
    sandbox: () => deps.sandbox.status(),
    projects: () => registry.projects().length,
    run: machineProbes(config).run,
    refreshPath: () => { if (process.platform === 'win32') refreshPath(() => registryPaths(config.probeTimeoutMs)); },
  }));
  app.route('/', guideRoutes({ config }));
  app.all('/api/*', (c) => c.json({ error: 'Not found.' }, 404));
  app.get('*', webShell(config, (c) => cookieAuthed(c, config, deps.auth)));
  return app;
}

export { TOKEN_HEADER };
