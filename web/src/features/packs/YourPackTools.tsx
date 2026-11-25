import { AlertTriangle, CheckCircle2, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { PackDiscovery, PackItem, PackSkillChange, PackUpdateCheck } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { plural } from '../../shared/format.ts';
import { Bidi, Button, INPUT, Notice, cx } from '../../shared/ui.tsx';
import { RepoSkillPicker } from './RepoSkillPicker.tsx';

const STATUS: Record<PackSkillChange['status'], string> = { changed: 'Changed', removed: 'Gone in the newer version; it will be left out', same: 'No change' };

function Files({ label, files }: { label: string; files: string[] }) {
  if (!files.length) return null;
  return <div className="text-meta"><span className="text-faint">{label}: </span><code className="break-all">{files.join(', ')}</code></div>;
}

function Changes({ changes }: { changes: PackSkillChange[] }) {
  return (
    <ul className="space-y-2">
      {changes.map((c) => (
        <li key={c.path} className="space-y-1 rounded-box border border-rule px-3 py-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><Bidi className="font-medium">{c.name}</Bidi><span className={cx('text-meta', c.status === 'removed' ? 'text-warn' : 'text-muted')}>{STATUS[c.status]}</span></div>
          <Files label="Added" files={c.added} />
          <Files label="Changed" files={c.changed} />
          <Files label="Removed" files={c.removed} />
          {c.newScripts.length > 0 && <p className="flex gap-1.5 rounded-cell bg-warn-soft px-2 py-1 text-note text-warn"><AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" /><span>Check: new {plural(c.newScripts.length, 'script')} <code className="break-all text-ink">{c.newScripts.join(', ')}</code></span></p>}
          {c.newLinks.length > 0 && <p className="flex gap-1.5 rounded-cell bg-warn-soft px-2 py-1 text-note text-warn"><AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" /><span>Check: new {plural(c.newLinks.length, 'web link')} <code className="break-all text-ink">{c.newLinks.join(' ')}</code></span></p>}
        </li>
      ))}
    </ul>
  );
}

// Only for a pack you made: check for a newer version, rename, change its skills, delete it.
export function YourPackTools({ pack, onChanged }: { pack: PackItem; onChanged: () => Promise<void> }) {
  const source = pack.sources[0];
  const [mode, setMode] = useState<'check' | 'edit' | null>(null);
  const [check, setCheck] = useState<PackUpdateCheck | null>(null);
  const [name, setName] = useState(pack.name);
  const [found, setFound] = useState<PackDiscovery | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (what: string, call: () => Promise<void>) => {
    setBusy(what); setError(null);
    try { await call(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const base = `/api/packs/yours/${pack.id}`;
  const checkNow = () => act('check', async () => { setMode('check'); setCheck(null); setCheck(await api<PackUpdateCheck>(`${base}/check`, { method: 'POST', body: {} })); });
  const repin = () => act('repin', async () => { await api(`${base}/repin`, { method: 'POST', body: { commit: check?.latest } }); setMode(null); await onChanged(); });
  const rename = () => act('rename', async () => { await api(base, { method: 'PATCH', body: { name } }); await onChanged(); });
  const loadSkills = () => act('skills', async () => {
    setFound(await api<PackDiscovery>('/api/packs/yours/discover', { method: 'POST', body: { url: source.repo, ref: source.commit } }));
    setPicked(source.skills.map((s) => s.path));
  });
  const saveSkills = () => act('save', async () => { await api(base, { method: 'PATCH', body: { skills: picked } }); setFound(null); setMode(null); await onChanged(); });
  const remove = () => {
    if (!window.confirm(`Delete ${pack.name}? Its skills stop being offered, the downloaded copy is deleted and the pack is gone from this list. The repository is not touched.`)) return;
    void act('delete', async () => { await api(base, { method: 'DELETE' }); await onChanged(); });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button tone="quiet" icon={RefreshCw} busy={busy === 'check'} onClick={() => void checkNow()}>Check for a newer version</Button>
        <Button tone="quiet" icon={Pencil} aria-expanded={mode === 'edit'} onClick={() => setMode(mode === 'edit' ? null : 'edit')}>Edit</Button>
        <Button tone="quiet" icon={Trash2} busy={busy === 'delete'} onClick={remove}>Delete pack</Button>
      </div>

      {mode === 'check' && check && !check.newer && <Notice tone="ok" title="Up to date">The pack is at the newest version <code>{check.latest.slice(0, 12)}</code>{source.ref ? ` of ${source.ref}` : ''}.</Notice>}
      {mode === 'check' && check?.newer && (
        <section aria-label="What changed" className="space-y-3 surface rounded-panel p-3">
          <h3 className="text-body font-semibold">A newer version: <code>{source.commit.slice(0, 12)}</code> to <code>{check.latest.slice(0, 12)}</code></h3>
          <Changes changes={check.changes} />
          <div className="flex flex-wrap gap-2">
            <Button tone="primary" icon={CheckCircle2} busy={busy === 'repin'} onClick={() => void repin()}>Use this version</Button>
            <Button onClick={() => setMode(null)}>Not now</Button>
          </div>
          <p className="text-note text-muted">Points the pack at the newer version. What you added stays as it is until you download, review and confirm the update.</p>
        </section>
      )}

      {mode === 'edit' && (
        <section aria-label="Edit pack" className="space-y-3 surface rounded-panel p-3">
          <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void rename(); }}>
            <label className="flex-1 space-y-1 text-label text-faint">Name
              <input value={name} onChange={(e) => setName(e.target.value)} dir="auto" maxLength={80} className={cx('bidi', INPUT)} />
            </label>
            <Button type="submit" busy={busy === 'rename'} disabled={!name.trim() || name.trim() === pack.name}>Rename</Button>
          </form>
          {!found
            ? <Button busy={busy === 'skills'} onClick={() => void loadSkills()}>Change which skills are included</Button>
            : <>
              <RepoSkillPicker skills={found.skills} picked={picked} onChange={setPicked} />
              <div className="flex flex-wrap gap-2">
                <Button tone="primary" busy={busy === 'save'} disabled={!picked.length} onClick={() => void saveSkills()}>Save skills</Button>
                <Button onClick={() => setFound(null)}>Cancel</Button>
              </div>
              <p className="text-note text-muted">A new set of skills is taken back out of Skills, then downloaded, reviewed and confirmed again before it is added.</p>
            </>}
        </section>
      )}
      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
    </div>
  );
}
