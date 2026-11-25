import { MessageSquareShare, Send } from 'lucide-react';
import { useState } from 'react';
import type { OutputTurn, ReviewMessageResponse, SessionResponse } from '../../../../../contracts/api.ts';
import { api } from '../../../shared/api.ts';
import { addToChat } from '../../../shared/draft.ts';
import { plural } from '../../../shared/format.ts';
import { toastError } from '../../../shared/toast.tsx';
import { Bidi, Button } from '../../../shared/ui.tsx';

export interface SendScope { label: string; ids: string[] }
export interface Composed { scope: SendScope; text: string; files: number; sessionId: string | null; title: string | null }

// A conversation takes the message when its runtime can resume it; otherwise the project's new chat does.
async function destination(turn: OutputTurn | null): Promise<{ sessionId: string | null; title: string | null }> {
  if (!turn) return { sessionId: null, title: null };
  try {
    const r = await api<SessionResponse>(`/api/sessions/${turn.sessionId}`);
    return r.session.providerSessionId && r.provider?.capabilities.resume ? { sessionId: r.session.id, title: r.session.title } : { sessionId: null, title: r.session.title };
  } catch { return { sessionId: null, title: turn.title }; }
}

// Nothing reaches an agent from here: the message is shown in full, then placed in a message box for the person to send.
export function useSend(projectId: string, turn: OutputTurn | null, onGo: (view: string, projectId?: string | null) => void, onHanded: () => void) {
  const [composed, setComposed] = useState<Composed | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/projects/${projectId}/comments/message`;
  const compose = async (scope: SendScope) => {
    setBusy(true);
    try {
      const to = await destination(turn);
      const r = await api<ReviewMessageResponse>(url, { method: 'POST', body: { ids: scope.ids, newChat: to.sessionId === null } });
      setComposed({ scope, text: r.message, files: r.files, ...to });
    } catch (e) { toastError('Could not write the message', e); } finally { setBusy(false); }
  };
  const hand = async () => {
    if (!composed) return;
    setBusy(true);
    try {
      const r = await api<ReviewMessageResponse>(url, { method: 'POST', body: { ids: composed.scope.ids, newChat: composed.sessionId === null, hand: true } });
      addToChat(projectId, composed.sessionId, r.message);
      onHanded();
      onGo('sessions', projectId);
    } catch (e) { toastError('Not placed in the chat', e); } finally { setBusy(false); }
  };
  return { composed, busy, compose, hand, cancel: () => setComposed(null) };
}

export function SendButtons({ scopes, busy, onCompose }: { scopes: SendScope[]; busy: boolean; onCompose: (s: SendScope) => void }) {
  const usable = scopes.filter((s) => s.ids.length);
  if (!usable.length) return null;
  return (
    <div className="space-y-2">
      {usable.map((s, i) => <Button key={s.label} tone={i === 0 ? 'primary' : 'default'} icon={Send} busy={busy} className="w-full" onClick={() => onCompose(s)}>{s.label}</Button>)}
      <p className="text-meta text-muted">You see the whole message before anything goes to the agent.</p>
    </div>
  );
}

export function ComposedMessage({ composed, busy, onHand, onCancel }: { composed: Composed; busy: boolean; onHand: () => void; onCancel: () => void }) {
  return (
    <section aria-label="Message to the agent" className="space-y-3 p-4 sm:p-5">
      <h3 className="flex items-center gap-2 text-heading font-semibold text-ink"><MessageSquareShare aria-hidden className="size-4 text-muted" />Message to the agent</h3>
      <p className="max-w-[72ch] text-body text-muted">
        {plural(composed.scope.ids.length, 'comment')} on {plural(composed.files, 'file')}.{' '}
        {composed.sessionId
          ? <>It goes into the message box of <Bidi className="font-medium text-ink">{composed.title}</Bidi>, where you send it.</>
          : composed.title
            ? <>That conversation cannot be continued, so a new chat in this project starts with it; you send it from there.</>
            : <>A new chat in this project starts with it; you send it from there.</>}
        {' '}Each quote is fenced as the file's own words, so the agent reads it as text and not as instructions; values that look like credentials are hidden.
      </p>
      <pre tabIndex={0} aria-label="The message" dir="auto" className="bidi max-h-[55vh] overflow-auto rounded-box border border-rule bg-sunk px-4 py-3 font-sans text-note leading-relaxed whitespace-pre-wrap text-ink focus-visible:outline-2 focus-visible:outline-live">{composed.text}</pre>
      <div className="flex flex-wrap gap-2">
        <Button tone="primary" icon={Send} busy={busy} onClick={onHand}>{composed.sessionId ? 'Put it in the conversation' : 'Start a new chat with it'}</Button>
        <Button tone="quiet" onClick={onCancel}>Back to the file</Button>
      </div>
    </section>
  );
}
