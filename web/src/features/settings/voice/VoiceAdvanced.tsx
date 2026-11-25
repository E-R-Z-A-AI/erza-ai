import { RotateCw } from 'lucide-react';
import type { VoiceStatus } from '../../../../../contracts/api.ts';
import { Button } from '../../../shared/ui.tsx';
import type { useRestart } from '../../update/index.ts';
import { ResetButton, RowFrame, SettingFacts, SettingRow } from '../SettingRow.tsx';
import { ValueEditor } from '../ValueEditor.tsx';
import { EnvLine } from './EnvLine.tsx';
import type { VoiceProps } from './VoiceSection.tsx';

const PROMPT = 'ACC_VOICE_PROMPT';

export function VoiceAdvanced({ settings, save, status, restart }: VoiceProps & { status: VoiceStatus | null; restart: ReturnType<typeof useRestart> }) {
  const by = (key: string) => settings.find((s) => s.key === key);
  const row = (key: string) => { const s = by(key); return s && <SettingRow key={key} setting={s} onSave={save(s)} />; };
  const prompt = by(PROMPT);
  const model = by('ACC_VOICE_WHISPER_MODEL');
  const busy = restart.kind === 'restart' && (restart.phase === 'working' || restart.phase === 'waiting');
  return (
    <details className="surface rounded-panel shadow-card">
      <summary className="cursor-pointer px-4 py-3 text-heading font-semibold text-ink">Advanced</summary>
      <div className="divide-y divide-rule border-t border-rule">
        {model?.editable && model.options.length > 0
          ? (
            <RowFrame label="Whisper model" htmlFor="voice-model" about="Read when ERZA starts; the service loads the file you pick. Restart ERZA after changing it." facts={<SettingFacts setting={model} withDefault />}
              control={<div className="flex items-start gap-1"><div className="min-w-0 flex-1 md:flex-none"><ValueEditor setting={model} onSave={save(model)} id="voice-model" /></div><ResetButton setting={model} onSave={save(model)} /></div>}
              below={<Button icon={RotateCw} busy={busy} onClick={() => void restart.start('restart')}>Restart ERZA to reload the voice service</Button>} />
          )
          : (
            <RowFrame label="Whisper model" about="turbo-q5 is the fast default; large-v3-q5 is the most accurate and slower. To choose here, pass -m in your Whisper service settings."
              facts={<p className="text-meta text-muted">In use: {status?.whisper.model ?? 'not known'}.</p>}
              control={status?.whisper.models.length
                ? <ul className="space-y-0.5 text-start font-mono text-note text-ink" dir="ltr">{status.whisper.models.map((m) => <li key={m}>{m}{m === status.whisper.model && <span className="font-sans text-muted"> (in use)</span>}</li>)}</ul>
                : <span className="text-body text-muted">No model files found beside it.</span>} />
          )}
        {prompt && (
          <RowFrame label="Vocabulary prompt" htmlFor="voice-prompt" about={prompt.description}
            control={<div className="flex items-start gap-1"><div className="min-w-0 flex-1"><ValueEditor setting={prompt} onSave={save(prompt)} id="voice-prompt" multiline /></div><ResetButton setting={prompt} onSave={save(prompt)} /></div>} />
        )}
        {row('ACC_VOICE_PARTIAL_MS')}
        {row('ACC_VOICE_BARGE_IN')}
        {row('ACC_VOICE_SILENCE_LEVEL')}
        <EnvLine label="Piper program" name="ACC_VOICE_TTS_BIN" setting={by('ACC_VOICE_TTS_BIN')} />
        <EnvLine label="Piper Arabic voice file" name="ACC_VOICE_TTS_VOICE_AR" setting={by('ACC_VOICE_TTS_VOICE_AR')} />
        <EnvLine label="Piper English voice file" name="ACC_VOICE_TTS_VOICE_EN" setting={by('ACC_VOICE_TTS_VOICE_EN')} />
        <EnvLine label="Whisper program" name="ACC_SERVICE_WHISPER_CMD" setting={by('ACC_SERVICE_WHISPER_CMD')} />
      </div>
    </details>
  );
}
