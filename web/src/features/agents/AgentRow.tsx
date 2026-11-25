import { MessageSquarePlus, Pencil, Trash2 } from 'lucide-react';
import type { AgentProfile } from '../../../../contracts/api.ts';
import { when } from '../../shared/format.ts';
import { Bidi, Button, StateCell, Strip } from '../../shared/ui.tsx';
import type { AgentActivity } from './activity.ts';
import { agentLook } from './agentStatus.ts';
import { placeOf } from './agentPlace.ts';

export function PlaceLine({ profile, runtime }: { profile: AgentProfile; runtime: string }) {
  const place = placeOf(profile, runtime);
  const Icon = place.icon;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-meta text-muted">
      <Icon aria-hidden className="size-3.5 shrink-0 text-faint" />
      <Bidi className="min-w-0 truncate">{place.where}</Bidi><span aria-hidden>·</span><span className="shrink-0">{place.trust}</span>
    </span>
  );
}

export function AgentRow({ profile: p, activity, busy, runtime, onChat, onEdit, onRemove }: { profile: AgentProfile; activity?: AgentActivity; busy: boolean; runtime: string; onChat: () => void; onEdit: () => void; onRemove: () => void }) {
  return (
    <Strip state={<StateCell size="sm" look={agentLook(p, { busy })} />} label={p.label}
      actions={<>
        <Button tone={p.available ? 'default' : 'quiet'} icon={MessageSquarePlus} onClick={onChat} disabled={!p.available} title={p.available ? 'Start a chat with it' : p.problem ?? undefined}>Chat</Button>
        <Button tone="quiet" icon={Pencil} onClick={onEdit} aria-label={`Edit ${p.label}`} className="px-2" />
        <Button tone="quiet" icon={Trash2} onClick={onRemove} aria-label={`Remove ${p.label}`} className="px-2 hover:text-bad" />
      </>}>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <Bidi className="min-w-0 truncate text-item font-semibold text-ink">{p.label}</Bidi>
          <span className="min-w-0 truncate text-meta text-muted">{runtime}{p.model && <> · <span className="font-mono text-note">{p.model}</span></>}</span>
        </div>
        <PlaceLine profile={p} runtime={runtime} />
        {activity && (
          <p className="text-meta text-muted">
            {activity.runs ? <>{activity.runs} {activity.runs === 1 ? 'run' : 'runs'}{activity.last && <> · last {when(activity.last)}</>}{activity.monthUsd !== null && <> · ${activity.monthUsd.toFixed(2)} this month</>}</> : 'No run yet'}
          </p>
        )}
        {!p.available && p.problem && <Bidi as="p" className="text-note text-muted">{p.problem}</Bidi>}
      </div>
    </Strip>
  );
}
