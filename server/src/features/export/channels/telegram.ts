import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from '../../../shared/http.ts';
import { HANDOFF_LINES, RUNNER_TELEGRAM_SETTINGS, VISITOR_LINES, type BundleChannels } from '../../workflows/index.ts';

type Lines = Record<string, Record<string, string>>;
type Telegram = NonNullable<BundleChannels['telegram']>;

export const TELEGRAM_TOKEN = 'RUNNER_TELEGRAM_BOT_TOKEN';
export const TELEGRAM_HOST = new URL(RUNNER_TELEGRAM_SETTINGS.RUNNER_TELEGRAM_API_URL.fallback).hostname;
const strings = (locale: string) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, `strings.${locale}.json`), 'utf8')) as { lines: Lines[string]; handoff: Lines[string] };
const DEFAULTS: Record<string, { lines: Lines[string]; handoff: Lines[string] }> = { en: strings('en'), ar: strings('ar') };
const LINE_CHARS = 1_000;

// The person's edits of the fixed lines, per locale; a line left out keeps its default.
export function parseTelegramLines(raw: unknown): Lines | undefined {
  if (raw === undefined) return undefined;
  const bad = () => new HttpError('telegramLines: per locale (en, ar), the fixed lines to change, as text.');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad();
  const known = new Set<string>([...VISITOR_LINES, ...HANDOFF_LINES]);
  for (const [locale, lines] of Object.entries(raw)) {
    if (!(locale in DEFAULTS) || !lines || typeof lines !== 'object' || Array.isArray(lines)) throw bad();
    for (const [k, v] of Object.entries(lines)) if (!known.has(k) || typeof v !== 'string' || !v.trim() || v.length > LINE_CHARS) throw bad();
  }
  return raw as Lines;
}

const pick = (keys: readonly string[], base: Record<string, string>, edits: Record<string, string> = {}) => Object.fromEntries(keys.map((k) => [k, edits[k] ?? base[k]!]));

export function telegramChannel(edits: Lines = {}, handoff: boolean): BundleChannels {
  const locales = Object.keys(DEFAULTS);
  const telegram: Telegram = {
    locales,
    lines: Object.fromEntries(locales.map((l) => [l, pick(VISITOR_LINES, DEFAULTS[l]!.lines, edits[l])])) as Telegram['lines'],
    ...(handoff ? { handoff: Object.fromEntries(locales.map((l) => [l, pick(HANDOFF_LINES, DEFAULTS[l]!.handoff, edits[l])])) as Telegram['handoff'] } : {}),
  };
  return { schemaVersion: 1, telegram };
}

export const TELEGRAM_DATA_FLOWS = `
## Telegram

- Visitors write to the client's own bot. Telegram can read every message to and from a bot: bot chats are not end-to-end encrypted.
- The runner asks Telegram for new messages (long polling) at ${TELEGRAM_HOST}; it opens no port and needs no public address.
- The runner reads text only. Photos, voice notes and files are never downloaded.
- The runner keeps, in its state folder: the bot's id, the poll position, each private chat's id with its open conversation, the staff group's id, and open handoffs. A chat's entries are deleted with its conversation, by /forget or by the retention sweep.
- When a visitor asks for a person, the staff group sees a pseudonym and the last turns of the conversation, never the visitor's username or id. The first name is shown only with RUNNER_HANDOFF_SHOW_NAME=true.
- The bot token (${TELEGRAM_TOKEN}) lives only in this environment. It is not in the bundle and never appears in a log.
`;
