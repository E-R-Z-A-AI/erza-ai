import type { Context, Hono } from 'hono';
import type { SessionRecord } from '../../../../contracts/api.ts';
import type { ApprovalCard } from '../../../../contracts/inbox.ts';
import type { Audit } from '../../shared/audit.ts';
import type { ApprovalChannelsConfig, GuardedKind } from '../../shared/config/approval-channels.ts';
import { RateLimiter } from '../../shared/rate-limit.ts';
import type { Store } from '../../shared/store.ts';
import { TelegramApi } from '../../shared/telegram-api.ts';
import { TelegramPoller, type PollerProblem } from '../../shared/telegram-poller.ts';
import type { SecretVault } from '../access/index.ts';
import { ApprovalAnswers } from './answers.ts';
import { outsideCard } from './channel-card.ts';
import { TelegramCommands, type TextHandler } from './commands.ts';
import { ApprovalDispatcher } from './dispatcher.ts';
import { ChannelNotices, type Activity } from './notices.ts';
import type { AskKind, AskSource, ChannelCard } from './port.ts';
import { channelRoutes } from './routes.ts';
import { SentLog } from './sent-log.ts';
import { pendingApprovals, sessionCard, sessionCards, sessionOutcome } from './session-cards.ts';
import { CHANNEL, TelegramChannel } from './telegram-channel.ts';
import { TelegramLink } from './telegram-link.ts';
import { linesFor } from './texts.ts';
import { ActionTokens } from './tokens.ts';

const PROBLEMS: Record<NonNullable<PollerProblem>, string> = {
  'token-refused': 'Telegram refused the bot token (401). Replace it under Settings, Security and access.',
  conflict: 'Another program is using this bot token. Give ERZA its own bot.',
};

// Risk words found in what approving would do, as the kinds a chat may approve only when switched on; publishing or exposing a secret is sending out.
const GUARDED_FLAGS: Record<string, GuardedKind> = { deletion: 'delete', 'sends-out': 'send', production: 'send', secrets: 'send', money: 'pay' };

