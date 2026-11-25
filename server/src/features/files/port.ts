import type { FileRef } from '../../../../contracts/files.ts';
import type { Scope } from '../access/index.ts';

export interface FileOrigin { runId?: string; nodeId?: string; source: 'upload' | 'step' | 'trigger' | 'download' }
export interface FileStat extends FileRef { scope: Scope; createdAt: string; expiresAt: string; origin: FileOrigin; declaredMime: string | null }

export interface FileStore {
  // Counts bytes while it streams; past the size cap the partial file is deleted and FileRefused thrown. The stored mime is sniffed from the bytes.
  put(scope: Scope, name: string, declaredMime: string, body: ReadableStream<Uint8Array>, meta?: FileOrigin): Promise<FileRef>;
  open(scope: Scope, fileId: string): Promise<ReadableStream<Uint8Array>>;
  stat(scope: Scope, fileId: string): Promise<FileStat>;
  remove(scope: Scope, fileId: string): Promise<void>;
  // A private copy for a tool that needs a path; release() deletes it.
  tempPath(scope: Scope, fileId: string): Promise<{ path: string; release(): Promise<void> }>;
  // Removes files past retention; returns how many.
  sweep(now: Date): Promise<number>;
}

export type FileRefusal = 'too-large' | 'type-not-allowed' | 'mime-lie' | 'quota' | 'expired' | 'not-found' | 'run-limit';
export class FileRefused extends Error {
  readonly code: FileRefusal;
  constructor(code: FileRefusal, message: string) { super(message); this.code = code; }
}
