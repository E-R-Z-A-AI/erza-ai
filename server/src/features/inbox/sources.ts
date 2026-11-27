import { isActiveSession, workPrefix, workStatus, type InboxItem, type Project, type IsolatedWorktree, type KitDocDraft, type KitProposal, type MemoryProposal, type RiskTier, type RunEntry, type ScheduleView, type SessionEvent, type SessionSummary, type SkillMergeDraft } from '../../../../contracts/api.ts';
import { commandVerdict, wentWrong } from '../evidence/index.ts';

// name: a project's name, or null when it was removed; recent: whether a moment is inside the inbox's look-back window.
export interface SourceContext { name: (projectId: string | null) => string | null; recent: (iso: string) => boolean }

export const DISMISS = (id: string) => ({ label: 'Dismiss', done: 'Dismissed', method: 'POST' as const, path: '/api/inbox/dismiss', body: { id } });
const quoted = (text: string) => `“${text}”`;
const WANTS: Record<RiskTier, string> = { read: 'read files', write: 'change files', shell: 'run a command', network: 'use the network', external: 'use an outside tool' };

type Ask = Extract<SessionEvent, { kind: 'approval' }>;

const waiting = (events: SessionEvent[]): Ask[] => {
  const last = new Map<string, Ask>();
  for (const e of events) if (e.kind === 'approval') last.set(e.approvalId, e);
  return [...last.values()].filter((e) => e.state === 'pending');
};

// One line per open request. It is answered through the session's own approval route, and only for the tiers the
// person allowed here; anything flagged dangerous is decided in the session.
export function approvals(sessions: SessionSummary[], events: (sessionId: string) => SessionEvent[], answerable: RiskTier[], ctx: SourceContext, waitMs: (sessionId: string, asking: boolean) => number = () => 0): InboxItem[] {
  return sessions.filter((s) => s.pendingApprovals > 0).flatMap((s) => waiting(events(s.id)).map((e): InboxItem => {
    const timeoutMs = waitMs(s.id, e.questions !== undefined);
    const decide = (label: string, done: string, decision: 'allow' | 'allow-session' | 'deny') => ({ label, done, method: 'POST' as const, path: `/api/sessions/${encodeURIComponent(s.id)}/approvals/${encodeURIComponent(e.approvalId)}`, body: { decision } });
    const danger = e.danger;
    const asked = e.questions;
    const here = !danger && !asked && e.tier !== undefined && answerable.includes(e.tier);
    // A tier not answered with one click is still decided here, but only on a second click; a flagged command stays in the chat.
    const sure = !here && !danger && !asked && e.tier !== undefined;
    // One plain question is answered by a click on an option; several, several choices or its own words are answered in the session.
    const one = asked?.length === 1 && !asked[0].multiSelect ? asked[0] : null;
    const kind = danger && e.scope === 'session' && !asked ? [{ ...decide('Allow this kind for the rest of this chat', 'Allowed for this chat', 'allow-session') }] : [];
    const answer = (label: string) => ({ label, done: 'Answered', method: 'POST' as const, path: `/api/sessions/${encodeURIComponent(s.id)}/approvals/${encodeURIComponent(e.approvalId)}`, body: { decision: 'allow', answers: { [one!.question]: label } } });
    const command = asked ? `The agent asks: ${asked.map((q) => q.question).join(' / ')}` : `The agent wants to ${WANTS[e.tier ?? 'external']}: ${e.summary}`;
    return {
      id: `approval:${s.id}:${e.approvalId}`, kind: 'approval', projectId: s.projectId, projectName: ctx.name(s.projectId) ?? s.projectName, title: s.title,
      detail: here || asked ? command : sure ? `Allowing it takes a second click. ${command}` : `${danger ? `Flagged dangerous: ${danger}. ` : ''}Open the chat to decide. ${command}`,
      since: s.updatedAt, tone: 'warn', open: { label: 'Open chat', view: 'sessions', projectId: s.projectId, sessionId: s.id },
      ...(timeoutMs > 0 && Number.isFinite(Date.parse(e.at)) ? { dueAt: Date.parse(e.at) + timeoutMs } : {}),
      action: here ? decide('Allow', 'Allowed', 'allow') : sure ? { ...decide('Allow', 'Allowed', 'allow'), confirm: true as const } : null, dismiss: here || sure ? decide('Deny', 'Denied', 'deny') : asked ? decide('Skip', 'Skipped', 'deny') : null,
      ...(one ? { also: one.options.map((o) => answer(o.label)) } : kind.length ? { also: kind } : {}),
    };
  }));
}

