import { useState } from 'react';
import { RISK_TIERS, TIER_WARNING, type ApprovalRule, type ProjectListItem, type RiskTier } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice, StateCell } from '../../shared/ui.tsx';
import { RISK } from './risk.ts';
import { viaHeaders } from './via.ts';

const SELECT = 'h-7 rounded-cell border border-field bg-paper px-1.5 text-meta text-ink';

// Per risk tier: ask the person, or allow at once and record it. Every tier but read needs a confirmed warning first.
export function PolicyTiers({ project, onChanged, via }: { project: ProjectListItem; onChanged: () => void; via?: boolean }) {
  const policy = project.approvalPolicy ?? {};
  const [confirm, setConfirm] = useState<RiskTier | null>(null);
  const [busy, setBusy] = useState<RiskTier | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async (tier: RiskTier, rule: ApprovalRule) => {
    setBusy(tier); setError(null);
    try {
      await api(`/api/projects/${project.id}`, { method: 'PATCH', body: { approvalPolicy: { ...policy, [tier]: rule }, confirmDangerous: rule === 'allow-logged' }, headers: viaHeaders(via) });
      setConfirm(null);
      onChanged();
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  return (
    <>
      {error && <Notice tone="bad" title="The policy was not saved">{error}</Notice>}
    <ul className="space-y-1.5">
      {RISK_TIERS.map((tier) => (
        <li key={tier} className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <StateCell size="sm" look={RISK[tier]} />
            <select aria-label={`${RISK[tier].label}: approval`} value={policy[tier] ?? 'ask'} disabled={busy === tier} className={SELECT}
              onChange={(e) => { const rule = e.target.value as ApprovalRule; if (rule === 'allow-logged' && TIER_WARNING[tier]) setConfirm(tier); else void save(tier, rule); }}>
              <option value="ask">Ask me</option>
              <option value="allow-logged">Allow and log</option>
            </select>
          </div>
          {confirm === tier && (
            <Notice tone="warn" title={`Allow "${RISK[tier].label.toLowerCase()}" without asking?`}>
              {TIER_WARNING[tier]} Each call is still recorded in Activity.
              <span className="mt-2 flex flex-wrap gap-2"><Button tone="danger" busy={busy === tier} onClick={() => void save(tier, 'allow-logged')}>Allow and log</Button><Button onClick={() => setConfirm(null)}>Keep asking</Button></span>
            </Notice>
          )}
        </li>
      ))}
    </ul>
    </>
  );
}
