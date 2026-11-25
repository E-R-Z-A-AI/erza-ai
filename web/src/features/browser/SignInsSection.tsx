import { KeyRound } from 'lucide-react';
import { useId, useState } from 'react';
import type { BrowserSignInsResponse } from '../../../../contracts/browser.ts';
import { useResource } from '../../shared/useResource.ts';
import { Bidi, Button, INPUT, Notice, Pending, When } from '../../shared/ui.tsx';
import { savedApi, signInsPath } from './savedApi.ts';
import { RemoveButton } from './RemoveButton.tsx';
import { useSavedAction } from './useSaved.ts';

const EMPTY = { label: '', origin: '', username: '', password: '' };

export function SignInsSection({ projectId }: { projectId: string }) {
  const list = useResource<BrowserSignInsResponse>(signInsPath(projectId));
  const { busy, run } = useSavedAction(list.reload);
  const [form, setForm] = useState(EMPTY);
  const id = useId();
  if (!list.data) return <Pending error={list.error} failed="Saved sign-ins did not load" onRetry={() => void list.reload()} label="Loading saved sign-ins" shape="rows" rows={1} />;
  const { signIns, max, enabled, vault } = list.data;
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const ready = Object.values(form).every((v) => v.trim());
  const add = async () => { if (await run('add', () => savedApi.createSignIn(projectId, form), 'The sign-in was not saved')) setForm(EMPTY); };
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className="text-body font-semibold">Saved sign-ins</h3>
      <p className="text-note text-muted">A user name and password kept in ERZA's vault for one exact https address. The agent can ask ERZA to type them there, and you are asked each time. The agent never sees them, and they are not shown again after saving.</p>
      {!enabled && <Notice tone="neutral" title="Saved sign-ins are turned off.">An administrator turns them on in Settings. Until then the agent cannot use one.</Notice>}
      {enabled && !vault && <Notice tone="warn" title="This computer cannot keep secrets safely yet.">Saving a sign-in is not possible until its secure store works.</Notice>}
      {signIns.length === 0 && <p className="text-note text-muted">No saved sign-in yet.</p>}
      <ul aria-label="Saved sign-ins" className="space-y-1.5">
        {signIns.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2 rounded-box border border-rule px-3 py-2">
            <KeyRound aria-hidden className="size-4 shrink-0 text-muted" />
            <span className="min-w-0 flex-[1_1_12rem]">
              <span className="block truncate text-body font-medium"><Bidi>{s.label}</Bidi></span>
              <span className="block text-meta text-muted"><span dir="ltr">{s.origin}</span> · Password saved · {s.lastUsedAt ? <>Last used <When at={s.lastUsedAt} /></> : 'Not used yet'}</span>
            </span>
            <RemoveButton what={`the sign-in ${s.label}`} busy={busy === s.id} onRemove={() => void run(s.id, () => savedApi.removeSignIn(projectId, s.id), 'The sign-in was not removed')} />
          </li>
        ))}
      </ul>
      {enabled && vault && (signIns.length >= max
        ? <p className="text-meta text-muted">{max} sign-ins are saved in this project, the most it may keep. Remove one to add another.</p>
        : (
          <form className="grid gap-2 sm:grid-cols-2" autoComplete="off" onSubmit={(e) => { e.preventDefault(); if (ready) void add(); }}>
            <label className="grid gap-1 text-note text-muted">Name<input className={INPUT} value={form.label} maxLength={80} onChange={set('label')} /></label>
            <label className="grid gap-1 text-note text-muted">Site address<input className={INPUT} dir="ltr" placeholder="https://example.com" value={form.origin} onChange={set('origin')} /></label>
            <label className="grid gap-1 text-note text-muted">User name<input className={INPUT} dir="ltr" autoComplete="off" value={form.username} onChange={set('username')} /></label>
            <label className="grid gap-1 text-note text-muted">Password<input className={INPUT} dir="ltr" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} /></label>
            <span className="sm:col-span-2"><Button type="submit" busy={busy === 'add'} disabled={!ready} className="min-h-[44px]">Save sign-in</Button></span>
          </form>
        ))}
    </section>
  );
}
