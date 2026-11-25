import { fetchBlob } from '../../shared/api.ts';
import { voiceSettings } from './voiceSettings.ts';
import type { SpeechLanguage } from './speechText.ts';

let playing: HTMLAudioElement | null = null;

export const serverVoiceFor = async (lang: SpeechLanguage): Promise<boolean> => (await voiceSettings()).speaks[lang];

// The bridge's local voice makes the audio; resolves to null when it fails, so the caller can use the browser's voice instead.
export async function fetchClip(text: string, lang: SpeechLanguage): Promise<Blob | null> {
  try { return await fetchBlob('/api/voice/speak', { text, lang }); } catch { return null; }
}

export function playClip(clip: Blob): Promise<void> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(clip);
    const audio = new Audio(url);
    playing = audio;
    const done = () => { URL.revokeObjectURL(url); if (playing === audio) playing = null; resolve(); };
    audio.onended = done; audio.onerror = done; audio.onpause = done;
    void audio.play().catch(done);
  });
}

export function stopClip(): void { playing?.pause(); }
