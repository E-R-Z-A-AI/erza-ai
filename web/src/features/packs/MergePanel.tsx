import { GitMerge } from 'lucide-react';
import { useState } from 'react';
import type { MergeDraft, MergeDraftResponse, OverlapGroup } from '../../../../contracts/api.ts';
import { ApiError, api } from '../../shared/api.ts';
import { Bidi, Button, Notice } from '../../shared/ui.tsx';
import { DraftReview } from '../skills/index.ts';

const failure = (e: unknown) => {
  if (e instanceof ApiError && e.status === 404) return 'Merging is not available in this version of the app.';
  if (e instanceof ApiError && e.status === 503) return `${e.message} Open Models to set one up.`;
  return (e as Error).message;
};

export function MergePanel({ group }: { group: OverlapGroup }) {
  const [draft, setDraft] = useState<MergeDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ name: string; path: string } | null>(null);

  const propose = async () => {
    setBusy(true); setError(null);
    try { setDraft((await api<MergeDraftResponse>('/api/skills/merge/draft', { method: 'POST', body: { skillIds: group.skills.map((s) => s.id) } })).draft); } catch (e) { setError(failure(e)); } finally { setBusy(false); }
  };

  if (saved) {
    return (
      <Notice tone="ok" title="Saved as a new skill" action={<a href="#/skills" className="text-body font-medium text-live underline">Open Skills</a>}>
        <Bidi>{saved.name}</Bidi> was written to this app&rsquo;s own merged-skills folder. Turn it on in your projects and turn the duplicates off there. The originals were not touched.
      </Notice>
    );
  }
  return (
    <div className="space-y-3">
      {!draft && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Button icon={GitMerge} busy={busy} onClick={() => void propose()}>Merge into one improved skill</Button>
          <span className="text-meta text-faint">A chat model drafts it for you to review. Nothing is saved yet.</span>
        </div>
      )}
      {error && <Notice tone="bad" title="Could not draft a merged skill">{error}</Notice>}
      {draft && <DraftReview draft={draft} onSaved={(s) => { setSaved(s); setDraft(null); }} onDiscard={() => { setDraft(null); setError(null); }} />}
      {busy && <p className="text-note text-muted" role="status">Drafting, this can take a minute…</p>}
    </div>
  );
}
