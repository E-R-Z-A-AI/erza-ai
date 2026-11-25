import type { StepEmitted as Emitted } from './port.ts';
export interface TokenFlush { ms: number; chars: number }

// Joins a node's token deltas into fewer events; any other event flushes first, so order and the final text stay exact.
export function coalescing(write: (event: Emitted) => void, flush: TokenFlush | undefined): { emit: (event: Emitted) => void; end: () => void } {
  if (!flush) return { emit: write, end: () => {} };
  let held: { nodeId: string; text: string } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const send = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (held) { const e = held; held = null; write({ kind: 'token', ...e }); }
  };
  return {
    emit: (event) => {
      if (event.kind !== 'token') { send(); write(event); return; }
      if (held && held.nodeId !== event.nodeId) send();
      held = { nodeId: event.nodeId, text: (held?.text ?? '') + event.text };
      if (held.text.length >= flush.chars) send();
      else if (!timer) { timer = setTimeout(send, flush.ms); timer.unref(); }
    },
    end: send,
  };
}
