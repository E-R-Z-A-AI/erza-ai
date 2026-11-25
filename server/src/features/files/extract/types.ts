import type { FileKind } from '../../../../../contracts/files.ts';

export type ParseFormat = 'text' | 'markdown' | 'json';
export interface ParseJob { kind: FileKind; path: string; format: ParseFormat; sheet?: string; maxChars: number; maxPages: number; minPageChars: number; maxInflatedBytes: number; maxZipEntries: number }
export interface ParseResult { text: string; json?: unknown; pages: number | null; truncated: boolean; redacted: number; scanned?: true }
export type ParseFailure = 'timeout' | 'memory' | 'unreadable' | 'encrypted' | 'too-large-expanded' | 'unsupported' | 'sandbox';

export class ParseRefused extends Error {
  readonly why: ParseFailure;
  constructor(why: ParseFailure, message: string) { super(message); this.why = why; }
}

// What one parser gives back before redaction and the character cap.
export interface Parsed { text: string; json?: unknown; pages: number | null; scanned?: true }
