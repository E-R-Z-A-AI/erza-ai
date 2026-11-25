import { isActiveSession, type ApprovalDecider, type EvidenceVerdict, type RiskTier, type SessionEvent, type SessionRecord, type SessionStatus } from '../../../../contracts/api.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { checkedAfterEdit, commandVerdict, ranNoCheck } from '../evidence/index.ts';
import { skillsOpened } from '../sessions/index.ts';

// result: the runtime ended the turn with a result. tokens null: it reported none for the turn; cost likewise.
export interface TurnDigest { end: number; workMs: number; result: boolean; costUsd: number | null; fresh: number | null; cached: number | null; output: number | null }
// by null: still waiting. askedAt null: settled without asking anyone.
export interface ApprovalDigest { askedAt: number | null; decidedAt: number | null; by: ApprovalDecider | null; allowed: boolean; tier: RiskTier; dangerous: boolean; command: string | null }
export interface SessionDigest {
  id: string; projectId: string; projectName: string; title: string; provider: string; model: string | null; status: SessionStatus;
  createdAt: number; endedAt: number | null; turns: TurnDigest[]; approvals: ApprovalDigest[];
  // commands: the evidence verdict on the commands run; block when the last one failed.
  commands: EvidenceVerdict; unchecked: boolean; skills: string[];
}

export interface DigestOptions { checkCommands: string[]; commandChars: number }

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function turns(events: SessionEvent[]): TurnDigest[] {
  const byTurn = new Map<number, TurnDigest & { start: number }>();
  for (const e of events) {
    const at = Date.parse(e.at);
    let t = byTurn.get(e.turn);
    if (!t) byTurn.set(e.turn, t = { start: at, end: at, workMs: 0, result: false, costUsd: null, fresh: null, cached: null, output: null });
    t.end = Math.max(t.end, at);
    if (e.kind !== 'result') continue;
    t.result = true;
    const cost = num(e.costUsd);
    if (cost !== null) t.costUsd = (t.costUsd ?? 0) + cost;
    const input = num(e.usage?.input_tokens);
    const output = num(e.usage?.output_tokens);
    if (input === null && output === null) continue;
    const cached = num(e.usage?.cached_input_tokens) ?? 0;
    t.cached = (t.cached ?? 0) + cached;
    t.fresh = (t.fresh ?? 0) + Math.max(0, (input ?? 0) - cached);
    t.output = (t.output ?? 0) + (output ?? 0);
  }
  return [...byTurn.values()].map(({ start, ...t }) => ({ ...t, workMs: t.end - start }));
}

// The dashboard counts who settled a request in four ways; the layers of the permissions screen fold into them.
const SETTLED_AS: Record<string, string> = { persona: 'policy', mcp: 'policy', dataGuard: 'floor', teamScope: 'floor', error: 'floor' };
function approvals(events: SessionEvent[], commandChars: number): ApprovalDigest[] {
  const byId = new Map<string, ApprovalDigest>();
  for (const e of events) {
    if (e.kind !== 'approval') continue;
    const at = Date.parse(e.at);
    let a = byId.get(e.approvalId);
    if (!a) {
      const command = e.tier === 'shell' ? redactSecrets(e.summary).text.trim().slice(0, commandChars) || null : null;
      byId.set(e.approvalId, a = { askedAt: null, decidedAt: null, by: null, allowed: false, tier: e.tier ?? 'external', dangerous: !!e.danger, command });
    }
    if (e.danger) a.dangerous = true;
    if (e.state === 'pending') { a.askedAt = at; continue; }
    a.decidedAt = at;
    a.allowed = e.state === 'allowed';
    a.by = e.decidedBy ? (SETTLED_AS[e.decidedBy as string] ?? e.decidedBy) as typeof a.by : e.state === 'expired' ? 'timeout' : 'person';
  }
  return [...byId.values()];
}

// Read once per change of the record; everything the dashboard counts comes from this, never from the events again.
export function digestSession(r: SessionRecord, o: DigestOptions): SessionDigest {
  const ended = isActiveSession(r.status) ? null : r.events.findLast((e) => e.kind === 'status' && e.status === r.status)?.at ?? r.updatedAt;
  const names = new Map((r.capabilities?.skills ?? []).map((s) => [s.id, s.name]));
  const unchecked = checkedAfterEdit(r.events, { extra: o.checkCommands, verification: null });
  return {
    id: r.id, projectId: r.projectId, projectName: r.projectName, title: r.title, provider: r.provider, model: r.model, status: r.status,
    createdAt: Date.parse(r.createdAt), endedAt: ended ? Date.parse(ended) : null,
    turns: turns(r.events), approvals: approvals(r.events, o.commandChars),
    commands: commandVerdict(r.events), unchecked: ranNoCheck(unchecked),
    skills: skillsOpened(r).map((id) => names.get(id) ?? id),
  };
}

// Keyed by the record object, so a removed session leaves with it; a record that gained events or changed is read again.
export class Digests {
  private readonly cache = new WeakMap<SessionRecord, { key: string; digest: SessionDigest }>();
  private readonly options: DigestOptions;
  reads = 0;

  constructor(options: DigestOptions) { this.options = options; }

  of(r: SessionRecord): SessionDigest {
    const key = `${r.events.length + r.droppedEvents}|${r.status}|${r.updatedAt}|${r.title}|${r.model}`;
    const held = this.cache.get(r);
    if (held?.key === key) return held.digest;
    this.reads++;
    const digest = digestSession(r, this.options);
    this.cache.set(r, { key, digest });
    return digest;
  }
}
