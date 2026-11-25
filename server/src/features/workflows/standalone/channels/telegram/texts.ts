import fs from 'node:fs';
import path from 'node:path';

export const VISITOR_LINES = ['greeting', 'disclosure', 'help', 'textOnly', 'tooLong', 'busy', 'dayCap', 'ended', 'forgotten'] as const;
export const HANDOFF_LINES = ['asked', 'joined', 'left', 'nobody', 'unavailable', 'staffPrefix'] as const;
export type VisitorLine = (typeof VISITOR_LINES)[number];
export type HandoffLine = (typeof HANDOFF_LINES)[number];

export interface BundleChannels {
  schemaVersion: 1;
  telegram?: {
    locales: string[];
    lines: Record<string, Record<VisitorLine, string>>;
    handoff?: Record<string, Record<HandoffLine, string>>;
  };
}

export const CHANNELS_FILE = 'closure/channels.json';

export function loadChannels(root: string): BundleChannels | null {
  try { return JSON.parse(fs.readFileSync(path.join(root, CHANNELS_FILE), 'utf8')) as BundleChannels; } catch { return null; }
}

const ARABIC = /[\u0600-\u06FF]/;

// The reply language follows what the visitor writes; the bundle's first locale otherwise.
export function localeOf(locales: string[], text: string, was?: string): string {
  if (ARABIC.test(text) && locales.includes('ar')) return 'ar';
  if (/[A-Za-z]/.test(text) && locales.includes('en')) return 'en';
  return was && locales.includes(was) ? was : locales[0] ?? 'en';
}

export class Texts {
  private readonly t: NonNullable<BundleChannels['telegram']>;
  constructor(t: NonNullable<BundleChannels['telegram']>) { this.t = t; }
  get locales(): string[] { return this.t.locales; }
  line(locale: string, key: VisitorLine): string { return (this.t.lines[locale] ?? this.t.lines[this.t.locales[0]!])![key]; }
  handoff(locale: string, key: HandoffLine): string | null { const h = this.t.handoff; return h ? (h[locale] ?? h[this.t.locales[0]!])?.[key] ?? null : null; }
}
