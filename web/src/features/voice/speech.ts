import { settings } from '../../shared/settings.ts';
import { erzaPulse, holdErza } from './erzaState.ts';
import { fetchClip, playClip, stopClip } from './serverVoice.ts';
import { chunks, languageOf, pickVoice, type SpeechLanguage } from './speechText.ts';
import { voiceSettings } from './voiceSettings.ts';

export type SpeakResult = 'spoken' | 'unsupported' | 'no-arabic-voice';

export const speechSupported = (): boolean => typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';

let turn = 0;
let release: (() => void) | null = null;
let waiters: (() => void)[] = [];

function voices(): Promise<SpeechSynthesisVoice[]> {
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const finish = () => { clearTimeout(timer); speechSynthesis.removeEventListener('voiceschanged', finish); resolve(speechSynthesis.getVoices()); };
    const timer = setTimeout(finish, settings.voiceVoicesWaitMs);
    speechSynthesis.addEventListener('voiceschanged', finish);
  });
}

function settle(): void { release?.(); release = null; erzaPulse.level = 0; waiters.splice(0).forEach((w) => w()); }

export function stopSpeaking(): void {
  turn++;
  stopClip();
  if (speechSupported()) speechSynthesis.cancel();
  settle();
}

// Resolves once what is being read has ended or been stopped; at once when nothing is.
export const whenSpoken = (): Promise<void> => (release ? new Promise((resolve) => { waiters.push(resolve); }) : Promise.resolve());

type Play = () => Promise<void>;

function inBrowser(piece: string, voice: SpeechSynthesisVoice | null, mine: number): Play {
  return () => new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(piece);
    if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = navigator.language || 'en-US';
    u.onboundary = () => { if (mine === turn) erzaPulse.level = 1; };
    u.onend = () => resolve();
    u.onerror = () => resolve();
    speechSynthesis.speak(u);
  });
}

// The bridge's local voice when it has one for the language, the browser's own otherwise; the audio never leaves this computer.
export async function speak(text: string): Promise<SpeakResult> {
  stopSpeaking();
  const mine = turn;
  const cfg = await voiceSettings();
  const pieces = chunks(text, settings.voiceChunkChars).map((piece) => ({ piece, lang: languageOf(piece) as SpeechLanguage }));
  if (!pieces.length) return 'spoken';
  const viaBrowser = pieces.some((p) => !cfg.speaks[p.lang]) && speechSupported();
  const all = viaBrowser ? await voices() : [];
  if (mine !== turn) return 'spoken';
  const voiceOf = (lang: SpeechLanguage) => pickVoice(all, lang, navigator.language);
  const playable = pieces.filter((p) => cfg.speaks[p.lang] || (viaBrowser && (p.lang === 'en' || voiceOf('ar'))));
  if (!playable.length) return speechSupported() ? 'no-arabic-voice' : 'unsupported';

  const prepare = async ({ piece, lang }: (typeof pieces)[number]): Promise<Play | null> => {
    if (cfg.speaks[lang]) {
      const clip = await fetchClip(piece, lang);
      if (clip) return () => { erzaPulse.level = 0.7; return playClip(clip); };
    }
    return viaBrowser && (lang === 'en' || voiceOf('ar')) ? inBrowser(piece, voiceOf(lang), mine) : null;
  };

  release = holdErza('speaking');
  void (async () => {
    let next = prepare(playable[0]);
    for (let i = 0; i < playable.length; i++) {
      const ready = await next;
      if (mine !== turn) return;
      if (i + 1 < playable.length) next = prepare(playable[i + 1]);
      await ready?.();
      if (mine !== turn) return;
    }
    settle();
  })();
  return 'spoken';
}
