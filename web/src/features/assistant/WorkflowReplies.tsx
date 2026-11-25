import { useState } from 'react';
import type { AssistantRouteResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice } from '../../shared/ui.tsx';
import { Thread, type Turn } from './Thread.tsx';
import { workflowBody, workflowSent, type WorkflowConversation } from './workflowChat.ts';

export type WorkflowChat = ReturnType<typeof useWorkflowChat>;

// Sends only when called, from the person pressing send; the reply stays here instead of opening a session.
export function useWorkflowChat(projectId: string, workflowId: string | null) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [open, setOpen] = useState<WorkflowConversation | null>(null);
  const [inbox, setInbox] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (text: string): Promise<boolean> => {
    if (!workflowId || !text.trim() || busy) return false;
    setBusy(true); setError(null); setInbox(false);
    try {
      const r = await api<AssistantRouteResponse>('/api/assistant/route', { method: 'POST', body: workflowBody(text, workflowId, projectId, open) });
      const sent = workflowSent(text, workflowId, projectId, r);
      setOpen(sent.conversation); setInbox(sent.inbox);
      if (sent.turn) setTurns((t) => [...t, sent.turn!]);
      return true;
    } catch (e) { setError((e as Error).message); return false; } finally { setBusy(false); }
  };
  const reset = () => { setTurns([]); setOpen(null); setInbox(false); setError(null); };
  return { turns, busy, error, inbox, replying: open !== null && open.workflowId === workflowId, send, reset, stopReplying: () => setOpen(null) };
}

export function WorkflowReplies({ chat, onGo }: { chat: WorkflowChat; onGo?: (view: string) => void }) {
  const go = (view: string) => onGo?.(view);
  return (
    <div className="flex flex-col gap-2.5">
      <Thread turns={chat.turns} onGo={go} onReset={chat.reset} />
      {chat.busy && <p role="status" className="m-0 text-note text-muted">Waiting for the workflow…</p>}
      {chat.error && <Notice tone="bad" title="That did not work">{chat.error}</Notice>}
      {chat.inbox && onGo && <Button tone="default" className="self-start" onClick={() => go('inbox')}>Open the Inbox</Button>}
      {chat.replying && (
        <p role="status" className="flex flex-wrap items-center gap-2 text-note text-muted">The workflow is waiting for your reply; your next message goes to it.
          <Button tone="quiet" onClick={chat.stopReplying}>Start over</Button></p>
      )}
    </div>
  );
}
