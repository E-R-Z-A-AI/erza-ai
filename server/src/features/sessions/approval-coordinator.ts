import { createHash, randomUUID } from 'node:crypto';
import type { ProjectAutonomy } from '../../../../contracts/api.ts';
import type { ApprovalPolicy, ApprovalState, AuditActor, DecidedBy, DecisionRef, RiskTier, SessionEvent, SessionEventBody, SessionRecord } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { approvalRequiredFor, bareToolName } from '../access/index.ts';
import { ERZA_BROWSER_ASK, ERZA_BROWSER_TOOLS, ERZA_FILE_TOOLS, ERZA_READ_ONLY_TOOLS } from '../../../../contracts/agent-tools.ts';
import { outsideFolder } from '../../shared/paths.ts';
import type { CommandRules } from './command-rules.ts';
import { COMMAND_TOOLS, type Danger } from './danger.ts';
import { waitedOf, type Live, type TurnPolicy } from './live.ts';
import { WAITED_FOR_ANSWER } from '../../../../contracts/workflows.ts';
import { isKitCommand } from './kit-runner.ts';
import { decideRequest, KIND_GRANT, personaProbe, softGrantKey, STUDY_REFUSAL } from './policy.ts';
import { evaluateRequest, refOf, type Step } from './permissions/evaluate.ts';
import { isProtected, screenRequest } from './protected.ts';
import { programWords } from './command-segments.ts';
import type { ApprovalDecision, ApprovalDetail, McpLaunch, SessionGrant, TurnContext } from './providers/types.ts';
import { claudeMcpToolName } from './providers/claude.ts';
import { codexServerName } from './providers/codex-app-server.ts';
import { keepPlan, PLAN_TOOL } from './plan-capture.ts';
import { ALWAYS_ASK, riskTier } from './risk.ts';
import { parseReadOnlyAllowlist } from './read-only-command.ts';
import { outsideWriteScope, scopeRefusal, shellOutsideScope, shellScopeRefusal } from './write-scope.ts';
import { SessionError } from './session-error.ts';

export const APPROVAL_DECISIONS = ['allow', 'allow-session', 'allow-always', 'deny'] as const;
export type ApprovalChoice = (typeof APPROVAL_DECISIONS)[number];

// One turn as the approval checks see it; open turns false once the turn has settled.
// A bare "denied" reads as "stop and wait for me" to an agent nobody types to (an unattended run, or any workflow step),
// and the run then stalls.
export const QUESTION_UNANSWERED = 'The person did not answer these questions in time. Do not guess the answers: finish only what does not depend on them, and end your reply by listing them as open decisions.';
export const UNATTENDED_DENIAL = 'Refused in ERZA. Nobody answers in this session, so do not stop or wait for an answer: carry on another way. Read, change and create files with the Read, Edit and Write tools, and run each command as one plain command with fixed arguments.';
// A flagged request must not come back reworded: name the flag and hand that step to the owner.
export const dangerDenial = (danger: string) => `Refused in ERZA. It was flagged: ${danger}. Do not run it again in any other form (other arguments, variables, files or scripts). Leave that step for the owner, say so in your final report, and carry on with the rest of the task.`;

export interface TurnGate { unattended: boolean; servers: McpLaunch[]; signal: AbortSignal; open: () => boolean; runtime: { name: string; approvals: boolean }; policy: TurnPolicy }

interface Deps {
  config: Config;
  audit: Audit;
  policy: (projectId: string) => ApprovalPolicy | undefined;
  rules: CommandRules;
  trusted: (projectId: string) => boolean;
  autonomy?: (projectId: string) => ProjectAutonomy | undefined;
  runUnreadable: (projectId: string) => boolean;
  unattendedAllow?: (projectId: string) => string[];
  emit: (live: Live, body: SessionEventBody) => void;
  // Whether the session's mode sends its edits to ERZA for a decision.
  asks: (record: SessionRecord) => boolean;
  // Stops the turn once ERZA's own checks refused too often in it.
  breaker: (live: Live, why: string) => void;
  // Stops the session with the reason, as its time limit does.
  stop?: (live: Live, why: string) => void;
  // The project lets requests of its unattended workflow runs wait for the person.
  unattendedWait?: (projectId: string) => boolean;
}

