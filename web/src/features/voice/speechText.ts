export type SpeechLanguage = 'ar' | 'en';
export interface VoiceInfo { lang: string; name: string }

// Arabic when its letters are a real share of the text; a name or two inside English stays English.
export function languageOf(text: string): SpeechLanguage {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const arabic = text.match(/[؀-ۿ]/g)?.length ?? 0;
  return letters > 0 && arabic / letters >= 0.3 ? 'ar' : 'en';
}

export function plain(text: string): string {
  return text.replace(/```[\s\S]*?```/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*_#>]+/g, '').replace(/\s+/g, ' ').trim();
}

// Whole sentences where they fit, so a pause falls between them.
export function chunks(text: string, max: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const sentence of plain(text).split(/(?<=[.!?؟:])\s+/)) {
    let rest = sentence;
    while (rest) {
      const room = max - cur.length - (cur ? 1 : 0);
      if (rest.length <= room) { cur = cur ? `${cur} ${rest}` : rest; break; }
      if (cur) { out.push(cur); cur = ''; continue; }
      const cut = rest.lastIndexOf(' ', max);
      const at = cut > 0 ? cut : max;
      out.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function pickVoice<T extends VoiceInfo>(voices: T[], language: SpeechLanguage, preferred = ''): T | null {
  const own = voices.filter((v) => v.lang.toLowerCase().split(/[-_]/)[0] === language);
  return own.find((v) => v.lang.toLowerCase() === preferred.toLowerCase()) ?? own[0] ?? null;
}
