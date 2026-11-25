export interface WidgetTheme { bg: string; fg: string; muted: string; accent: string; accentText: string; border: string; radius: string; font: string }
export interface WidgetConfig {
  title: string; greeting: string; placeholder: string; privacyLink: string;
  locale: 'auto' | 'en' | 'ar'; direction: 'auto' | 'ltr' | 'rtl'; launcherSide: 'start' | 'end';
  disclosure: { enabled: boolean; text: string };
  theme: WidgetTheme;
}

const DEFAULTS: WidgetConfig = {
  title: 'Chat', greeting: '', placeholder: '', privacyLink: '', locale: 'auto', direction: 'auto', launcherSide: 'end',
  disclosure: { enabled: true, text: '' },
  theme: { bg: '#ffffff', fg: '#1a1a1a', muted: '#4a4a4a', accent: '#0b57d0', accentText: '#ffffff', border: '#6b6b6b', radius: '12px', font: 'system-ui, -apple-system, "Segoe UI", "Noto Naskh Arabic", "Noto Sans Arabic", Tahoma, sans-serif' },
};

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const RADIUS = /^\d{1,3}(?:px|rem)$/;
const FONT = /^[\w\s,'"-]{1,200}$/;
const TEXT_RATIO = 4.5;
const CONTROL_RATIO = 3;

function channels(hex: string): [number, number, number] {
  const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
  return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}

const luminance = (hex: string): number => {
  const [r, g, b] = channels(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const text = (v: unknown, name: string, max: number, problems: string[], fallback: string): string => {
  if (v === undefined) return fallback;
  if (typeof v !== 'string' || v.length > max) { problems.push(`widget ${name}: text of at most ${max} characters.`); return fallback; }
  return v;
};

// A theme under 4.5:1 for text or 3:1 for a control is refused: the widget is meant to meet WCAG 2.2 AA.
export function widgetConfig(input: Record<string, unknown> | undefined): { config: WidgetConfig; problems: string[] } {
  const raw = input ?? {};
  const problems: string[] = [];
  const pick = <T extends string>(v: unknown, name: string, allowed: readonly T[], fallback: T): T => {
    if (v === undefined) return fallback;
    if (!allowed.includes(v as T)) { problems.push(`widget ${name}: one of ${allowed.join(', ')}.`); return fallback; }
    return v as T;
  };
  const d = raw.disclosure;
  const disclosure = d === false ? { enabled: false, text: '' } : d && typeof d === 'object' ? { enabled: (d as { enabled?: unknown }).enabled !== false, text: text((d as { text?: unknown }).text, 'disclosure text', 300, problems, '') } : { ...DEFAULTS.disclosure };
  const themeIn = (raw.theme && typeof raw.theme === 'object' ? raw.theme : {}) as Record<string, unknown>;
  const theme = { ...DEFAULTS.theme };
  for (const key of ['bg', 'fg', 'muted', 'accent', 'accentText', 'border'] as const) {
    if (themeIn[key] === undefined) continue;
    if (typeof themeIn[key] !== 'string' || !HEX.test(themeIn[key] as string)) problems.push(`widget theme ${key}: a hex colour such as #0b57d0.`);
    else theme[key] = themeIn[key] as string;
  }
  if (themeIn.radius !== undefined) { if (typeof themeIn.radius === 'string' && RADIUS.test(themeIn.radius)) theme.radius = themeIn.radius; else problems.push('widget theme radius: a length such as 12px.'); }
  if (themeIn.font !== undefined) { if (typeof themeIn.font === 'string' && FONT.test(themeIn.font)) theme.font = themeIn.font; else problems.push('widget theme font: a font stack of letters, spaces, commas and quotes.'); }
  const checks: [string, string, string, number][] = [
    ['text', 'fg', 'bg', TEXT_RATIO], ['muted text', 'muted', 'bg', TEXT_RATIO], ['button text', 'accentText', 'accent', TEXT_RATIO],
    ['control border', 'border', 'bg', CONTROL_RATIO], ['control colour', 'accent', 'bg', CONTROL_RATIO],
  ];
  for (const [label, a, b, need] of checks) {
    const ratio = contrast(theme[a as keyof WidgetTheme], theme[b as keyof WidgetTheme]);
    if (ratio < need) problems.push(`The theme's ${label} (${a} on ${b}) has contrast ${ratio.toFixed(2)}:1, under the ${need}:1 WCAG 2.2 AA asks for.`);
  }
  const config: WidgetConfig = {
    title: text(raw.title, 'title', 80, problems, DEFAULTS.title), greeting: text(raw.greeting, 'greeting', 500, problems, DEFAULTS.greeting), placeholder: text(raw.placeholder, 'placeholder', 120, problems, DEFAULTS.placeholder),
    privacyLink: text(raw.privacyLink, 'privacyLink', 300, problems, DEFAULTS.privacyLink), locale: pick(raw.locale, 'locale', ['auto', 'en', 'ar'], DEFAULTS.locale),
    direction: pick(raw.direction, 'direction', ['auto', 'ltr', 'rtl'], DEFAULTS.direction), launcherSide: pick(raw.launcherSide, 'launcherSide', ['start', 'end'], DEFAULTS.launcherSide), disclosure, theme,
  };
  return { config, problems };
}
