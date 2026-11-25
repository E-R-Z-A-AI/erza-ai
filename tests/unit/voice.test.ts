import { describe, expect, it } from 'vitest';
import { voiceSafe } from '../../web/src/features/assistant/voiceSafe.ts';
import { isNo, isYes } from '../../web/src/features/voice/confirm.ts';
import { erzaState, holdErza } from '../../web/src/features/voice/erzaState.ts';
import { formatShortcut, parseShortcut, pressed, released } from '../../web/src/features/voice/shortcut.ts';
import { chunks, languageOf, pickVoice, plain } from '../../web/src/features/voice/speechText.ts';

const keys = (code: string, mods: Partial<Record<'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey', boolean>> = {}) => ({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });

describe('push-to-talk shortcut', () => {
  it('parses the default and matches exactly its modifiers', () => {
    const s = parseShortcut('Ctrl+Space')!;
    expect(s).toMatchObject({ ctrl: true, code: 'Space' });
    expect(pressed(keys('Space', { ctrlKey: true }), s)).toBe(true);
    expect(pressed(keys('Space', { ctrlKey: true, shiftKey: true }), s)).toBe(false);
    expect(pressed(keys('Space'), s)).toBe(false);
    expect(formatShortcut(s)).toBe('Ctrl+Space');
  });

  it('ends the hold on letting go of the key or a modifier', () => {
    const s = parseShortcut('ctrl + alt + k')!;
    expect(formatShortcut(s)).toBe('Ctrl+Alt+K');
    expect(released({ code: 'KeyK' }, s)).toBe(true);
    expect(released({ code: 'ControlLeft' }, s)).toBe(true);
    expect(released({ code: 'ShiftLeft' }, s)).toBe(false);
  });

  it('refuses a shortcut that would take a plain key from typing', () => {
    expect(parseShortcut('Space')).toBeNull();
    expect(parseShortcut('Shift+A')).toBeNull();
    expect(parseShortcut('Ctrl+Enter')).toBeNull();
    expect(parseShortcut('')).toBeNull();
    expect(parseShortcut('Hyper+Space')).toBeNull();
  });
});

describe('spoken confirmation', () => {
  it('hears yes in English and Arabic, with or without marks', () => {
    for (const t of ['Yes.', 'yes please', 'Okay', 'نعم', 'آه', 'اه', 'أيوه', 'نعم، تمام']) expect(isYes(t), t).toBe(true);
  });
  it('does not take a longer sentence or a refusal for yes', () => {
    for (const t of ['yes but open memory instead', 'no', 'لا', 'open models', '']) expect(isYes(t), t).toBe(false);
    expect(isNo('No.')).toBe(true);
    expect(isNo('لا')).toBe(true);
    expect(isNo('yes')).toBe(false);
  });
  it('lets only the proposals the server routes to a screen or an ordinary session be confirmed by voice', () => {
    expect(voiceSafe({ route: 'open' })).toBe(true);
    expect(voiceSafe({ route: 'session' })).toBe(true);
    expect(voiceSafe({ route: 'delete-everything' as never })).toBe(false);
  });
});

describe('spoken answers', () => {
  it('names the language of the answer', () => {
    expect(languageOf('The project has two open tasks.')).toBe('en');
    expect(languageOf('المشروع فيه مهمتين مفتوحتين')).toBe('ar');
    expect(languageOf('Open the project "meeting-min" وشوف المحاضر هناك يا صديقي')).toBe('ar');
    expect(languageOf('Open الملاعب in the portal now')).toBe('en');
  });
  it('picks a voice of that language, preferring the browser locale', () => {
    const voices = [{ lang: 'en-GB', name: 'a' }, { lang: 'ar-SA', name: 'b' }, { lang: 'en-US', name: 'c' }];
    expect(pickVoice(voices, 'ar')?.name).toBe('b');
    expect(pickVoice(voices, 'en', 'en-US')?.name).toBe('c');
    expect(pickVoice(voices, 'en')?.name).toBe('a');
    expect(pickVoice([{ lang: 'en-US', name: 'c' }], 'ar')).toBeNull();
  });
  it('reads plain text in pieces that end at sentences and never exceed the limit', () => {
    expect(plain('**Bold** and `code` [link](http://x)')).toBe('Bold and code link');
    const text = 'First sentence here. Second one follows! A third? ' + 'word '.repeat(60);
    const parts = chunks(text, 80);
    expect(parts.every((p) => p.length <= 80)).toBe(true);
    expect(parts[0]).toBe('First sentence here. Second one follows! A third?');
    expect(parts.join(' ').replace(/\s+/g, ' ')).toBe(plain(text));
  });
});

describe('ERZA state', () => {
  it('follows what is held, listening above speaking above thinking', () => {
    expect(erzaState()).toBe('idle');
    const think = holdErza('thinking');
    expect(erzaState()).toBe('thinking');
    const speak = holdErza('speaking');
    expect(erzaState()).toBe('speaking');
    const listen = holdErza('listening');
    expect(erzaState()).toBe('listening');
    listen(); listen();
    expect(erzaState()).toBe('speaking');
    speak(); think();
    expect(erzaState()).toBe('idle');
  });
});
