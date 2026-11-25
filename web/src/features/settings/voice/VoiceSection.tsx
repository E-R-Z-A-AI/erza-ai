import type { SettingView, VoiceStatus } from '../../../../../contracts/api.ts';
import { Bay } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { setSpeakAnswers, useSpeakAnswers } from '../../voice/index.ts';
import type { useRestart } from '../../update/index.ts';
import { RowFrame, SettingRow } from '../SettingRow.tsx';
import type { SaveSetting } from '../ValueEditor.tsx';
import { VoiceAdvanced } from './VoiceAdvanced.tsx';
import { VoiceStatusLine } from './VoiceStatusLine.tsx';

export interface VoiceProps { settings: SettingView[]; save: (s: SettingView) => SaveSetting }

export function VoiceSection({ settings, save, restart }: VoiceProps & { restart: ReturnType<typeof useRestart> }) {
  const status = useResource<VoiceStatus>('/api/voice/status');
  const speaking = useSpeakAnswers();
  const by = (key: string) => settings.find((s) => s.key === key);
  const row = (key: string) => { const s = by(key); return s && <SettingRow key={key} setting={s} onSave={save(s)} />; };
  const piper = status.data?.replyVoice === 'piper';

  return (
    <div className="space-y-5">
      <Bay title="Voice" sub="Changes here apply to the next recording; nothing needs a restart.">
        {row('ACC_VOICE_LANGUAGE')}
        <RowFrame label="Read answers aloud" htmlFor="voice-speak" about="On this browser only."
          facts={status.data && <p className="text-meta text-muted">Using now: {piper ? 'the Piper voice on this computer' : 'the browser voice'}.</p>}
          control={(
            <label className="inline-flex h-9 items-center gap-2 text-body text-ink">
              <input id="voice-speak" type="checkbox" className="size-4" checked={speaking} onChange={(e) => setSpeakAnswers(e.target.checked)} />
              {speaking ? 'On' : 'Off'}
            </label>
          )} />
        {row('ACC_VOICE_SILENCE_MS')}
        {row('ACC_VOICE_STOP_PHRASES')}
      </Bay>
      <VoiceStatusLine status={status.data} error={status.error} settings={settings} />
      <VoiceAdvanced settings={settings} save={save} status={status.data} restart={restart} />
    </div>
  );
}
