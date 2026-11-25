import { AlertTriangle, CheckCircle2, CircleHelp, ListChecks, Loader2, XCircle } from 'lucide-react';
import type { AfterChange, EvidenceCommand, EvidenceResponse, EvidenceVerdict } from '../../../../contracts/api.ts';
import { useState } from 'react';
import { api } from '../../shared/api.ts';
import { STATUS, type StateLook } from '../../shared/status.ts';
import { Bidi, Button, PathText, StateText } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const VERDICT: Record<EvidenceVerdict, StateLook> = {
  pass: { label: 'Pass', tone: 'ok', icon: CheckCircle2 },
  warn: { label: 'Warn', tone: 'warn', icon: AlertTriangle },
  block: { label: 'Block', tone: 'bad', icon: XCircle },
};
const COMMAND: Record<EvidenceCommand['state'], StateLook> = {
  done: { label: 'Done', tone: 'ok', icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'bad', icon: XCircle },
  running: { label: 'No result', tone: 'neutral', icon: Loader2 },
};

// Yes, no or unknown, said once, with the command and its exit code where the kit recorded one.
function afterLook(a: AfterChange): { look: StateLook; text: string } {
  if (a.ran === 'no') return { look: { label: 'No', tone: 'warn', icon: AlertTriangle }, text: 'No check ran after the last change.' };
  if (a.ran === 'unknown') return { look: { label: 'Unknown', tone: 'neutral', icon: CircleHelp }, text: 'Whether a check ran after the last change cannot be read from this chat.' };
  const exit = a.exit === null ? '' : ` (exit ${a.exit})`;
  return a.passed
    ? { look: { label: 'Yes', tone: 'ok', icon: CheckCircle2 }, text: `Existing checks passed${exit}.` }
    : { look: { label: 'Yes, failed', tone: 'bad', icon: XCircle }, text: `A check ran after the last change and failed${exit}.` };
}

function AfterChangeLine({ after }: { after: AfterChange }) {
  const { look, text } = afterLook(after);
  return (
    <div className="space-y-0.5">
      <div className="flex flex-wrap items-baseline gap-2"><span className="text-meta font-medium text-muted">Check after the last change</span><StateText look={look} /></div>
      <div className="text-meta text-muted">{text}{after.source === 'kit' ? ' Recorded by the kit.' : after.source === 'session' ? ' Run by the chat.' : ''}</div>
      {after.command && <Bidi as="div" className="font-mono text-meta break-all">{after.command}</Bidi>}
    </div>
  );
}

function ApprovalButton({ sessionId, approved, onChanged }: { sessionId: string; approved: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setBusy(true); setError(null);
    try { await api(`/api/sessions/${sessionId}/evidence/approval`, { method: 'POST', body: { approved: !approved } }); onChanged(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-1">
      <Button busy={busy} onClick={() => void send()}>{approved ? 'Withdraw approval' : 'Approve this output'}</Button>
      {error && <div className="text-meta text-bad">{error}</div>}
    </div>
  );
}

export function SessionEvidence({ sessionId }: { sessionId: string }) {
  const { data, error, reload } = useResource<EvidenceResponse>(`/api/sessions/${sessionId}/evidence`);
  return (
    <section aria-label="Completion evidence" className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-caption font-semibold text-muted"><ListChecks aria-hidden className="size-3.5" />Evidence</h3>
      {error && <div className="text-meta text-bad">Evidence could not be read: {error}</div>}
      {!data && !error && <div className="text-meta text-faint">Reading evidence…</div>}
      {data && (
        <div className="space-y-3">
          {data.afterChange && <AfterChangeLine after={data.afterChange} />}
          {data.approval && <ApprovalButton sessionId={sessionId} approved={data.approval.at !== null} onChanged={() => void reload()} />}
          <ul className="space-y-1">
            {data.checks.map((c) => (
              <li key={c.id} className="space-y-0.5">
                <StateText look={VERDICT[c.verdict]} />
                <div className="text-meta text-muted">{c.reason}</div>
              </li>
            ))}
          </ul>
          <div className="space-y-1">
            <div className="text-meta font-medium text-muted">
              Files{data.diffSource ? `: +${data.totals.added} −${data.totals.removed}${data.diffSource === 'restore-point' ? ' since the restore point' : ''}` : ' (no git and no restore point, so no line counts)'}
            </div>
            {data.files.length === 0 ? <div className="text-meta text-faint">None attributed to this chat.</div> : (
              <ul className="space-y-1">
                {data.files.slice(0, 12).map((f) => (
                  <li key={f.path} className="flex min-w-0 items-baseline gap-2">
                    <PathText path={f.path} />
                    <span className="shrink-0 text-meta text-faint">{f.added === null ? '' : `${f.state} +${f.added} −${f.removed}`}</span>
                  </li>
                ))}
              </ul>
            )}
            {data.files.length > 12 && <div className="text-meta text-faint">{data.files.length - 12} more files.</div>}
          </div>
          <div className="space-y-1">
            <div className="text-meta font-medium text-muted">Commands</div>
            {data.commands.length === 0 ? <div className="text-meta text-faint">None run.</div> : (
              <ul className="space-y-1">
                {data.commands.map((c, i) => (
                  <li key={i} className="space-y-0.5">
                    <StateText look={COMMAND[c.state]} />
                    <Bidi as="div" className="font-mono text-meta break-all">{c.command}</Bidi>
                  </li>
                ))}
              </ul>
            )}
            {data.commandsOmitted > 0 && <div className="text-meta text-faint">{data.commandsOmitted} earlier commands not shown.</div>}
          </div>
          <div className="space-y-1">
            <div className="text-meta font-medium text-muted">Harness verification</div>
            {data.harness ? <StateText look={STATUS[data.harness.status]} /> : <div className="text-meta text-faint">No harness report is cached for this project.</div>}
          </div>
        </div>
      )}
    </section>
  );
}
