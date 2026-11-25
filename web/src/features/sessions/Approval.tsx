import { Check, CheckCheck, ShieldAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DecidedBy, SessionEvent } from '../../../../contracts/api.ts';
import { lookOf, STATUS } from '../../shared/status.ts';
import { Button, StateText, cx } from '../../shared/ui.tsx';
import { AskQuestions, Answered } from './AskQuestions.tsx';
import { PlanReview, PlanText } from './PlanReview.tsx';
import { RISK, WANTS } from './risk.ts';
import { RuleOffer } from './RuleOffer.tsx';

export type Decision = 'allow' | 'allow-session' | 'allow-always' | 'deny';
export type DecideFn = (approvalId: string, d: Decision, answers?: Record<string, string>) => void;

const DANGER = { ...STATUS.warning, label: 'Dangerous:' };
const Danger = ({ reason }: { reason?: string }) => (reason ? <span className="inline-flex flex-wrap items-center gap-1"><StateText look={DANGER} /><span>{reason}</span></span> : null);

// How long until an unanswered request is denied, ticking while it waits.
function useLeft(at: string, timeoutMs: number | null): number | null {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (timeoutMs === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [timeoutMs]);
  return timeoutMs === null ? null : Math.max(0, new Date(at).getTime() + timeoutMs - now);
}

const left = (ms: number) => (ms >= 60_000 ? `${Math.ceil(ms / 60_000)} min` : `${Math.ceil(ms / 1000)} s`);

const REFUSED_LABEL: Record<DecidedBy, string> = {
  floor: 'Refused, never allowed:', persona: 'Denied by the persona:', dataGuard: 'Refused by the data guard:', teamScope: "Refused, outside this task's files:", mcp: 'Denied by your MCP tool policy:',
  unattended: 'Denied: unattended run ·', error: 'Refused, could not be checked:', timeout: 'Expired, nobody answered:', policy: 'Denied by your policy:', rule: 'Denied by your rule:',
};

export function Approval({ event: e, busy, onDecide, timeoutMs = null, why }: { event: Extract<SessionEvent, { kind: 'approval' }>; busy: string | null; onDecide: DecideFn; timeoutMs?: number | null; why?: { projectId: string; sessionId: string } }) {
  const remaining = useLeft(e.at, e.state === 'pending' && !e.decidedBy ? timeoutMs : null);
  if (e.decidedBy) {
    const look = e.state === 'allowed' ? { ...STATUS.verified, label: e.decidedBy === 'rule' ? 'Allowed by your rule:' : 'Allowed by your policy:' } : { ...STATUS.failed, label: REFUSED_LABEL[e.decidedBy] };
    return (
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-1.5 text-note text-muted" title={e.reason}>
        <StateText look={look} />
        {(e.decidedBy === 'policy' || e.decidedBy === 'persona' || e.decidedBy === 'mcp') && e.tier && <span>{e.tier} ·</span>}
        <span className="min-w-0 font-medium break-all text-ink">{e.tool}</span>
        <code dir="auto" className="bidi min-w-0 truncate" title={e.summary}>{e.summary}</code>
        <Danger reason={e.danger} />
        {why && e.state !== 'allowed' && <a href={`#/permissions/${encodeURIComponent(why.projectId)}/why/${encodeURIComponent(why.sessionId)}.${encodeURIComponent(e.approvalId)}`} className="font-medium text-live underline">Why?</a>}
      </div>
    );
  }
  if (e.state !== 'pending') {
    const look = e.state === 'allowed' ? { ...STATUS.verified, label: e.scope === 'session' ? 'Allowed for this chat' : 'Allowed' } : e.state === 'denied' ? { ...STATUS.failed, label: 'Denied' } : { ...STATUS.warning, label: 'Expired' };
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1.5 text-note">
        <StateText look={look} /><span className="min-w-0 font-medium break-all">{e.tool}</span>
        {e.tier && <span className="text-meta text-muted">({lookOf(RISK, e.tier).label})</span>}
        <code dir="auto" className="bidi min-w-0 truncate text-muted" title={e.summary}>{e.summary}</code>
        {e.reason && <span className="text-meta text-faint">· {e.reason}</span>}
        <Danger reason={e.danger} />
        <Answered event={e} />
        <PlanText event={e} />
      </div>
    );
  }
  if (e.questions) return <AskQuestions event={e} busy={busy === e.approvalId} onAnswer={(answers) => onDecide(e.approvalId, 'allow', answers)} onSkip={() => onDecide(e.approvalId, 'deny')} />;
  if (e.plan) return <PlanReview event={e} busy={busy === e.approvalId} onApprove={() => onDecide(e.approvalId, 'allow')} onKeep={() => onDecide(e.approvalId, 'deny')} />;
  const sessionScope = e.scope === 'session' && Boolean(e.reason);
  const wants = `The agent wants to ${WANTS[e.tier ?? 'external']}`;
  return (
    <div role="group" aria-label={wants} className="space-y-2.5 rounded-panel bg-bubble ring-1 ring-warn/40 ring-inset px-3.5 py-3">
      <div className="flex items-start gap-2.5">
        <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 text-body font-semibold" title={`${e.tool}. ${RISK[e.tier ?? 'external'].hint}`}>{wants}</span>
          </div>
          <code dir="auto" className="bidi block max-h-40 overflow-auto rounded-box bg-paper/60 px-2 py-1 text-note break-all whitespace-pre-wrap">{e.summary}</code>
          {e.preview && (
            <details open className="text-note">
              <summary className="cursor-pointer text-meta font-medium text-muted">What it would write</summary>
              <pre dir="auto" aria-label="Content it would write" className="bidi mt-1 max-h-60 overflow-auto rounded-box bg-paper/60 px-2 py-1 font-mono text-note whitespace-pre-wrap">{e.preview}</pre>
            </details>
          )}
          {e.danger && <div className="text-note text-ink"><Danger reason={e.danger} /> <span className="text-muted">{sessionScope ? 'Your approval policy does not cover a command like this. You can allow this kind for the rest of this chat; it stays off the never-allowed list.' : 'Your approval policy and earlier "allow for this chat" answers never cover a command like this; only you can.'}</span></div>}
          <div className="text-meta text-muted">The agent waits until you answer. {remaining === null ? 'Unanswered, it is denied when the approval time limit passes.' : <>Unanswered, it is denied in <span className={cx('font-semibold tabular-nums', remaining < 60_000 ? 'text-warn' : 'text-ink')}>{left(remaining)}</span>.</>}</div>
          {sessionScope && <div id={`scope-${e.approvalId}`} className="text-meta text-muted">For this chat: also {e.reason}.</div>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 ps-6.5">
        <Button tone="safe" icon={Check} busy={busy === e.approvalId} onClick={() => onDecide(e.approvalId, 'allow')}>Allow</Button>
        {sessionScope && <Button icon={CheckCheck} disabled={busy === e.approvalId} aria-describedby={`scope-${e.approvalId}`} onClick={() => onDecide(e.approvalId, 'allow-session')}>{e.danger ? 'Allow this kind for the rest of this chat' : 'Allow for this chat'}</Button>}
        <Button tone="danger" icon={X} disabled={busy === e.approvalId} onClick={() => onDecide(e.approvalId, 'deny')}>Deny</Button>
      </div>
      <RuleOffer event={e} busy={busy === e.approvalId} onAlways={() => onDecide(e.approvalId, 'allow-always')} />
    </div>
  );
}