// A scheduled run is reported with its schedule, and a team member's trouble with its lead.
export function endedSessions(sessions: SessionSummary[], ctx: SourceContext): InboxItem[] {
  return sessions.filter((s) => (s.status === 'failed' || s.status === 'interrupted' || s.status === 'limited') && !s.scheduleId && !s.parentId && ctx.recent(s.updatedAt)).map((s) => {
    const id = `session:${s.id}:${s.updatedAt}`;
    return {
      id, kind: 'session', projectId: s.projectId, projectName: ctx.name(s.projectId) ?? s.projectName, title: s.title,
      detail: s.status === 'failed' ? `Stopped with a problem${s.failure ? `: ${s.failure}` : ' before it finished.'}`
        : s.status === 'limited' ? `${s.failure ?? 'Stopped at its limit.'} You can pick it up where it stopped.` : 'Was cut off before it finished. You can pick it up where it stopped.',
      since: s.updatedAt, tone: s.status === 'failed' ? 'bad' : 'warn', open: { label: 'Look', view: 'sessions', projectId: s.projectId, sessionId: s.id }, action: null, dismiss: DISMISS(id),
    };
  });
}

const IMPORTED = { chatgpt: 'ChatGPT', claude: 'Claude' } as const;

// Past foldAt waiting memories, one line sends the person to Memory, where they are read side by side, instead of a wall of rows.
export function memories(proposals: MemoryProposal[], ctx: SourceContext, foldAt = Infinity): InboxItem[] {
  if (proposals.length > foldAt) {
    const newest = proposals.reduce((a, p) => (p.createdAt > a ? p.createdAt : a), '');
    return [{
      id: `memory:many:${proposals.length}`, kind: 'memory', projectId: null, projectName: null,
      title: `${proposals.length} memories to review`,
      detail: 'ERZA picked these from finished chats. Nothing reaches a chat until you keep it; read them together in Memory and keep or drop each.',
      since: newest, tone: 'neutral', open: { label: 'Review in Memory', view: 'memory', projectId: null }, action: null, dismiss: null,
    }];
  }
  return proposals.map((p) => {
    const path = `/api/memory/proposed/${encodeURIComponent(p.id)}`;
    const from = p.source === 'import' ? `your ${IMPORTED[p.importedFrom ?? 'chatgpt']} history` : quoted(p.sessionTitle);
    return {
      id: `memory:${p.id}`, kind: 'memory', projectId: p.projectId, projectName: ctx.name(p.projectId),
      title: p.text, detail: `${p.kind.charAt(0).toUpperCase()}${p.kind.slice(1)} · from ${from}`,
      since: p.createdAt, tone: 'neutral', open: { label: 'Open in Memory', view: 'memory', projectId: p.projectId },
      action: { label: 'Remember', done: 'Remembered', method: 'POST', path: `${path}/accept` }, dismiss: { label: 'Not this', done: 'Left out of memory', method: 'POST', path: `${path}/reject` },
    };
  });
}

export function skillDrafts(drafts: SkillMergeDraft[]): InboxItem[] {
  return drafts.map((d) => ({
    id: `skill:${d.id}`, kind: 'skill', projectId: null, projectName: null, title: d.name,
    detail: d.updates ? `A better version of your skill ${quoted(d.updates.name)}, written from a finished chat.`
      : d.sessionId ? 'A new skill written from a finished chat, waiting for you to read it.'
        : `One skill made from ${d.sources.map((s) => quoted(s.name)).join(' and ')}, waiting for you to read it.`,
    since: d.createdAt, tone: 'neutral', open: { label: 'Review', view: 'inbox', projectId: null, focus: d.id },
    action: null, dismiss: { label: 'Discard', done: 'Draft discarded', method: 'DELETE', path: `/api/skills/merge/${encodeURIComponent(d.id)}` },
  }));
}

// A skill whose recent sessions keep going wrong, unless an improvement of it already waits. The id carries the count, so a
// dismissed line comes back when it goes wrong again.
export function skillTrouble(sessions: SessionSummary[], events: (sessionId: string) => SessionEvent[], drafts: SkillMergeDraft[], after: number, ctx: SourceContext): InboxItem[] {
  const waiting = new Set(drafts.flatMap((d) => (d.updates ? [d.updates.id] : [])));
  const troubled = new Map<string, { name: string; count: number; since: string }>();
  for (const s of sessions) {
    const ids = s.skillsOpened.filter((id) => !waiting.has(id));
    if (!ids.length || !ctx.recent(s.updatedAt) || !wentWrong(s.status, commandVerdict(events(s.id)))) continue;
    for (const id of ids) {
      const t = troubled.get(id) ?? { name: s.capabilities?.skills.find((k) => k.id === id)?.name ?? id, count: 0, since: s.updatedAt };
      t.count++;
      if (s.updatedAt > t.since) t.since = s.updatedAt;
      troubled.set(id, t);
    }
  }
  return [...troubled].filter(([, t]) => t.count >= after).map(([skillId, t]) => {
    const id = `skill-trouble:${skillId}:${t.count}`;
    return {
      id, kind: 'skill', projectId: null, projectName: null, title: `${quoted(t.name)} keeps going wrong`,
      detail: `${t.count} recent chats that opened it failed, stopped at a limit, or ended on a failed command. A draft improvement written from them waits here for you; nothing changes until you save it.`,
      since: t.since, tone: 'warn', open: { label: 'Open the skill', view: 'skills', projectId: null, focus: skillId },
      action: { label: 'Draft an improvement', done: 'Drafted; review it in the Inbox', method: 'POST', path: `/api/skills/${encodeURIComponent(skillId)}/repair-draft` }, dismiss: DISMISS(id),
    };
  });
}

