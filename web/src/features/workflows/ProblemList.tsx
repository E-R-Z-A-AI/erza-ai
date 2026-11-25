import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import type { ValidationIssue } from '../../../../contracts/workflows.ts';
import { TONE_TEXT } from '../../shared/status.ts';
import { Panel } from '../../shared/ui.tsx';

const where = (i: ValidationIssue) => (i.edgeIndex !== undefined ? `connection ${i.edgeIndex + 1}` : i.nodeId ?? 'the workflow');

export function ProblemList({ issues, errors, onPick, onConnect }: { issues: ValidationIssue[]; errors: number; onPick: (issue: ValidationIssue) => void; onConnect?: (service?: string) => void }) {
  return (
    <Panel label="Problems" title={issues.length === 0 ? 'Problems' : `Problems (${errors} ${errors === 1 ? 'error' : 'errors'}, ${issues.length - errors} warning${issues.length - errors === 1 ? '' : 's'})`}>
      {issues.length === 0 ? (
        <p className="flex items-center gap-2 px-4 py-3 text-body text-muted"><CheckCircle2 aria-hidden className="size-4 text-ok" />Nothing to fix. It can be published.</p>
      ) : (
        <ul className="divide-y divide-rule">
          {issues.map((i, n) => {
            const Icon = i.level === 'error' ? XCircle : AlertTriangle;
            const clickable = i.nodeId !== undefined || i.edgeIndex !== undefined;
            const text = (
              <>
                <Icon aria-hidden className={`mt-0.5 size-4 shrink-0 ${TONE_TEXT[i.level === 'error' ? 'bad' : 'warn']}`} />
                <span className="min-w-0"><span className="font-medium">{where(i)}</span><span className="text-muted">: {i.message}</span></span>
              </>
            );
            return (
              <li key={n}>
                {onConnect && /connect/i.test(i.message) && /connection|Connections/.test(i.message) && <button type="button" onClick={() => onConnect()} className="mx-4 mt-1.5 text-note underline">Open Apps to connect</button>}
                {clickable
                  ? <button type="button" onClick={() => onPick(i)} className="flex w-full items-start gap-2 px-4 py-2 text-start text-body hover:bg-sunk">{text}</button>
                  : <div className="flex items-start gap-2 px-4 py-2 text-body">{text}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
