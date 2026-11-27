import type { PersonaDeniable } from '../../../../contracts/personas.ts';
import type { ProjectAutonomy } from '../../../../contracts/api.ts';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { endedUnanswered, isActiveSession, isRunningSession, skillOpenedAt, type ApprovalPolicy, type AuditActor, type ProviderDescriptor, type ResultEvent, type RunCeiling, type SessionCapabilities, type SessionEvent, type SessionEventBody, type SessionRecord, type SessionSkillSet, type SessionSummary, type TeamSettings, type AutoStamp, type RoutingStamp, type WorkSource, type SessionPersona } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import { loadConfig, type Config } from '../../shared/config.ts';
import { isLocal } from '../../shared/place.ts';
import type { Store } from '../../shared/store.ts';
import { MODEL_ID, MODEL_ID_HINT } from '../../shared/text.ts';
import { DataGuard, mcpName, type Label } from '../data-guard/index.ts';
import type { ProjectRecord } from '../projects/index.ts';
import { bypassDecision } from './bypass.ts';
import { ApprovalCoordinator } from './approval-coordinator.ts';
import { SessionHistory } from './history.ts';
import { waitedOf, type Live, type TurnPolicy } from './live.ts';
import { SessionBudget } from './session-budget.ts';
import { SessionError } from './session-error.ts';
import { sandboxDrift, type ContinueAs } from './sandbox-drift.ts';
import { harnessIdentityEnv } from './identity.ts';
import { CLAUDE_NO_SELF_SCHEDULING } from './providers/claude.ts';
import { ModeMismatchError } from './providers/codex-effective-mode.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { STORED_KEY_ENV, type ApprovalDecision, type McpLaunch, type ProfileLaunch, type ProviderAdapter, type SandboxPrep, type SessionGrant, type SessionSkill, type TurnContext, type TurnSandbox } from './providers/types.ts';
import { CommandRules } from './command-rules.ts';
import { ownShare } from './running-total.ts';
import { blindTurns } from './blind.ts';
import { hasCeiling, limitText } from './ceiling.ts';
import { resolveEffort, withProfileCaps, type EffortChoice } from './effort.ts';
import { LoopGuard } from './loop-guard.ts';
import { modeAsks } from './write-scope.ts';
import { isProtected, screenRequest } from './protected.ts';
import { WrittenPaths } from './written-paths.ts';
import { workFolderProblem, workFolderText } from './work-folder.ts';
import { planSkills } from './skills.ts';
import { dearer, priceOf, sameModel } from './model-check.ts';
import { TurnEstimate } from './live-cost.ts';
import { taskSpend } from './task-spend.ts';
import { approvalUnheld, copyEnforced, personaMode, personaRefusal } from './persona-gate.ts';
import { loadCatalog } from '../models/index.ts';
import { SESSION_TOKEN_ENV, SessionTokens } from '../../shared/session-tokens.ts';
import { TOKEN_HEADER } from '../../shared/security.ts';
import { progressReading } from './context-share.ts';
import { ACP_COMPACT_NAME } from './providers/acp-commands.ts';
import { egressLevelText, onceEach, startTurnEgress, type TurnEgress } from './egress.ts';

const TITLE_CHARS = loadConfig().sessionTitleChars;
const clipTitle = (line: string) => (line.length > TITLE_CHARS ? `${line.slice(0, TITLE_CHARS - 1).trimEnd()}…` : line);

