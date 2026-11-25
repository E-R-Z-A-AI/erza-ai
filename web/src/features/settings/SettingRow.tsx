import { AlertTriangle, CircleDot, Lock, RotateCcw, RotateCw, Save, Terminal } from 'lucide-react';
import type { ReactNode } from 'react';
import type { SettingSource, SettingView } from '../../../../contracts/api.ts';
import type { StateLook } from '../../shared/status.ts';
import { toastError } from '../../shared/toast.tsx';
import { Button, Details, StateText } from '../../shared/ui.tsx';
import { labelOf } from './changes.ts';
import { plainText, shown, SOURCE } from './groups.ts';
import { ProjectValues } from './ProjectValues.tsx';
import { ValueEditor, type SaveSetting } from './ValueEditor.tsx';

const SOURCE_LOOK: Record<SettingSource, StateLook> = {
  saved: { label: SOURCE.saved, tone: 'neutral', icon: Save, hint: 'Saved on this screen; wins over .env and the environment' },
  environment: { label: SOURCE.environment, tone: 'neutral', icon: Terminal, hint: 'Set in .env or the environment ERZA started in' },
  default: { label: SOURCE.default, tone: 'neutral', icon: CircleDot, hint: 'Nothing sets it, so the built-in default applies' },
};
const PENDING: StateLook = { label: 'Restart to apply', tone: 'warn', icon: RotateCw, hint: 'Saved, but ERZA reads it only when it starts' };

export function SettingFacts({ setting: s, withDefault }: { setting: SettingView; withDefault?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted">
      <StateText look={SOURCE_LOOK[s.source]} />
      {s.risky && <StateText look={{ label: 'Asks to confirm', tone: 'warn', icon: AlertTriangle, hint: s.risky }} />}
      {s.pending && <StateText look={PENDING} />}
      {s.restart && !s.pending && <span className="inline-flex items-center gap-1"><RotateCw aria-hidden className="size-3.5" />Takes effect after restart</span>}
      {withDefault && s.source !== 'default' && <span>Default: <span className="bidi text-ink" dir="auto">{shown(s, s.defaultValue)}</span></span>}
      <ProjectValues name={s.key} />
    </div>
  );
}

// One line of a settings list: what it is on the start side, its control on the end side; stacked on a phone.
export function RowFrame({ label, htmlFor, about, facts, control, below }: { label: ReactNode; htmlFor?: string; about?: ReactNode; facts?: ReactNode; control: ReactNode; below?: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-x-6 gap-y-2 px-4 py-3.5 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <div className="min-w-0 space-y-1">
        {htmlFor ? <label htmlFor={htmlFor} className="block text-item text-ink">{label}</label> : <div className="text-item text-ink">{label}</div>}
        {about && <p className="max-w-[70ch] text-meta text-muted">{about}</p>}
        {facts}
      </div>
      <div className="min-w-0 space-y-1.5 md:justify-self-end md:text-end">
        <div className="md:flex md:justify-end">{control}</div>
        {below}
      </div>
    </div>
  );
}

export function ResetButton({ setting: s, onSave }: { setting: SettingView; onSave: SaveSetting }) {
  if (s.source !== 'saved') return null;
  return (
    <Button tone="quiet" icon={RotateCcw} onClick={() => void onSave(null).catch((e: unknown) => toastError(`Could not reset ${labelOf(s)}`, e))} aria-label={`Reset ${labelOf(s)}`}
      title={s.environmentValue === null ? 'Back to the default' : 'Back to the value in the environment'}>Reset</Button>
  );
}

export function LockedNote({ setting: s }: { setting: SettingView }) {
  return <p className="inline-flex items-start gap-1.5 text-meta text-muted"><Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />{s.locked}</p>;
}

// What the chosen option does, so a mode's consequence is read before a chat starts in it.
function ChoiceNote({ setting: s }: { setting: SettingView }) {
  const option = s.options.find((o) => o.value === (s.value ?? s.defaultValue));
  if (!option?.note) return null;
  return option.dangerous
    ? (
      <div className="space-y-0.5 text-start">
        <StateText look={{ label: 'Permissions bypassed', tone: 'warn', icon: AlertTriangle }} />
        <p className="text-meta text-ink">{option.note}</p>
      </div>
    )
    : <p className="text-meta text-muted md:text-end">{option.note}</p>;
}

const TECH = /\s*\(`(ACC_[A-Z0-9_]+)`\)/g;
const techNames = (s: SettingView) => [...s.description.matchAll(TECH)].map((m) => m[1]);

// A description that only repeats the label, or that the group says once, is left out; setting names in brackets go under Details.
const aboutOf = (s: SettingView, quiet?: boolean) => {
  const text = plainText(s.description.replace(TECH, ''));
  return quiet || text.replace(/\.$/, '').toLowerCase() === labelOf(s).toLowerCase() ? undefined : text;
};

export function SettingRow({ setting: s, onSave, quiet }: { setting: SettingView; onSave: SaveSetting; quiet?: boolean }) {
  const id = `setting-${s.key}`;
  return (
    <RowFrame label={labelOf(s)} htmlFor={s.editable ? id : undefined} about={aboutOf(s, quiet)}
      facts={<><SettingFacts setting={s} withDefault />{!quiet && techNames(s).length > 0 && <Details className="border-0 pt-0"><p className="font-mono text-meta text-muted">{[s.key, ...techNames(s)].join(', ')}</p></Details>}</>}
      control={s.editable
        ? <div className="flex items-start gap-1"><div className="min-w-0 flex-1 md:flex-none"><ValueEditor setting={s} onSave={onSave} id={id} /></div><ResetButton setting={s} onSave={onSave} /></div>
        : <span className="bidi text-body text-ink" dir="auto">{shown(s)}</span>}
      below={s.editable ? <ChoiceNote setting={s} /> : <LockedNote setting={s} />} />
  );
}
