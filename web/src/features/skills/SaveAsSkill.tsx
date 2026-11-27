import { Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { MergeDraft, MergeDraftResponse, SkillGrowState } from '../../../../contracts/api.ts';
import { ApiError, api } from '../../shared/api.ts';
import { Bidi, Button, Notice } from '../../shared/ui.tsx';
import { DraftReview } from './DraftReview.tsx';
import { ReaderBlocked } from './ReaderBlocked.tsx';

const failure = (e: unknown) => (e instanceof ApiError && e.status === 503 ? `${e.message} Open Models to set one up.` : (e as Error).message);

function readerNote({ model, host, allowed }: SkillGrowState['reader']): string {
  if (!model) return 'Set up a chat model in Models to draft skills.';
  const reads = 'It reads what you asked, the final reply and the names of the tools used, never tool output or files.';
  if (!host) return `${model} on this computer drafts it. ${reads}`;
  return allowed ? `${model} on ${host}, another machine, will read this chat. ${reads}` : '';
}

export function SaveAsSkill({ sessionId, status }: { sessionId: string; status: string }) {
  const [grow, setGrow] = useState<SkillGrowState | null>(null);
  const [draft, setDraft] = useState<MergeDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const base = `/api/sessions/${encodeURIComponent(sessionId)}`;

  useEffect(() => {
    setDraft(null); setSaved(null); setError(null);
    let live = true;
    api<SkillGrowState>(`${base}/skill-grow`).then((s) => { if (live) setGrow(s); }).catch(() => { if (live) setGrow(null); });
    return () => { live = false; };
  }, [base, status]);

  const compose = async () => {
    setBusy(true); setError(null);
    try { setDraft((await api<MergeDraftResponse>(`${base}/skill-draft`, { method: 'POST' })).draft); } catch (e) { setError(failure(e)); } finally { setBusy(false); }
  };
  const dismiss = () => {
    setGrow((g) => (g ? { ...g, suggest: false } : g));
    void api(`${base}/skill-grow/dismiss`, { method: 'POST' }).catch(() => undefined);
  };

  if (saved) {
    return (
      <Notice tone="ok" title="Saved as a skill" action={<a href="#/skills" className="text-body font-medium text-live underline">Open Skills</a>}>
        <Bidi>{saved}</Bidi> is in your own skills. It is not turned on anywhere yet; do that in Skills when you want it.
      </Notice>
    );
  }
  if (draft) return <DraftReview draft={draft} onSaved={(s) => { setSaved(s.name); setDraft(null); }} onDiscard={() => setDraft(null)} />;
  if (!grow) return null;
  const ready = grow.reader.model !== null && grow.reader.allowed;
  const note = readerNote(grow.reader);
  // A local model behind the quiet button needs no standing line under every session.
  const quiet = !grow.suggest && ready && !grow.reader.host && !busy;
  return (
    <div className="space-y-2">
      {error && <Notice tone="bad" title="Could not draft a skill">{error}</Notice>}
      {grow.suggest && (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 surface rounded-box px-4 py-2 text-note text-muted">
          <Sparkles aria-hidden className="size-4 shrink-0" />
          <span>{grow.again ? `You turned this down before; it came up again in ${grow.again} more chats. Save it as a skill?` : grow.why ? `${grow.why} Save it as a skill?` : 'This looked repeatable. Save it as a skill?'}</span>
          <Button size="md" tone="primary" busy={busy} onClick={() => void compose()}>Save as a skill</Button>
          <Button tone="quiet" icon={X} onClick={dismiss}>Not now</Button>
        </div>
      )}
      {!grow.suggest && (
        <div className="flex flex-wrap items-center gap-2">
          <Button tone="quiet" icon={Sparkles} busy={busy} disabled={!ready} title={quiet ? note : undefined} onClick={() => void compose()} className="h-7 px-2 text-meta">Save as a skill</Button>
        </div>
      )}
      {!quiet && (note ? <p className="text-meta text-faint">{note}</p>
        : grow.reader.model && grow.reader.host && <ReaderBlocked model={grow.reader.model} host={grow.reader.host} onAllowed={() => setGrow({ ...grow, reader: { ...grow.reader, allowed: true } })} />)}
      {busy && <p className="text-note text-muted" role="status">Drafting, this can take a minute…</p>}
    </div>
  );
}
