import { Bot, ChevronDown, Route, UserRound } from 'lucide-react';
import { useId, useState } from 'react';
import { AGENT_GROUPS, type AgentChoice, type AgentGroup, type AutoDecision, type ProviderDescriptor } from '../../../../contracts/api.ts';
import { TONE_TEXT, lookOf } from '../../shared/status.ts';
import { Bidi, Popover, StateText, cx } from '../../shared/ui.tsx';
import { installed, NOT_INSTALLED, useHealth } from '../agents/index.ts';
import { AGENT_STATE, GROUP_LABEL, byState, stateLine } from './agentStates.ts';
import { ChoiceList, type Choice } from './ChoiceList.tsx';

export const AUTO = 'auto';
// Who pays for a turn, beside the agent's name, so a paid default is never a surprise.
const PAYS: Record<AgentChoice['group'], string> = { subscription: 'your plan', local: 'free, here', service: 'billed by the service', program: 'its own account' };

// Pinned older versions stay folded unless one is chosen; a runtime's default-model entry is the same choice as its plain one.
const isVariant = (c: AgentChoice) => c.profile.older === true;
const isTwin = (c: AgentChoice, list: AgentChoice[]) => c.profile.builtin && c.profile.model === 'default' && list.some((o) => o.profile.id === c.profile.runtime);

const short = (c: AgentChoice, runtime: string) => (c.profile.model === null ? `${c.profile.label} · default model` : c.profile.label.startsWith(`${runtime} · `) ? c.profile.label.slice(runtime.length + 3) : c.profile.label);

type Health = ReturnType<typeof useHealth>['data'];
const absent = (c: AgentChoice, health: Health) => c.profile.builtin && !installed(health, c.profile.runtime);
const lookFor = (c: AgentChoice, health: Health) => (absent(c, health) ? NOT_INSTALLED : lookOf(AGENT_STATE, c.state.kind));

function row(c: AgentChoice, label: string, health: Health): Choice {
  const line = absent(c, health) ? 'Install it, or tell Settings where it is' : stateLine(c);
  return {
    value: c.profile.id,
    label: <Bidi line className="min-w-0 break-words">{label}</Bidi>,
    tag: c.state.kind === 'ready' && !absent(c, health) ? undefined : <span className="text-meta"><StateText look={lookFor(c, health)} /></span>,
    detail: line ? <Bidi className="line-clamp-2">{line}</Bidi> : undefined,
    disabled: c.state.kind === 'unavailable' || absent(c, health),
  };
}

// A persona placed in this project, offered beside the agents; picking an agent clears it.
export interface PersonaPick { list: { id: string; name: string; purpose: string }[]; selected: string | null; onPick: (id: string | null) => void }

