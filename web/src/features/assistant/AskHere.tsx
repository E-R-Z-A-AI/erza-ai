import { MessageCircleQuestion } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AssistantRouteResponse, ModelsResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi, Button, Notice } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { readsAsQuestion } from './readsAsQuestion.ts';

// A quiet way to put the draft to Ask ERZA in place; shown only once a chat model is set up. Nothing is routed here.
export function AskHere({ projectId, draft, onStart, canStart }: { projectId: string; draft: string; onStart: () => void; canStart: boolean }) {
  const ready = useResource<ModelsResponse>('/api/models').data?.categories.find((c) => c.category === 'chat')?.ready === true;
  const [asked, setAsked] = useState<{ text: string; result: AssistantRouteResponse } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(draft);
  latest.current = draft;
  useEffect(() => { setAsked(null); setError(null); }, [draft]);
  if (!ready || !draft.trim()) return null;

  const ask = async () => {
    setBusy(true); setError(null);
    try {
      const result = await api<AssistantRouteResponse>('/api/assistant/route', { method: 'POST', body: { text: draft, projectId } });
      if (result.proposalId) void api(`/api/assistant/proposals/${result.proposalId}/reject`, { method: 'POST' }).catch(() => {});
      if (latest.current === draft) setAsked({ text: draft, result });
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const answer = asked?.result.answer;
  const suggest = !asked && readsAsQuestion(draft, settings.askHereMaxChars);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button tone="quiet" icon={MessageCircleQuestion} busy={busy} disabled={busy} onClick={() => void ask()}>Answer from what ERZA knows</Button>
        {suggest && <span className="text-meta text-muted">This reads as a question about the project; ERZA may already know, without starting a chat.</span>}
      </div>
      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
      {asked && (
        <div role="status" className="space-y-2 rounded-box border border-rule bg-paper p-3">
          {answer ? (
            <>
              <Bidi as="p" className="text-body whitespace-pre-wrap text-ink">{answer.text}</Bidi>
              <p className="text-meta text-faint">{answer.sources.length ? <>From: <Bidi>{answer.sources.join(', ')}</Bidi></> : 'No saved source used.'}</p>
            </>
          ) : <p className="text-body text-ink">This looks like work for a chat, not a question.</p>}
          <Button tone="default" disabled={!canStart} onClick={onStart}>Start a chat instead</Button>
        </div>
      )}
    </div>
  );
}