type Approval = Extract<SessionEvent, { kind: 'approval' }>;
type Shown = Pick<Approval, 'questions' | 'plan' | 'planFile'>;
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const factDetail = (detail: string, fact: string | undefined): string => (fact && !plain(detail).includes(plain(fact)) ? `${detail} · ${fact}` : detail);
const approvalEvent = (live: Live, approvalId: string) => live.record.events.findLast((e): e is Approval => e.kind === 'approval' && e.approvalId === approvalId);

// A member's web search and page reading, once the person allows it for the session; sending data out is never covered.
export const WEB_READ_GRANT = 'member:web-read';
const WEB_READ: SessionGrant = { covers: 'web reading by this team member (web search and fetching pages) for the rest of this session', keys: [WEB_READ_GRANT] };
// Browsing in ERZA's own browser, once the person allows it for the session; its sensitive actions always ask anyway.
export const BROWSER_GRANT = 'browser:session';
const BROWSER: SessionGrant = { covers: 'browsing in the ERZA browser for the rest of this session', keys: [BROWSER_GRANT] };
export interface MemberTurn { servers: McpLaunch[]; granted: (key: string) => boolean }
const NO_TURN: MemberTurn = { servers: [], granted: () => false };

// What an agent may do without asking, what is refused outright, and the person's answers to the rest.
export class ApprovalCoordinator {
  private readonly deps: Deps;

  private readonly readOnly;

  constructor(deps: Deps) { this.deps = deps; this.readOnly = parseReadOnlyAllowlist(deps.config.scopedReadOnlyCommands); }

  // A team member's risky operation by the existing rules: a dangerous command or protected path, a protected file read, a tier it asks about,
  // a call out other than ERZA's own read-only tools, or web reading the person has not allowed for the session.
  risky(r: SessionRecord, tool: string, found: Danger | null, detail: ApprovalDetail | undefined, turn: MemberTurn = NO_TURN): boolean {
    if (!r.memberAsks) return false;
    const tier = this.tierOf(r, tool, turn.servers);
    if (found || r.memberAsks.includes(tier as never) || (detail?.reads ?? []).some((t) => isProtected(t, r.root, this.deps.config.protectedPaths))) return true;
    if (tier === 'network') return !turn.granted(this.erzaTool(r, tool, turn.servers, ERZA_BROWSER_TOOLS) ? BROWSER_GRANT : WEB_READ_GRANT);
    return tier === 'external' && !this.erzaTool(r, tool, turn.servers, ERZA_READ_ONLY_TOOLS);
  }

  // Only from the server ERZA itself launched for this session: a runtime's own server of the same name could be anything.
  private erzaTool(r: SessionRecord, tool: string, servers: McpLaunch[], names: readonly string[]): boolean {
    return !r.capabilities?.runtimeMcp && this.launched(tool, servers, names);
  }

  private launched(tool: string, servers: McpLaunch[], names: readonly string[]): boolean {
    const { nodePath, erzaToolsServer } = this.deps.config;
    return servers.some((s) => s.transport === 'stdio' && s.command === nodePath && s.args[0] === erzaToolsServer
      && names.some((name) => tool === claudeMcpToolName(s.name, name) || tool === `${codexServerName(s.name)}/${name}`));
  }

  // ERZA's own file tool given a path its server would refuse: refused here too, so the person is never asked about it.
  // A same-named runtime server is refused as well, which only ever tightens.
  private outsidePath(r: SessionRecord, tool: string, servers: McpLaunch[], detail: ApprovalDetail | undefined): Step | null {
    const given = (detail?.input as { path?: unknown } | null | undefined)?.path;
    if (typeof given !== 'string' || !given.trim() || !this.launched(tool, servers, ERZA_FILE_TOOLS)) return null;
    const reason = outsideFolder(r.root, given);
    return reason ? { allow: false, layer: 'floor', reason, fact: 'the path is outside the session folder', outcome: 'refused: outside the project' } : null;
  }

  private tierOf(r: SessionRecord, tool: string, servers: McpLaunch[]): RiskTier { return this.erzaTool(r, tool, servers, ERZA_BROWSER_TOOLS) ? 'network' : riskTier(tool); }

