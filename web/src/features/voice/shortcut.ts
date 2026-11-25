export interface Shortcut { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean; code: string }
type Keys = { ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean; code: string };

const MODIFIERS = { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Meta' } as const;
const ALIASES: Record<string, keyof typeof MODIFIERS> = { ctrl: 'ctrl', control: 'ctrl', alt: 'alt', option: 'alt', shift: 'shift', meta: 'meta', cmd: 'meta', command: 'meta', win: 'meta' };

function codeOf(key: string): string | null {
  const k = key.toLowerCase();
  if (k === 'space') return 'Space';
  if (/^[a-z]$/.test(k)) return `Key${k.toUpperCase()}`;
  if (/^[0-9]$/.test(k)) return `Digit${k}`;
  if (/^f([1-9]|1[0-2])$/.test(k)) return k.toUpperCase();
  return null;
}

// A modifier is required so the key keeps working in text; null when the text is not a usable shortcut.
export function parseShortcut(text: string): Shortcut | null {
  const parts = text.split('+').map((p) => p.trim()).filter(Boolean);
  const key = parts.pop();
  const code = key ? codeOf(key) : null;
  if (!code) return null;
  const spec: Shortcut = { ctrl: false, alt: false, shift: false, meta: false, code };
  for (const p of parts) {
    const m = ALIASES[p.toLowerCase()];
    if (!m) return null;
    spec[m] = true;
  }
  return spec.ctrl || spec.alt || spec.meta ? spec : null;
}

export function formatShortcut(s: Shortcut): string {
  const key = s.code === 'Space' ? 'Space' : s.code.replace(/^(Key|Digit)/, '');
  return [...(Object.keys(MODIFIERS) as (keyof typeof MODIFIERS)[]).filter((m) => s[m]).map((m) => MODIFIERS[m]), key].join('+');
}

export const pressed = (e: Keys, s: Shortcut): boolean =>
  e.code === s.code && e.ctrlKey === s.ctrl && e.altKey === s.alt && e.shiftKey === s.shift && e.metaKey === s.meta;

// Letting go of the key or of any modifier ends the hold.
export function released(e: { code: string }, s: Shortcut): boolean {
  if (e.code === s.code) return true;
  return (s.ctrl && /^Control/.test(e.code)) || (s.alt && /^Alt/.test(e.code)) || (s.shift && /^Shift/.test(e.code)) || (s.meta && /^Meta/.test(e.code));
}