const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// shortcut: prefix matching over-blocks (pay matches payload), which fails closed; replace with the typed classifier when one exists.
export function flagsIn(text: string, words: Record<string, string[]>): string[] {
  const lower = text.toLowerCase();
  return Object.entries(words).filter(([, list]) => list.some((w) => {
    const stem = w.length > 4 && w.endsWith('e') ? w.slice(0, -1) : w;
    return new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:[وفبلس]{0,2})${escape(stem.toLowerCase())}`, 'u').test(lower);
  })).map(([flag]) => flag);
}

export interface WorkflowAnswer { state: string; decision?: 'approve' | 'reject'; by?: string }
export interface SessionApprovals {
  records: () => SessionRecord[];
  get: (id: string) => SessionRecord | undefined;
  decide: (sessionId: string, approvalId: string, decision: 'allow' | 'deny') => void;
  waitMs(sessionId: string): number;
}
export interface OwnerChatLink { on: () => boolean; handler: TextHandler; proposals: AskSource }

export interface ApprovalChannelsDeps {
  config: ApprovalChannelsConfig;
  store: Store;
  vault: SecretVault;
  fetchFn: typeof fetch;
  audit: Audit;
  warn: (line: string) => void;
  open: () => Promise<ApprovalCard[]>;
  decide: (runId: string, interruptId: string, decision: 'approve' | 'reject', by: string) => Promise<void>;
  outcome: (runId: string, interruptId: string) => Promise<WorkflowAnswer | null>;
  on: (listener: (event: { name: string }) => void) => () => void;
  sessions?: SessionApprovals;
  projectOf?: (workflowId: string) => Promise<string | null>;
  // ACC_RISK_WORDS_* by flag; matched at the start of a word, so deleting, sendEmail and an Arabic word with a joined prefix all count.
  riskWords?: Record<string, string[]>;
  // A project whose agents run shell commands without asking: starting work there runs code.
  shellUnasked?: (projectId: string) => boolean;
  here?: (c: Context) => boolean;
  now?: () => number;
}

export interface ApprovalChannels {
  routes: Hono; start(): void; stop(): void; sync(): Promise<void>; tell(a: Activity): Promise<void>; attach(chat: OwnerChatLink): void;
  poller: TelegramPoller; dispatcher: ApprovalDispatcher; channel: TelegramChannel; answers: ApprovalAnswers; tokens: ActionTokens; link: TelegramLink;
}

export function createApprovalChannels(d: ApprovalChannelsDeps): ApprovalChannels {
  const c = d.config;
  const lines = () => linesFor(c.approvalChannelLang);
  const tokens = new ActionTokens(d.store, d.now);
  const sent = new SentLog(d.store);
  const link = new TelegramLink(d.store, d.vault, { pairMs: c.approvalChannelPairMs, pairTries: c.approvalChannelPairTries }, d.now);
  const api = new TelegramApi(() => link.token(), d.fetchFn, { baseUrl: c.approvalChannelApiUrl, timeoutMs: c.approvalChannelApiTimeoutMs });
  let chat: OwnerChatLink | null = null;

  const guards = (card: ChannelCard): GuardedKind[] => {
    const said = flagsIn([card.workflowName, card.step, card.question, card.risk ?? '', card.onApprove].join(' '), d.riskWords ?? {});
    const runs = card.runsCode || (card.kind === 'proposal' && !!card.projectId && d.shellUnasked?.(card.projectId) === true);
    return [...new Set([...said.flatMap((f) => (GUARDED_FLAGS[f] ? [GUARDED_FLAGS[f]] : [])), ...(card.sendsOut ? ['send' as const] : []), ...(runs ? ['run-code' as const] : [])])];
  };
  const sessionOn = () => !!d.sessions && c.approvalChannelSessions;
  const sessionSource: AskSource = {
    open: async (sid, aid) => {
      const r = sessionOn() ? d.sessions!.get(sid) : undefined;
      const a = r?.status === 'awaiting-approval' ? pendingApprovals(r).find((x) => x.approvalId === aid) : undefined;
      return r && a ? sessionCard(r, a, lines(), (id) => d.sessions!.waitMs(id)) : null;
    },
    decide: async (sid, aid, decision) => d.sessions!.decide(sid, aid, decision === 'approve' ? 'allow' : 'deny'),
  };
  const workflowOutcome = async (runId: string, interruptId: string): Promise<string> => {
    const t = lines();
    const row = await d.outcome(runId, interruptId);
    if (row?.state === 'answered') {
      const here = row.by?.startsWith(`${CHANNEL}:`);
      return t(row.decision === 'reject' ? (here ? 'rejectedFrom' : 'rejectedIn') : here ? 'approvedFrom' : 'approvedIn');
    }
    return t(row?.state === 'expired' ? 'approvalExpired' : 'approvalClosed');
  };

  const answers = new ApprovalAnswers({
    channel: CHANNEL, tokens, enabled: () => c.approvalChannelsOn, paused: () => link.paused(), lines,
    allowed: () => { const p = link.paired(); return p ? { user: p.userId, chat: p.chatId } : null; },
    open: async (runId, interruptId) => (await d.open()).find((a) => a.runId === runId && a.interruptId === interruptId) ?? null,
    decide: d.decide,
    sources: () => ({ session: sessionSource, ...(chat?.on() ? { proposal: chat.proposals } : {}) }),
    // A command longer than the chat shows cannot be repeated in full, so it is never approved there.
    blockedBy: (card) => guards(card).find((k) => !c.approvalChannelAllow[k]) ?? (card.runsCode && (card.risk ?? '').length > c.approvalChannelTextChars ? 'run-code' : null),
    needsConfirm: (card) => !!card.risk || guards(card).length > 0,
    audit: d.audit, limiter: new RateLimiter({ perMinute: c.approvalChannelRatePerMin, burst: c.approvalChannelRateBurst, maxKeys: 100 }),
    tokenMaxMs: c.approvalChannelTokenMaxMs, confirmMs: c.approvalChannelConfirmMs, ...(d.now ? { now: d.now } : {}),
  });
  let channel: TelegramChannel;
  const commands = new TelegramCommands({
    api, link, audit: d.audit, lines, warn: d.warn, helpEveryMs: c.approvalChannelHelpEveryMs, refusedAuditMs: c.approvalChannelRefusedAuditMs, ...(d.now ? { now: d.now } : {}),
    pause: () => { link.setPaused(true); tokens.revokeAll(); sent.clear(CHANNEL); },
    handler: () => (chat?.on() ? chat.handler : null),
    ask: async (card) => { await channel.send(card, answers.offer(card)); },
  });
  channel = new TelegramChannel({
    api, link, answers, sent, audit: d.audit, warn: d.warn, refusedAuditMs: c.approvalChannelRefusedAuditMs, commands, lines, ...(d.now ? { now: d.now } : {}),
    outside: (card) => outsideCard(card, { chars: c.approvalChannelTextChars, sendData: c.approvalChannelSendData }),
    startLimiter: new RateLimiter({ perMinute: c.approvalChannelRatePerMin, burst: c.approvalChannelRateBurst, maxKeys: 100 }),
  });
  const muted = async (card: ChannelCard) => {
    if (!c.approvalChannelOffProjects.length) return false;
    const project = card.projectId !== undefined ? card.projectId : await d.projectOf?.(card.workflowId).catch(() => null);
    return !!project && c.approvalChannelOffProjects.includes(project);
  };
  const dispatcher = new ApprovalDispatcher({
    channel, answers, tokens, sent, lines, muted,
    open: async () => (c.approvalChannelsOn ? [...(await d.open()), ...(sessionOn() ? sessionCards(d.sessions!.records(), lines(), (id) => d.sessions!.waitMs(id)) : [])] : []),
    outcome: async (runId, interruptId, kind: AskKind) => (kind === 'session' ? sessionOutcome(d.sessions?.get(runId), interruptId, lines()) : kind === 'proposal' ? lines()('approvalClosed') : workflowOutcome(runId, interruptId)),
    allowed: (workflowId) => !c.approvalChannelsOffWorkflows.includes(workflowId), maxPending: c.approvalChannelMaxPending, perWorkflowPerMin: c.approvalChannelWorkflowPerMin, remindBeforeMs: c.approvalRemindBeforeMs, audit: d.audit, warn: d.warn, ...(d.now ? { now: d.now } : {}),
  });
  const notices = new ChannelNotices({
    channel, lines, warn: d.warn, ...(d.now ? { now: d.now } : {}),
    kinds: () => c.approvalChannelNoticeKinds, perHour: () => c.approvalChannelNoticesPerHour, muted: (p) => !!p && c.approvalChannelOffProjects.includes(p),
  });
  let conflictNoted = false;
  const watchProblem = () => {
    const conflict = poller.problem() === 'conflict';
    if (conflict && !conflictNoted) d.audit({ actor: 'app', area: 'approvals', action: 'telegram conflict', detail: 'another program reads updates for this bot token', outcome: 'conflict' });
    conflictNoted = conflict;
  };
  const poller: TelegramPoller = new TelegramPoller({ api, handle: (u) => channel.handle(u), active: () => link.active(), offset: link.offset, settings: { pauseMs: c.approvalChannelPollPauseMs, seconds: c.approvalChannelPollSeconds, backoffMaxMs: c.approvalChannelBackoffMaxMs, idleWaitMs: c.approvalChannelIdleWaitMs }, warn: d.warn, tick: () => { watchProblem(); if (dispatcher.hasBacklog()) void dispatcher.sync(); } });
  let off: (() => void) | null = null;
  let remindTimer: ReturnType<typeof setTimeout> | null = null;
  // Reminders need the clock only while an approval is open; a new one arrives as an inbox-changed event.
  const sync = async () => {
    await dispatcher.sync();
    if (remindTimer) clearTimeout(remindTimer);
    remindTimer = null;
    if (off && c.approvalRemindBeforeMs > 0 && dispatcher.hasOpen()) { remindTimer = setTimeout(() => void sync(), c.approvalRemindCheckMs); remindTimer.unref?.(); }
  };
  const resumeChannel = () => { link.setPaused(false); d.audit({ actor: 'person', area: 'approvals', action: 'telegram resumed', detail: '', outcome: 'resumed' }); void sync(); };
  return {
    routes: channelRoutes({
      link, tokens, sent, api, audit: d.audit, enabled: () => c.approvalChannelsOn, ping: () => void sync(), problem: () => { const p = poller.problem(); return p ? PROBLEMS[p] : null; },
      resume: () => poller.resume(), here: d.here ?? (() => false), resumeChannel,
    }),
    start() {
      poller.start();
      off = d.on((e) => { if (e.name === 'inbox-changed') void sync(); });
      void sync();
    },
    stop() { poller.stop(); off?.(); off = null; if (remindTimer) clearTimeout(remindTimer); remindTimer = null; },
    sync, tell: (a) => notices.tell(a), attach: (to) => { chat = to; },
    poller, dispatcher, channel, answers, tokens, link,
  };
}