// Who does the work: Auto first when offered, then every agent grouped by where it runs, each with its state in words.
export function AgentPicker({ providers, choices, selected: agentSelected, auto, onPick, onTest, personas }: {
  providers: ProviderDescriptor[]; choices: AgentChoice[] | null; selected: string;
  auto?: { decision: AutoDecision | null; fresh: boolean }; onPick: (id: string) => void; onTest?: (id: string) => Promise<void>; personas?: PersonaPick;
}) {
  const persona = personas?.list.find((p) => p.id === personas.selected) ?? null;
  const selected = personas?.selected ? '' : agentSelected;
  const id = useId();
  const health = useHealth().data;
  const [open, setOpen] = useState<AgentGroup | null>(null);
  const [testing, setTesting] = useState(false);
  const list = choices ?? providers.map((p): AgentChoice => ({ profile: { id: p.id, label: p.name, runtime: p.id as AgentChoice['profile']['runtime'], model: null, local: false, service: null, description: '', modes: p.modes, available: true, problem: null, builtin: true }, group: 'subscription', state: { kind: 'unknown', detail: '', until: null } }));
  const asked = list.find((c) => c.profile.id === selected);
  const same = asked && isTwin(asked, list) ? asked.profile.runtime : selected;
  const current = list.find((c) => c.profile.id === same) ?? null;
  const picked = selected === AUTO ? list.find((c) => c.profile.id === auto?.decision?.agentId) ?? null : current;
  const name = personas?.selected ? persona?.name ?? 'Persona' : selected === AUTO ? (auto?.decision?.label ? `Auto · ${auto.decision.label}` : 'Auto') : current?.profile.label ?? providers.find((p) => p.id === selected)?.name ?? 'Choose an agent';
  const look = picked && (picked.state.kind !== 'ready' || absent(picked, health)) ? lookFor(picked, health) : null;
  const test = async (agent: string) => { if (!onTest) return; setTesting(true); try { await onTest(agent); } finally { setTesting(false); } };

  return (
    <>
      <button type="button" popoverTarget={id} aria-haspopup="dialog"
        className="inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-full border border-rule px-2.5 text-note text-ink transition-colors hover:border-rule-strong hover:bg-raised">
        {personas?.selected ? <UserRound aria-hidden className="size-4 shrink-0 text-live" /> : selected === AUTO ? <Route aria-hidden className="size-4 shrink-0 text-live" /> : <Bot aria-hidden className="size-4 shrink-0 text-muted" />}
        <span className="sr-only">{personas?.selected ? 'Persona: ' : 'Agent: '}</span>
        <Bidi className="max-w-[16rem] truncate">{name}</Bidi>
        {picked && <span className="shrink-0 text-meta text-faint">· {PAYS[picked.group]}</span>}
        {look && <><look.icon aria-hidden className={cx('size-3.5 shrink-0', TONE_TEXT[look.tone])} strokeWidth={2.25} /><span className="sr-only">, {look.label}</span></>}
        <ChevronDown aria-hidden className="size-3.5 shrink-0 text-faint" />
      </button>
      <Popover id={id} label="Agent" className="sm:w-[min(30rem,calc(100vw-2rem))] sm:max-h-[min(36rem,80dvh)]">
        {(close) => {
          const choose = (next: string, by: 'pointer' | 'key') => { personas?.onPick(null); onPick(next); if (by === 'pointer') close(); };
          const choosePersona = (next: string, by: 'pointer' | 'key') => { personas?.onPick(next); if (by === 'pointer') close(); };
          return (
            <div className="divide-y divide-rule">
              {auto && (
                <ChoiceList label="Let ERZA choose" value={selected} onChoose={choose} options={[{
                  value: AUTO, label: 'Auto',
                  detail: auto.decision?.agentId ? <>Picks <Bidi className="text-ink">{auto.decision.label}</Bidi>: {auto.decision.reason}.</> : 'Picks the agent from your request and what is ready, and shows its pick before you send. It never changes the permissions.',
                }]} />
              )}
              {personas && personas.list.length > 0 && (
                <ChoiceList label="Personas" value={personas.selected ?? ''} onChoose={choosePersona}
                  options={personas.list.map((p) => ({ value: p.id, label: <Bidi line className="min-w-0 break-words">{p.name}</Bidi>, ...(p.purpose ? { detail: <Bidi className="line-clamp-2">{p.purpose}</Bidi> } : {}) }))} />
              )}
              {AGENT_GROUPS.map((group) => {
                const members = list.filter((c) => c.group === group && !isTwin(c, list));
                if (!members.length) return null;
                const folded = members.filter(isVariant);
                const unfold = open === group || folded.some((c) => c.profile.id === same);
                const shown = (unfold ? members : members.filter((c) => !folded.includes(c))).slice().sort(group === 'local' ? byState : () => 0);
                const names = [...new Set(shown.map((c) => c.profile.runtime))];
                const lists = group === 'subscription' ? names.map((r) => ({ label: list.find((c) => c.profile.id === r)?.profile.label ?? r, items: shown.filter((c) => c.profile.runtime === r) })) : [{ label: GROUP_LABEL[group], items: shown }];
                return (
                  <div key={group}>
                    {lists.map((l) => <ChoiceList key={l.label} label={l.label} value={same} onChoose={choose} options={l.items.map((c) => row(c, group === 'subscription' ? short(c, l.label) : c.profile.label, health))} />)}
                    {[...new Set(members.filter((c) => c.state.kind === 'unavailable').map((c) => c.state.detail.split(/(?<=\.)\s/).slice(1).join(' ')).filter(Boolean))].map((fix) => (
                      <p key={fix} className="mx-4 mb-2.5 text-meta text-muted"><Bidi>{fix}</Bidi></p>
                    ))}
                    {folded.length > 0 && !unfold && (
                      <button type="button" onClick={() => setOpen(group)} className="mx-4 mb-2.5 text-meta text-live hover:underline">
                        Show {folded.length} more models
                      </button>
                    )}
                  </div>
                );
              })}
              {current && current.state.kind !== 'ready' && current.state.detail && (
                <div className="space-y-2 px-4 py-3 text-meta text-muted">
                  <p><span className="font-semibold text-ink"><Bidi>{current.profile.label}</Bidi>: </span><Bidi>{current.state.detail}</Bidi></p>
                  {onTest && current.group === 'local' && (
                    <button type="button" disabled={testing} onClick={() => void test(current.profile.id)}
                      className="inline-flex h-8 items-center rounded-box border border-rule-strong bg-paper px-3 text-note text-ink hover:bg-raised disabled:opacity-50">
                      {testing ? 'Testing…' : 'Test it now'}
                    </button>
                  )}
                </div>
              )}
              {!choices && <p className="px-4 py-3 text-meta text-muted">Reading which agents are signed in and ready…</p>}
            </div>
          );
        }}
      </Popover>
    </>
  );
}
