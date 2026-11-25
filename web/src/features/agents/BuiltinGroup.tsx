import { MessageSquarePlus, Star } from 'lucide-react';
import type { AgentProfile, HealthResponse } from '../../../../contracts/api.ts';
import { plural, when } from '../../shared/format.ts';
import { Button } from '../../shared/ui.tsx';
import type { AgentActivity } from './activity.ts';
import { agentLook, installed } from './agentStatus.ts';
import { FixPanel } from './FixPanel.tsx';
import { runtimeGlyph } from './glyphs.ts';
import { TeamRow } from './TeamRow.tsx';

export function BuiltinGroup({ runtimeId, runtime, profiles, only, activity, busy, health, onChat, onCheck }: {
  runtimeId: string; runtime: string; profiles: AgentProfile[]; only: Set<string> | null; activity: AgentActivity; busy: boolean; health: HealthResponse | null | undefined; onChat: (p: AgentProfile) => void; onCheck: () => Promise<void>;
}) {
  const fallback = profiles.find((p) => p.model === null) ?? profiles[0];
  const here = installed(health, runtimeId);
  const usable = (p: AgentProfile) => here && p.available;
  const models = profiles.filter((p) => p !== fallback);
  const name = (p: AgentProfile) => (p === fallback ? 'Default model' : p.label.startsWith(`${runtime} · `) ? p.label.slice(runtime.length + 3) : p.label);
  const used = activity.runs
    ? `${plural(activity.runs, 'chat')}${activity.monthUsd !== null ? ` · $${activity.monthUsd.toFixed(2)} this month` : ''}${activity.last ? ` · last ${when(activity.last)}` : ''}`
    : 'not used yet';
  return (
    <TeamRow icon={runtimeGlyph(runtimeId)} look={agentLook(fallback, { busy, health })} name={runtime} open={!!only} line={`${plural(profiles.length, 'agent')} · ${used}`}
      fix={usable(fallback) ? undefined : <FixPanel name={runtime} problem={here ? fallback.problem ?? `${runtime} is not ready.` : `${runtime} is not installed on this computer. Install it, or tell Settings where it is.`} onCheck={onCheck} />}>
      <ul>
        {[fallback, ...models].filter((p) => !only || only.has(p.id)).map((p) => (
          <li key={p.id} className="flex items-center gap-3 border-t border-rule py-2 first:border-t-0">
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 text-body font-medium text-ink">
                <span className="min-w-0 break-words">{name(p)}</span>
                {p === fallback && <span className="inline-flex shrink-0 items-center gap-1 rounded-cell px-1.5 text-label font-semibold text-muted ring-1 ring-inset ring-rule-strong"><Star aria-hidden className="size-3" />Default</span>}
              </span>
              <span className="block break-words text-note text-faint" title={p.problem ?? p.description}>{p.model ?? 'uses the model it is set to use'}</span>
            </span>
            <Button tone="quiet" icon={MessageSquarePlus} onClick={() => onChat(p)} disabled={!usable(p)} aria-label={`Start a chat with ${runtime}, ${name(p)}`}>Chat</Button>
          </li>
        ))}
      </ul>
    </TeamRow>
  );
}
