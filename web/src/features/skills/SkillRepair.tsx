import { Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { MergeDraft, MergeDraftResponse, SkillRepairState } from '../../../../contracts/api.ts';
import { ApiError, api } from '../../shared/api.ts';
import { plural } from '../../shared/format.ts';
import { Bidi, Button, Notice } from '../../shared/ui.tsx';
import { DraftReview } from './DraftReview.tsx';
import { ReaderBlocked } from './ReaderBlocked.tsx';

const failure = (e: unknown) => (e instanceof ApiError && e.status === 503 ? `${e.message} Open Models to set one up.` : (e as Error).message);

function readerNote({ model, host, allowed }: SkillRepairState['reader'], reads: number): string {
  if (!model) return 'Set up a chat model in Models to draft an improvement.';
  const what = `It reads what you asked in the ${plural(reads, 'latest chat')}, how ${reads === 1 ? 'it' : 'they'} ended, the commands that failed and the final reply, never files or other tool output.`;
  if (!host) return `${model} on this computer drafts it. ${what}`;
  return allowed ? `${model} on ${host}, another machine, will read ${reads === 1 ? 'that chat' : 'those chats'}. ${what}` : '';
}

export function SkillRepair({ skillId, skillName }: { skillId: string; skillName: string }) {
  const [state, setState] = useState<SkillRepairState | null>(null);
  const [draft, setDraft] = useState<MergeDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const base = `/api/skills/${skillId}`;

  useEffect(() => {
    setState(null); setDraft(null); setSaved(null); setError(null);
    let live = true;
    api<SkillRepairState>(`${base}/repair`).then((s) => { if (live) setState(s); }).catch(() => { if (live) setState(null); });
    return () => { live = false; };
  }, [base]);

  const compose = async () => {
    setBusy(true); setError(null);
    try { setDraft((await api<MergeDraftResponse>(`${base}/repair-draft`, { method: 'POST' })).draft); } catch (e) { setError(failure(e)); } finally { setBusy(false); }
  };

  if (saved) return <Notice tone="ok" title="Improvement saved"><Bidi>{saved}</Bidi> is saved in your own skills.</Notice>;
  if (draft) return <DraftReview draft={draft} onSaved={(s) => { setSaved(s.name); setDraft(null); }} onDiscard={() => setDraft(null)} />;
  if (!state?.wentWrong) return null;
  const ready = state.reader.model !== null && state.reader.allowed;
  return (
    <section className="space-y-2" aria-label="Chats with this skill that went wrong">
      {error && <Notice tone="bad" title="Could not draft an improvement">{error}</Notice>}
      <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 surface rounded-box px-4 py-2 text-note text-muted">
        <Wrench aria-hidden className="size-4 shrink-0" />
        <span>{plural(state.wentWrong, 'chat')} that opened <Bidi>{skillName}</Bidi> went wrong: failed, stopped at a limit, or ended on a failed command.</span>
        <Button size="md" tone="primary" busy={busy} disabled={!ready} onClick={() => void compose()}>Draft an improvement</Button>
      </div>
      {readerNote(state.reader, state.reads) ? <p className="text-meta text-faint">{readerNote(state.reader, state.reads)} Nothing changes until you save the draft.</p>
        : state.reader.model && state.reader.host && <ReaderBlocked model={state.reader.model} host={state.reader.host} onAllowed={() => setState({ ...state, reader: { ...state.reader, allowed: true } })} />}
      {busy && <p className="text-note text-muted" role="status">Drafting, this can take a minute…</p>}
    </section>
  );
}