  // For a runtime whose own settings could allow a call before ERZA is asked: whether this member's call must go to the person.
  mustAsk(live: Live, turn: TurnGate): NonNullable<TurnContext['mustAsk']> {
    const r = live.record;
    const member: MemberTurn = { servers: turn.servers, granted: (k) => live.grants.has(k) };
    return (tool, summary, detail) => this.required(r, turn, tool, detail) || this.risky(r, tool, screenRequest(tool, summary, detail, r.root, this.deps.config), detail, member);
  }

  // A call the effective policy names in approvalRequired goes to the person; no rule, setting or earlier grant answers it.
  private required(r: SessionRecord, turn: TurnGate, tool: string, detail: ApprovalDetail | undefined): boolean {
    const names = turn.policy?.approvalRequired ?? [];
    if (!names.length) return false;
    const command = COMMAND_TOOLS.has(tool) ? detail?.command : undefined;
    const words = command === undefined ? [] : programWords(command, this.deps.config.dangerCheckParseChars);
    // A command too long to read asks: it could hold anything named.
    return words === null || approvalRequiredFor(names, [tool, bareToolName(tool), riskTier(tool), this.tierOf(r, tool, turn.servers), ...words]) !== null;
  }

  floor(live: Live, turn: TurnGate): NonNullable<TurnContext['floor']> {
    const { config, audit, emit } = this.deps;
    const r = live.record;
    const refuse = (tool: string, summary: string, step: Step, tier: RiskTier, danger?: string) => {
      emit(live, { kind: 'approval', approvalId: randomUUID(), tool, summary, state: 'denied', reason: step.reason, tier, decidedBy: step.layer!, ref: refOf(step)!, ...(danger ? { danger } : {}) });
      audit({ actor: 'agent', area: 'approvals', action: 'approval decided', projectId: r.projectId, sessionId: r.id, detail: factDetail(`${tier} · ${tool}: ${summary} · ${step.reason}`, step.fact).slice(0, config.auditDetailChars), outcome: step.outcome! });
    };
    const check: NonNullable<TurnContext['floor']> = (tool, summary, detail) => {
      // The runtime's own settings (a repo's .claude/settings.json) can allow a call without asking ERZA; this hook still runs.
      const tier = this.tierOf(r, tool, turn.servers);
      const found = screenRequest(tool, summary, detail, r.root, config, { strict: turn.unattended || r.dangerous === true, runUnreadable: this.unreadableAllowed(r, turn), ...(turn.unattended ? { gate: { written: live.written, extra: this.deps.unattendedAllow?.(r.projectId) ?? [] } } : {}) });
      const { step } = evaluateRequest({
        floor: () => (live.study && tier === 'write' ? STUDY_REFUSAL : found?.refuse ? { allow: false, layer: 'floor', reason: `ERZA never runs this: ${found.reason}. If you mean it, run it yourself in a terminal.`, fact: found.reason, outcome: 'refused: never allowed' } : this.outsidePath(r, tool, turn.servers, detail)),
        dataGuard: () => {
          const data = live.guard.screen(tool, { command: detail?.command, paths: detail?.paths, reads: detail?.reads }, turn.unattended);
          if (data && !data.block) { emit(live, { kind: 'status', status: r.status, message: `Data guard: ${data.reason}` }); return null; }
          return data ? { allow: false, layer: 'dataGuard', reason: `ERZA's data guard stopped this: ${data.reason}`, fact: data.reason, outcome: 'refused: data guard' } : null;
        },
        persona: personaProbe(tier, turn.policy.deniedTiers),
        teamScope: () => {
          const shell = shellOutsideScope(r, tool, detail?.command, this.readOnly);
          if (this.deps.asks(r) || !(shell || outsideWriteScope(r, tier, detail?.paths))) return null;
          const said = shell ? shellScopeRefusal(r.teamWrites!) : scopeRefusal(r.teamWrites!);
          return { allow: false, layer: 'teamScope', reason: said, fact: shell ? 'a scoped task runs only read-only shell commands' : 'the path is outside the files this task may change', outcome: shell ? 'refused: shell outside write scope' : 'refused: outside write scope' };
        },
      }, 'call');
      if (!step) {
        if (found?.opaque && this.unreadableAllowed(r, turn)) audit({ actor: 'agent', area: 'approvals', action: 'unreadable command ran', projectId: r.projectId, sessionId: r.id, detail: `${tool} · sha256 ${createHash('sha256').update(detail?.command ?? summary).digest('hex')} · the project lets bypass mode run commands ERZA cannot read`, outcome: 'allowed: project opted in' });
        return null;
      }
      refuse(tool, summary, step, tier, step.layer === 'floor' ? found?.reason : step.layer === 'dataGuard' ? 'sends data off this computer' : undefined);
      return step.reason;
    };
    // A check that cannot decide refuses: an error is never an allow.
    return (tool, summary, detail) => {
      if (!turn.open()) return 'The turn was stopped.';
      let said: string | null;
      try { said = check(tool, summary, detail); } catch (e) {
        said = `ERZA could not check this call, so it was refused: ${(e as Error).message}`;
        refuse(tool, summary, { allow: false, layer: 'error', reason: said, fact: `a check failed: ${(e as Error).message}`, outcome: 'refused: check failed' }, riskTier(tool));
      }
      if (said) this.refused(live);
      return said;
    };
  }

