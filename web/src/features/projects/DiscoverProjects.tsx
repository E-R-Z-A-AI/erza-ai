import { FolderSearch, Plus, ScanSearch, X } from 'lucide-react';
import { useState } from 'react';
import type { DiscoverResponse, ProjectCandidate } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Bidi, Button, Notice } from '../../shared/ui.tsx';
import { FolderPicker } from './FolderPicker.tsx';

// Pick folders; every git repository or project folder inside them that is not registered yet is listed to tick.
export function DiscoverProjects({ onChanged, onClose }: { onChanged: () => Promise<void>; onClose: () => void }) {
  const [roots, setRoots] = useState<string[]>([]);
  const [browsing, setBrowsing] = useState(true);
  const [found, setFound] = useState<DiscoverResponse | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'scan' | 'add' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<number | null>(null);

  const scan = async () => {
    setBusy('scan'); setError(null); setAdded(null);
    try {
      const r = await api<DiscoverResponse>('/api/projects/discover', { method: 'POST', body: { roots } });
      setFound(r);
      setTicked(new Set(r.candidates.map((c) => c.path)));
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const addSelected = async () => {
    const chosen = found?.candidates.filter((c) => ticked.has(c.path)) ?? [];
    setBusy('add'); setError(null);
    const failed = new Map<string, string>();
    for (const c of chosen) {
      try { await api('/api/projects', { method: 'POST', body: { path: c.path } }); } catch (e) { failed.set(c.path, `${c.name}: ${(e as Error).message}`); }
    }
    setBusy(null);
    setAdded(chosen.length - failed.size);
    if (failed.size) setError([...failed.values()].join(' · '));
    setFound((f) => (f ? { ...f, candidates: f.candidates.filter((c) => !ticked.has(c.path) || failed.has(c.path)) } : f));
    await onChanged();
  };
  const toggle = (c: ProjectCandidate) => setTicked((t) => { const n = new Set(t); if (!n.delete(c.path)) n.add(c.path); return n; });

  return (
    <section aria-labelledby="find-projects" className="surface space-y-3 rounded-panel p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 id="find-projects" className="text-heading font-semibold">Find my projects</h2>
          <p className="max-w-[90ch] text-note text-muted">Choose the folders your work is kept in. ERZA looks a few levels inside them for git repositories and folders with a project file, and lists what is not added yet. Nothing is added until you tick it and add it.</p>
        </div>
        <Button tone="quiet" icon={X} aria-label="Close Find my projects" onClick={onClose} />
      </div>

      <ul aria-label="Folders to look in" className="flex flex-wrap gap-1.5">
        {roots.map((r) => (
          <li key={r} className="inline-flex max-w-full items-center gap-1 rounded-full border border-rule bg-bubble px-2 py-0.5 font-mono text-note">
            <Bidi className="min-w-0 break-all">{r}</Bidi>
            <button type="button" aria-label={`Remove ${r}`} onClick={() => setRoots(roots.filter((x) => x !== r))} className="text-muted hover:text-ink"><X aria-hidden className="size-3" /></button>
          </li>
        ))}
      </ul>
      {browsing ? (
        <FolderPicker start="" onPick={(p) => { setRoots((r) => (r.includes(p) ? r : [...r, p])); setBrowsing(false); }} onClose={() => setBrowsing(false)} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button icon={FolderSearch} onClick={() => setBrowsing(true)}>Add a folder</Button>
          <Button tone="primary" icon={ScanSearch} busy={busy === 'scan'} disabled={roots.length === 0} onClick={() => void scan()}>Look for projects</Button>
        </div>
      )}

      {error && <Notice tone="bad" title="That did not fully work">{error}</Notice>}
      {added !== null && <Notice tone="ok" title={`${added} added`}>They are indexed one at a time in the background.</Notice>}
      {found && (
        <div className="space-y-2">
          {found.skippedRoots.length > 0 && <p className="text-note text-muted">Could not open: {found.skippedRoots.join(', ')}</p>}
          {found.candidates.length === 0 ? <p className="text-body text-muted">Nothing new found in those folders.</p> : (
            <>
              <ul aria-label="Projects found" className="divide-y divide-rule surface rounded-panel">
                {found.candidates.map((c) => (
                  <li key={c.path}>
                    <label className="flex cursor-pointer items-start gap-2.5 px-3 py-2 hover:bg-raised">
                      <input type="checkbox" checked={ticked.has(c.path)} onChange={() => toggle(c)} className="mt-1" />
                      <span className="min-w-0 flex-1">
                        <Bidi className="block text-body font-medium text-ink">{c.name}</Bidi>
                        <Bidi path className="block break-all font-mono text-meta text-muted">{c.path}</Bidi>
                      </span>
                      <span className="shrink-0 text-meta text-muted">{c.kind === 'software' ? 'software' : 'general'} · {c.marker}</span>
                    </label>
                  </li>
                ))}
              </ul>
              {found.truncated && <p className="text-note text-muted">More were found than are listed. Add these, then look again.</p>}
              <Button tone="primary" icon={Plus} busy={busy === 'add'} disabled={ticked.size === 0} onClick={() => void addSelected()}>Add selected ({ticked.size})</Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
