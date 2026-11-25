import { useId, useState } from 'react';
import type { BrowserProfilesResponse } from '../../../../contracts/browser.ts';
import { useResource } from '../../shared/useResource.ts';
import { Bidi, Button, INPUT, Pending, When } from '../../shared/ui.tsx';
import { profilesPath, savedApi } from './savedApi.ts';
import { RemoveButton } from './RemoveButton.tsx';
import { useSavedAction } from './useSaved.ts';

export function ProfilesSection({ projectId }: { projectId: string }) {
  const list = useResource<BrowserProfilesResponse>(profilesPath(projectId));
  const { busy, run } = useSavedAction(list.reload);
  const [name, setName] = useState('');
  const id = useId();
  if (!list.data) return <Pending error={list.error} failed="Saved profiles did not load" onRetry={() => void list.reload()} label="Loading saved profiles" shape="rows" rows={1} />;
  const { profiles, max } = list.data;
  const add = async () => { if (await run('add', () => savedApi.createProfile(projectId, { name: name.trim() }), 'The profile was not created')) setName(''); };
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className="text-body font-semibold">Saved profiles</h3>
      <p className="text-note text-muted">A profile keeps the cookies and site data of one browser, sealed on this computer. Pick it when you open a browser to stay signed in. No agent can read it, and the agent asks before acting where you are signed in.</p>
      {profiles.length === 0 && <p className="text-note text-muted">No saved profile yet.</p>}
      <ul aria-label="Saved profiles" className="space-y-1.5">
        {profiles.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-box border border-rule px-3 py-2">
            <span className="min-w-0 flex-[1_1_12rem]">
              <span className="block truncate text-body font-medium"><Bidi>{p.name}</Bidi></span>
              <span className="block text-meta text-muted">
                {p.authorityDomains.length ? <>Signed in on <span dir="ltr">{p.authorityDomains.join(', ')}</span></> : 'Nothing signed in yet'}{p.inUse ? ' · In use by an open browser' : ''} · Deleted if unused <When at={p.expiresAt} />
              </span>
            </span>
            <RemoveButton what={`the profile ${p.name}`} busy={busy === p.id} onRemove={() => void run(p.id, () => savedApi.removeProfile(projectId, p.id), 'The profile was not removed')} />
          </li>
        ))}
      </ul>
      {profiles.length >= max
        ? <p className="text-meta text-muted">{max} profiles are saved in this project, the most it may keep. Remove one to add another.</p>
        : (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void add(); }}>
            <label className="grid flex-[1_1_12rem] gap-1 text-note text-muted">Profile name<input className={INPUT} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>
            <Button type="submit" busy={busy === 'add'} disabled={!name.trim()} className="min-h-[44px]">Add profile</Button>
          </form>
        )}
    </section>
  );
}