  // Only a bypassed session the person watches; an unattended run never runs what ERZA cannot read.
  private unreadableAllowed(r: SessionRecord, turn: TurnGate): boolean { return !turn.unattended && r.dangerous === true && this.deps.runUnreadable(r.projectId); }

  request(live: Live, turn: TurnGate): TurnContext['requestApproval'] {
    const { emit } = this.deps;
    return (tool, summary, signal, grant, detail) => new Promise((resolve) => {
      if (!turn.open() || signal.aborted || turn.signal.aborted) { resolve({ allow: false, reason: 'The turn was stopped.' }); return; }
      if (!turn.runtime.approvals) { resolve({ allow: false, reason: `${turn.runtime.name} has no approval support here, so the request was refused.` }); return; }
      const approvalId = detail?.approvalId && !live.approvals.has(detail.approvalId) && !live.record.events.some((e) => e.kind === 'approval' && e.approvalId === detail.approvalId) ? detail.approvalId : randomUUID();
      const kept = tool === PLAN_TOOL && detail?.plan ? keepPlan(this.deps.config, live, detail.plan, emit) : null;
      const shown: Shown = { ...(detail?.questions ? { questions: detail.questions } : {}), ...(kept ? { plan: kept.text, ...(kept.file ? { planFile: kept.file } : {}) } : {}) };
      try { this.ask(live, turn, approvalId, shown, tool, summary, signal, grant, detail, resolve); } catch (e) {
        const reason = `ERZA could not check this request, so it was refused: ${(e as Error).message}`;
        const ref: DecisionRef = { layer: 'error', fact: `a check failed: ${(e as Error).message}` };
        emit(live, { kind: 'approval', approvalId, tool, summary, ...shown, state: 'denied', reason, tier: riskTier(tool), decidedBy: 'error', ref });
        this.auditApproval(live, 'app', 'denied', undefined, riskTier(tool), tool, summary, reason, 'refused: check failed', undefined, undefined, ref.fact);
        this.refused(live);
        resolve({ allow: false, reason });
      }
    });
  }

