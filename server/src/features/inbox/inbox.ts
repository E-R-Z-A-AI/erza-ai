import { INBOX_KINDS, type InboxItem, type InboxKind, type InboxResponse, type IsolatedWorktree, type KitDocDraft, type KitProject, type KitProposal, type MemoryProposal, type Project, type RiskTier, type RunEntry, type ScheduleView, type SessionEvent, type SessionSummary, type SkillMergeDraft } from '../../../../contracts/api.ts';
import type { ReportSource } from '../harness/index.ts';
import type { McpConnections } from '../mcp/index.ts';
import { changedConnections, kitHealth, kitUpdateItems } from './health.ts';
import { recoveryItems } from './recovery-items.ts';
import type { RecoveryEntry } from '../../shared/infrastructure/database/index.ts';
import { approvals, cards, copies, endedSessions, kitProposals, memories, scheduleItems, skillDrafts, skillTrouble, unreviewedProjects, type SourceContext } from './sources.ts';
import { DAY_MS } from '../../shared/time.ts';

export interface InboxSources {
  projects: () => Project[];
  sessions: () => SessionSummary[];
  events: (sessionId: string) => SessionEvent[];
  approvalWaitMs?: (sessionId: string, asking: boolean) => number;
  proposals: () => MemoryProposal[];
  drafts: () => SkillMergeDraft[];
  schedules: () => ScheduleView[];
  worktrees: () => IsolatedWorktree[];
  reports: ReportSource;
  connections: Pick<McpConnections, 'list' | 'tools'>;
  kitUpdates: () => Promise<KitProject[]>;
  kitProposals: () => KitProposal[];
  docDrafts: () => KitDocDraft[];
  // Projects whose folder starts things by itself that the person has not allowed yet.
  unreviewed: () => { id: string; name: string; addedAt: string; pending: RunEntry[] }[];
  // A copy with nothing in it to review is not shown.
  untouched: (w: IsolatedWorktree) => Promise<boolean>;
  notes?: () => InboxItem[];
  workflowApprovals?: () => Promise<InboxItem[]>;
  backgroundConsents?: () => Promise<InboxItem[]>;
  improvementProposals?: () => Promise<InboxItem[]>;
  boardProposals?: () => Promise<InboxItem[]>;
  copyLimit?: () => Promise<InboxItem[]>;
  heldVersions?: () => Promise<InboxItem[]>;
  // A store that could not be opened and was set aside: the notice stays until it is dismissed.
  storeRecoveries?: () => RecoveryEntry[];
}

export interface Source { kind: InboxKind; read: () => InboxItem[] | Promise<InboxItem[]> }

export function inboxSources(deps: InboxSources, recentDays: number, answerTiers: RiskTier[], skillRepairAfter: number, memoryFoldAt: number, approvalTimeoutMs = 0): Source[] {
  const projects = deps.projects();
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const cutoff = Date.now() - recentDays * DAY_MS;
  const ctx: SourceContext = { name: (id) => (id ? names.get(id) ?? null : null), recent: (iso) => new Date(iso).getTime() >= cutoff };
  // One summary of every session per read: each source asking again would rebuild it from every event.
  let all: SessionSummary[] | null = null;
  const sessions = () => (all ??= deps.sessions());
  return [
    // Nothing runs until it is answered, so it waits with the proposals instead of leading as an urgent approval.
    ...(deps.backgroundConsents ? [{ kind: 'background' as const, read: deps.backgroundConsents }] : []),
    ...(deps.improvementProposals ? [{ kind: 'proposal' as const, read: deps.improvementProposals }] : []),
    ...(deps.boardProposals ? [{ kind: 'proposal' as const, read: deps.boardProposals }] : []),
    ...(deps.heldVersions ? [{ kind: 'approval' as const, read: deps.heldVersions }] : []),
    ...(deps.copyLimit ? [{ kind: 'health' as const, read: deps.copyLimit }] : []),
    ...(deps.workflowApprovals ? [{ kind: 'approval' as const, read: deps.workflowApprovals }] : []),
    { kind: 'approval', read: () => approvals(sessions(), deps.events, answerTiers, ctx, (id, asking) => (approvalTimeoutMs > 0 ? deps.approvalWaitMs?.(id, asking) ?? approvalTimeoutMs : 0)) },
    { kind: 'approval', read: () => unreviewedProjects(deps.unreviewed()) },
    { kind: 'session', read: () => endedSessions(sessions(), ctx) },
    { kind: 'memory', read: () => memories(deps.proposals(), ctx, memoryFoldAt) },
    { kind: 'proposal', read: () => kitProposals(deps.kitProposals(), deps.docDrafts(), ctx) },
    { kind: 'skill', read: () => skillDrafts(deps.drafts()) },
    { kind: 'skill', read: () => skillTrouble(sessions(), deps.events, deps.drafts(), skillRepairAfter, ctx) },
    { kind: 'schedule', read: () => scheduleItems(deps.schedules(), ctx) },
    { kind: 'health', read: () => kitHealth(projects, deps.reports) },
    { kind: 'health', read: async () => kitUpdateItems(await deps.kitUpdates()) },
    { kind: 'health', read: () => changedConnections(projects, deps.connections) },
    ...(deps.storeRecoveries ? [{ kind: 'health' as const, read: () => recoveryItems(deps.storeRecoveries!()) }] : []),
    ...(deps.notes ? [{ kind: 'note' as const, read: deps.notes }] : []),
    { kind: 'card', read: () => { const all = sessions(); return cards(projects, (id) => all.find((s) => s.id === id), ctx); } },
    { kind: 'copy', read: async () => {
      const all = sessions();
      const worktrees = deps.worktrees();
      const empty = await Promise.all(worktrees.map((w) => deps.untouched(w)));
      return copies(worktrees.filter((_, i) => !empty[i]), (id) => all.find((s) => s.id === id), ctx);
    } },
  ];
}

const newest = (a: InboxItem, b: InboxItem) => b.since.localeCompare(a.since);
// What only the person can decide leads; the rest follows newest first.
const urgentFirst = (a: InboxItem, b: InboxItem) => Number(b.kind === 'approval') - Number(a.kind === 'approval') || newest(a, b);

// A source that throws is named as unavailable; the rest still answer.
export async function collectInbox(sources: Source[], dismissed: Set<string>, limits: { perKind: number; total: number; approvalPage?: number }): Promise<InboxResponse> {
  const unavailable: InboxResponse['unavailable'] = [];
  const found = await Promise.all(sources.map(async (s) => {
    try { return await s.read(); } catch (error) {
      unavailable.push({ kind: s.kind, error: error instanceof Error ? error.message : String(error) });
      return [];
    }
  }));
  const waiting = found.flat().filter((i) => !dismissed.has(i.id));
  const counts = Object.fromEntries(INBOX_KINDS.map((k) => [k, 0])) as Record<InboxKind, number>;
  for (const i of waiting) counts[i.kind] += 1;
  const kept = INBOX_KINDS.flatMap((k) => waiting.filter((i) => i.kind === k).sort(newest).slice(0, limits.perKind));
  const moreApprovals = limits.approvalPage !== undefined && waiting.filter((i) => i.id.startsWith('workflow-approval:')).length >= limits.approvalPage;
  return { items: kept.sort(urgentFirst).slice(0, limits.total), counts, total: waiting.length, unavailable, ...(moreApprovals ? { moreApprovals } : {}) };
}
