import { createHash } from 'node:crypto';
import { sections } from '../../shared/markdown.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { isReal } from '../tasks/index.ts';

export interface ParsedRequest { reason: string; candidates: string[]; fingerprint: string }

// A path token has a separator and nothing that makes it code or prose: spaces, call syntax, URLs, assignments.
const PATH_TOKEN = /^[^\s`()<>=;"'|&]*[\\/][^\s`()<>=;"'|&]*$/;

export function parseScopeRequest(report: string, limits: { paths: number; reasonChars: number }): ParsedRequest | null {
  const text = sections(report).find((s) => s.heading.toLowerCase() === 'scope request')?.text ?? '';
  if (!isReal(text)) return null;
  const found = [...text.matchAll(/`([^`\r\n]+)`/g)].map((m) => m[1].trim()).filter((t) => PATH_TOKEN.test(t) && !t.includes('://'));
  const reason = redactSecrets(text).text.slice(0, limits.reasonChars);
  return { reason, candidates: [...new Set(found)].slice(0, limits.paths), fingerprint: createHash('sha256').update(text).digest('hex').slice(0, 16) };
}
