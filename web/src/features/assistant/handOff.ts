import type { PersonalResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { addToChat, openSessionNext } from '../../shared/draft.ts';
import { toast } from '../../shared/toast.tsx';

// With no model to answer here but an agent ready, the words go to a new chat; nothing starts until the person sends it there.
export async function handOffToChat(text: string, projectId: string | null, onGo: (view: string, projectId?: string | null) => void): Promise<void> {
  const id = projectId ?? (await api<PersonalResponse>('/api/personal', { method: 'POST' })).project.id;
  addToChat(id, null, text);
  openSessionNext(id, 'new');
  if (projectId) onGo('sessions', projectId); else onGo('personal');
  toast({ title: 'Ready to start', detail: 'An agent takes this one. Check your message and send it.' });
}
