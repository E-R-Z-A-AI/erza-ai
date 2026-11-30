import { useState } from 'react';
import { setDeveloperTools, useDeveloperTools } from '../../shared/developerTools.ts';
import { builtSetting, builtVoiceShortcut, setPersonal, setVoiceShortcut, settings, type PersonalSetting } from '../../shared/settings.ts';
import { Bay, Button, cx, INPUT } from '../../shared/ui.tsx';
import { formatShortcut, parseShortcut } from '../voice/index.ts';
import { RowFrame } from './SettingRow.tsx';

const THEMES = [
  { value: 'system', label: 'Same as this computer' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const;
// The shell's own choice, spelled here because a feature does not reach into the shell.
export type Theme = (typeof THEMES)[number]['value'];

const SECONDS: Record<PersonalSetting, { label: string; about: string }> = {
  toastMs: { label: 'Keep a notice on screen for', about: 'A short message after you do something, such as "Saved".' },
  undoMs: { label: 'Offer Undo for', about: 'After a change that can be undone, such as removing a rule or saving a setting here.' },
};

export function Appearance({ theme, onTheme }: { theme: Theme; onTheme: (t: Theme) => void }) {
  const developer = useDeveloperTools();
  return (
    <Bay title="Appearance" sub="Kept in this browser only, so another computer or your phone keeps its own.">
      <RowFrame label="Theme" htmlFor="appearance-theme" about="The work surface; the side rail stays black."
        control={(
          <select id="appearance-theme" value={theme} onChange={(e) => onTheme(e.target.value as Theme)}
            className="h-9 w-full rounded-box border border-field bg-paper px-2.5 text-body text-ink md:w-[22rem]">
            {THEMES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        )} />
      <RowFrame label="Developer tools" htmlFor="appearance-developer" about="Shows Workflows, Models, Apps, Skills, Packs, MCP, Harness and Kit in the side rail. Off, they stay reachable with Search. They turn on by themselves with your first Git repository."
        control={<label className="inline-flex min-h-9 items-center gap-2 text-body text-ink"><input id="appearance-developer" type="checkbox" className="size-4" checked={developer} onChange={(e) => setDeveloperTools(e.target.checked)} />{developer ? 'On' : 'Off'}</label>} />
      {(Object.keys(SECONDS) as PersonalSetting[]).map((key) => <Seconds key={key} setting={key} />)}
      <TalkShortcut />
    </Bay>
  );
}

function Seconds({ setting }: { setting: PersonalSetting }) {
  const toSeconds = (ms: number) => String(ms / 1000);
  const [saved, setSaved] = useState(settings[setting]);
  const [draft, setDraft] = useState(toSeconds(saved));
  const n = Number(draft);
  const valid = draft.trim() !== '' && Number.isFinite(n) && n > 0;
  const changed = valid && n * 1000 !== saved;
  const id = `appearance-${setting}`;
  const apply = (ms: number | null) => { setPersonal(setting, ms); setSaved(settings[setting]); setDraft(toSeconds(settings[setting])); };
  return (
    <RowFrame label={SECONDS[setting].label} htmlFor={id} about={SECONDS[setting].about}
      facts={<p className="text-meta text-muted">Default: {toSeconds(builtSetting(setting))} seconds</p>}
      control={(
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (changed) apply(n * 1000); }}>
          <input id={id} value={draft} onChange={(e) => setDraft(e.target.value)} inputMode="decimal" aria-invalid={!valid || undefined} className={cx(INPUT.replace('w-full', ''), 'w-24')} />
          <span className="text-meta text-muted">seconds</span>
          {changed && <Button type="submit" tone="primary">Save</Button>}
          {!changed && saved !== builtSetting(setting) && <Button tone="quiet" onClick={() => apply(null)}>Reset</Button>}
        </form>
      )} />
  );
}

function TalkShortcut() {
  const [saved, setSaved] = useState(settings.voiceShortcut);
  const [draft, setDraft] = useState(saved);
  const parsed = parseShortcut(draft);
  const changed = parsed !== null && formatShortcut(parsed) !== saved;
  const apply = (value: string | null) => { setVoiceShortcut(value); setSaved(settings.voiceShortcut); setDraft(settings.voiceShortcut); };
  return (
    <RowFrame label="Hold to talk to ERZA" htmlFor="appearance-talk" about="Hold this anywhere in the app, speak, and let go to send. Needs Ctrl, Alt or Meta with one letter, digit, F-key or Space."
      facts={<p className="text-meta text-muted">Default: {builtVoiceShortcut}</p>}
      control={(
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (changed && parsed) apply(formatShortcut(parsed)); }}>
          <input id="appearance-talk" value={draft} onChange={(e) => setDraft(e.target.value)} aria-invalid={parsed === null || undefined} className={cx(INPUT.replace('w-full', ''), 'w-44')} />
          {changed && <Button type="submit" tone="primary">Save</Button>}
          {!changed && saved !== builtVoiceShortcut && <Button tone="quiet" onClick={() => apply(null)}>Reset</Button>}
        </form>
      )} />
  );
}
