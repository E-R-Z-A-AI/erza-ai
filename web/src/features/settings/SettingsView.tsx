import { RotateCw } from 'lucide-react';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import type { HealthResponse, SettingChangeResponse, SettingsResponse, SettingView } from '../../../../contracts/api.ts';
import type { Theme } from './Appearance.tsx';
import { toast } from '../../shared/toast.tsx';
import { Button, Dialog, Notice, PageHeader, Pending, SearchInput } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { RestartFlow, useRestart } from '../update/index.ts';
import { dangerousChoice, labelOf, needsConfirm, previousOf, sendConfirmed, sendSetting, undoSetting } from './changes.ts';
import { SearchResults } from './SearchResults.tsx';
import { SECTIONS, useSection } from './sections.ts';
import { SectionBody } from './Sections.tsx';
import { SettingsNav } from './SettingsNav.tsx';
import { shown } from './groups.ts';
import type { SaveSetting } from './ValueEditor.tsx';

interface Asking { setting: SettingView; value: string | null; why: string; done: (ok: boolean) => void }

export function SettingsView({ health, onChanged, theme, onTheme }: { health: HealthResponse | null; onChanged: () => Promise<void>; theme: Theme; onTheme: (t: Theme) => void }) {
  const section = useSection();
  const [query, setQuery] = useState('');
  const words = useDeferredValue(query).trim().toLowerCase();
  const pane = useRef<HTMLDivElement>(null);
  const arrived = useRef(false);
  useEffect(() => { setQuery(''); if (arrived.current) pane.current?.focus({ preventScroll: true }); arrived.current = true; }, [section]);
  const [asking, setAsking] = useState<Asking | null>(null);
  const data = useResource<SettingsResponse>('/api/settings');
  const restart = useRestart();

  const refresh = () => { void data.reload(); void onChanged(); };

  const confirmed = (setting: SettingView, value: string | null, why: string) => new Promise<boolean>((done) => setAsking({ setting, value, why, done }));

  const saved = (before: SettingView, result: SettingChangeResponse) => {
    const after = result.setting;
    const undoTo = previousOf(before);
    toast({
      title: `${labelOf(after)}: ${shown(after)}`,
      detail: [`Was ${shown(before)}.`, result.applied === 'restart' ? 'Takes effect after ERZA restarts.' : 'In effect now.'].join(' '),
      undo: async () => { await undoSetting(after.key, undoTo); refresh(); },
    });
    refresh();
  };

  const save = (s: SettingView): SaveSetting => async (value) => {
    const risky = dangerousChoice(s, value);
    let confirm = false;
    if (risky) {
      if (!(await confirmed(s, value, risky.note ?? ''))) return;
      confirm = true;
    }
    if (confirm) { saved(s, await sendConfirmed(s.key, value)); return; }
    const first = await sendSetting(s.key, value, false);
    if (!needsConfirm(first)) saved(s, first);
    else if (await confirmed(s, value, first.needsConfirm)) saved(s, await sendConfirmed(s.key, value));
  };

  const pending = data.data?.settings.filter((s) => s.pending) ?? [];
  const bypass = asking?.setting.key === 'ACC_DEFAULT_MODE';
  const answer = (ok: boolean) => { asking?.done(ok); setAsking(null); };

  return (
    <div className="space-y-5">
      <PageHeader title="Settings"
        sub="How ERZA behaves on this computer. A value saved here wins over startup environment settings, and every change is written to Activity." />
      {!data.data && <Pending error={data.error} failed="Settings did not load" onRetry={() => void data.reload()} label="Reading settings…" shape="rows" rows={6} />}
      {data.data && (
        <>
          {data.error && <Notice tone="warn" title="Could not refresh" onRetry={() => void data.reload()}>{data.error}</Notice>}
          {pending.length > 0 && (
            <Notice tone="warn" title={`${pending.length === 1 ? 'One saved setting waits' : `${pending.length} saved settings wait`} for a restart`}
              action={<Button icon={RotateCw} className="self-start" busy={restart.kind === 'restart' && (restart.phase === 'working' || restart.phase === 'waiting')} onClick={() => void restart.start('restart')}>Restart ERZA</Button>}>
              {pending.map(labelOf).join(', ')}. Restart ERZA to apply {pending.length === 1 ? 'it' : 'them'}.
            </Notice>
          )}
          <RestartFlow restart={restart} kind="restart" />
          <div className="flex"><SearchInput value={query} onChange={setQuery} placeholder="Search every setting by name or what it does" label="Search settings" /></div>
          <div className="space-y-5">
            <SettingsNav section={section} />
            <div ref={pane} tabIndex={-1} role="region" aria-label={words ? 'Search results' : SECTIONS.find((s) => s.id === section)?.label} className="min-w-0 space-y-5 outline-none">
              {words
                ? <SearchResults settings={data.data.settings} words={words} save={save} />
                : <SectionBody id={section} settings={data.data.settings} machine={data.data.machine} health={health} save={save} theme={theme} onTheme={onTheme} restart={restart} />}
            </div>
          </div>
        </>
      )}
      <Dialog open={asking !== null} title={bypass ? 'Start new chats with permissions bypassed?' : asking ? `Set “${labelOf(asking.setting)}” to ${shown(asking.setting, asking.value)}?` : 'Change this setting?'} onClose={() => answer(false)}
        actions={(
          <>
            <Button onClick={() => answer(false)}>{bypass ? 'Keep asking me' : 'Keep it as it is'}</Button>
            <Button tone="danger" onClick={() => answer(true)}>{bypass ? 'Bypass for new chats' : 'Change it'}</Button>
          </>
        )}>
        {asking && (
          <>
            <p className="text-ink">{asking.why}</p>
            {bypass && <p>The agent then acts without asking you, on anything it can reach, in every new chat until you change this. Each chat started this way shows Permissions bypassed, and you can still pick another mode when you start a chat.</p>}
          </>
        )}
      </Dialog>
    </div>
  );
}
