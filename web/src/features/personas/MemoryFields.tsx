import { X } from 'lucide-react';
import { useState } from 'react';
import type { PersonaNotesResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Bidi, Button } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import type { Draft } from './personaDraft.ts';

// Learning on: what you typed in its sessions may be offered as its own note, kept only when you choose that.
export function MemoryFields({ draft, id, onChange }: { draft: Draft; id: string | null; onChange: (d: Draft) => void }) {
  const notes = useResource<PersonaNotesResponse>(id ? `/api/personas/${encodeURIComponent(id)}/notes` : null);
  const [error, setError] = useState<string | null>(null);
  const remove = async (noteId: string) => {
    setError(null);
    try { await api(`/api/personas/${encodeURIComponent(id!)}/notes/${encodeURIComponent(noteId)}`, { method: 'DELETE' }); await notes.reload(); } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="space-y-2">
      <label className="flex items-start gap-2 text-body text-ink">
        <input type="checkbox" className="mt-1 size-4 accent-live" checked={draft.knowledge.learn} onChange={(e) => onChange({ ...draft, knowledge: { ...draft.knowledge, learn: e.target.checked } })} />
        <span>Offer to remember things for it. When you say something worth keeping in its chats, ERZA offers "Remember for" this persona beside the usual memory; nothing is kept until you choose it.</span>
      </label>
      {notes.data && notes.data.notes.length > 0 && (
        <ul aria-label="Its notes" className="space-y-1.5">
          {notes.data.notes.map((n) => (
            <li key={n.id} className="flex min-w-0 items-start gap-2 rounded-[14px] border border-rule p-2 text-note">
              <Bidi as="p" className="min-w-0 flex-1 break-words">{n.text}</Bidi>
              <Button tone="quiet" icon={X} aria-label="Remove this note" onClick={() => void remove(n.id)} />
            </li>
          ))}
        </ul>
      )}
      {notes.data && <p className="text-note text-muted">{notes.data.notes.length} of {notes.data.max} notes kept.</p>}
      {error && <p role="alert" className="text-note text-bad">{error}</p>}
    </div>
  );
}
