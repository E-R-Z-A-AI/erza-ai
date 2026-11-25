import { randomBytes } from 'node:crypto';
import type { ChatMessage } from '../../../../../../contracts/workflow-chat.ts';
import { redactSecrets } from '../../../../shared/redact.ts';

const PSEUDONYM = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PSEUDONYM_CHARS = 4;
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;

export const pseudonym = (): string => [...randomBytes(PSEUDONYM_CHARS)].map((b) => PSEUDONYM[b % PSEUDONYM.length]).join('');

// Text from outside, shown to someone else: one line, no control or direction marks, cut.
export const flat = (text: string, max: number): string => {
  const one = text.replace(/\s*\n\s*/g, ' ').replace(CONTROL, '').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

export const visitorLine = (name: string, text: string, max: number): string => `${name}: ${flat(text, max)}`;

export const staffText = (prefix: string, text: string, max: number): string => `${prefix}${redactSecrets(text.replace(CONTROL, '').trim().slice(0, max)).text}`;

// What staff are shown first: who asks, and the last turns, each marked by who said it.
export function askLines(name: string, first: string | null, turns: ChatMessage[], count: number, max: number): string {
  const who = first ? `Visitor ${name} (${flat(first, 40)})` : `Visitor ${name}`;
  const said = count > 0 ? turns.slice(-count).map((t) => visitorLine(t.role === 'user' ? name : t.role === 'staff' ? 'Team' : 'Bot', t.text, max)) : [];
  return [`${who} asks for a person. Tap Take, then reply to this message to answer.`, ...said].join('\n\n');
}