// A prompt's first sentence names its session, cut at a word: lists show what was asked, not a wall of text.
export function titleFromPrompt(text: string, max = TITLE_CHARS): string {
  const line = text.split(/\r?\n/).find((l) => l.trim())?.trim() ?? '';
  const sentence = /^(.{12,}?[.?!؟]["'”»)]?)(?=\s|$)/u.exec(line)?.[1] ?? line;
  if (sentence.length <= max) return sentence;
  const cut = sentence.slice(0, max - 1);
  const word = cut.lastIndexOf(' ');
  return `${(word > max / 2 ? cut.slice(0, word) : cut).trimEnd()}…`;
}

export { SessionError };
export { APPROVAL_DECISIONS, type ApprovalChoice } from './approval-coordinator.ts';

export function skillsOpened(r: SessionRecord): string[] {
  return (r.capabilities?.skills ?? []).filter((s) => s.path && skillOpenedAt(r.events, s.path)).map((s) => s.id);
}

// turns: when each turn ran, from its first event to its last; idle time between turns belongs to none.
export interface SessionActivity { id: string; title: string; from: string; to: string; turns: { from: string; to: string }[]; writes: { path: string; from: string; to: string; tool: string }[] }

// An agent profile as a session starts from it: which runtime, which model (null: the runtime's default) and its settings.
// refused: the profile exists but cannot start now, and why (a cloud provider not yet agreed to).
export interface ResolvedProfile { id: string; runtime: string; model: string | null; launch?: ProfileLaunch; refused?: string }
export type ProfileResolver = (id: string) => ResolvedProfile | null;


// What the project contributes to a session: context put before the first prompt, and MCP servers for the runtime.
export interface SessionExtras { preamble?: string; capabilities?: SessionCapabilities; mcp?: McpLaunch[]; skills?: SessionSkill[]; skillSet?: SessionSkillSet; keepRuntimeMcp?: boolean; title?: string; unattended?: boolean; scheduleId?: string; origin?: 'workflow'; actor?: AuditActor; approvalWaitMs?: number;
  // An isolated session: its id and working folder are chosen with its copy; release undoes the copy when the session does not start.
  id?: string; cwd?: string; release?: () => Promise<void>;
  confirmDangerous?: boolean; handoffFrom?: string; auto?: AutoStamp; routing?: RoutingStamp; routingSource?: WorkSource;
  // The persona it runs as, kept on the record; its compiled text goes before the first prompt.
  persona?: SessionPersona; personaInstructions?: string;
  // Start in study mode: the project's own settings are not loaded and nothing can be written.
  study?: boolean;
  // The agent profile to start from, when not given in place of the provider; model overrides the profile's.
  profileId?: string; model?: string; team?: TeamSettings; parentId?: string; teamTaskId?: string; teamWrites?: string[]; doneWhen?: string; memberAsks?: PersonaDeniable[];
  // The person chose to run it without isolation; hooks: the ones isolation could not run, for the record.
  withoutIsolation?: { hooks: string[] };
  // The working folder is a disposable copy that is deleted after the session, so a write restriction the runtime cannot hold is held by the copy.
  throwaway?: boolean;
  // In place of the configured ceiling for the first turn, such as a schedule's own.
  ceiling?: RunCeiling;
  // A handoff carries the data-guard labels its parent held.
  heldLabels?: { label: Label; source: string }[];
  // The person's effort or profile pick; absent: the configured default profile, if any.
  effort?: EffortChoice }

// A longer delay makes setTimeout fire at once.
const MAX_TIMER_MS = 2 ** 31 - 1;

const bridgedIds = (servers: McpLaunch[]): string[] => servers.flatMap((s) => (s.transport !== 'stdio' && s.viaBridge ? [s.viaBridge] : []));
type McpProxy = (servers: McpLaunch[], session: { id: string; projectId: string }) => McpLaunch[];


export class SessionManager {
  private readonly config: Config;
  private readonly history: SessionHistory;
  private readonly providers: Map<string, ProviderAdapter>;
  private readonly sessions = new Map<string, Live>();
  private readonly hookSightings = new Map<string, { at: string; sessionId: string }>();
  private readonly activityCache = new WeakMap<SessionRecord, { seen: number; value: SessionActivity }>();
  private readonly audit: Audit;
  private readonly policy: (projectId: string) => ApprovalPolicy | undefined;
  private readonly profiles: ProfileResolver;
  private mcpProxy: McpProxy | null = null;
  private readonly settledListeners = new Set<(record: SessionRecord, unattended: boolean) => void>();
  readonly rules: CommandRules;
  private readonly coordinator: ApprovalCoordinator;
  private readonly budget: SessionBudget;
  readonly tokens = new SessionTokens();
  private readonly startingListeners = new Set<(record: SessionRecord) => Promise<void>>();

  constructor(config: Config, store: Store, providers: ProviderAdapter[], audit: Audit = () => {}, policy: (projectId: string) => ApprovalPolicy | undefined = () => undefined, profiles: ProfileResolver = () => null, rules?: CommandRules, trusted: (projectId: string) => boolean = () => false) {
    this.config = config;
    this.rules = rules ?? new CommandRules(config, store);
    this.coordinator = new ApprovalCoordinator({ config, audit, policy, rules: this.rules, trusted, emit: (live, body) => this.emit(live, body), runUnreadable: (id) => this.runUnreadable(id), unattendedAllow: (id) => this.unattendedAllow(id), asks: (r) => modeAsks(this.descriptor(r.provider), r.mode), breaker: (live, why) => this.tripBreaker(live, why), stop: (live, why) => { live.limit = why; this.cancel(live.record.id, 'app', why); }, unattendedWait: (id) => this.unattendedWait(id), autonomy: (id) => this.autonomy(id) });
    this.budget = new SessionBudget(config, () => this.records(), (s) => this.sessions.get(s)?.record);
    this.audit = audit;
    this.policy = policy;
    this.profiles = profiles;
    this.history = new SessionHistory(store, config.sessionSaveDelayMs);
    this.providers = new Map(providers.map((p) => [p.descriptor.id, p]));
    // A session that was running when the bridge stopped cannot be reattached: it is shown as interrupted, or as
    // cancelled without a confirmed stop when a cancel was already under way.
    for (const record of this.history.load(new Map(providers.map((p) => [p.descriptor.id, p.descriptor])))) {
      if (record.status === 'cancelling') this.unconfirmedStop(record);
      const live: Live = { record, abort: null, approvals: new Map(), listeners: new Set(), grants: new Set(), guard: this.guarded(record), written: new WrittenPaths() };
      this.sessions.set(record.id, live);
      if (isActiveSession(record.status)) this.interrupt(live);
      this.noteHooks(record);
    }
  }

  adapters(): ProviderAdapter[] { return [...this.providers.values()]; }

  // Told once per turn after its verdict is recorded, whatever the verdict; a listener's failure never reaches the turn.
  onTurnSettled(listener: (record: SessionRecord, unattended: boolean) => void): void { this.settledListeners.add(listener); }

  // Awaited before the runtime starts, in every mode, so a restore point holds the folder as it was; a failure never reaches the turn.
  onTurnStarting(listener: (record: SessionRecord) => Promise<void>): void { this.startingListeners.add(listener); }

  // Asked before a session starts or continues; throws when the folder starts unreviewed code, else says whether the session runs in study mode.
  private launchGate: (projectId: string, study: boolean) => { study: boolean } = (_projectId, study) => ({ study });

  setLaunchGate(gate: (projectId: string, study: boolean) => { study: boolean }): void { this.launchGate = gate; }

  private providerKey: (providerId: string) => Promise<string | undefined> = async () => undefined;

  setProviderKey(resolve: (providerId: string) => Promise<string | undefined>): void { this.providerKey = resolve; }

  private settingsReviewed: (projectId: string) => boolean = () => false;

  setSettingsReviewed(reviewed: (projectId: string) => boolean): void { this.settingsReviewed = reviewed; }

  private fullAccess: (projectId: string) => boolean = () => false;

  setFullAccess(allowed: (projectId: string) => boolean): void { this.fullAccess = allowed; }

  private sandboxer: SandboxPrep | null = null;

  setSandbox(prepare: SandboxPrep): void { this.sandboxer = prepare; }

  private runUnreadable: (projectId: string) => boolean = () => false;

  setRunUnreadable(allowed: (projectId: string) => boolean): void { this.runUnreadable = allowed; }
  private unattendedAllow: (projectId: string) => string[] = () => [];
  private unattendedWait: (projectId: string) => boolean = () => false;
  private autonomy: (projectId: string) => ProjectAutonomy | undefined = () => undefined;
  setAutonomy(of: (projectId: string) => ProjectAutonomy | undefined): void { this.autonomy = of; }
  setUnattendedWait(on: (projectId: string) => boolean): void { this.unattendedWait = on; }
  setUnattendedAllow(entries: (projectId: string) => string[]): void { this.unattendedAllow = entries; }

  descriptor(provider: string): ProviderDescriptor | null { return this.providers.get(provider)?.descriptor ?? null; }

  // The runtime a provider or profile id starts, before anything else is checked.
  descriptorFor(providerOrProfileId: unknown): ProviderDescriptor | null {
    if (typeof providerOrProfileId !== 'string') return null;
    return this.descriptor(this.profiles(providerOrProfileId)?.runtime ?? providerOrProfileId);
  }

  // A profile id resolves to its runtime and model; a bare provider id is its runtime's default.
  private target(providerOrProfileId: unknown, extras: SessionExtras): { adapter: ProviderAdapter; profile: ResolvedProfile | null; model: string | null } {
    const id = extras.profileId ?? providerOrProfileId;
    const profile = typeof id === 'string' ? this.profiles(id) : null;
    if (extras.profileId !== undefined && !profile) throw new SessionError(`No agent profile '${extras.profileId}'.`);
    if (profile?.refused) throw new SessionError(profile.refused, 409);
    const adapter = this.providers.get(profile?.runtime ?? (typeof id === 'string' ? id : ''));
    if (!adapter) throw new SessionError(`Choose a provider or agent profile: ${[...this.providers.values()].filter((p) => !p.profileOnly).map((p) => p.descriptor.id).join(' or ')}.`);
    if (adapter.profileOnly && !profile?.launch?.command) throw new SessionError(`${adapter.descriptor.name} sessions start from an agent profile that names the command; add one under Agents.`);
    const model = extras.model ?? profile?.model ?? null;
    if (model !== null && (typeof model !== 'string' || !MODEL_ID.test(model) || model.length > this.config.agentFieldChars)) throw new SessionError(MODEL_ID_HINT);
    return { adapter, profile, model };
  }

  private effortOf(runtime: string, model: string | null, choice: EffortChoice | undefined) {
    try { return resolveEffort(this.config, runtime, model, choice ?? {}); } catch (e) { throw new SessionError((e as Error).message); }
  }

  list(projectId?: string): SessionSummary[] {
    return [...this.sessions.values()]
      .map((l) => l.record)
      .filter((r) => !projectId || r.projectId === projectId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => this.summary(r));
  }

  // A settled record stored as it is: no runtime is started and nothing is observed.
  addRecorded(record: SessionRecord): void {
    this.sessions.set(record.id, { record, abort: null, approvals: new Map(), listeners: new Set(), grants: new Set(), guard: this.guarded(record), written: new WrittenPaths() });
    this.history.save(record);
  }

  get(id: string): SessionRecord | undefined { return this.sessions.get(id)?.record; }
  approvalWaitMs(id: string, asking = false): number { return this.sessions.get(id)?.approvalWaitMs ?? (asking ? this.config.questionTimeoutMs : this.config.approvalTimeoutMs); }
  dataGuard(id: string): DataGuard | undefined { return this.sessions.get(id)?.guard; }
  writtenPaths(id: string): WrittenPaths | undefined { return this.sessions.get(id)?.written; }
  ceilingOf(id: string): RunCeiling | undefined { return this.sessions.get(id)?.ceiling; }

  // The records themselves, unsorted and without the per-session summary list() builds.
  records(): SessionRecord[] { return [...this.sessions.values()].map((l) => l.record); }

  // Each session of a project with the files its file tools reported writing: a successful result, the paths the
  // runtime named, and the time from the call to the result. Commands that write files leave no such record.
  activity(projectId: string): SessionActivity[] {
    return [...this.sessions.values()].map((l) => l.record).filter((r) => r.projectId === projectId).map((r) => {
      // Recomputed only when the record gained events or changed state; Home and every listing ask on each request.
      const seen = r.events.length + r.droppedEvents;
      const held = this.activityCache.get(r);
      if (held && held.seen === seen && held.value.to === r.updatedAt) return held.value;
      const calls = new Map<string, Extract<SessionEvent, { kind: 'tool' }>>();
      const writes: SessionActivity['writes'] = [];
      for (const e of r.events) {
        if (e.kind !== 'tool') continue;
        const key = `${e.turn}:${e.toolId}`;
        if (e.phase === 'call') { calls.set(key, e); continue; }
        if (e.isError) continue;
        const call = calls.get(key);
        for (const p of e.paths ?? call?.paths ?? []) writes.push({ path: path.resolve(r.root, p), from: call?.at ?? e.at, to: e.at, tool: call?.name || e.name });
      }
      const turns = new Map<number, { from: string; to: string }>();
      for (const e of r.events) { const t = turns.get(e.turn); if (t) t.to = e.at; else turns.set(e.turn, { from: e.at, to: e.at }); }
      const value = { id: r.id, title: r.title, from: r.createdAt, to: r.updatedAt, turns: [...turns.values()], writes };
      this.activityCache.set(r, { seen, value });
      return value;
    });
  }

  hooksObserved(projectId: string): { at: string; sessionId: string } | null { return this.hookSightings.get(projectId) ?? null; }

  activeCount(projectId?: string): number {
    return [...this.sessions.values()].filter((l) => isActiveSession(l.record.status) && (!projectId || l.record.projectId === projectId)).length;
  }

  runningCount(projectId: string): number {
    return [...this.sessions.values()].filter((l) => isRunningSession(l.record) && l.record.projectId === projectId).length;
  }

  create(project: ProjectRecord, providerOrProfileId: unknown, prompt: unknown, mode?: unknown, extras: SessionExtras = {}): SessionRecord {
    if (this.stopping) throw new SessionError('ERZA is shutting down; start the session after it is back.', 503);
    const { adapter, profile, model } = this.target(providerOrProfileId, extras);
    const notAllowed = this.modelGate(project.id, model);
    if (notAllowed) throw new SessionError(notAllowed, 409);
    const text = this.validPrompt(prompt);
    const { modes, defaultMode, name } = adapter.descriptor;
    if (mode !== undefined && !modes.some((m) => m.value === mode)) throw new SessionError(`${name} has no mode '${String(mode)}'. Modes: ${modes.map((m) => m.value).join(', ')}.`);
    const { study } = this.launchGate(project.id, extras.study === true);
    const studyMode = study ? adapter.descriptor.study?.mode ?? null : null;
    const denies = extras.persona?.denies ?? [];
    const copied = extras.throwaway === true && !!extras.cwd && extras.cwd !== project.path && copyEnforced(adapter.descriptor, denies);
    const refused = personaRefusal(adapter.descriptor, denies, copied);
    if (refused) throw new SessionError(copyEnforced(adapter.descriptor, denies) ? `${refused} It can be kept from them only in a throwaway copy of the project, which a workflow step makes and this way of starting it does not.` : refused, 409);
    if (extras.memberAsks && !adapter.descriptor.capabilities.forcesAsk) throw new SessionError(`${adapter.descriptor.name} cannot be made to bring a risky operation (a dangerous command, a protected file, a call out) to the person whatever its own settings allow, so it cannot work as a team member. Choose a persona on Claude Code.`, 409);
    let asked: string | undefined;
    try { asked = copied ? (typeof mode === 'string' ? mode : undefined) : personaMode(adapter.descriptor, typeof mode === 'string' ? mode : undefined, denies); } catch (error) { throw new SessionError((error as Error).message, 409); }
    const chosen = studyMode ?? asked ?? defaultMode;
    const dangerous = studyMode ? false : this.dangerous(adapter, chosen, project.id, extras.confirmDangerous, extras.unattended);
    if (extras.withoutIsolation && (extras.unattended || extras.parentId)) throw new SessionError('Only an attended session you start yourself runs without isolation.', 409);
    const skills = study ? [] : extras.skills;
    const given = study ? [] : extras.mcp ?? [];
    if (this.activeCount() >= this.config.maxRunningSessions) throw new SessionError(`${this.config.maxRunningSessions} sessions are already running; wait for one to finish or cancel it.`, 429);
    const effort = this.effortOf(adapter.descriptor.id, model, extras.effort);
    const earlier = extras.handoffFrom ? this.sessions.get(extras.handoffFrom)?.record : undefined;
    const spent = (earlier && this.budget.taskBlock(earlier, effort?.caps?.budgetUsd)) || this.budget.monthBlock(project.id, extras.persona?.id, extras.persona?.budgetUsdPerMonth);
    if (spent) throw new SessionError(spent, 409);
    const stamped = extras.routing ?? this.routingStamp({ project, profileId: profile?.id ?? adapter.descriptor.id, model, text, extras });
    const now = new Date().toISOString();
    const plan = skills ? planSkills(adapter, skills, project.path, extras.skillSet && !study ? { order: extras.skillSet, header: this.config.skillSetPrompt } : undefined) : null;
    const capabilities = plan ? { context: false, mcp: [], mcpSkipped: null, ...extras.capabilities, skills: plan.refs, skillsRestricted: plan.restricted, ...(extras.skillSet && !study ? { skillSet: extras.skillSet } : {}), ...(study ? { mcp: [], mcpSkipped: 'Study mode starts no MCP servers.', runtimeMcp: false } : {}) } : extras.capabilities;
    const record: SessionRecord = {
      id: extras.id ?? randomUUID(), provider: adapter.descriptor.id, projectId: project.id, projectName: project.name, root: extras.cwd ?? project.path,
      title: extras.title ? clipTitle(extras.title) : titleFromPrompt(text), status: 'starting', createdAt: now, updatedAt: now,
      providerSessionId: null, model, ...(model ? { requestedModel: model } : {}), ...(profile ? { profileId: profile.id } : {}), ...(extras.persona ? { persona: extras.persona } : {}), mode: chosen, turn: 0, droppedEvents: 0,
      ...(capabilities ? { capabilities } : {}), ...(extras.unattended ? { unattended: true } : {}), ...(extras.scheduleId ? { scheduleId: extras.scheduleId } : {}), ...(extras.origin ? { origin: extras.origin } : {}),
      ...(dangerous ? { dangerous: true } : {}), ...(extras.withoutIsolation ? { withoutIsolation: true } : {}), ...(study ? { study: true } : {}), ...(extras.handoffFrom ? { handoffFrom: extras.handoffFrom } : {}), ...(extras.auto ? { auto: extras.auto } : {}), ...(stamped ? { routing: stamped } : {}), ...(effort ? { effort } : {}),
      ...(extras.team ? { team: extras.team } : {}), ...(extras.memberAsks ? { memberAsks: extras.memberAsks } : {}), ...(extras.parentId ? { parentId: extras.parentId, teamTaskId: extras.teamTaskId, ...(extras.teamWrites?.length ? { teamWrites: extras.teamWrites } : {}), ...(extras.doneWhen ? { doneWhen: extras.doneWhen } : {}) } : extras.origin === 'workflow' && extras.teamWrites?.length ? { teamWrites: extras.teamWrites } : {}), events: [],
    };
    const live: Live = { record, abort: null, approvals: new Map(), listeners: new Set(), grants: new Set(), guard: this.guarded(record), written: new WrittenPaths(), ...(skills ? { skills } : {}), ...(extras.keepRuntimeMcp && !study ? { keepRuntimeMcp: true } : {}), ...(study ? { study: true } : {}), ...(profile?.launch ? { launch: profile.launch } : {}), ...(extras.approvalWaitMs ? { approvalWaitMs: extras.approvalWaitMs } : {}) };
    for (const h of extras.heldLabels ?? []) live.guard.hold(h.label, h.source);
    this.sessions.set(record.id, live);
    const from = extras.handoffFrom ? this.sessions.get(extras.handoffFrom)?.record : undefined;
    if (from) { from.handoffTo = record.id; this.history.save(from); }
    this.audit({ actor: extras.actor ?? 'person', area: 'sessions', action: dangerous ? 'session started with permissions bypassed' : 'session started', projectId: project.id, sessionId: record.id, detail: `${adapter.descriptor.name}${profile && profile.id !== adapter.descriptor.id ? ` (profile ${profile.id})` : ''}${model ? `, model ${model}` : ''}, mode ${record.mode}${study ? ', study mode' : ''}${extras.scheduleId ? ` · ${record.title} (schedule ${extras.scheduleId})` : ''}`, outcome: 'started' });
    if (extras.withoutIsolation) this.audit({ actor: 'person', area: 'sessions', action: 'session started without isolation', projectId: project.id, sessionId: record.id, detail: `Your choice: these hooks cannot run inside isolation: ${extras.withoutIsolation.hooks.join('; ')}`.slice(0, this.config.auditDetailChars), outcome: 'started' });
    const auto = extras.auto;
    if (auto) this.audit({ actor: 'person', area: 'sessions', action: auto.overridden ? 'auto choice overridden' : 'auto choice kept', projectId: project.id, sessionId: record.id, detail: `${auto.kind} work; Auto ${auto.agentId ? `picked ${auto.agentId} because ${auto.reason}` : `found no agent: ${auto.reason}`}`.slice(0, this.config.auditDetailChars), outcome: auto.overridden ? `started ${auto.chosen}` : 'kept' });
    const routed = stamped;
    if (routed) this.audit({ actor: 'person', area: 'sessions', action: routed.overridden ? 'routing choice overridden' : 'routing choice kept', projectId: project.id, sessionId: record.id, detail: `${routed.source} ${routed.kind} ${routed.size} work, tier ${routed.tier ?? 'unrated'}; picked ${routed.picked ?? 'nothing'}${routed.pickedModel ? ` (${routed.pickedModel})` : ''}, legacy ${routed.legacy ?? 'none'}; ${routed.reasonCodes.join(', ')}`.slice(0, this.config.auditDetailChars), outcome: routed.overridden ? `started ${routed.chosen}` : 'kept' });
    const command = text.trimStart().startsWith('/');
    // Team members run with nobody watching them, as scheduled runs do.
    const ceiling = withProfileCaps(extras.ceiling ?? (extras.unattended || extras.parentId ? this.config.unattendedCeiling : this.config.attendedCeiling), effort?.caps);
    live.ceiling = ceiling;
    live.bridged = bridgedIds(given);
    this.startTurn(live, adapter, command ? text : [extras.persona && extras.personaInstructions, extras.preamble, plan?.listed, text].filter(Boolean).join('\n\n'), () => this.proxied(live, given, record.unattended === true || extras.parentId !== undefined), text, record.unattended === true, ceiling);
    return record;
  }

  continue(id: string, prompt: unknown, mcp: McpLaunch[] = [], skills?: SessionSkill[], capabilities?: SessionCapabilities, confirmDangerous = false, as?: ContinueAs): SessionRecord {
    if (this.stopping) throw new SessionError('ERZA is shutting down; continue after it is back.', 503);
    const live = this.require(id);
    const text = this.validPrompt(prompt);
    const adapter = this.providers.get(live.record.provider);
    if (!adapter) throw new SessionError(`This session ran on '${live.record.provider}', which this bridge does not provide.`, 409);
    if (!adapter.descriptor.capabilities.resume) throw new SessionError(`${adapter.descriptor.name} sessions cannot be continued.`, 409);
    if (isActiveSession(live.record.status)) throw new SessionError('This session is still running.', 409);
    if (!live.record.providerSessionId) throw new SessionError('This session never started on the provider, so there is nothing to resume. Start a new session.', 409);
    const notAllowed = this.modelGate(live.record.projectId, live.record.requestedModel ?? live.record.model);
    if (notAllowed) throw new SessionError(notAllowed, 409);
    const dangerous = this.dangerous(adapter, live.record.mode, live.record.projectId, confirmDangerous, as?.unattended);
    const spent = this.budget.taskBlock(live.record, live.record.effort?.caps?.budgetUsd) || this.budget.monthBlock(live.record.projectId, live.record.persona?.id, live.record.persona?.budgetUsdPerMonth);
    if (spent) throw new SessionError(spent, 409);
    if (!live.record.study && this.launchGate(live.record.projectId, false).study) throw new SessionError('This project is now in study mode and this session started outside it. Start a new session.', 409);
    if (this.activeCount() >= this.config.maxRunningSessions) throw new SessionError('Too many sessions are running.', 429);
    // The profile's settings as they are now; one that was removed cannot be continued with something else in its place.
    if (live.record.profileId) {
      const profile = this.profiles(live.record.profileId);
      if (!profile || profile.runtime !== live.record.provider) throw new SessionError(`The agent profile '${live.record.profileId}' this session started from was removed or changed runtime, so it cannot be continued.`, 409);
      if (profile.refused) throw new SessionError(profile.refused, 409);
      live.launch = profile.launch;
    }
    if (dangerous) this.audit({ actor: 'person', area: 'sessions', action: 'session continued with permissions bypassed', projectId: live.record.projectId, sessionId: id, detail: `${adapter.descriptor.name}, mode ${live.record.mode}`, outcome: 'started' });
    const study = live.record.study === true;
    if (skills && !study) live.skills = skills;
    if (capabilities && !study) {
      const before = live.record.capabilities;
      const plan = live.skills ? planSkills(adapter, live.skills, live.record.root) : null;
      live.record.capabilities = { ...capabilities, stage: before?.stage ?? null, skills: plan?.refs ?? before?.skills ?? [], skillsRestricted: plan ? plan.restricted : before?.skillsRestricted, ...(before?.skillSet ? { skillSet: before.skillSet } : {}) };
    }
    live.bridged = bridgedIds(study ? [] : mcp);
    live.pinnedSandbox = as ? live.record.sandbox : undefined;
    this.startTurn(live, adapter, text, () => (study ? [] : mcp), text, as?.unattended ?? false, as?.ceiling ?? withProfileCaps(this.config.attendedCeiling, live.record.effort?.caps));
    return live.record;
  }

  cancel(id: string, actor: AuditActor = 'person', why = 'Cancel requested'): boolean {
    const live = this.require(id);
    if (!live.abort) return false;
    if (live.record.status === 'cancelling') return true;
    this.audit({ actor, area: 'sessions', action: 'session cancelled', projectId: live.record.projectId, sessionId: id, detail: `${live.record.provider}: ${why}`, outcome: 'requested' });
    // Settled before the abort: the abort would otherwise reach each request first, as a withdrawal.
    this.coordinator.settleAll(live, 'Session cancelled.', 'denied', actor);
    this.emit(live, { kind: 'status', status: 'cancelling', message: `${why}; waiting for the runtime to stop.` });
    live.abort.abort();
    return true;
  }

  // A server-side check (the agent browser) asks the person through the session's open turn; with none open it is refused.
  // preview: shown to the person with the question, as a file tool's content is; it is not written to the audit log.
  askForSession(id: string, tool: string, summary: string, signal: AbortSignal, grant?: SessionGrant, preview?: string): { approvalId: string | null; decision: Promise<ApprovalDecision> } {
    const live = this.sessions.get(id);
    if (!live?.ask) return { approvalId: null, decision: Promise.resolve({ allow: false, reason: 'No turn of this session is running, so nobody could be asked.' }) };
    const approvalId = randomUUID();
    return { approvalId, decision: live.ask(tool, summary, signal, grant, { ask: 'person', approvalId, ...(preview ? { preview } : {}) }) };
  }

  decide(id: string, approvalId: string, decision: unknown, answers?: unknown): void {
    this.coordinator.decide(this.require(id), approvalId, decision, answers);
  }

  rename(id: string, title: unknown): SessionRecord {
    const live = this.require(id);
    const text = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : '';
    if (!text) throw new SessionError('Give the conversation a title.');
    live.record.title = clipTitle(text);
    this.history.save(live.record);
    return live.record;
  }

  // Only a settled session can go, and its history file with it; what it changed in the project stays.
  remove(id: string): void {
    const live = this.require(id);
    if (isActiveSession(live.record.status)) throw new SessionError('Stop the session before deleting it.', 409);
    this.sessions.delete(id);
    this.history.remove(id);
    this.audit({ actor: 'person', area: 'sessions', action: 'session deleted', projectId: live.record.projectId, sessionId: id, detail: live.record.title, outcome: 'removed' });
  }

  subscribe(id: string, listener: (event: SessionEvent) => void): () => void {
    const live = this.require(id);
    live.listeners.add(listener);
    return () => live.listeners.delete(listener);
  }

  isActive(id: string): boolean { const r = this.get(id); return !!r && isActiveSession(r.status); }

  // Settles once every running turn has stopped or the shutdown grace has passed. A turn still cancelling when the
  // bridge exits is recorded at the next start as cancelled without a confirmed stop.
  private stopping = false;

  async shutdown(why = 'ERZA is shutting down'): Promise<void> {
    this.stopping = true;
    const turns: Promise<void>[] = [];
    for (const live of this.sessions.values()) if (live.abort) { this.cancel(live.record.id, 'app', why); if (live.turn) turns.push(live.turn); }
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([Promise.all(turns), new Promise((resolve) => { timer = setTimeout(resolve, this.config.shutdownGraceMs); })]);
    clearTimeout(timer);
  }

  // A runtime that moves a session into a mode that acts without asking, while it runs outside the sandbox, is stopped; its next turn is sandboxed or refused.
  private stopEscalation(live: Live, event: SessionEventBody, sandbox: TurnSandbox | null): void {
    if (event.kind !== 'init' || !event.permissionMode || event.permissionMode === live.record.mode || sandbox?.stamp.active || live.record.status === 'cancelling') return;
    const descriptor = this.descriptor(live.record.provider);
    if (!descriptor?.modes.find((m) => m.value === event.permissionMode)?.dangerous) return;
    live.escalated = true;
    this.cancel(live.record.id, 'app', `The runtime moved this session into ${event.permissionMode}, which acts without asking, outside the sandbox. It was stopped; continue the session and it starts inside the sandbox, or is refused if the sandbox is not available.`);
  }

  private require(id: string): Live {
    const live = this.sessions.get(id);
    if (!live) throw new SessionError('No such session.', 404);
    return live;
  }

  // Whether the mode bypasses approvals, refusing it where nobody can watch or nobody confirmed it.
  private dangerous(adapter: ProviderAdapter, mode: string, projectId: string, confirmed?: boolean, unattended?: boolean): boolean {
    const found = adapter.descriptor.modes.find((m) => m.value === mode);
    if (!found?.dangerous) return false;
    if (unattended) throw new SessionError(`${found.label} bypasses every approval, so it is never used for an unattended run.`, 409);
    if (found.unsandboxed && this.config.agentSandbox === 'required') throw new SessionError(`${found.label} runs with no sandbox, and the agent sandbox is required (ACC_AGENT_SANDBOX=required). Choose another mode.`, 409);
    if (found.projectOptIn && !this.fullAccess(projectId)) throw new SessionError(`${found.label} is off for this project. Turn it on under the project's Approvals first.`, 409);
    if (!confirmed) throw new SessionError(`${found.label} lets ${adapter.descriptor.name} act without asking. Confirm it (confirmDangerous) to go ahead.`, 409);
    return true;
  }

  private validPrompt(prompt: unknown): string {
    if (typeof prompt !== 'string' || !prompt.trim()) throw new SessionError('Write a prompt first.');
    if (prompt.length > this.config.promptLimitChars) throw new SessionError(`The prompt is longer than ${this.config.promptLimitChars} characters.`);
    return prompt;
  }

  private summary(r: SessionRecord): SessionSummary {
    const { events, ...rest } = r;
    const lastResult = events.findLast((e): e is ResultEvent => e.kind === 'result') ?? null;
    const stop = r.status === 'cancelled' ? (events.findLast((e) => e.kind === 'status' && e.status === 'cancelled') as { stop?: 'confirmed' | 'unconfirmed' } | undefined)?.stop ?? null : null;
    const failure = r.status === 'failed' ? (events.findLast((e) => e.kind === 'error')?.message ?? (lastResult && !lastResult.ok ? lastResult.text ?? lastResult.subtype : null))
      : r.status === 'limited' ? (events.findLast((e) => e.kind === 'status' && e.status === 'limited') as { message?: string } | undefined)?.message ?? null : null;
    return { ...rest, lastResult, pendingApprovals: this.sessions.get(r.id)?.approvals.size ?? 0, eventCount: events.length + r.droppedEvents, costUsd: taskSpend([r]).costUsd, failure: failure ? failure.slice(0, this.config.eventSummaryChars) : null, stop, unanswered: endedUnanswered(r), skillsOpened: skillsOpened(r), filesWritten: new Set(r.events.flatMap((e) => (e.kind === 'tool' && e.phase !== 'call' && !e.isError ? e.paths ?? [] : []))).size };
  }

  private closeOpenTools(live: Live, status: Extract<SessionEventBody, { kind: 'status' }>): void {
    const r = live.record;
    const open = new Map<string, Extract<SessionEvent, { kind: 'tool' }>>();
    for (const e of r.events) {
      if (e.kind !== 'tool' || e.turn !== r.turn) continue;
      if (e.phase === 'call') open.set(e.toolId, e); else open.delete(e.toolId);
    }
    const normal = status.status === 'completed';
    for (const call of open.values()) this.emit(live, { kind: 'tool', phase: 'result', toolId: call.toolId, name: call.name, summary: call.summary, isError: !normal, output: normal ? 'No result was reported for this step.' : 'The session ended before this step reported a result.' });
  }

  private emit(live: Live, body: SessionEventBody): void {
    const r = live.record;
    if (body.kind === 'status' && !isActiveSession(body.status)) this.closeOpenTools(live, body);
    if (body.kind === 'context') {
      const reading = progressReading(r.events, body.used);
      if (!reading) return;
      body = { kind: 'context', ...reading };
      r.context = { ...reading, at: new Date().toISOString(), source: 'progress' };
      if (reading.used / reading.window >= this.config.handoffAt) r.contextFull ??= Math.round((reading.used / reading.window) * 100) / 100;
    }
    const event = { ...(body.kind === 'result' ? ownShare(body, r.events) : body), seq: (r.events.at(-1)?.seq ?? r.droppedEvents) + 1, at: new Date().toISOString(), turn: r.turn } as SessionEvent;
    r.events.push(event);
    if (r.events.length > this.config.sessionEventLimit) { r.events.shift(); r.droppedEvents++; }
    r.updatedAt = event.at;
    if (body.kind === 'init') { r.providerSessionId ||= body.providerSessionId || null; r.model ||= body.model ?? null; }
    if (body.kind === 'status') r.status = body.status;
    if (body.kind === 'hook') this.noteHooks(r);
    if (body.kind === 'result' && body.context) {
      const full = body.context.used / body.context.window;
      r.context = { ...body.context, at: event.at, source: 'result' };
      if (full >= this.config.handoffAt) r.contextFull = Math.round(full * 100) / 100;
      else delete r.contextFull;
    }
    if (body.kind === 'result') {
      if (body.context) delete r.contextBlind;
      else if (this.config.handoffBlindRuntimes.includes(r.provider) && blindTurns(r.events) >= this.config.handoffBlindTurns) r.contextBlind = true;
    }
    for (const listener of live.listeners) listener(event);
    if (body.kind === 'status' || body.kind === 'result') this.history.save(r);
    else this.history.saveSoon(r);
    if (body.kind === 'init' || body.kind === 'result') this.watchTask(live, body);
  }

  taskSpend(id: string) {
    const r = this.sessions.get(id)?.record;
    return r ? this.budget.taskSpend(r) : undefined;
  }

  // What the effective policy says for a session's turn; without one, the persona's own tiers and the settings apply.
  private turnPolicy: (r: SessionRecord) => Promise<TurnPolicy> = async (r) => ({ deniedTiers: r.persona?.denies ?? [], dataGuard: { on: this.config.dataGuard, mode: this.config.dataGuardMode } });
  usePolicy(read: (r: SessionRecord) => Promise<TurnPolicy>): void { this.turnPolicy = read; }

  private recordText: (sessionId: string) => string | null = () => null;
  useRecordText(read: (sessionId: string) => string | null): void { this.recordText = read; }

  // Why Compact is not offered for this session now, or null.
  compactBlock(id: string): SessionError | null {
    const live = this.require(id);
    const adapter = this.providers.get(live.record.provider);
    if (!adapter?.descriptor.capabilities.compact && !(adapter?.descriptor.id === 'acp' && live.record.agentCommands?.includes(ACP_COMPACT_NAME))) {
      const why = adapter?.descriptor.id !== 'acp' ? 'cannot compact a conversation from here.' : live.record.agentCommands ? 'did not list a compact command for this session.' : 'has not listed its commands yet; send a message first.';
      return new SessionError(`${adapter?.descriptor.name ?? live.record.provider} ${why}`, 422);
    }
    if (this.config.handoffBlockCompact) return new SessionError('Compacting is turned off (ACC_HANDOFF_BLOCK_COMPACT), so ERZA hands the work to a fresh session instead.', 422);
    return isActiveSession(live.record.status) ? new SessionError('This session is still running.', 409) : null;
  }

  // A run stopped this way ends as limited, says why, and is never continued by itself.
  private tripBreaker(live: Live, why: string): void {
    const r = live.record;
    if (r.status === 'cancelling' || !live.abort) return;
    r.breaker = true;
    live.limit = why;
    this.audit({ actor: 'app', area: 'approvals', action: 'turn stopped by the refusal breaker', projectId: r.projectId, sessionId: r.id, detail: why, outcome: 'stopped' });
    this.cancel(r.id, 'app', why);
  }

  setPersonaCap(cap: (personaId: string) => number | null): void { this.budget.setPersonaCap(cap); }
  setProjectCap(cap: (projectId: string) => number | null): void { this.budget.setProjectCap(cap); }
  monthLeft(projectId: string): number | null { return this.budget.monthLeft(projectId); }
  dayLeft(projectId: string): number | null { return this.budget.dayLeft(projectId); }

  // Why the effective policy refuses this model for the project, or null; set by the composition root.
  private modelGate: (projectId: string, model: string | null) => string | null = () => null;
  // Stamps a start nobody routed (a schedule, a workflow step, a team task): what it reads as and the tier that runs it.
  useRoutingStamp(stamp: (start: { project: ProjectRecord; profileId: string; model: string | null; text: string; extras: SessionExtras }) => RoutingStamp | null): void { this.routingStamp = stamp; }
  private routingStamp: Parameters<SessionManager['useRoutingStamp']>[0] = () => null;
  useModelGate(gate: (projectId: string, model: string | null) => string | null): void { this.modelGate = gate; }

  personaSpend(personaId: string): { usd: number; sessions: number } { return this.budget.personaSpend(personaId); }

  private watchTask(live: Live, body: SessionEventBody): void {
    const r = live.record;
    const seen = (body.kind === 'init' ? [body.model] : body.kind === 'result' ? body.models ?? [] : []).filter((m): m is string => !!m);
    const asked = r.requestedModel;
    // A result lists every model used, including the runtime's own small helper; only a run without the asked model was switched.
    const off = asked && !(body.kind === 'result' && seen.some((m) => sameModel(asked, m))) ? seen.find((m) => !sameModel(asked, m)) : undefined;
    const before = r.observedModel;
    if (off ?? (before ? undefined : seen[0])) r.observedModel = off ?? seen[0];
    let dear = false;
    if (asked && off && off !== before) {
      dear = dearer(loadCatalog(this.config).entries, asked, off);
      const message = `The runtime reports model ${off}, not the ${asked} asked for.${dear ? ' It is priced higher, so the task budget was checked again.' : ''}`;
      this.emit(live, { kind: 'status', status: r.status, message });
      this.audit({ actor: 'app', area: 'sessions', action: 'model differs from the one asked for', projectId: r.projectId, sessionId: r.id, detail: message.slice(0, this.config.auditDetailChars), outcome: dear ? 'budget re-checked' : 'noted' });
    }
    if (body.kind !== 'result' && !dear) return;
    const stop = this.budget.taskBlock(r, r.effort?.caps?.budgetUsd);
    if (!stop || live.overBudget || live.limit) return;
    this.audit({ actor: 'app', area: 'sessions', action: 'task budget reached', projectId: r.projectId, sessionId: r.id, detail: stop, outcome: 'stopped' });
    if (body.kind === 'result') live.overBudget = stop;
    else { live.limit = stop; this.cancel(r.id, 'app', stop); }
  }

  private watchLive(live: Live, key: string, model: string | undefined, usage: Record<string, number>): void {
    const r = live.record;
    const entries = loadCatalog(this.config).entries;
    live.estimate ??= new TurnEstimate((m) => (m ? priceOf(entries, m) : null), this.config.liveCostCacheReadShare, () => {
      const own = r.observedModel ?? r.model ?? r.requestedModel;
      const mine = own ? priceOf(entries, own) : null;
      if (mine && mine.inPerM !== null && mine.outPerM !== null) return mine;
      const priced = entries.flatMap((e) => (e.price && e.price.inPerM !== null && e.price.outPerM !== null ? [e.price] : []));
      return priced.reduce<typeof priced[number] | null>((hi, p) => (!hi || p.inPerM! + p.outPerM! > hi.inPerM! + hi.outPerM! ? p : hi), null);
    });
    live.estimate.report(key, model ?? r.observedModel ?? r.model ?? r.requestedModel, usage);
    const usd = live.estimate.usd();
    r.liveCostUsd = usd;
    if (live.costShown === undefined || (usd === null) !== (live.costShown === null) || (usd !== null && usd - (live.costShown ?? 0) >= this.config.liveCostStepUsd)) {
      live.costShown = usd;
      this.emit(live, { kind: 'cost', estimateUsd: usd });
    }
    if (usd === null || live.limit || live.overBudget || r.status === 'cancelling') return;
    const stop = this.budget.taskBlock(r, r.effort?.caps?.budgetUsd, usd) || this.budget.monthBlock(r.projectId, r.persona?.id, r.persona?.budgetUsdPerMonth, usd);
    if (!stop) return;
    const text = `${stop} Counting an estimate of $${usd.toFixed(2)} for the turn in progress.`;
    this.audit({ actor: 'app', area: 'sessions', action: 'budget reached during a turn', projectId: r.projectId, sessionId: r.id, detail: text.slice(0, this.config.auditDetailChars), outcome: 'stopped' });
    live.limit = text;
    this.cancel(r.id, 'app', text);
  }

  // A SessionStart hook that printed the SESSION BRIEF is runtime evidence that the harness hooks loaded.
  private noteHooks(r: SessionRecord): void {
    const brief = r.events.findLast((e) => e.kind === 'hook' && e.event === 'SessionStart' && typeof e.output === 'string' && e.output.includes('SESSION BRIEF'));
    if (!brief) return;
    const seen = this.hookSightings.get(r.projectId);
    if (!seen || seen.at < brief.at) this.hookSightings.set(r.projectId, { at: brief.at, sessionId: r.id });
  }

  private interrupt(live: Live): void {
    const { events } = live.record;
    const asked = events.filter((e): e is Extract<SessionEvent, { kind: 'approval' }> => e.kind === 'approval' && e.state === 'pending' && !events.some((x) => x.kind === 'approval' && x.approvalId === e.approvalId && x.state !== 'pending'));
    const reason = 'ERZA restarted while this was running.';
    for (const a of asked) this.emit(live, { kind: 'approval', approvalId: a.approvalId, tool: a.tool, summary: a.summary, state: 'expired', reason, ...(a.tier ? { tier: a.tier } : {}) });
    this.emit(live, { kind: 'status', status: 'interrupted', message: reason });
  }

  private unconfirmedStop(r: SessionRecord): void {
    const at = new Date().toISOString();
    r.events.push({ kind: 'status', status: 'cancelled', stop: 'unconfirmed', message: 'Cancelled. ERZA stopped before the runtime confirmed that it stopped.', seq: (r.events.at(-1)?.seq ?? r.droppedEvents) + 1, at, turn: r.turn } as SessionEvent);
    r.status = 'cancelled';
    r.updatedAt = at;
    this.history.save(r);
  }

  // A bypassed session asks nothing by design, so ERZA cannot stop it; what it sees run is still written to the Activity log.
  private auditBypassed(r: SessionRecord, event: SessionEventBody): void {
    if (!(r.dangerous || r.bypassed) || event.kind !== 'tool' || event.phase !== 'call') return;
    const danger = screenRequest(event.name, event.summary, { paths: event.paths }, r.root, this.config, { maxChars: this.config.eventSummaryChars, strict: true, runUnreadable: this.runUnreadable(r.projectId) });
    if (danger) this.audit({ actor: 'agent', area: 'approvals', action: 'dangerous command ran without asking', projectId: r.projectId, sessionId: r.id, detail: `${event.name}: ${event.summary} · dangerous${danger.refuse ? ', never allowed' : ''}: ${danger.reason}`, outcome: 'not asked: permissions bypassed' });
  }

  useMcpProxy(wrap: McpProxy): void { this.mcpProxy = wrap; }

  proxyFacts(id: string) {
    const live = this.sessions.get(id);
    return live?.proxyRules ? { projectId: live.record.projectId, root: live.record.root, guard: live.guard, rules: live.proxyRules, written: live.written } : undefined;
  }

  // ERZA's own servers get it in their environment, a bridge address as its header; never the token file's.
  private withSessionToken(servers: McpLaunch[], token: string): McpLaunch[] {
    const ours = new Set([this.config.erzaToolsServer, this.config.executorToolsServer, this.config.mcpProxyServer]);
    return servers.map((s) => {
      if (s.transport !== 'stdio') return s.viaBridge ? { ...s, headers: { ...s.headers, [TOKEN_HEADER]: token } } : s;
      return s.command === this.config.nodePath && ours.has(s.args[0]) ? { ...s, env: { ...s.env, [SESSION_TOKEN_ENV]: token } } : s;
    });
  }

  private proxied(live: Live, servers: McpLaunch[], unattended: boolean): McpLaunch[] {
    if (!this.mcpProxy || !unattended || !servers.length) return servers;
    live.proxyRules = Object.fromEntries(servers.map((s) => [s.name, s.toolRules ?? {}]));
    return this.mcpProxy(servers, { id: live.record.id, projectId: live.record.projectId });
  }

  // unattended: only the turn a schedule started; a Continue the person presses is attended.
  private guarded(record: SessionRecord): DataGuard {
    return new DataGuard({ on: this.config.dataGuard, mode: this.config.dataGuardMode, sinks: this.config.dataGuardSinks, bridgePort: this.config.port }, (file) => isProtected(file, record.root, this.config.protectedPaths) && !isProtected(file, record.root, this.config.writeOnlyProtected));
  }

  private startTurn(live: Live, adapter: ProviderAdapter, prompt: string, mcpOf: () => McpLaunch[], asked: string, unattended: boolean, ceiling: RunCeiling): void {
    const turn = this.runTurn(live, adapter, prompt, mcpOf, asked, unattended, ceiling);
    live.turn = turn;
    void turn.finally(() => { if (live.turn === turn) live.turn = undefined; });
  }

  private async runTurn(live: Live, adapter: ProviderAdapter, prompt: string, mcpOf: () => McpLaunch[], asked: string, unattended: boolean, ceiling: RunCeiling): Promise<void> {
    const r = live.record;
    const { name, capabilities } = adapter.descriptor;
    const pinned = live.pinnedSandbox;
    live.pinnedSandbox = undefined;
    r.turn++;
    const abort = new AbortController();
    live.abort = abort;
    live.limit = undefined;
    live.overBudget = undefined;
    live.estimate = undefined;
    live.costShown = undefined;
    r.liveCostUsd = undefined;
    // Every runtime is held to the minutes here, through the same path as a person's cancel.
    // A workflow session's time waiting for the person does not count against its minutes.
    const began = Date.now();
    live.waitedMs = 0;
    let clock: NodeJS.Timeout | undefined;
    const arm = (ms: number) => { clock = setTimeout(() => {
      if (r.status === 'cancelling') return;
      const left = live.approvalWaitMs ? Math.min(ceiling.minutes! * 60_000, MAX_TIMER_MS) - (Date.now() - began - waitedOf(live)) : 0;
      if (left > 0) { arm(left); return; }
      live.limit = limitText('minutes', ceiling);
      this.cancel(r.id, 'app', `Reached its time limit of ${ceiling.minutes} minutes`);
    }, ms); };
    if (ceiling.minutes) arm(Math.min(ceiling.minutes * 60_000, MAX_TIMER_MS));
    // Closed once the turn has settled: a late event from the provider must not land on the next turn or after the verdict.
    let open = true;
    let egress: TurnEgress | null = null;
    let sessionToken: string | undefined;
    let secret: string | undefined;
    let launch = live.launch;
    let unconfirmed = false;
    const cancelled = (): SessionEventBody => (live.limit ? { kind: 'status', status: 'limited', message: `${live.limit}${unconfirmed ? ' The runtime did not confirm that it stopped.' : ''}` } : {
      kind: 'status', status: 'cancelled', stop: unconfirmed ? 'unconfirmed' : 'confirmed',
      message: unconfirmed ? 'Cancelled. The runtime did not confirm that it stopped.' : 'Cancelled. The runtime stopped.',
    });
    this.emit(live, { kind: 'status', status: r.turn === 1 ? 'starting' : 'running', message: r.turn === 1 ? undefined : 'Continuing the session' });
    this.emit(live, { kind: 'prompt', text: asked.slice(0, this.config.eventOutputChars) });
    try {
      const mcpServers = mcpOf();
      live.guard.localServers = new Set(mcpServers.filter((s) => (s.upstream ? s.upstream === 'local' : s.transport === 'stdio' || isLocal(s.url))).map((s) => mcpName(s.name)));
      const loops = new LoopGuard(this.config.loopLimits, unattended);
      const folder = workFolderProblem(r.root);
      if (folder) {
        this.emit(live, { kind: 'error', message: workFolderText(r.root, folder) });
        this.emit(live, { kind: 'status', status: 'failed' });
        return;
      }
      let policy: TurnPolicy;
      try { policy = await this.turnPolicy(r); } catch (e) {
        this.emit(live, { kind: 'error', message: `ERZA could not read the policy for this session, so the turn did not start: ${(e as Error).message}` });
        this.emit(live, { kind: 'status', status: 'failed' });
        return;
      }
      const unheld = approvalUnheld(adapter.descriptor, r.mode, policy.approvalRequired ?? []);
      if (unheld) {
        this.emit(live, { kind: 'error', message: `The turn did not start: ${unheld}` });
        this.emit(live, { kind: 'status', status: 'failed' });
        return;
      }
      // A stored key goes only into this child's environment, under the name the profile's runtime is told to read.
      if (launch?.keyProvider) {
        try { secret = await this.providerKey(launch.keyProvider); } catch (e) {
          this.emit(live, { kind: 'error', message: `The turn did not start: ${(e as Error).message}` });
          this.emit(live, { kind: 'status', status: 'failed' });
          return;
        }
        if (secret) launch = { ...launch, keyEnv: STORED_KEY_ENV };
      }
      try {
        egress = await startTurnEgress(this.config, { runtime: adapter.descriptor.id, launch, lists: policy.egressHosts ?? { allow: null, deny: [] }, onRefused: onceEach(live.egressRefused ??= new Set(), (host, why) => {
          this.audit({ actor: 'agent', area: 'sessions', action: 'network refused', projectId: r.projectId, sessionId: r.id, detail: host, outcome: 'refused' });
          this.emit(live, { kind: 'log', text: `Network: ERZA's proxy refused ${host} (${why}).` });
        }) });
      } catch (e) {
        this.emit(live, { kind: 'error', message: `The turn did not start: this project's policy limits the network, and ERZA's proxy could not start: ${(e as Error).message}` });
        this.emit(live, { kind: 'status', status: 'failed' });
        return;
      }
      let sandbox: TurnSandbox | null = null;
      if (this.sandboxer) {
        const mode = adapter.descriptor.modes.find((m) => m.value === r.mode) ?? { value: r.mode, label: r.mode, note: '' };
        try { sandbox = await this.sandboxer(adapter.descriptor.id, { root: r.root, projectId: r.projectId, mode, mcpServers, unattended, ...(this.autonomy(r.projectId) === 'bypass' ? { risky: true } : {}), ...(r.withoutIsolation ? { withoutIsolation: true } : {}), ...(live.escalated ? { risky: true, strict: true } : {}), ...(egress ? { egress: egress.lists } : {}) }); } catch (e) {
          this.emit(live, { kind: 'error', message: `The turn did not start: ${(e as Error).message}` });
          this.emit(live, { kind: 'status', status: 'failed' });
          return;
        }
        const drift = sandboxDrift(pinned, sandbox?.stamp);
        if (drift) {
          this.emit(live, { kind: 'error', message: `The turn did not start: ${drift}` });
          this.emit(live, { kind: 'status', status: 'failed' });
          return;
        }
        if (sandbox) {
          r.sandbox = sandbox.stamp;
          if (!sandbox.stamp.active && !sandbox.stamp.quiet) this.emit(live, { kind: 'log', text: sandbox.stamp.note });
        }
      }
      const bypass = bypassDecision({ descriptor: adapter.descriptor, record: r, autonomy: this.autonomy(r.projectId), sandbox, policy });
      if (bypass && 'mode' in bypass) r.bypassed = true; else delete r.bypassed;
      if (bypass && !live.bypassSaid) {
        live.bypassSaid = true;
        this.emit(live, { kind: 'log', text: 'mode' in bypass ? 'Bypass (isolated): approvals are off for this session, so ERZA cannot ask before a command runs. It still refuses what it never runs, keeps writes inside the project and records dangerous commands in Activity.' : `This project is set to Bypass while isolated, but ${bypass.why}, so the session runs as Automatic.` });
      }
      if (egress) this.emit(live, { kind: 'log', text: egressLevelText(sandbox, { noProxy: this.config.agentEgressNoProxy, bridged: mcpServers.some((m) => m.viaBridge) }) });
      live.guard.tighten(policy.dataGuard);
      live.refusals = 0;
      delete r.breaker;
      const gate = { unattended, servers: mcpServers, signal: abort.signal, open: () => open, runtime: { name, approvals: capabilities.approvals }, policy };
      sessionToken = this.tokens.issue({ sessionId: r.id, projectId: r.projectId, mcp: live.bridged ?? [] });
      const ctx: TurnContext = {
        root: r.root,
        prompt,
        mode: bypass && 'mode' in bypass ? bypass.mode : r.mode,
        resume: r.turn > 1 ? r.providerSessionId : null,
        mcpServers: this.withSessionToken(mcpServers, sessionToken),
        ...(r.model ? { model: r.model } : {}),
        ...(r.effort?.level ? { effort: r.effort.level } : {}),
        ...(launch ? { launch } : {}),
        ...(live.skills ? { skills: live.skills } : {}),
        ...(live.keepRuntimeMcp ? { keepRuntimeMcp: true } : {}),
        ...(live.study ? { study: true } : {}),
        ...(sandbox ? { sandbox } : {}),
        ...(unattended ? { unattended: true } : {}),
        ...(unattended && this.settingsReviewed(r.projectId) ? { projectSettings: true } : {}),
        ...(hasCeiling(ceiling) ? { ceiling } : {}),
        env: { ...harnessIdentityEnv(r), ...(unattended || r.origin === 'workflow' ? CLAUDE_NO_SELF_SCHEDULING : {}), ...egress?.env, ...(secret ? { [STORED_KEY_ENV]: secret } : {}) },
        ...(egress ? { networkEnv: egress.env } : {}),
        signal: abort.signal,
        recordText: () => this.recordText(r.id),
        advertiseCommands: (names) => { if (open) r.agentCommands = names; },
        reportUsage: (key, model, usage) => { if (open) this.watchLive(live, key, model, usage); },
        emit: (event) => {
          if (!open) return;
          if (secret) event = JSON.parse(JSON.stringify(event).split(JSON.stringify(secret).slice(1, -1)).join('•••')) as typeof event;
          if (r.status === 'starting') this.emit(live, { kind: 'status', status: 'running' });
          this.emit(live, event);
          this.auditBypassed(r, event);
          this.stopEscalation(live, event, sandbox);
          live.guard.see(event);
          if (event.kind === 'tool' && event.phase === 'call') for (const w of event.paths ?? []) live.written.add(r.root, w);
          const loop = event.kind === 'tool' && event.phase === 'call' ? loops.see(event.name, event.summary, event.inputKey) : null;
          if (loop?.stop && r.status !== 'cancelling') { live.limit = loop.text; this.cancel(r.id, 'app', loop.text); }
          else if (loop && r.status !== 'awaiting-approval') this.emit(live, { kind: 'status', status: r.status, message: loop.text });
        },
        floor: this.coordinator.floor(live, gate),
        ...(r.memberAsks || policy.approvalRequired?.length ? { mustAsk: this.coordinator.mustAsk(live, gate) } : {}),
        requestApproval: this.coordinator.request(live, gate),
      };
      live.ask = ctx.requestApproval;
      // A cancel must end the session even when the runtime does not answer it: after the grace period the turn is
      // closed here, and says that the runtime never confirmed it stopped.
      for (const listener of this.startingListeners) await listener(r).catch(() => {});
      abort.signal.throwIfAborted();
      const turn = adapter.runTurn(ctx);
      const mute = this.config.turnStartTimeoutMs > 0 ? setTimeout(() => {
        if (open && r.status === 'starting') this.cancel(r.id, 'app', `The runtime gave no sign of life in ${Math.round(this.config.turnStartTimeoutMs / 60_000)} minutes, so ERZA stopped it. Check that the working folder opens and the runtime starts there.`);
      }, this.config.turnStartTimeoutMs) : undefined;
      void turn.then(() => clearTimeout(mute), () => clearTimeout(mute));
      const gaveUp = new Promise<'grace'>((resolve) => {
        abort.signal.addEventListener('abort', () => { setTimeout(() => resolve('grace'), this.config.cancelGraceMs).unref(); }, { once: true });
      });
      if (await Promise.race([turn.then(() => 'done' as const), gaveUp]) === 'grace') {
        unconfirmed = true;
        turn.catch(() => {});
      }
      open = false;
      // A turn that succeeded before a late cancel stays completed; an unsuccessful one after a cancel is the interruption.
      const result = r.events.findLast((e): e is ResultEvent => e.kind === 'result' && e.turn === r.turn);
      const rejected = result && !result.ok && !result.limit && result.text ? rejectedKeyText(adapter, result.text, { launch, ...(secret ? { secret } : {}) }) : null;
      if (rejected) this.emit(live, { kind: 'error', message: rejected });
      if (result?.limit && !result.ok) this.emit(live, { kind: 'status', status: 'limited', message: limitText(result.limit, ceiling) });
      else if (live.overBudget && result?.ok) this.emit(live, { kind: 'status', status: 'limited', message: live.overBudget });
      else if (result && (result.ok || !abort.signal.aborted)) this.emit(live, { kind: 'status', status: result.ok ? 'completed' : 'failed' });
      else if (abort.signal.aborted) this.emit(live, cancelled());
      else {
        this.emit(live, { kind: 'error', message: 'The provider ended the turn without a result.' });
        this.emit(live, { kind: 'status', status: 'failed' });
      }
    } catch (error) {
      open = false;
      if (abort.signal.aborted) this.emit(live, cancelled());
      else {
        this.emit(live, { kind: 'error', message: describeProviderError(adapter, error, { launch, ...(secret ? { secret } : {}) }) });
        if (error instanceof ModeMismatchError) this.audit({ actor: 'agent', area: 'sessions', action: 'mode mismatch', projectId: r.projectId, sessionId: r.id, detail: error.message.slice(0, this.config.auditDetailChars), outcome: 'stopped' });
        this.emit(live, { kind: 'status', status: 'failed' });
      }
    } finally {
      open = false;
      live.ask = undefined;
      if (sessionToken) this.tokens.revoke(sessionToken);
      void egress?.proxy.close();
      clearTimeout(clock);
      live.estimate = undefined;
      r.liveCostUsd = undefined;
      this.coordinator.settleAll(live, 'The turn ended.', 'expired');
      if (live.abort === abort) live.abort = null;
      this.history.save(r);
      for (const listener of this.settledListeners) { try { listener(r, unattended); } catch { /* the turn is already settled */ } }
    }
  }
}

// Only for a profile that runs on an API provider key: the CLI's own login is not a key the person can replace here.
export function rejectedKeyText(adapter: Pick<ProviderAdapter, 'descriptor'>, text: string, key?: { launch?: ProfileLaunch; secret?: string }): string | null {
  if (!/(api key|unauthori[sz]ed|401|authentication)/i.test(text)) return null;
  const { keyProvider, keyEnv } = key?.launch ?? {};
  if (!keyProvider && !keyEnv) return null;
  const message = redactSecrets(key?.secret ? text.split(key.secret).join('•••') : text).text;
  return `The provider rejected the API key (${keyProvider ? `provider ${keyProvider}, stored key` : `the key in ${keyEnv}`}), so ${adapter.descriptor.name} could not run. ${keyProvider ? 'Replace the stored key on the Models screen.' : `Set ${keyEnv} to a valid key.`} ${message}`;
}

export function describeProviderError(adapter: Pick<ProviderAdapter, 'descriptor' | 'signInHint'>, error: unknown, key?: { launch?: ProfileLaunch; secret?: string }): string {
  const raw = error instanceof Error ? error.message : String(error);
  const message = redactSecrets(key?.secret ? raw.split(key.secret).join('•••') : raw).text;
  const lower = message.toLowerCase();
  const name = adapter.descriptor.name;
  if (lower.includes('enoent') || (/not found|cannot find|no such file/.test(lower) && /binary|executable|spawn/.test(lower))) return `${name} could not be started: its executable was not found. Check its path on the Agents screen, or install it, then try again.`;
  // A local model's refusal comes with stderr that may name a login, so it is read first.
  if (lower.includes('exceeds the available context size')) return `${name} sent more than the model's context holds; a local model needs a larger context setting. ${message}`;
  const authFailed = /(auth|login|api key|unauthori[sz]ed|401|credential)/.test(lower);
  const rejected = authFailed ? rejectedKeyText(adapter, message, key) : null;
  if (rejected) return rejected;
  if (authFailed) return `${name} is not signed in. ${adapter.signInHint} ${message}`;
  return `${name} stopped with an error: ${message}`;
}