  private ask(live: Live, turn: TurnGate, approvalId: string, shown: Shown, ...[tool, summary, signal, grant, detail, resolve]: [...Parameters<TurnContext['requestApproval']>, (d: ApprovalDecision) => void]): void {
    const { config, policy, rules, trusted, emit } = this.deps;
    const r = live.record;
    const tier = this.tierOf(r, tool, turn.servers);
    const found = screenRequest(tool, summary, detail, r.root, config, { strict: turn.unattended || r.dangerous === true, runUnreadable: this.unreadableAllowed(r, turn), ...(turn.unattended ? { gate: { written: live.written, extra: this.deps.unattendedAllow?.(r.projectId) ?? [] } } : {}) });
    const danger = found?.reason;
    const flag = { ...(danger ? { danger } : {}), ...shown };
    // Every request ERZA settles itself is recorded, in the conversation and the Activity log: none is silent.
    const settled = (allow: boolean, reason: string, extra: { scope?: 'session'; decidedBy?: DecidedBy; ref?: DecisionRef }, outcome?: string) => {
      emit(live, { kind: 'approval', approvalId, tool, summary, state: allow ? 'allowed' : 'denied', reason, tier, ...extra, ...flag });
      const digest = allow && command !== undefined && outcome?.startsWith('allowed: ') ? createHash('sha256').update(command).digest('hex') : undefined;
      this.auditApproval(live, 'app', allow ? 'allowed' : 'denied', extra.scope, tier, tool, summary, reason, outcome, danger, digest, extra.ref?.fact);
      if (!allow) this.refused(live);
      resolve({ allow, reason, ...(extra.scope ? { scope: extra.scope } : {}) });
    };
    const command = COMMAND_TOOLS.has(tool) ? detail?.command : undefined;
    const outside = this.outsidePath(r, tool, turn.servers, detail);
    if (outside) { settled(false, outside.reason, { decidedBy: 'floor', ref: refOf(outside)! }, outside.outcome); return; }
    // Whatever the adapter offers, a tool that always asks, or a dangerous command, is never answered by a session grant.
    const soft = found && !found.refuse && !found.gate && !detail?.opaque && command !== undefined && !ALWAYS_ASK.has(tool) ? found.soft : undefined;
    const browser = tier === 'network' && this.erzaTool(r, tool, turn.servers, ERZA_BROWSER_TOOLS);
    const webRead = !browser && tool !== ERZA_BROWSER_ASK && tier === 'network' && r.memberAsks !== undefined && !r.memberAsks.includes('network') && !danger;
    const required = this.required(r, turn, tool, detail);
    const plainGrant = grant?.keys.length && !ALWAYS_ASK.has(tool) && !danger && !required ? grant : undefined;
    // Where the runtime offers this exact command for the session, its kind is offered instead: npm test … covers npm test -- --watch.
    const kind = plainGrant && command !== undefined && !detail?.opaque ? rules.kindOf(command, r.root) : null;
    const offer: SessionGrant | undefined = required ? undefined : soft ? { covers: `this kind of command (${soft.join(', ')})`, keys: soft.map(softGrantKey) } : webRead ? WEB_READ : browser && !danger ? BROWSER : kind ? { covers: `commands that start ${kind} for the rest of this session`, keys: [...plainGrant!.keys, KIND_GRANT + kind] } : plainGrant;
    const granted = (k: string) => live.grants.has(k);
    const kinds = () => [...live.grants].filter((k) => k.startsWith(KIND_GRANT)).map((k) => k.slice(KIND_GRANT.length));
    const waits = turn.unattended && r.origin === 'workflow' && this.deps.unattendedWait?.(r.projectId) === true;
    const auto = this.deps.autonomy?.(r.projectId) !== undefined && (!turn.unattended || r.sandbox?.active === true);
    const decided = decideRequest({ waits, auto, mustAsk: required || detail?.ask === 'person' || this.risky(r, tool, found, detail, { servers: turn.servers, granted }), study: live.study === true, tool, tier, command, danger: found, unattended: turn.unattended, denies: turn.policy.deniedTiers, opaque: detail?.opaque, servers: turn.servers, get policy() { return policy(r.projectId); }, rule: (c) => rules.match(r.projectId, c, r.root), offer, get trusted() { return trusted(r.projectId); }, kit: command !== undefined && isKitCommand(command, r.root), granted, kind: (c) => { const held = kinds(); return held.length ? rules.matchKind(held, c, r.root) : null; } });
    const shellStray = decided?.allow === true && shellOutsideScope(r, tool, command, this.readOnly);
    const stray = shellStray || (decided?.allow === true && outsideWriteScope(r, tier, detail?.paths));
    if (stray) emit(live, { kind: 'status', status: r.status, message: `${shellStray ? shellScopeRefusal(r.teamWrites!) : scopeRefusal(r.teamWrites!)} The person decides.` });
    const verdict = stray ? null : decided;
    if (verdict) {
      if (verdict.ruleId) rules.used(r.projectId, verdict.ruleId);
      settled(verdict.allow, verdict.reason, { ...(verdict.scope ? { scope: verdict.scope } : {}), ...(verdict.decidedBy ? { decidedBy: verdict.decidedBy } : {}), ...(verdict.ref ? { ref: verdict.ref } : {}) }, verdict.outcome);
      return;
    }
    const suggest = command !== undefined && !danger && !detail?.opaque && !required && detail?.ask !== 'person' ? rules.offer(r.projectId, r.id, command, r.root) : null;
    if (waits) this.deps.audit({ actor: 'app', area: 'approvals', action: 'unattended request waits', projectId: r.projectId, sessionId: r.id, detail: `${tier} · ${tool}`, outcome: 'pending' });
    const waited = live.approvalWaitMs !== undefined;
    // A question is the person's decision, not a permission: it waits longer, and unanswered the agent must not guess.
    const asking = !waited && detail?.questions !== undefined;
    const timer = setTimeout(() => {
      this.settle(live, approvalId, false, waited ? `${WAITED_FOR_ANSWER}; nobody answered in time.` : asking ? QUESTION_UNANSWERED : 'No decision within the approval time limit.', 'expired', true, undefined, 'app', undefined, { layer: 'timeout', fact: 'nobody answered within the approval time limit' });
      if (waited) { this.deps.audit({ actor: 'app', area: 'approvals', action: 'request wait passed', projectId: r.projectId, sessionId: r.id, detail: `${tier} · ${tool}`, outcome: 'stopped' }); this.deps.stop?.(live, `${WAITED_FOR_ANSWER}: the request was refused and the step stopped.`); }
    }, live.approvalWaitMs ?? (asking ? config.questionTimeoutMs : config.approvalTimeoutMs));
    live.waitingSince ??= Date.now();
    const withdraw = () => this.settle(live, approvalId, false, 'The provider withdrew the request.', 'denied', !turn.signal.aborted, undefined, 'agent');
    signal.addEventListener('abort', withdraw, { once: true });
    live.approvals.set(approvalId, { resolve, timer, detach: () => signal.removeEventListener('abort', withdraw), ...(offer ? { grant: offer } : {}) });
    // Pending with scope 'session': it may also be allowed for the session, and reason says what that covers.
    emit(live, { kind: 'approval', approvalId, tool, summary, ...(detail?.preview ? { preview: detail.preview } : {}), state: 'pending', tier, ...(offer ? { scope: 'session' as const, reason: offer.covers } : {}), ...flag, ...(suggest ? { suggest } : {}) });
    emit(live, { kind: 'status', status: 'awaiting-approval' });
  }