const RUN_WORDS: Record<RunEntry['kind'], [string, string]> = {
  hook: ['hook', 'hooks'], setting: ['setting', 'settings'], mcp: ['MCP server', 'MCP servers'], skill: ['skill with scripts', 'skills with scripts'],
  instructions: ['instruction file', 'instruction files'], unreadable: ['unreadable file', 'unreadable files'],
};

// A project no session can start in until the person allows what its folder runs by itself.
export function unreviewedProjects(projects: { id: string; name: string; addedAt: string; pending: RunEntry[] }[]): InboxItem[] {
  return projects.filter((p) => p.pending.length).map((p) => {
    const tally = new Map<RunEntry['kind'], number>();
    for (const e of p.pending) tally.set(e.kind, (tally.get(e.kind) ?? 0) + 1);
    const counts = [...tally].map(([kind, n]) => `${n} ${RUN_WORDS[kind][n === 1 ? 0 : 1]}`);
    return {
      id: `runs:${p.id}`, kind: 'approval', projectId: p.id, projectName: p.name,
      title: `Choose how agents work in ${p.name}`,
      detail: `It runs tools of its own: ${counts.join(', ')}. Trust the folder so agents work normally, or open the project to use study mode, where they only read.`,
      since: p.addedAt, tone: 'warn', open: { label: 'See the list', view: 'overview', projectId: p.id },
      action: { label: 'Trust this folder', done: 'Trusted; agents can work there now', method: 'POST', path: `/api/projects/${encodeURIComponent(p.id)}/runs/accept` }, dismiss: null,
    };
  });
}

// One line per schedule: switched off, or its newest run when that left something to read or failed.
export function scheduleItems(schedules: ScheduleView[], ctx: SourceContext): InboxItem[] {
  return schedules.flatMap((s): InboxItem[] => {
    const base = { kind: 'schedule' as const, projectId: s.projectId, projectName: ctx.name(s.projectId) };
    const openSchedule = { label: 'Open schedule', view: 'schedules' as const, projectId: s.projectId, focus: s.id };
    const run = s.runs[0];
    if (s.disabledReason) {
      const id = `schedule-off:${s.id}:${s.consecutiveFailures}`;
      return [{ ...base, id, title: `${quoted(s.title)} switched itself off`, detail: s.disabledReason, since: run?.endedAt ?? s.createdAt, tone: 'bad', open: openSchedule, action: null, dismiss: DISMISS(id) }];
    }
    if (!run || !ctx.recent(run.endedAt)) return [];
    const id = `schedule-run:${s.id}:${run.startedAt}`;
    if (run.outcome === 'passed' && run.sessionId) {
      return [{ ...base, id, title: `${quoted(s.title)} has a result for you`, detail: run.summary, since: run.endedAt, tone: 'neutral', open: { label: 'Read it', view: 'sessions', projectId: s.projectId, sessionId: run.sessionId }, action: null, dismiss: DISMISS(id) }];
    }
    if (run.outcome === 'limited') {
      const open = run.sessionId ? { label: 'Look', view: 'sessions' as const, projectId: s.projectId, sessionId: run.sessionId } : openSchedule;
      return [{ ...base, id, title: `${quoted(s.title)} stopped at its limit`, detail: run.summary, since: run.endedAt, tone: 'warn', open, action: null, dismiss: DISMISS(id) }];
    }
    if (run.outcome === 'failed') return [{ ...base, id, title: `${quoted(s.title)} did not work this time`, detail: run.summary, since: run.endedAt, tone: 'bad', open: openSchedule, action: null, dismiss: DISMISS(id) }];
    return [];
  });
}

