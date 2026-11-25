import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { CheckState, LifecycleChecksResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { STATUS, type StateLook } from '../../shared/status.ts';
import { withoutSettingNames as plain } from '../../shared/format.ts';
import { Bay, Bidi, Button, Details, StateCell, Strip, When } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const LOOK: Record<CheckState, StateLook> = {
  pass: { ...STATUS.verified, label: 'Passed' },
  warn: { ...STATUS.warning, label: 'Look at' },
  fail: { ...STATUS.failed, label: 'Failing' },
  skip: { ...STATUS.unknown, label: 'Skipped' },
};
const ORDER: CheckState[] = ['fail', 'warn', 'pass', 'skip'];

// The same report as `erza doctor`: every check, worst first, each problem with what fixes it.
export function HealthChecks() {
  const { data, error, replace } = useResource<LifecycleChecksResponse>('/api/lifecycle/checks');
  const [busy, setBusy] = useState(false);
  const again = async () => {
    setBusy(true);
    try { replace(await api<LifecycleChecksResponse>('/api/lifecycle/checks?fresh=1')); } finally { setBusy(false); }
  };
  const checks = [...(data?.checks ?? [])].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  return (
    <Bay title="Health check" count={checks.filter((c) => c.state === 'fail' || c.state === 'warn').length || undefined}
      sub={data ? <>What ERZA needs on this computer, checked <When at={data.checkedAt} />. A problem says what fixes it.</> : error ?? 'Checking…'}
      action={<Button icon={RefreshCw} busy={busy} onClick={() => void again()}>Check again</Button>}>
      {checks.map((c) => {
        const fix = c.fix && c.state !== 'pass' ? c.fix : '';
        const named = plain(c.detail) !== c.detail || plain(fix) !== fix;
        return (
          <Strip key={c.id} label={c.label} state={<StateCell look={LOOK[c.state]} size="sm" />}>
            <div className="min-w-0 flex-1 px-3 py-1">
              <span className="block text-body font-semibold">{c.label}</span>
              <Bidi as="span" className="block text-note text-muted [overflow-wrap:anywhere]">{plain(c.detail)}</Bidi>
              {fix && <Bidi as="span" className="mt-0.5 block text-note text-ink [overflow-wrap:anywhere]">Fix: {plain(fix)}</Bidi>}
              {named && (
                <Details className="mt-1 border-0 pt-0">
                  <Bidi as="span" className="block font-mono text-note text-muted [overflow-wrap:anywhere]">{c.detail}</Bidi>
                  {fix && <Bidi as="span" className="block font-mono text-note text-muted [overflow-wrap:anywhere]">{fix}</Bidi>}
                </Details>
              )}
            </div>
          </Strip>
        );
      })}
    </Bay>
  );
}
