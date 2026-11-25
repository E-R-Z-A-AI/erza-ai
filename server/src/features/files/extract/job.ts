// The parse child: run by ChildParseHost with no environment, a heap cap and file reads limited to its job.
import fs from 'node:fs';
import { redactSecrets } from '../../../shared/redact.ts';
import { ZipError, ZipReader } from '../../../shared/zip.ts';
import { html } from './html.ts';
import { docx, pptx, xlsx } from './office.ts';
import { pdf } from './pdf.ts';
import { plain } from './text.ts';
import type { ParseFailure, ParseJob, ParseResult, Parsed } from './types.ts';

class Refusal extends Error {
  readonly why: ParseFailure;
  constructor(why: ParseFailure, message: string) { super(message); this.why = why; }
}

// The packages come as file URLs from the parent: resolving a bare name would read folders the child may not open.
interface Libraries { unpdf: string; htmlparser2: string }

async function parse(job: ParseJob, libs: Libraries): Promise<Parsed> {
  const zip = () => new ZipReader(fs.readFileSync(job.path), job.maxInflatedBytes, job.maxZipEntries);
  switch (job.kind) {
    case 'pdf': return pdf(await import(libs.unpdf), job.path, job.maxPages, job.minPageChars);
    case 'docx': return docx(zip(), job.format);
    case 'xlsx': return xlsx(zip(), job.format, job.sheet);
    case 'pptx': return pptx(zip(), job.format);
    case 'html': return html(await import(libs.htmlparser2), job.path, job.format);
    case 'md': case 'txt': case 'csv': case 'json': return plain(job.kind, job.path, job.format);
    default: throw new Refusal('unsupported', `Text cannot be read from a ${job.kind} file here.`);
  }
}

function redactDeep(value: unknown, count: { n: number }): unknown {
  if (typeof value === 'string') { const r = redactSecrets(value); count.n += r.redacted; return r.text; }
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, count));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v, count)]));
  return value;
}

function failureOf(e: unknown): { why: ParseFailure; message: string } {
  if (e instanceof Refusal) return { why: e.why, message: e.message };
  const message = e instanceof Error ? e.message : String(e);
  if (e instanceof ZipError) return { why: /encrypted/.test(message) ? 'encrypted' : /expands|more than/.test(message) ? 'too-large-expanded' : 'unreadable', message: `The file could not be read: ${message}.` };
  if (e instanceof Error && e.name === 'PasswordException') return { why: 'encrypted', message: 'The file is protected by a password.' };
  return { why: 'unreadable', message: 'The file could not be read.' };
}

async function main(): Promise<void> {
  let reply: { ok: true; result: ParseResult } | { ok: false; why: ParseFailure; message: string };
  try {
    const job = JSON.parse(process.argv[2] ?? '') as ParseJob;
    const parsed = await parse(job, JSON.parse(process.argv[3] ?? '') as Libraries);
    const count = { n: 0 };
    const text = redactDeep(parsed.text, count) as string;
    let json = parsed.json === undefined || job.format !== 'json' ? undefined : redactDeep(parsed.json, count);
    let truncated = text.length > job.maxChars;
    if (json !== undefined && JSON.stringify(json).length > job.maxChars) { json = undefined; truncated = true; }
    reply = { ok: true, result: { text: text.slice(0, job.maxChars), ...(json === undefined ? {} : { json }), pages: parsed.pages, truncated, redacted: count.n, ...(parsed.scanned ? { scanned: true as const } : {}) } };
  } catch (e) {
    reply = { ok: false, ...failureOf(e) };
  }
  process.stdout.write(`${JSON.stringify(reply)}\n`);
}

await main();
