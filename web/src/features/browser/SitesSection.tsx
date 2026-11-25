import { useId, useState } from 'react';
import type { BrowserSiteDecision, BrowserSitesResponse } from '../../../../contracts/browser.ts';
import { useResource } from '../../shared/useResource.ts';
import { Button, INPUT, Notice, Pending, When } from '../../shared/ui.tsx';
import { savedApi, sitesPath } from './savedApi.ts';
import { RemoveButton } from './RemoveButton.tsx';
import { useSavedAction } from './useSaved.ts';

const DECISION_TEXT: Record<BrowserSiteDecision, string> = { allow: 'Agent acts without asking', never: 'Never opens' };

export function SitesSection({ projectId }: { projectId: string }) {
  const list = useResource<BrowserSitesResponse>(sitesPath(projectId));
  const { busy, run } = useSavedAction(list.reload);
  const [domain, setDomain] = useState('');
  const [decision, setDecision] = useState<BrowserSiteDecision>('never');
  const [confirm, setConfirm] = useState(false);
  const id = useId();
  if (!list.data) return <Pending error={list.error} failed="Site rules did not load" onRetry={() => void list.reload()} label="Loading site rules" shape="rows" rows={1} />;
  const { sites, max } = list.data;
  const save = async (d: string, v: BrowserSiteDecision) => {
    if (await run('add', () => savedApi.setSite(projectId, d, v), 'The site rule was not saved')) { setDomain(''); setConfirm(false); }
  };
  const submit = () => { const d = domain.trim(); if (!d) return; if (decision === 'allow') setConfirm(true); else void save(d, decision); };
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className="text-body font-semibold">Site rules</h3>
      <p className="text-note text-muted">A rule covers a site and its subdomains. Allow lets the agent act where you are signed in without asking each time; payments, personal data, posting and passwords still ask. Never keeps the browser from opening the site.</p>
      {sites.length === 0 && <p className="text-note text-muted">No site rules yet.</p>}
      <ul aria-label="Site rules" className="space-y-1.5">
        {sites.map((s) => (
          <li key={s.domain} className="flex flex-wrap items-center gap-2 rounded-box border border-rule px-3 py-2">
            <span className="min-w-0 flex-[1_1_12rem]">
              <span className="block truncate text-body font-medium" dir="ltr">{s.domain}</span>
              <span className="block text-meta text-muted">{DECISION_TEXT[s.decision]} · Set <When at={s.at} /></span>
            </span>
            <RemoveButton what={`the rule for ${s.domain}`} busy={busy === s.domain} onRemove={() => void run(s.domain, () => savedApi.removeSite(projectId, s.domain), 'The site rule was not removed')} />
          </li>
        ))}
      </ul>
      {sites.length >= max
        ? <p className="text-meta text-muted">{max} site rules are saved in this project, the most it may keep. Remove one to add another.</p>
        : (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <label className="grid flex-[1_1_12rem] gap-1 text-note text-muted">Site<input className={INPUT} dir="ltr" placeholder="example.com" value={domain} onChange={(e) => { setDomain(e.target.value); setConfirm(false); }} /></label>
            <label className="grid gap-1 text-note text-muted">What the rule does
              <select className={INPUT} value={decision} onChange={(e) => { setDecision(e.target.value as BrowserSiteDecision); setConfirm(false); }}>
                <option value="never">{DECISION_TEXT.never}</option>
                <option value="allow">{DECISION_TEXT.allow}</option>
              </select>
            </label>
            <Button type="submit" busy={busy === 'add'} disabled={!domain.trim()} className="min-h-[44px]">Add rule</Button>
          </form>
        )}
      {confirm && (
        <Notice tone="warn" title={`Let the agent act on ${domain.trim()} without asking?`}>
          <span className="flex flex-wrap gap-2"><Button tone="danger" busy={busy === 'add'} onClick={() => void save(domain.trim(), 'allow')} className="min-h-[44px]">Allow it</Button><Button onClick={() => setConfirm(false)} className="min-h-[44px]">Keep asking</Button></span>
        </Notice>
      )}
    </section>
  );
}
