export const VOICE_OPEN_EVENT = 'acc-voice-open';
export const VOICE_TEXT_EVENT = 'acc-voice-text';

export const emitVoiceOpen = (): void => { window.dispatchEvent(new Event(VOICE_OPEN_EVENT)); };
export const onVoiceOpen = (handler: () => void): (() => void) => {
  window.addEventListener(VOICE_OPEN_EVENT, handler);
  return () => window.removeEventListener(VOICE_OPEN_EVENT, handler);
};

// What was said while the shortcut was held, already turned into text.
export const emitVoiceText = (text: string): void => { window.dispatchEvent(new CustomEvent<string>(VOICE_TEXT_EVENT, { detail: text })); };
export const onVoiceText = (handler: (text: string) => void): (() => void) => {
  const on = (e: Event) => handler((e as CustomEvent<string>).detail);
  window.addEventListener(VOICE_TEXT_EVENT, on);
  return () => window.removeEventListener(VOICE_TEXT_EVENT, on);
};
