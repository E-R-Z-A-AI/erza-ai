import type { ImportSource } from '../../../../contracts/api.ts';
import { HttpError } from '../../shared/http.ts';
import { ZipError, ZipReader } from '../knowledge/index.ts';

export interface ImportedConversation { title: string; at: number | null; said: string[] }
export interface ParsedExport { source: ImportSource; conversations: ImportedConversation[] }

const SHARD = /(?:^|\/)conversations(?:-\d+)?\.json$/;
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const time = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v * 1000 : typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

function chatgpt(c: Record<string, unknown>, mapping: Record<string, unknown>): ImportedConversation {
  const said = Object.values(mapping).flatMap((n) => {
    const m = rec(rec(n)?.message);
    if (rec(m?.author)?.role !== 'user' || rec(m?.metadata)?.is_user_system_message === true) return [];
    const parts = rec(m?.content)?.parts;
    const body = Array.isArray(parts) ? parts.filter((p): p is string => typeof p === 'string').join('\n').trim() : '';
    return body ? [{ body, at: time(m?.create_time) ?? 0 }] : [];
  });
  return { title: text(c.title), at: time(c.create_time), said: said.sort((a, b) => a.at - b.at).map((s) => s.body) };
}

function claude(c: Record<string, unknown>, messages: unknown[]): ImportedConversation {
  const said = messages.flatMap((raw) => {
    const m = rec(raw);
    if (m?.sender !== 'human') return [];
    const blocks = Array.isArray(m.content) ? m.content.flatMap((b) => (rec(b)?.type === 'text' ? [text(rec(b)?.text)] : [])).filter(Boolean).join('\n') : '';
    return [text(m.text) || blocks].filter(Boolean);
  });
  return { title: text(c.name), at: time(c.created_at), said };
}

function fromJson(raw: unknown[]): ParsedExport | null {
  let source: ImportSource | null = null;
  const conversations: ImportedConversation[] = [];
  for (const item of raw) {
    const c = rec(item);
    const mapping = rec(c?.mapping);
    if (c && mapping && source !== 'claude') { source = 'chatgpt'; conversations.push(chatgpt(c, mapping)); }
    else if (c && Array.isArray(c.chat_messages) && source !== 'chatgpt') { source = 'claude'; conversations.push(claude(c, c.chat_messages)); }
  }
  return source && { source, conversations: conversations.filter((c) => c.said.length) };
}

const WRONG = 'This does not look like a ChatGPT or Claude data export. Choose the conversations.json file, or the .zip they emailed you.';

// Untrusted input: any failure is a plain-language 400, never a stack trace.
export function parseExport(file: Buffer, maxInflatedBytes: number): ParsedExport {
  const isZip = file.length > 3 && file[0] === 0x50 && file[1] === 0x4b;
  let sources: string[];
  try {
    if (isZip) {
      const zip = new ZipReader(file, maxInflatedBytes);
      sources = zip.names().filter((n) => SHARD.test(n)).map((n) => zip.text(n) ?? '');
      if (!sources.length) throw new HttpError('That zip has no conversations.json inside. Is it the export from ChatGPT or Claude?');
    } else sources = [file.toString('utf8')];
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(error instanceof ZipError ? `That zip could not be read: ${error.message}.` : WRONG);
  }
  const all: unknown[] = [];
  for (const s of sources) {
    let json: unknown;
    try { json = JSON.parse(s); } catch { throw new HttpError(WRONG); }
    if (!Array.isArray(json)) throw new HttpError(WRONG);
    for (const item of json) all.push(item);
  }
  const parsed = fromJson(all);
  if (!parsed) throw new HttpError(WRONG);
  if (!parsed.conversations.length) throw new HttpError('That export has no messages from you in it.');
  parsed.conversations.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  return parsed;
}
