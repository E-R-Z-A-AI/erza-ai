import { AlertTriangle, CheckCircle2, CircleDashed, Clock, Download, Eye, Loader2, Plus, RefreshCw, Trash2, XCircle } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { PackFetchResponse, PackItem, PackSkillReview, PackState } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { plural, when } from '../../shared/format.ts';
import type { StateLook } from '../../shared/status.ts';
import { Bidi, Button, Details, Facts, Notice, StateCell } from '../../shared/ui.tsx';
import { WORDS } from '../../shared/words.ts';
import { PackReview, seenOf } from './PackReview.tsx';
import { YourPackTools } from './YourPackTools.tsx';

const STATE: Record<PackState, StateLook> = {
  'needs-pinning': { label: 'Not ready yet', tone: 'warn', icon: AlertTriangle, hint: 'No exact version is set yet, so it cannot be downloaded' },
  available: { label: 'Not added', tone: 'neutral', icon: CircleDashed },
  fetching: { label: 'Downloading', tone: 'live', icon: Loader2, spin: true },
  fetched: { label: 'Ready to review', tone: 'warn', icon: Eye, hint: 'Downloaded; not added until you confirm' },
  registered: { label: 'Added', tone: 'ok', icon: CheckCircle2, hint: 'Its skills can be found in Skills; none is turned on for any project' },
  outdated: { label: 'Update available', tone: 'warn', icon: Clock, hint: 'The pack now points to a newer version than the one you added' },
  failed: { label: 'Failed', tone: 'bad', icon: XCircle },
};

const repoName = (url: string) => url.replace(/^https:\/\/(github\.com\/)?/, '');
const skillName = (p: string) => p.split('/').pop() ?? p;
const NOTE: Partial<Record<PackState, string>> = {
  'needs-pinning': 'It can be added once its manifest names the exact version of every source.',
  outdated: 'Downloads the newer version, which replaces what you added once you review and confirm it.',
  fetched: 'Shows what each skill contains before you add it.',
};

