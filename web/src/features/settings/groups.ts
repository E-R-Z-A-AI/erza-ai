import type { SettingSource, SettingView } from '../../../../contracts/api.ts';

// The order and words of the curated groups; which settings sit in each comes from the bridge (plain.group).
// quiet: the rows' own descriptions repeat what sub says once.
export const GROUPS: { id: string; title: string; sub: string; quiet?: boolean }[] = [
  { id: 'new-chats', title: 'New chats', sub: 'What a new chat starts with. You can still pick another agent or mode for each chat.' },
  { id: 'approvals', title: 'Approvals', sub: 'What a new project does when an agent asks to take a step: Ask me, or Allow and log, where the step goes ahead and is written to Activity. Each project keeps its policy once made; change one under Approvals in the Options of a chat.', quiet: true },
  { id: 'telegram', title: 'Telegram', sub: 'Anything that would delete, send or share, pay or run code is refused there until you turn on its switch here, and even then it asks a second time.' },
  { id: 'unattended', title: 'Unattended runs and schedules', sub: 'Scheduled runs and team helpers have nobody watching, so each stops by itself at these limits.' },
  { id: 'sessions', title: 'Chats', sub: 'How much runs at once on this computer.' },
  { id: 'knowledge', title: 'Knowledge and skills', sub: 'How agents find what a project knows and which skills they get. All settings has the details of each.', quiet: true },
];

export const SOURCE: Record<SettingSource, string> = { saved: 'Saved here', environment: 'From the environment', default: 'Default' };

// A described default, such as "(the first runtime found)", reads as a sentence start.
export const described = (text: string): string => { const t = text.replace(/^\((.*)\)$/, '$1'); return t.charAt(0).toUpperCase() + t.slice(1); };

// A value as the person reads it: flags as words, a choice by its label, a number in the unit it is shown in.
export function shown(s: SettingView, raw: string | null = s.value ?? s.defaultValue): string {
  if (raw === null) return s.kind === 'int' ? 'Off' : '—';
  if (raw === s.defaultValue && /^\(.*\)$/.test(raw)) return described(raw);
  if (s.kind === 'flag') return raw === '1' ? 'On' : 'Off';
  const option = s.options.find((o) => o.value === raw);
  if (option) return option.label;
  if (s.plain?.per && /^\d+(\.\d+)?$/.test(raw)) return String(Number(raw) / s.plain.per);
  return raw;
}

// Descriptions carry the docs' Markdown; on a row it reads as plain text.
export const plainText = (md: string): string => md.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replaceAll('`', '');
