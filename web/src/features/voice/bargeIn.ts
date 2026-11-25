import { watchLevel } from './level.ts';
import { voiceSettings } from './voiceSettings.ts';

const LOUDER_THAN_ECHO = 3;
const SUSTAINED_MS = 300;

// Opens the microphone while ERZA talks and calls back when the person speaks over it; the returned function closes it.
export async function watchForBargeIn(onSpeech: () => void): Promise<() => void> {
  const cfg = await voiceSettings();
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } }); } catch { return () => {}; }
  let since = -1;
  const unwatch = watchLevel(stream, (level, now) => {
    if (level <= cfg.silenceLevel * LOUDER_THAN_ECHO) { since = -1; return; }
    if (since < 0) since = now; else if (now - since >= SUSTAINED_MS) onSpeech();
  });
  return () => { unwatch(); stream.getTracks().forEach((t) => t.stop()); };
}