export function PackCard({ pack, onChanged }: { pack: PackItem; onChanged: () => Promise<void> }) {
  const [review, setReview] = useState<PackSkillReview[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (what: string, run: () => Promise<void>) => {
    setBusy(what); setError(null);
    try { await run(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); await onChanged(); }
  };
  const fetchIt = () => act('fetch', async () => { setReview((await api<PackFetchResponse>(`/api/packs/${pack.id}/fetch`, { method: 'POST', body: {} })).skills); });
  const open = () => act('review', async () => { setReview((await api<PackFetchResponse>(`/api/packs/${pack.id}/review`)).skills); });
  const register = () => act('register', async () => {
    await api(`/api/packs/${pack.id}/register`, { method: 'POST', body: { seen: seenOf(review ?? []) } });
    setReview(null);
  });
  const remove = () => {
    if (!window.confirm(`Remove ${pack.name}? Its skills stop being offered and the downloaded copy is deleted. Your own files are not touched.`)) return;
    void act('remove', async () => { await api(`/api/packs/${pack.id}`, { method: 'DELETE' }); setReview(null); });
  };
  const fetching = busy === 'fetch' || pack.state === 'fetching';
  const look = fetching ? STATE.fetching : STATE[pack.state];
  const skills = pack.sources.flatMap((s) => s.skills.map((k) => skillName(k.path)));
  const confirming = pack.state === 'fetched' ? review : null;
  const note = confirming ? 'Makes them findable in Skills. None is turned on for any project, and no script runs.' : NOTE[pack.state];

  return (
    <article className={`flex flex-col gap-3 surface rounded-panel p-4 ${confirming ? 'lg:col-span-2' : ''}`} aria-label={`Pack ${pack.name}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="display flex min-w-0 flex-1 flex-wrap items-center gap-2 text-heading font-medium">
          <Bidi>{pack.name}</Bidi>
          {pack.origin === 'yours' && <span className="rounded-full bg-bubble-hi px-2 py-0.5 font-sans text-meta font-medium text-muted">{WORDS.yours}</span>}
        </h2>
        <StateCell look={look} />
      </div>
      <Bidi as="p" className="line-clamp-3 text-body text-muted">{pack.purpose}</Bidi>
      <div>
        <div className="mb-1 text-label font-medium text-faint">You get {plural(skills.length, 'skill')}</div>
        <ul className="flex flex-wrap gap-1.5">{skills.map((k) => <li key={k} className="rounded-cell bg-sunk px-2 py-0.5 text-meta"><Bidi>{k}</Bidi></li>)}</ul>
      </div>

      {(error ?? pack.error) && <Notice tone="bad" title="That did not work">{error ?? pack.error}</Notice>}
      {confirming && <PackReview skills={confirming} />}

      <div className="mt-auto flex flex-wrap items-center gap-2">
        {(pack.state === 'available' || pack.state === 'failed') && <Button icon={Plus} busy={fetching} onClick={() => void fetchIt()}>Add</Button>}
        {pack.state === 'outdated' && <Button icon={RefreshCw} busy={fetching} onClick={() => void fetchIt()}>Update</Button>}
        {pack.state === 'fetched' && !review && <Button icon={Eye} busy={busy === 'review'} onClick={() => void open()}>Review &amp; confirm</Button>}
        {confirming && <>
          <Button tone="primary" icon={CheckCircle2} busy={busy === 'register'} onClick={() => void register()}>Add these skills</Button>
          <Button onClick={() => setReview(null)}>Not now</Button>
        </>}
        {pack.state === 'registered' && <span className="inline-flex items-center gap-1.5 text-note font-medium text-ok"><CheckCircle2 aria-hidden className="size-4" />Added</span>}
        {pack.state === 'needs-pinning' && <Button icon={Download} disabled>Add</Button>}
        {(pack.state === 'fetched' || pack.state === 'registered' || pack.state === 'outdated') && <Button icon={Trash2} busy={busy === 'remove'} onClick={remove} className="ms-auto">{pack.state === 'fetched' ? 'Discard' : 'Remove'}</Button>}
      </div>
      {note && <p className="-mt-1 text-note text-muted">{note}</p>}
      {pack.origin === 'yours' && <YourPackTools pack={pack} onChanged={onChanged} />}

      <Details>
        <div className="space-y-3">
          <Facts rows={[
            ['From', pack.sources.map((s) => repoName(s.repo)).join(', ')],
            ['License', <Bidi>{pack.license}</Bidi>],
            ['Version', <ul>{pack.sources.map((s) => <li key={s.repo}><code className="break-all">{repoName(s.repo)}</code> {s.commit ? <code className="text-faint">{s.commit.slice(0, 12)}</code> : <span className="text-warn">not pinned</span>}</li>)}</ul>],
            ...(pack.registeredAt ? [['Added', `${when(pack.registeredAt)} at ${pack.registeredCommits.map((c) => c.slice(0, 12)).join(', ')}`] as [string, string]] : []),
            ...(pack.sources[0]?.ref ? [['Follows', <code>{pack.sources[0].ref}</code>] as [string, ReactNode]] : []),
            ['Review', pack.review.status === 'reviewed' ? `Reviewed ${when(pack.review.date)}` : 'Not yet reviewed: no test case has a recorded result'],
            ['Needs', <ul className="list-disc ps-4">{pack.requirements.map((r) => <li key={r}><Bidi>{r}</Bidi></li>)}</ul>],
            ['Credit', <Bidi className="text-note">{pack.attribution}</Bidi>],
          ]} />
          <div>
            <div className="text-label font-medium text-faint">Acceptance notes ({pack.acceptance.length})</div>
            <ul className="mt-1 list-disc ps-5 text-note">{pack.acceptance.map((a) => <li key={a}><Bidi>{a}</Bidi></li>)}</ul>
          </div>
        </div>
      </Details>
    </article>
  );
}