  private refused(live: Live): void {
    live.refusals = (live.refusals ?? 0) + 1;
    const limit = this.deps.config.guardBreakerRefusals;
    if (limit > 0 && live.refusals === limit) this.deps.breaker(live, `ERZA stopped this turn: its own checks refused ${limit} calls in it (ACC_GUARD_BREAKER_REFUSALS). Look at what the agent was trying to do before you continue.`);
  }

  decide(live: Live, approvalId: string, decision: unknown, answers?: unknown): void {
    if (!APPROVAL_DECISIONS.includes(decision as ApprovalChoice)) throw new SessionError(`decision must be ${APPROVAL_DECISIONS.join(', ')}.`);
    const pending = live.approvals.get(approvalId);
    if (!pending) throw new SessionError('This approval is no longer pending.', 409);
    const questions = approvalEvent(live, approvalId)?.questions;
    if (questions && decision === 'allow') {
      const given = this.validAnswers(questions, answers);
      this.settle(live, approvalId, true, 'Answered in ERZA.', 'allowed', true, 'once', 'person', given);
      return;
    }
    if (decision === 'allow-always') {
      const suggest = approvalEvent(live, approvalId)?.suggest;
      if (!suggest) throw new SessionError('This request can only be allowed once.', 409);
      const rule = this.deps.rules.add(live.record.projectId, suggest.pattern, live.record.root);
      this.settle(live, approvalId, true, `Allowed, and from now on by your rule: ${rule.pattern}`, 'allowed', true, 'once', 'person');
    } else if (decision === 'allow-session') {
      if (!pending.grant) throw new SessionError('This request can only be allowed once.', 409);
      for (const key of pending.grant.keys) live.grants.add(key);
      this.settle(live, approvalId, true, `Allowed for this session in ERZA: ${pending.grant.covers}`, 'allowed', true, 'session', 'person');
    } else if (decision === 'allow') this.settle(live, approvalId, true, 'Allowed in ERZA.', 'allowed', true, 'once', 'person');
    else {
      const event = approvalEvent(live, approvalId);
      const absent = live.record.unattended || live.record.origin === 'workflow';
      this.settle(live, approvalId, false, event?.plan ? 'The person wants more planning: stay in plan mode and ask what to change.' : absent ? (event?.danger ? dangerDenial(event.danger) : UNATTENDED_DENIAL) : 'Denied in ERZA.', 'denied', true, undefined, 'person');
    }
  }

