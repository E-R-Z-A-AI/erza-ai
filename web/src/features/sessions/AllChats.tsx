import { MessagesSquare } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isActiveSession, isQuietStep, isWaitingSession, type HealthResponse, type SessionsResponse } from '../../../../contracts/api.ts';
import { openSessionNext } from '../../shared/draft.ts';
import { settings } from '../../shared/settings.ts';
import { EmptyState, PageHeader, Pending, SearchInput } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { whileVisible } from '../../shared/visible.ts';
import { ConversationList } from './ConversationList.tsx';
import { groupConversations } from './listGroups.ts';

const NO_PINS: ReadonlySet<string> = new Set();

// Every chat the person started, in any project or none; each opens where it lives. Workflow steps stay in their project's Chats.
export function AllChats({ health, onGo }: { health: HealthResponse | null; onGo: (view: string, projectId?: string | null) => void }) {
  const { data, error, reload } = useResource<SessionsResponse>('/api/sessions');
  const [query, setQuery] = useState('');
  const chats = (data?.sessions ?? []).filter((s) => !isQuietStep(s) || isWaitingSession(s));
  const active = chats.some((s) => isActiveSession(s.status));
  useEffect(() => (active ? whileVisible(() => { void reload(); }, settings.sessionPollMs) : undefined), [active, reload]);
  const needle = query.trim().toLocaleLowerCase();
  const found = chats.filter((s) => !needle || `${s.title} ${s.projectName}`.toLocaleLowerCase().includes(needle));
  const names = new Map((health?.providers ?? []).map((p) => [p.id, p.name]));
  const open = (id: string) => {
    const s = chats.find((c) => c.id === id);
    if (!s) return;
    openSessionNext(s.projectId, s.id);
    onGo('sessions', s.projectId);
  };
  return (
    <div className="mx-auto max-w-(--read-w) space-y-5">
      <PageHeader title="Chats" />
      {!data && <Pending error={error} failed="Could not load chats" onRetry={() => void reload()} label="Loading chats…" shape="rows" rows={5} />}
      {data && chats.length === 0 && <EmptyState icon={MessagesSquare} title="No chats yet">Press New chat to start one, with or without a project.</EmptyState>}
      {chats.length > settings.conversationSearchFrom && <div className="flex"><SearchInput value={query} onChange={setQuery} placeholder="Find a chat" label="Find a chat" /></div>}
      {found.length > 0 && <ConversationList groups={groupConversations(found, NO_PINS, new Date())} current={null} pinned={NO_PINS} nameOf={(id) => names.get(id) ?? id} placeOf={(s) => s.projectName} onSelect={open} />}
      {needle && found.length === 0 && <p role="status" className="px-3 text-note text-muted">No chat matches “{query.trim()}”.</p>}
    </div>
  );
}
