import type { ChatMessage } from '../../../../../contracts/workflow-chat.ts';
import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';
import { Bidi, cx } from '../../../shared/ui.tsx';

// The conversation a run kept: the first chat step's history key that holds messages.
export function transcriptOf(def: WorkflowDefinition, values: Record<string, unknown> | undefined): ChatMessage[] {
  for (const n of def.nodes) {
    const key = n.type.startsWith('chat.') ? (n.config as { history?: string } | undefined)?.history : undefined;
    const held = key ? values?.[key] : undefined;
    if (Array.isArray(held) && held.length) return held as ChatMessage[];
  }
  return [];
}

export function Transcript({ messages }: { messages: ChatMessage[] }) {
  return (
    <ol aria-label="Conversation" className="space-y-2">
      {messages.map((m, i) => (
        <li key={i} data-chat-role={m.role} className={cx('space-y-1.5', m.role === 'user' && 'flex flex-col items-end')}>
          <p className="text-meta font-semibold text-faint">{m.role === 'user' ? 'Person' : m.role === 'staff' ? 'Staff' : 'Workflow'}</p>
          <Bidi as="p" className={cx('max-w-[92%] whitespace-pre-wrap rounded-box px-3 py-2 text-body text-ink', m.role === 'user' ? 'bg-sunk ring-1 ring-rule' : 'border border-rule bg-paper')}>{m.text}</Bidi>
          {m.citations && m.citations.length > 0 && (
            <ul aria-label="Sources" className="max-w-[92%] space-y-1">
              {m.citations.map((c, j) => (
                <li key={j} data-citation className="rounded-box border border-rule px-2 py-1 text-meta text-muted">
                  <Bidi className="font-mono text-ink">{c.path}</Bidi>{c.project ? <> · <Bidi>{c.project}</Bidi></> : null}
                  <Bidi as="p" className="mt-0.5">{c.snippet}</Bidi>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}
