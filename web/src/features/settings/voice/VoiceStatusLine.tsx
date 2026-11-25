import type { SettingView, VoiceStatus } from '../../../../../contracts/api.ts';

const found = (ok: boolean) => (ok ? 'found' : 'missing');

// The service's log is not read, so GPU or CPU is not claimed; the program it runs is named instead.
export function VoiceStatusLine({ status, error, settings }: { status: VoiceStatus | null; error: string | null; settings: SettingView[] }) {
  const exe = settings.find((s) => s.key === 'ACC_SERVICE_WHISPER_CMD')?.value;
  if (!status) return <p role="status" className="px-1 text-meta text-muted">{error ?? 'Checking what is installed…'}</p>;
  return (
    <p role="status" className="px-1 text-meta text-muted">
      Whisper: {status.whisper.managed ? <>run by ERZA{exe && <> from <span className="bidi font-mono text-note text-ink" dir="ltr">{exe}</span></>}</> : 'not run by ERZA'}.
      {' '}Piper: {status.piper.bin ? `found, Arabic voice ${found(status.piper.ar)}, English voice ${found(status.piper.en)}` : 'missing'}.
    </p>
  );
}
