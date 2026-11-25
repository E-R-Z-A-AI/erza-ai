import { Gauge } from 'lucide-react';
import type { ProviderDescriptor, SessionEvent } from '../../../../contracts/api.ts';
import { cx } from '../../shared/ui.tsx';

// The latest reading: a result's own measure, or a reading taken during the turn against the last known window.
export function liveShare(events: SessionEvent[]): number | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.kind === 'context') return e.used / e.window;
    if (e.kind === 'result' && e.context) return e.context.used / e.context.window;
  }
  return null;
}

export const canCompact = (provider: ProviderDescriptor | null, agentCommands?: string[]): boolean =>
  !!provider?.capabilities.compact || (provider?.id === 'acp' && !!agentCommands?.includes('compact'));

export function compactWhy(provider: ProviderDescriptor | null, blocked: boolean, agentCommands?: string[]): string | null {
  if (!canCompact(provider, agentCommands)) return `${provider?.name ?? 'This agent'} cannot compact a chat from here; continue in a fresh chat instead.`;
  return blocked ? 'Compacting is turned off in settings, so continue in a fresh chat instead.' : null;
}

export function ContextChip({ share, threshold, blind, compactNote = null }: { share: number | null; threshold: number | null; blind: boolean; compactNote?: string | null }) {
  if (share === null && !blind) return null;
  const full = share !== null && threshold !== null && share >= threshold;
  const words = share === null ? 'context unknown' : `context ${Math.round(share * 100)}%`;
  const why = share === null
    ? 'This agent has not reported how full its context is for several turns, so ERZA cannot see it.'
    : `How full the agent's context is.${threshold !== null ? ` At ${Math.round(threshold * 100)}% ERZA suggests continuing in a fresh chat.` : ''}${compactNote ? ` ${compactNote}` : ''}`;
  return (
    <span title={why} className={cx('inline-flex items-center gap-1 tabular-nums', full || share === null ? 'text-warn' : 'text-muted')}>
      <Gauge aria-hidden className="size-3.5" />{words}
    </span>
  );
}
