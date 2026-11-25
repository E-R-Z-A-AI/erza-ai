import type { CapabilitiesResponse } from '../../../../../../contracts/api.ts';
import type { ValidationIssue } from '../../../../../../contracts/workflows.ts';
import { api } from '../../../../shared/api.ts';
import { CAPABILITIES_PATH } from '../../../../shared/capabilities.ts';
import { exactly, when } from '../../../../shared/format.ts';
import { settings } from '../../../../shared/settings.ts';
import { toastError } from '../../../../shared/toast.tsx';
import { Button, INPUT } from '../../../../shared/ui.tsx';
import { useResource } from '../../../../shared/useResource.ts';
import { Row, SELECT } from '../issues.tsx';
import type { FormProps } from '../forms.ts';
import { DEFAULT_APPROVAL_CHOICES, setAuthority, type AgentConfig } from './agentModel.ts';

interface Grant { id: string; toolKey: string; grantedBy: string; grantedAt: string; expiresAt: number }

function Grants({ workflowId, readOnly }: { workflowId: string; readOnly: boolean }) {
  const path = `/api/workflows/${encodeURIComponent(workflowId)}/approval-grants`;
  const list = useResource<{ grants: Grant[] }>(path);
  const revoke = async (id: string) => { try { await api(`${path}/${encodeURIComponent(id)}`, { method: 'DELETE' }); await list.reload(); } catch (e) { toastError('Not revoked', e); } };
  const grants = list.data?.grants ?? [];
  return (
    <section aria-label="Remembered approvals" className="space-y-2 border-t border-rule pt-3">
      <h3 className="text-label font-medium text-faint">Approvals remembered now</h3>
      {list.error && <p className="text-note text-bad">They did not load: {list.error}</p>}
      {!list.error && grants.length === 0 && <p className="text-note text-muted">None. When you choose “Approve and remember” in the Inbox, it appears here.</p>}
      <ul className="space-y-1.5">
        {grants.map((g) => (
          <li key={g.id} data-grant={g.id} className="flex items-center justify-between gap-2 rounded-box border border-rule px-2.5 py-1.5">
            <span className="min-w-0"><span className="block truncate font-mono text-note">{g.toolKey}</span><span className="block text-note text-muted" title={exactly(new Date(g.expiresAt).toISOString())}>until {when(new Date(g.expiresAt).toISOString())}</span></span>
            {!readOnly && <Button tone="danger" aria-label={`Revoke ${g.toolKey}`} onClick={() => void revoke(g.id)}>Revoke</Button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AuthorityTab({ config, update, f, at }: { config: AgentConfig; update: (c: AgentConfig) => void; f: FormProps; at: (path: string) => ValidationIssue[] }) {
  const caps = useResource<CapabilitiesResponse>(CAPABILITIES_PATH).data;
  const ro = f.ctx.readOnly;
  const remember = config.authority.remember;
  return (
    <div className="space-y-4">
      <div className="space-y-0.5">
        <div className="text-label font-medium text-faint">Runs as</div>
        <div data-runs-as className="text-body">{caps?.actor.id ?? '…'}</div>
        <p className="text-note text-muted">The agent can do what this person is allowed to do, and no more.</p>
      </div>
      <Row label="When a tool is used" htmlFor={`wf-${f.node}-approval`} hint="The default for every tool set to Inherit. A tool in a denied tier is never allowed." issues={at('defaultApproval')}>
        <select id={`wf-${f.node}-approval`} data-field="authority" className={SELECT} disabled={ro} value={config.authority.defaultApproval} onChange={(e) => update(setAuthority(config, { defaultApproval: e.target.value as AgentConfig['authority']['defaultApproval'] }))}>
          {DEFAULT_APPROVAL_CHOICES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
        </select>
      </Row>
      <div className="space-y-1.5">
        <label className="flex items-start gap-2 text-body"><input type="checkbox" className="mt-0.5 size-4 shrink-0" disabled={ro} checked={remember !== null} onChange={(e) => update(setAuthority(config, { remember: e.target.checked ? { ttlHours: settings.builderGrantHours } : null }))} />
          <span>Let me remember approvals<span className="block text-note text-muted">The Inbox offers “Approve and remember” so the same tool does not ask again for a while.</span></span></label>
        {remember && (
          <label className="ms-6 flex items-center gap-2 text-note text-muted">Remember approvals for
            <input aria-label="Hours to remember approvals" type="number" min={1} max={8760} className={`${INPUT} w-24!`} disabled={ro} value={remember.ttlHours} onChange={(e) => update(setAuthority(config, { remember: { ttlHours: Math.max(1, Number(e.target.value) || 1) } }))} /> hours
          </label>
        )}
      </div>
      <Grants workflowId={f.workflowId} readOnly={ro || !caps} />
    </div>
  );
}
