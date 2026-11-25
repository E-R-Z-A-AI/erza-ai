export interface SilenceOptions { level: number; silenceMs: number; noSpeechMs: number }
export type Verdict = 'listening' | 'stop' | 'nothing';

const MIN_SPEECH_MS = 200;

// Reads one loudness sample at a time: stop once speech has been followed by a pause, give up when none ever came.
// shortcut: a fixed loudness bar, so a noisy room needs ACC_VOICE_SILENCE_LEVEL raised.
export function silenceDetector({ level, silenceMs, noSpeechMs }: SilenceOptions) {
  let first = -1;
  let last = -1;
  let loudMs = 0;
  let quietSince = -1;
  return {
    // Whether speech was ever heard: a silent recording is not sent, since whisper invents words for silence.
    heard: () => loudMs >= MIN_SPEECH_MS,
    push(rms: number, now: number): Verdict {
      if (first < 0) first = now;
      const loud = rms > level;
      if (loud) { loudMs += last < 0 ? 0 : now - last; quietSince = -1; } else if (quietSince < 0) quietSince = now;
      last = now;
      if (loudMs < MIN_SPEECH_MS) return now - first >= noSpeechMs ? 'nothing' : 'listening';
      return quietSince >= 0 && now - quietSince >= silenceMs ? 'stop' : 'listening';
    },
  };
}
