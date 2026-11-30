import { ShieldOff } from 'lucide-react';
import type { AgentChoice, AutoDecision, ProviderDescriptor, ProviderMode, RiskFlag, RoutingDecision } from '../../../../contracts/api.ts';
import { useDeveloperTools } from '../../shared/developerTools.ts';
import { Bidi } from '../../shared/ui.tsx';
import { ChoseLine, PickLine } from '../routing/index.ts';
import { AgentPicker, AUTO, type PersonaPick } from './AgentPicker.tsx';
import { ModePicker } from './ModePicker.tsx';

// profileId: an agent profile chosen instead of a runtime's default; provider is then that profile's runtime.
// auto: Auto picks the agent; provider and profileId then name its pick.
export interface RuntimeMode { provider: string; mode: string; profileId?: string; auto?: boolean }

export const isDangerous = (provider: { modes: ProviderMode[] } | null | undefined, mode: string) => Boolean(provider?.modes.find((m) => m.value === mode)?.dangerous);

// idle: nothing is written yet, so Auto has nothing to decide.
export interface AutoView { decision: AutoDecision | null; error: string | null; fresh: boolean; idle?: boolean; confirm?: (() => void) | null }

function AutoLine({ auto, project }: { auto: AutoView; project?: { id: string; name: string } }) {
  const { decision, error, fresh } = auto;
  const developer = useDeveloperTools();
  let text;
  if (auto.idle) text = <span>Auto picks once you describe the task.</span>;
  else if (error) text = <span className="text-bad">Auto could not decide: {error}</span>;
  else if (!decision || !fresh) text = <span>Auto is reading your request…</span>;
  else if (!decision.agentId) text = <span className="text-warn">Auto found no agent for this: {decision.reason}.</span>;
  else if (decision.routing) text = <PickLine decision={decision.routing} onConfirm={auto.confirm} {...(project ? { project } : {})} />;
  else text = <span>Auto: <Bidi className="font-semibold text-ink">{decision.label}</Bidi> because {decision.reason}.</span>;
  return (
    <p role="status" className="basis-full px-1 text-meta text-muted">
      {text}
      {fresh && !decision?.routing && decision?.skipped.map((s) => <span key={s.agentId} className="block">Skipped <Bidi>{s.label}</Bidi>: {s.reason}.</span>)}
      {developer && fresh && decision?.domain && (
        <span className="block">
          Domain: {decision.domain.id} ({decision.domain.why}).
          {decision.pointer?.length ? <> Start from <Bidi>{decision.pointer.map((p) => p.name).join(', ')}</Bidi>.</> : null}
        </span>
      )}
    </p>
  );
}

// Two controls: who does the work, and how much it may do without asking. modes: the agent's, or Auto's pick's.
export function RuntimeModeSelect({ providers, choices = null, value, modes, agentName, onChange, auto, hint, project, risk, fallback, onTest, personas, lines = true }: {
  // lines: false where RuntimeModeLines shows them instead.
  lines?: boolean;
  personas?: PersonaPick;
  project?: { id: string; name: string };
  providers: ProviderDescriptor[]; choices?: AgentChoice[] | null; value: RuntimeMode; modes?: ProviderMode[]; agentName?: string | null;
  onChange: (v: RuntimeMode) => void; auto?: AutoView; hint?: RoutingDecision | null; risk?: RiskFlag[]; fallback?: string | null; onTest?: (id: string) => Promise<void>;
}) {
  const agentModes = modes ?? providers.find((p) => p.id === value.provider)?.modes ?? [];
  const pick = (id: string) => {
    if (id === AUTO) return onChange({ ...value, auto: true });
    const runtime = providers.find((p) => p.id === id);
    const profile = choices?.find((c) => c.profile.id === id)?.profile;
    const nextModes = runtime?.modes ?? profile?.modes ?? [];
    const keep = nextModes.some((m) => m.value === value.mode && !m.dangerous);
    const mode = keep ? value.mode : runtime?.defaultMode ?? providers.find((p) => p.id === profile?.runtime)?.defaultMode ?? nextModes[0]?.value ?? '';
    onChange(runtime ? { provider: id, mode } : { provider: profile?.runtime ?? id, mode, profileId: id });
  };
  const picker = <AgentPicker providers={providers} choices={choices} selected={value.auto ? AUTO : value.profileId ?? value.provider} auto={auto} onPick={pick} onTest={onTest} personas={personas} />;
  // A persona brings its own agent and limits, so the agent's mode and Auto's reasoning do not apply.
  if (personas?.selected) return picker;
  return (
    <>
      {picker}
      <ModePicker modes={agentModes} value={value.mode} agent={agentName ?? providers.find((p) => p.id === value.provider)?.name ?? null} onChange={(mode) => onChange({ ...value, mode })} />
      {lines && <RuntimeModeLines value={value} agentName={agentName} auto={auto} hint={hint} project={project} risk={risk} fallback={fallback} />}
    </>
  );
}

// What the choice means for this message: Auto's pick and its confirm, the reason for a pick, a risk, a changed default.
export function RuntimeModeLines({ value, agentName, auto, hint, project, risk, fallback }: {
  value: RuntimeMode; agentName?: string | null; auto?: AutoView; hint?: RoutingDecision | null; project?: { id: string; name: string }; risk?: RiskFlag[]; fallback?: string | null;
}) {
  const chose = agentName ?? value.profileId ?? value.provider;
  return (
    <>
      {value.auto && auto && <AutoLine auto={auto} {...(project ? { project } : {})} />}
      {!value.auto && hint && chose && <ChoseLine hint={hint} chose={chose} />}
      {risk?.length ? <p role="status" className="basis-full px-1 text-meta text-warn">Risky: {risk.map((r) => `${r.flag} ("${r.word}")`).join(', ')}. Check the mode before sending.</p> : null}
      {fallback && <p className="basis-full px-1 text-meta text-warn">{fallback}</p>}
    </>
  );
}

export function BypassedLabel() {
  return <span className="inline-flex shrink-0 items-center gap-1 text-meta font-semibold text-bad"><ShieldOff aria-hidden className="size-3.5" />Permissions bypassed</span>;
}
