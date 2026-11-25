import path from 'node:path';
import type { FileKind } from '../../../../contracts/files.ts';

// type is the token ACC_FILES_TYPES names: the kind, or the format of an image or a recording.
export interface Sniffed { kind: FileKind; mime: string; type: string }

export const SNIFF_BYTES = 4096;

const starts = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);
const ascii = (b: Uint8Array, text: string, at = 0) => starts(b, [...text].map((c) => c.charCodeAt(0)), at);

const OFFICE: [string, FileKind, string][] = [
  ['word/document.xml', 'docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['xl/workbook.xml', 'xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['ppt/presentation.xml', 'pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
];

const TEXT_BY_EXT: Record<string, Sniffed> = {
  '.md': { kind: 'md', mime: 'text/markdown', type: 'md' }, '.markdown': { kind: 'md', mime: 'text/markdown', type: 'md' },
  '.csv': { kind: 'csv', mime: 'text/csv', type: 'csv' }, '.json': { kind: 'json', mime: 'application/json', type: 'json' },
  '.html': { kind: 'html', mime: 'text/html', type: 'html' }, '.htm': { kind: 'html', mime: 'text/html', type: 'html' },
};

function isText(head: Uint8Array): boolean {
  if (starts(head, [0xff, 0xfe]) || starts(head, [0xfe, 0xff])) return true;
  if (head.includes(0)) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true }); return true; } catch { return false; }
}

// By content, never by the name alone; a zip counts only as an office file whose own parts say so.
export function sniff(head: Uint8Array, name: string, zipNames: () => string[]): Sniffed | null {
  const b = head.subarray(0, SNIFF_BYTES);
  if (ascii(b, '%PDF-')) return { kind: 'pdf', mime: 'application/pdf', type: 'pdf' };
  if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: 'image', mime: 'image/png', type: 'png' };
  if (starts(b, [0xff, 0xd8, 0xff])) return { kind: 'image', mime: 'image/jpeg', type: 'jpg' };
  if (ascii(b, 'GIF87a') || ascii(b, 'GIF89a')) return { kind: 'image', mime: 'image/gif', type: 'gif' };
  if (ascii(b, 'RIFF') && ascii(b, 'WEBP', 8)) return { kind: 'image', mime: 'image/webp', type: 'webp' };
  if (ascii(b, 'RIFF') && ascii(b, 'WAVE', 8)) return { kind: 'audio', mime: 'audio/wav', type: 'wav' };
  if (starts(b, [0x49, 0x49, 0x2a, 0x00]) || starts(b, [0x4d, 0x4d, 0x00, 0x2a])) return { kind: 'image', mime: 'image/tiff', type: 'tiff' };
  if (ascii(b, 'ID3') || (b[0] === 0xff && b.length > 1 && (b[1] & 0xe0) === 0xe0)) return { kind: 'audio', mime: 'audio/mpeg', type: 'mp3' };
  if (ascii(b, 'fLaC')) return { kind: 'audio', mime: 'audio/flac', type: 'flac' };
  if (ascii(b, 'OggS')) return { kind: 'audio', mime: 'audio/ogg', type: 'ogg' };
  if (ascii(b, 'ftyp', 4)) return ascii(b, 'M4A ', 8) || ascii(b, 'M4B ', 8) ? { kind: 'audio', mime: 'audio/mp4', type: 'm4a' } : null;
  if (starts(b, [0x50, 0x4b, 0x03, 0x04])) {
    let names: string[];
    try { names = zipNames(); } catch { return null; }
    const office = OFFICE.find(([part]) => names.includes(part));
    return office ? { kind: office[1], mime: office[2], type: office[1] } : null;
  }
  if (!isText(b)) return null;
  return TEXT_BY_EXT[path.extname(name).toLowerCase()] ?? { kind: 'txt', mime: 'text/plain', type: 'txt' };
}

const TEXT_KINDS: FileKind[] = ['md', 'txt', 'csv', 'json'];

// The kind a declared mime names, or null when it names none (empty, octet-stream, unknown).
export function declaredKind(mime: string): FileKind | null {
  const m = mime.split(';')[0].trim().toLowerCase();
  if (m === 'application/pdf') return 'pdf';
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('audio/')) return 'audio';
  if (m === 'text/html') return 'html';
  if (m === 'text/markdown') return 'md';
  if (m === 'text/csv') return 'csv';
  if (m === 'application/json') return 'json';
  if (m === 'text/plain') return 'txt';
  return OFFICE.find(([, , full]) => full === m)?.[1] ?? null;
}

// Plain text kinds differ only by their name, so a markdown file sent as text/plain is not a lie.
export const isLie = (declared: FileKind | null, sniffed: FileKind): boolean =>
  declared !== null && declared !== sniffed && !(TEXT_KINDS.includes(declared) && TEXT_KINDS.includes(sniffed));
