import type { SessionEvent, SessionRecord } from '../../../../contracts/api.ts';
import type { ChannelCard } from './port.ts';
import type { Lines } from './texts.ts';

type Approval = Extract<SessionEvent, { kind: 'approval' }>;

// The latest state of each request; one that asks questions or holds a plan is answered in ERZA only, where it can be read.
export function pendingApprovals(record: SessionRecord): Approval[] {
  const last = new Map<string, Approval>();
  for (const e of record.events) if (e.kind === 'approval') last.set(e.approvalId, e);
  return [...last.values()].filter((e) => e.state === 'pending' && !e.questions && !e.plan);
}

export function sessionCard(record: SessionRecord, a: Approval, t: Lines, waitMs: (sessionId: string) => number): ChannelCard {
  // A command, or anything ERZA flagged as dangerous, counts as running code; a tool that reaches outside counts as sending.
  const shell = a.tier === 'shell' || !!a.danger;
  const outside = a.tier === 'external' || a.tier === 'network';
  const risk = shell || outside ? [t('sessionRisk', { tool: a.tool, summary: a.summary }), ...(a.danger ? [t('sessionDanger', { why: a.danger })] : [])].join('\n') : null;
  return {
    kind: 'session', projectId: record.projectId, ...(shell ? { runsCode: true as const } : {}), ...(outside ? { sendsOut: true as const } : {}),
    runId: record.id, interruptId: a.approvalId, workflowId: `session:${record.id}`,
    workflowName: t('sessionCardTitle', { title: record.title }), step: record.projectName,
    question: `${a.tool}: ${a.summary}`, why: '', preview: '',
    onApprove: t('sessionApprove'), onReject: t('sessionReject'), risk,
    dueAt: Date.parse(a.at) + waitMs(record.id), since: a.at, canNote: false, remember: null,
  };
}

export const sessionCards = (records: SessionRecord[], t: Lines, waitMs: (sessionId: string) => number): ChannelCard[] =>
  records.filter((r) => r.status === 'awaiting-approval').flatMap((r) => pendingApprovals(r).map((a) => sessionCard(r, a, t, waitMs)));

export function sessionOutcome(record: SessionRecord | undefined, approvalId: string, t: Lines): string {
  const last = record?.events.filter((e): e is Approval => e.kind === 'approval' && e.approvalId === approvalId).at(-1);
  if (last?.state === 'allowed') return t('approvedIn');
  if (last?.state === 'denied') return t('rejectedIn');
  if (last?.state === 'expired') return t('approvalExpired');
  return t('approvalClosed');
}
