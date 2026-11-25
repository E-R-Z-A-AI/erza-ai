import { ChevronDown, Shield, ShieldAlert, ShieldOff } from 'lucide-react';
import { useId } from 'react';
import type { ProviderMode } from '../../../../contracts/api.ts';
import { Popover, cx } from '../../shared/ui.tsx';
import { ChoiceList } from './ChoiceList.tsx';

const TRIGGER = 'inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-full border border-rule px-2.5 text-note transition-colors hover:border-rule-strong hover:bg-raised disabled:cursor-not-allowed disabled:opacity-60';

// How much the agent may do without asking: its own modes in its own words, a bypass always last and marked.
export function ModePicker({ modes, value, agent, onChange }: { modes: ProviderMode[]; value: string; agent: string | null; onChange: (mode: string) => void }) {
  const id = useId();
  const ordered = [...modes.filter((m) => !m.dangerous), ...modes.filter((m) => m.dangerous)];
  const chosen = modes.find((m) => m.value === value);
  if (!chosen) {
    return (
      <button type="button" disabled className={cx(TRIGGER, 'text-muted')}>
        <Shield aria-hidden className="size-4 shrink-0" /><span className="truncate">Permissions follow the agent</span>
      </button>
    );
  }
  const Icon = chosen.dangerous ? ShieldOff : Shield;
  return (
    <>
      <button type="button" popoverTarget={id} aria-haspopup="dialog" title={chosen.unchecked ?? (chosen.note || undefined)}
        className={cx(TRIGGER, chosen.dangerous ? 'border-bad/40 text-bad' : 'text-ink')}>
        <Icon aria-hidden className="size-4 shrink-0" />
        <span className="sr-only">Permissions: </span>
        <span className="truncate">{chosen.dangerous ? 'Permissions bypassed' : chosen.label}</span>
        {chosen.dangerous && <span className="sr-only">, {chosen.label}</span>}
        <ChevronDown aria-hidden className="size-3.5 shrink-0 text-faint" />
      </button>
      <Popover id={id} label="Permissions" className="sm:w-[min(26rem,calc(100vw-2rem))]">
        {(close) => (
          <ChoiceList label={agent ? `What ${agent} may do without asking` : 'What the agent may do without asking'} value={value}
            options={ordered.map((m) => ({
              value: m.value,
              label: m.label,
              detail: m.note || undefined,
              tag: m.dangerous ? <span className="inline-flex items-center gap-1 text-meta font-semibold text-bad"><ShieldOff aria-hidden className="size-3.5" strokeWidth={2.25} />Bypasses permissions</span>
                : m.unchecked ? <span className="inline-flex items-start gap-1 text-meta font-semibold text-warn"><ShieldAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" strokeWidth={2.25} />{m.unchecked}</span> : undefined,
            }))}
            onChoose={(next, by) => { onChange(next); if (by === 'pointer') close(); }} />
        )}
      </Popover>
    </>
  );
}
