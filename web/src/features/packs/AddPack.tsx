import { CheckCircle2, FolderOpen, GitBranch, Search, X } from 'lucide-react';
import { useState } from 'react';
import type { PackDiscovery, PackFetchResponse, PackItem, PackSkillReview } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { plural } from '../../shared/format.ts';
import { Bidi, Button, Facts, INPUT, Notice, cx } from '../../shared/ui.tsx';
import { SkillSources } from '../skills/index.ts';
import { PackReview, seenOf } from './PackReview.tsx';
import { RepoSkillPicker } from './RepoSkillPicker.tsx';

type Step = 'link' | 'pick' | 'name' | 'review' | 'added';
const STAGES: [Step, string][] = [['link', 'Paste a link'], ['pick', 'Pick skills'], ['name', 'Name it'], ['review', 'Review'], ['added', 'Added']];
const WAY = 'flex flex-1 items-start gap-3 rounded-box border px-3 py-2.5 text-start transition-colors';

const shortRepo = (repo: string) => repo.replace(/^https:\/\//, '');

export function AddPack({ onClose, onChanged }: { onClose: () => void; onChanged: () => Promise<void> }) {
  const [way, setWay] = useState<'repo' | 'folder'>('repo');
  const [step, setStep] = useState<Step>('link');
  const [url, setUrl] = useState('');
  const [ref, setRef] = useState('');
  const [found, setFound] = useState<PackDiscovery | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [pack, setPack] = useState<PackItem | null>(null);
  const [review, setReview] = useState<PackSkillReview[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (call: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await call(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const look = () => run(async () => {
    const d = await api<PackDiscovery>('/api/packs/yours/discover', { method: 'POST', body: { url, ref } });
    setFound(d); setPicked(d.skills.map((s) => s.path)); setName(d.repo.split('/').pop() ?? ''); setStep('pick');
  });
  const save = () => run(async () => {
    const made = pack ?? (await api<{ pack: PackItem }>('/api/packs/yours', { method: 'POST', body: { repo: found?.repo, commit: found?.commit, name, skills: picked } })).pack;
    setPack(made);
    await onChanged();
    setReview((await api<PackFetchResponse>(`/api/packs/${made.id}/fetch`, { method: 'POST', body: {} })).skills);
    setStep('review');
  });
  const confirm = () => run(async () => {
    await api(`/api/packs/${pack?.id}/register`, { method: 'POST', body: { seen: seenOf(review) } });
    setStep('added');
    await onChanged();
  });
  const at = STAGES.findIndex(([s]) => s === step);
  const unlicensed = found?.skills.filter((s) => picked.includes(s.path) && s.license === 'not stated').length ?? 0;

  return (
    <section aria-label="Add a pack" className="relative space-y-4 surface rounded-panel p-5 shadow-pop">
      <Button tone="quiet" icon={X} onClick={onClose} aria-label="Close" className="absolute end-3 top-3" />
      <h2 className="display text-title-lg font-semibold">Add a pack</h2>
      {step === 'link' && (
        <div role="radiogroup" aria-label="Where the skills are" className="flex flex-col gap-2 sm:flex-row">
          {([['repo', GitBranch, 'From a Git repository', 'A public https link, at an exact version.'], ['folder', FolderOpen, 'Skills in a folder on this PC', 'A folder that holds one folder per skill.']] as const).map(([value, Icon, title, sub]) => (
            <button key={value} type="button" role="radio" aria-checked={way === value} onClick={() => setWay(value)}
              className={cx(WAY, way === value ? 'border-live/60 bg-live-soft' : 'border-rule-strong hover:bg-raised')}>
              <Icon aria-hidden className={cx('mt-0.5 size-5 shrink-0', way === value ? 'text-live' : 'text-muted')} />
              <span><span className="block text-item font-medium">{title}</span><span className="text-note font-normal text-muted">{sub}</span></span>
            </button>
          ))}
        </div>
      )}

      {way === 'folder' && step === 'link' ? (
        <div className="space-y-2">
          <p className="text-body text-muted">This is the same list as Skill folders on Skills. Adding a folder only lists the skills in it; nothing there is changed or run.</p>
          <SkillSources open onChanged={() => void onChanged()} />
        </div>
      ) : (
        <>
          <ol aria-label="Steps" className="flex flex-wrap gap-1.5">
            {STAGES.map(([, label], i) => (
              <li key={label} aria-current={i === at ? 'step' : undefined} className={cx('rounded-full px-3 py-1 text-note', i === at ? 'bg-bubble-press font-medium text-ink' : i < at ? 'bg-bubble-hi text-muted' : 'text-faint')}>
                {label}<span className="sr-only">: {i < at ? 'done' : i === at ? 'now' : 'not yet'}</span>
              </li>
            ))}
          </ol>

          {step === 'link' && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (url.trim()) void look(); }}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
                <label className="space-y-1 text-label text-faint">Repository link
                  <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/owner/skills" spellCheck={false} dir="ltr" autoFocus className={cx('font-mono placeholder:font-sans', INPUT)} />
                </label>
                <label className="space-y-1 text-label text-faint">Branch, tag or commit (optional)
                  <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Default branch" spellCheck={false} dir="ltr" className={cx('font-mono placeholder:font-sans', INPUT)} />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" tone="primary" icon={Search} busy={busy} disabled={!url.trim()}>Look at it</Button>
              </div>
              <p className="text-note text-muted">Public repositories only; ERZA never asks for a login. It reads only the skill instruction files and the licence, and runs nothing.</p>
            </form>
          )}

          {step === 'pick' && found && (
            <div className="space-y-3">
              <Facts rows={[
                ['From', <code className="break-all">{shortRepo(found.repo)}</code>],
                ['Version', <><code>{found.commit.slice(0, 12)}</code>{found.ref && <span className="text-muted"> on {found.ref}</span>}</>],
                ['Licence', found.license === 'not stated' ? <span className="text-muted">No licence file in the repository; each skill shows its own below</span> : <Bidi>{found.license}</Bidi>],
              ]} />
              {unlicensed > 0 && <Notice tone="warn" title={`No licence is stated for ${plural(unlicensed, 'picked skill')}`}>Without a licence you may not have the right to use or share them. Add them only if you trust where they come from.</Notice>}
              {found.skills.length === 0
                ? <Notice tone="neutral" title="No skills found">No folder in this repository holds a skill file. Try another link or branch.</Notice>
                : <RepoSkillPicker skills={found.skills} picked={picked} onChange={setPicked} />}
              <div className="flex flex-wrap gap-2">
                <Button tone="primary" disabled={!picked.length} onClick={() => setStep('name')}>Next</Button>
                <Button onClick={() => setStep('link')}>Back</Button>
              </div>
            </div>
          )}

          {step === 'name' && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void save(); }}>
              <label className="block max-w-md space-y-1 text-label text-faint">Pack name
                <input value={name} onChange={(e) => setName(e.target.value)} dir="auto" maxLength={80} autoFocus disabled={!!pack} className={cx('bidi', INPUT)} />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" tone="primary" busy={busy} disabled={!name.trim()}>Save and download</Button>
                {!pack && <Button onClick={() => setStep('pick')}>Back</Button>}
              </div>
              <p className="text-note text-muted">Saves the pack at version <code>{found?.commit.slice(0, 12)}</code> and downloads the {picked.length} picked skill folders so you can check them. Nothing is added yet.</p>
            </form>
          )}

          {step === 'review' && (
            <div className="space-y-3">
              <PackReview skills={review} />
              <div className="flex flex-wrap gap-2">
                <Button tone="primary" icon={CheckCircle2} busy={busy} onClick={() => void confirm()}>Add these skills</Button>
                <Button onClick={onClose}>Not now</Button>
              </div>
              <p className="text-note text-muted">Makes them findable in Skills. None is turned on for any project, and no script runs. &ldquo;Not now&rdquo; keeps the pack under Packs, ready to review.</p>
            </div>
          )}

          {step === 'added' && pack && (
            <div className="space-y-3">
              <Notice tone="ok" title={`${name.trim()} is added`}>Its skills are now on Skills. None is turned on for any project; turn them on where you need them.</Notice>
              <Button onClick={onClose}>Done</Button>
            </div>
          )}
        </>
      )}
      {error && <Notice tone="bad" title="That did not work">{error}{pack && step === 'name' && ' The pack is saved; try again, or find it under Packs.'}</Notice>}
    </section>
  );
}