  private validAnswers(questions: NonNullable<Approval['questions']>, answers: unknown): Record<string, string> {
    const said = answers && typeof answers === 'object' && !Array.isArray(answers) ? answers as Record<string, unknown> : {};
    const limit = this.deps.config.askAnswerChars;
    const out: Record<string, string> = {};
    for (const q of questions) {
      const a = said[q.question];
      if (typeof a !== 'string' || !a.trim()) throw new SessionError(`Answer every question; "${q.question}" has no answer.`);
      if (a.length > limit) throw new SessionError(`An answer is longer than ${limit} characters.`);
      out[q.question] = a.trim();
    }
    return out;
  }

  settleAll(live: Live, reason: string, state: 'denied' | 'expired', actor: AuditActor = 'app'): void {
    for (const approvalId of [...live.approvals.keys()]) this.settle(live, approvalId, false, reason, state, false, undefined, actor);
  }

  private settle(live: Live, approvalId: string, allow: boolean, reason: string, state: 'allowed' | 'denied' | 'expired', resumeRunning = true, scope?: 'once' | 'session', actor: AuditActor = 'app', answers?: Record<string, string>, ref?: DecisionRef): void {
    const pending = live.approvals.get(approvalId);
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.detach();
    live.approvals.delete(approvalId);
    if (live.approvals.size === 0 && live.waitingSince !== undefined) { live.waitedMs = waitedOf(live); live.waitingSince = undefined; }
    const original = approvalEvent(live, approvalId);
    const tool = original?.tool ?? '';
    const summary = original?.summary ?? '';
    const tier = original?.tier ?? riskTier(tool);
    const danger = original?.danger;
    const { questions, plan, planFile } = original ?? {};
    this.deps.emit(live, { kind: 'approval', approvalId, tool, summary, state, reason, tier, ...(scope ? { scope } : {}), ...(danger ? { danger } : {}), ...(questions ? { questions } : {}), ...(plan ? { plan } : {}), ...(planFile ? { planFile } : {}), ...(answers ? { answers } : {}), ...(ref ? { decidedBy: ref.layer, ref } : {}) });
    this.auditApproval(live, actor, state, scope, tier, tool, summary, reason, undefined, danger, undefined, ref?.fact);
    if (resumeRunning && live.approvals.size === 0 && live.record.status === 'awaiting-approval') this.deps.emit(live, { kind: 'status', status: 'running' });
    pending.resolve({ allow, reason, ...(scope ? { scope } : {}), ...(answers ? { answers } : {}) });
  }

  private auditApproval(live: Live, actor: AuditActor, state: ApprovalState, scope: 'once' | 'session' | undefined, tier: RiskTier, tool: string, summary: string, reason: string, outcome = state === 'allowed' ? (scope === 'session' ? 'allowed for session' : 'allowed') : state === 'expired' ? 'timed out' : 'denied', danger?: string, digest?: string, fact?: string): void {
    this.deps.audit({ actor, area: 'approvals', action: 'approval decided', projectId: live.record.projectId, sessionId: live.record.id, detail: factDetail(`${tier} · ${tool}: ${summary} · ${reason}${danger ? ` · dangerous: ${danger}` : ''}${digest ? ` · command sha256 ${digest}` : ''}`, fact), outcome });
  }
}
