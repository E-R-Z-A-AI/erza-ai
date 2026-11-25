import { useState, type FormEvent } from 'react';
import type { AgentProfile } from '../../../../contracts/agents.ts';
import type { BackgroundModelChoice, BackgroundSetting } from '../../../../contracts/background.ts';
import { Button, Filter, INPUT } from '../../shared/ui.tsx';
import { CHOICE_KINDS, MIXED_LABEL } from './words.ts';

export const profileOptions = (profiles: AgentProfile[], keep?: string) =>
  profiles.filter((p) => p.available || p.id === keep).map((p) => ({ value: p.id, label: p.model ? `${p.label} (${p.model})` : p.label }));

const capText = (s: BackgroundSetting) => (s.monthlyCapUsd === null ? '' : String(s.monthlyCapUsd));

export function BackgroundChoice({ setting, profiles, save, busy }: { setting: BackgroundSetting; profiles: AgentProfile[]; save: (s: BackgroundSetting) => Promise<void>; busy: boolean }) {
  const [choice, setChoice] = useState<BackgroundModelChoice>(setting.choice);
  const [cap, setCap] = useState(capText(setting));
  const [problem, setProblem] = useState<string | null>(null);
  const options = choice.kind === 'mixed' ? [...CHOICE_KINDS, { value: 'mixed' as const, label: MIXED_LABEL }] : CHOICE_KINDS;
  const profileId = choice.kind === 'profile' ? choice.profileId : '';

  const pick = (k: string) => {
    if (k === 'profile') setChoice({ kind: 'profile', profileId: profileOptions(profiles)[0]?.value ?? '' });
    else if (k === 'per-project') setChoice({ kind: 'per-project' });
    else if (k === 'ask') setChoice({ kind: 'ask' });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = cap.trim();
    const monthlyCapUsd = text === '' ? null : Number(text);
    if (monthlyCapUsd !== null && (!Number.isFinite(monthlyCapUsd) || monthlyCapUsd < 0)) { setProblem('Enter a dollar amount, or leave it empty for the default cap.'); return; }
    if (choice.kind === 'profile' && !choice.profileId) { setProblem('There is no model account to choose yet. Add one under Agents and models first.'); return; }
    setProblem(null);
    void save({ ...setting, choice, monthlyCapUsd });
  };
  const same = JSON.stringify(choice) === JSON.stringify(setting.choice) && cap.trim() === capText(setting);

  return (
    <form onSubmit={submit} className="space-y-3 px-4 py-3.5">
      <div className="flex flex-wrap items-end gap-3">
        <Filter label="Model for background work" all={null} value={choice.kind} onChange={pick} options={options} className="min-w-0 flex-1 basis-56" />
        {choice.kind === 'profile' && <Filter label="Model account" all={null} value={profileId} onChange={(id) => setChoice({ kind: 'profile', profileId: id })} options={profileOptions(profiles, profileId)} className="min-w-0 flex-1 basis-56" />}
        <label className="flex flex-col gap-1 text-label font-medium text-faint">
          Monthly cap in dollars
          <input value={cap} onChange={(e) => setCap(e.target.value)} inputMode="decimal" placeholder="Default" aria-describedby={problem ? 'bg-choice-problem' : undefined} className={`${INPUT.replace('w-full', '')} w-32`} />
        </label>
        <Button type="submit" tone="primary" busy={busy} disabled={same}>Save</Button>
      </div>
      {problem && <p id="bg-choice-problem" role="alert" className="text-meta text-bad">{problem}</p>}
      <p className="max-w-[70ch] text-meta text-muted">
        With Ask me first, nothing runs and nothing is spent. A project is only read once you allow it below. The cap counts every run this month, memory proposals by a cloud model included, and stops one before it would pass it. A paid model is always capped: left empty, the default cap applies.
      </p>
    </form>
  );
}