// Board cards whose session ended: only the person marks one done, so each waits here, not only on its project's board.
export function cards(projects: Project[], session: (id: string) => SessionSummary | undefined, ctx: SourceContext): InboxItem[] {
  return projects.flatMap((p) => (p.items ?? []).filter((i) => workStatus(i) === 'in_review').map((i): InboxItem => {
    const last = i.sessionIds?.at(-1);
    const s = last ? session(last) : undefined;
    const files = s?.filesWritten ?? 0;
    return {
      id: `card:${p.id}:${i.id}`, kind: 'card', projectId: p.id, projectName: ctx.name(p.id), title: `${workPrefix(p.name)}-${i.number ?? '?'}: ${i.text}`,
      detail: s ? `Its chat finished${files ? ` and changed ${files} file${files === 1 ? '' : 's'}` : ' without changing a file'}${s.costUsd ? `, for $${s.costUsd.toFixed(2)}` : ''}.` : 'Its chat finished.',
      since: s?.updatedAt ?? i.createdAt, tone: 'warn',
      open: last ? { label: 'Review', view: 'sessions', projectId: p.id, sessionId: last, details: true } : { label: 'Open board', view: 'work', projectId: p.id },
      action: { label: 'Mark done', done: 'Marked done', method: 'POST', path: `/api/projects/${encodeURIComponent(p.id)}/board/cards/${encodeURIComponent(i.id)}/done`, body: {} }, dismiss: null,
    };
  }));
}

export function copies(worktrees: IsolatedWorktree[], session: (id: string) => SessionSummary | undefined, ctx: SourceContext): InboxItem[] {
  return worktrees.flatMap((w): InboxItem[] => {
    const s = session(w.sessionId);
    if (s && isActiveSession(s.status)) return [];
    return [{
      id: `copy:${w.sessionId}`, kind: 'copy', projectId: w.projectId, projectName: ctx.name(w.projectId), title: s?.title ?? w.branch,
      detail: 'Its changes are kept apart from your project until you look at them and bring them in, keep them aside or throw them away.',
      since: s?.updatedAt ?? w.createdAt, tone: 'warn', open: { label: 'Review changes', view: 'sessions', projectId: w.projectId, sessionId: w.sessionId, details: true }, action: null, dismiss: null,
    }];
  });
}

// The kit's proposals inbox, beside memory proposals. A drift report with drafted doc changes is shown as those drafts,
// each reviewed here and written only on approval; the rest are accepted or rejected through the kit.
export function kitProposals(proposals: KitProposal[], drafts: KitDocDraft[], ctx: SourceContext): InboxItem[] {
  // Hidden only while its drafts wait: if closing it through the kit failed, it shows again to be decided by hand.
  const drafted = new Set(drafts.filter((d) => d.proposalFile && d.state === 'waiting').map((d) => `${d.projectId}:${d.proposalFile}`));
  const forDrafts = drafts.filter((d) => d.state === 'waiting').map((d): InboxItem => ({
    id: `proposal:draft:${d.id}`, kind: 'proposal', projectId: d.projectId, projectName: ctx.name(d.projectId),
    title: `A change to ${d.doc}, drafted from ${d.findings.length === 1 ? 'a drift finding' : `${d.findings.length} drift findings`}`,
    detail: d.findings[0] ?? '', since: d.createdAt, tone: 'neutral',
    open: { label: 'Review', view: 'inbox', projectId: d.projectId, focus: `kitdraft:${d.id}` },
    action: null, dismiss: { label: 'Reject', done: 'Draft rejected', method: 'POST', path: `/api/kit-drafts/${encodeURIComponent(d.id)}/reject` },
  }));
  const plain = proposals.filter((p) => !drafted.has(`${p.projectId}:${p.file}`)).map((p): InboxItem => {
    const call = (decision: 'accept' | 'reject', label: string, done: string) => ({ label, done, method: 'POST' as const, path: `/api/projects/${encodeURIComponent(p.projectId)}/kit-proposals/${decision}`, body: { file: p.file } });
    return {
      id: `proposal:${p.projectId}:${p.file}`, kind: 'proposal', projectId: p.projectId, projectName: ctx.name(p.projectId),
      title: p.drift ? `Docs that may no longer match the code: ${p.first}` : p.first,
      detail: p.drift ? 'Edit the docs it names, then accept it; nothing was changed.' : `Proposed by an agent${p.session && p.session !== 'unknown' ? ` in session ${p.session}` : ''}. Accepting keeps it as accepted; putting it into a doc is your edit. ${p.text}`,
      since: p.created ?? '', tone: 'neutral', open: { label: 'Open the kit', view: 'harness', projectId: p.projectId },
      action: call('accept', 'Accept', 'Accepted'), dismiss: call('reject', 'Reject', 'Rejected'),
    };
  });
  return [...forDrafts, ...plain];
}
