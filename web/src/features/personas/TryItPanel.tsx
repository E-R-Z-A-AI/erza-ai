import { Send } from 'lucide-react';
import { useState } from 'react';
import type { PersonaTryResponse, PersonaTurn } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi, Button, INPUT, Notice, Panel } from '../../shared/ui.tsx';
import type { Draft } from './personaDraft.ts';

export function TryItPanel({ draft, personaId, projectId }: { draft: Draft; personaId: string | null; projectId?: string | null }) {
  const [turns, setTurns] = useState<PersonaTurn[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const full = turns.length >= settings.personaTryTurns * 2;

  const send = async () => {
    const text = message.trim();
    if (!text || busy || full) return;
    setBusy(true); setError(null);
    try {
      const r = await api<PersonaTryResponse>('/api/personas/try', { method: 'POST', body: { draft, personaId, projectId, history: turns, message: text } });
      setTurns([...turns, { role: 'person', text }, { role: 'persona', text: r.reply }]);
      setMessage('');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Panel label="Try it" title="Try it">
      <div className="space-y-3 p-4">
        <p className="max-w-[72ch] text-note text-muted">Talk to this draft, saved or not. It tests the personality only: nothing here can use tools, read files or show its limits at work.</p>
        {error && <Notice tone="bad" title="No reply">{error}</Notice>}
        {turns.length > 0 && (
          <ol aria-label="Try-it conversation" className="space-y-2">
            {turns.map((t, i) => (
              <li key={i} className={t.role === 'person' ? 'text-body text-muted' : 'rounded-panel bg-bubble px-3 py-2 text-body text-ink'}>
                <span className="text-meta text-faint">{t.role === 'person' ? 'You' : (draft.identity.name || 'Persona')}</span>
                <Bidi as="p" className="whitespace-pre-wrap">{t.text}</Bidi>
              </li>
            ))}
          </ol>
        )}
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <input className={`bidi ${INPUT}`} dir="auto" aria-label="Say something to the draft" value={message} onChange={(e) => setMessage(e.target.value)} disabled={full} placeholder={full ? 'Start over to keep talking' : 'Say something'} />
          <Button type="submit" icon={Send} busy={busy} disabled={full || !message.trim()}>Send</Button>
          {turns.length > 0 && <Button tone="quiet" onClick={() => { setTurns([]); setError(null); }}>Start over</Button>}
        </form>
      </div>
    </Panel>
  );
}
